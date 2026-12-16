use crate::{Error, Result, config::Config, private::now, search::*};
use parse_command_application::publication::{
    self, Claim, Confirmation, Delivery, Kind, Outcome, Replay, Write,
};
use parse_command_state::{BlockingStore, Document, PageOrder, Record, StatePages, epoch};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
const CHUNKER: &str = "narrative-wordpiece-240-overlap24-v1";
#[derive(Clone, Default)]
pub struct Status {
    pub ready: Arc<AtomicBool>,
    pub model: Arc<AtomicBool>,
    pub embedding_failures: Arc<AtomicU64>,
    pub publication_failures: Arc<AtomicU64>,
}
impl Status {
    /// One document can fail independently of the model. Only the inference
    /// probe may change global readiness, even when this document succeeds.
    fn confirm_embedding(&self, document: &Value) -> bool {
        let ready = document["_source"]["embedding_status"] == "ready";
        if !ready {
            self.embedding_failures.fetch_add(1, Ordering::Relaxed);
        }
        ready
    }
}
pub struct Publisher {
    store: BlockingStore,
    client: reqwest::blocking::Client,
    config: Config,
    tokenizer: tokenizers::Tokenizer,
    status: Status,
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn category(kind: Kind) -> &'static str {
    match kind {
        Kind::Message => "message",
        Kind::Passage => "passage",
        Kind::Audit => "audit",
        Kind::Enrichment => "enrich",
    }
}

fn delivery(row: &Record) -> Result<Delivery> {
    let kind = match row.category.as_str() {
        "message" => Kind::Message,
        "passage" => Kind::Passage,
        "audit" => Kind::Audit,
        "enrich" => Kind::Enrichment,
        _ => return Err(Error::unavailable()),
    };
    Ok(Delivery {
        kind,
        pending: row.state == "pending",
        available_at: row.available,
        in_flight: row.payload["in_flight"] == true,
        attempts: row.payload["attempts"].as_u64().unwrap_or(0),
    })
}

fn bulk_action(kind: Kind) -> &'static str {
    if kind == Kind::Audit {
        "create"
    } else {
        "index"
    }
}

fn outcome_code(outcome: Outcome) -> &'static str {
    match outcome {
        Outcome::Published => "publication_succeeded",
        Outcome::Failed => "publication_item_failed",
        Outcome::Unavailable => "publication_unavailable",
        Outcome::MissingConfirmation => "publication_confirmation_missing",
    }
}

/// The ledger and the bulk conflict path must use the same audit identity.
fn same_audit(previous: &Value, incoming: &Value) -> parse_command_state::Result<bool> {
    if incoming["kind"] != "passage_prepared" {
        return Ok(previous == incoming);
    }
    let fields = |value: &Value| {
        let mut fields = value
            .as_object()
            .cloned()
            .ok_or(parse_command_state::Error("state_record"))?;
        fields.remove("recorded_at");
        Ok(fields)
    };
    Ok(fields(previous)? == fields(incoming)?)
}

/// Each bootstrap pass may submit at most one asynchronous deployment.
/// Probing an undeployed model can itself trigger automatic deployment.
fn reconcile_model(state: &str, probe: impl FnOnce() -> bool, deploy: impl FnOnce()) -> bool {
    match state {
        "DEPLOYED" | "PARTIALLY_DEPLOYED" => {
            // A node restart may leave the persisted status ahead of the runtime.
            if probe() {
                return true;
            }
        }
        "REGISTERED" | "UNDEPLOYED" | "DEPLOY_FAILED" => {}
        // Leave in-progress tasks and unknown states alone.
        _ => return false,
    }
    deploy();
    false
}

impl Publisher {
    pub fn open(config: Config, status: Status) -> Result<Self> {
        let mut file = std::fs::File::open(&config.tokenizer)?;
        let mut bytes = Vec::new();
        file.by_ref().take(4_194_305).read_to_end(&mut bytes)?;
        if bytes.len() > 4_194_304 || hash(&bytes) != config.tokenizer_hash {
            return Err(Error::config("Approved tokenizer checksum mismatch"));
        }
        let mut tokenizer = tokenizers::Tokenizer::from_bytes(&bytes)
            .map_err(|_| Error::config("Tokenizer artifact is invalid"))?;
        tokenizer
            .with_truncation(None)
            .map_err(|_| Error::config("Tokenizer limits"))?;
        tokenizer.with_padding(None);
        let store = BlockingStore::new(&config.search, &config.intake.custody_index)?;
        store.provision()?;
        let client = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(15))
            .pool_max_idle_per_host(1)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| Error::unavailable())?;
        Ok(Self {
            store,
            client,
            config,
            tokenizer,
            status,
        })
    }
    fn request(&self, method: reqwest::Method, path: &str, body: Value) -> Result<Value> {
        let response = self
            .client
            .request(method, format!("{}{path}", self.config.search))
            .json(&body)
            .send()
            .map_err(|_| Error::unavailable())?;
        if response.status().as_u16() == 404 {
            return Err(Error::new("not_found", "Index or model is not provisioned"));
        }
        if !response.status().is_success() {
            return Err(Error::unavailable());
        }
        let mut bytes = Vec::new();
        response
            .take(MAX_RESPONSE as u64 + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() > MAX_RESPONSE {
            return Err(Error::new(
                "resource_exhausted",
                "Publication response bound",
            ));
        }
        serde_json::from_slice(&bytes).map_err(|_| Error::unavailable())
    }
    fn initialize_availability(&self) -> Result<()> {
        if self.store.get("availability_log", "committed")?.is_some() {
            return Ok(());
        }
        self.store.refresh()?;
        let mut pages = StatePages::new(100, PageOrder::Key);
        let mut committed = Record::new(
            "availability_log",
            "committed",
            json!({"entries":[],"next":0}),
        );
        loop {
            let query = pages.query(json!({"bool":{"filter":[
                {"term":{"kind":"publication"}},{"term":{"category":"message"}},{"term":{"state":"published"}}
            ]}}));
            let response = self.store.search(query)?;
            let (_, more) = pages.advance(&response)?;
            for doc in parse_command_state::hits(&response)? {
                let first = doc.record.payload["events"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|event| event["state"] == "publication_succeeded")
                    .filter_map(|event| event["at"].as_str())
                    .min()
                    .or(doc.record.payload["published_at"].as_str())
                    .ok_or_else(Error::unavailable)?;
                let at = crate::private::timestamp(first)?;
                committed = crate::briefing::append(
                    Some(&committed),
                    &doc.record.payload["document"],
                    &at,
                )?;
            }
            if !more {
                break;
            }
        }
        order_backfill(&mut committed)?;
        match self.store.put(&committed, None) {
            Ok(_) | Err(parse_command_state::Error("state_conflict")) => Ok(()),
            Err(error) => Err(error.into()),
        }
    }
    fn bootstrap(&mut self) -> Result<()> {
        self.initialize_availability()?;
        let health = self.request(reqwest::Method::GET, "/_cluster/health", json!({}))?;
        if !matches!(health["status"].as_str(), Some("green" | "yellow")) {
            return Err(Error::unavailable());
        }
        let mut casualty_rebuild = None;
        let definitions = [
            (
                crate::casualties::INDEX,
                include_str!("../../../../docs/opensearch/casualties.index.json"),
            ),
            (
                MESSAGES,
                include_str!("../../../../docs/opensearch/messages.ui-index.json"),
            ),
            (
                AUDIT,
                include_str!("../../../../docs/opensearch/audit.ui-index.json"),
            ),
            (
                PASSAGES,
                include_str!("../../../../docs/opensearch/passages.ui-index.json"),
            ),
        ];
        for (name, body) in definitions {
            let current = self.request(reqwest::Method::GET, &format!("/{name}"), json!({}));
            let document = match current {
                Ok(value) => value,
                Err(error) if error.code == "not_found" => {
                    let mut definition: Value = serde_json::from_str(body)
                        .map_err(|_| Error::config("Index definition"))?;
                    definition["aliases"] = json!({});
                    definition["settings"] = json!({"number_of_shards":1,"number_of_replicas":0});
                    if name == PASSAGES {
                        definition["settings"]["index.knn"] = json!(true);
                        definition["mappings"]["properties"]["embedding"] = json!({"type":"knn_vector","dimension":384,"method":{"name":"hnsw","engine":"lucene","space_type":"cosinesimil","parameters":{"m":16,"ef_construction":100}}});
                    }
                    self.request(reqwest::Method::PUT, &format!("/{name}"), definition)?;
                    self.request(reqwest::Method::GET, &format!("/{name}"), json!({}))?
                }
                Err(error) => return Err(error),
            };
            if matches!(name, MESSAGES | PASSAGES)
                && document[name]["mappings"]["properties"]
                    .get("casualty")
                    .is_none()
            {
                let definition: Value =
                    serde_json::from_str(body).map_err(|_| Error::config("Index definition"))?;
                let mut metadata = document[name]["mappings"]["_meta"]
                    .as_object()
                    .cloned()
                    .unwrap_or_default();
                metadata.insert(
                    "icd_version".into(),
                    json!(parse_command_types::ICD_VERSION),
                );
                self.request(reqwest::Method::PUT, &format!("/{name}/_mapping"), json!({"_meta":metadata,"properties":{"casualty":definition["mappings"]["properties"]["casualty"]}}))?;
            }
            if name == MESSAGES {
                let expected: Value =
                    serde_json::from_str(body).map_err(|_| Error::config("Index definition"))?;
                if let Some(update) = recurrence_mapping_update(
                    &document[name]["mappings"],
                    &expected["mappings"]["properties"]["recurrences"],
                )? {
                    self.request(reqwest::Method::PUT, &format!("/{name}/_mapping"), update)?;
                }
            }
            if matches!(name, MESSAGES | PASSAGES) {
                let expected: Value =
                    serde_json::from_str(body).map_err(|_| Error::config("Index definition"))?;
                if let Some(update) = movement_mapping_update(
                    &document[name]["mappings"],
                    &expected["mappings"]["properties"]["movements"],
                )? {
                    self.request(reqwest::Method::PUT, &format!("/{name}/_mapping"), update)?;
                }
            }
            let uuid = document[name]["settings"]["index"]["uuid"]
                .as_str()
                .ok_or_else(Error::unavailable)?;
            if name == crate::casualties::INDEX {
                let previous = self.store.get("publication_index", name)?;
                if previous
                    .as_ref()
                    .is_none_or(|d| d.record.payload["uuid"] != uuid)
                {
                    casualty_rebuild = Some(uuid.to_owned());
                }
            } else {
                self.reset_index(name, uuid)?;
            }
        }
        if let Some(uuid) = casualty_rebuild {
            self.rebuild_casualties()?;
            let previous = self
                .store
                .get("publication_index", crate::casualties::INDEX)?;
            self.store.put(
                &Record::new(
                    "publication_index",
                    crate::casualties::INDEX,
                    json!({"uuid":uuid}),
                ),
                previous.as_ref(),
            )?;
        }
        self.request(reqwest::Method::POST,"/_aliases",json!({"actions":[{"add":{"index":MESSAGES,"alias":MESSAGE_ALIAS}},{"add":{"index":PASSAGES,"alias":"parse-command-search-passages"}}]}))?;
        let model=self.request(reqwest::Method::POST,"/_plugins/_ml/models/_search",json!({"size":10,"query":{"bool":{"filter":[{"term":{"model_content_hash_value":MODEL_HASH}},{"exists":{"field":"model_config"}}]}}})).unwrap_or_else(|_|json!({"hits":{"hits":[]}}));
        let hits = model["hits"]["hits"]
            .as_array()
            .ok_or_else(Error::unavailable)?;
        let matching = hits
            .iter()
            .filter(|h| h["_source"]["model_content_hash_value"] == MODEL_HASH)
            .collect::<Vec<_>>();
        let model = match matching.as_slice() {
            [hit] => hit["_id"]
                .as_str()
                .zip(hit["_source"]["model_state"].as_str()),
            _ => None,
        };
        let model_id = model.map(|(id, _)| id);
        if let Some(id) = model_id {
            let failure = json!([{"remove":{"field":"embedding","ignore_missing":true}},{"set":{"field":"embedding_status","value":"failed"}}]);
            self.request(reqwest::Method::PUT,&format!("/_ingest/pipeline/{INGEST}"),json!({"description":"Local CPU inference; failed text remains searchable","processors":[{"fail":{"if":"ctx.text == null || ctx.text.trim().length() == 0","message":"passage_text_required"}},{"remove":{"field":"embedding","ignore_missing":true}},{"set":{"field":"embedding_status","value":"pending"}},{"text_embedding":{"model_id":id,"field_map":{"text":"embedding"},"batch_size":1,"skip_existing":true,"on_failure":failure}},{"script":{"if":"ctx.embedding_status != 'failed'","source":"if (ctx.embedding == null || ctx.embedding.size() != 384) { throw new IllegalArgumentException('embedding_dimension'); } ctx.embedding_status = 'ready';","on_failure":failure}}]}))?;
        }
        for (id, body) in templates(model_id) {
            self.request(
                reqwest::Method::PUT,
                &format!("/_scripts/{id}"),
                json!({"script":{"lang":"mustache","source":body}}),
            )?;
        }
        self.request(reqwest::Method::PUT,"/_search/pipeline/parse-command-hybrid-rrf-v1",json!({"phase_results_processors":[{"score-ranker-processor":{"combination":{"technique":"rrf","rank_constant":60}}}]}))?;
        let ready = model.is_some_and(|(id, state)| {
            reconcile_model(
                state,
                || self.embedding_ready(),
                || {
                    let _ = self.request(
                        reqwest::Method::POST,
                        &format!("/_plugins/_ml/models/{id}/_deploy"),
                        json!({}),
                    );
                },
            )
        });
        self.status.model.store(ready, Ordering::Relaxed);
        Ok(())
    }

    fn embedding_ready(&self) -> bool {
        self.request(
            reqwest::Method::POST,
            &format!("/_ingest/pipeline/{INGEST}/_simulate"),
            json!({"docs":[{"_index":PASSAGES,"_id":"readiness-probe","_source":{"text":"Coordinate the communications plan and reporting requirements."}}]}),
        ).is_ok_and(|value| {
            let source = &value["docs"][0]["doc"]["_source"];
            source["embedding_status"] == "ready" && source["embedding"].as_array().is_some_and(|v|
                v.len() == 384 && v.iter().all(|n| n.as_f64().is_some_and(f64::is_finite)))
        })
    }

    fn reset_index(&self, target: &str, uuid: &str) -> Result<()> {
        let previous = self.store.get("publication_index", target)?;
        if previous
            .as_ref()
            .is_some_and(|d| d.record.payload["uuid"] == uuid)
        {
            return Ok(());
        }
        let mut pages = StatePages::new(32, PageOrder::Key);
        loop {
            let query = pages.query(json!({"bool":{"filter":[
                {"term":{"kind":"publication"}},{"term":{"owner":target}}
            ]}}));
            let result = self.store.search(query)?;
            let (_, more) = pages.advance(&result)?;
            let docs = parse_command_state::hits(&result)?;
            for doc in &docs {
                let mut row = doc.record.clone();
                row.state = "pending".into();
                row.available = 0;
                row.payload["published_at"] = Value::Null;
                self.store.put(&row, Some(doc))?;
            }
            if !more {
                break;
            }
        }
        self.store.put(
            &Record::new("publication_index", target, json!({"uuid":uuid})),
            previous.as_ref(),
        )?;
        Ok(())
    }
    fn enqueue(&self, kind: Kind, id: &str, target: &str, value: &Value) -> Result<()> {
        let key = format!("{}:{id}", category(kind));
        let digest = hash(value.to_string().as_bytes());
        self.store.update("publication", &key, |old| {
            if let Some(old) = old {
                let same = if kind == Kind::Audit {
                    same_audit(&old.payload["document"], value)?
                } else {
                    old.payload["checksum"] == digest
                };
                match kind.replay(same) {
                    Replay::Keep => return Ok(old.clone()),
                    Replay::Conflict => {
                        return Err(parse_command_state::Error("immutable_audit_conflict"));
                    }
                    Replay::Replace => {}
                }
            }
            let message = if kind == Kind::Message {
                &value["id"]
            } else {
                &value["message_id"]
            };
            let mut row = old
                .cloned()
                .unwrap_or_else(|| Record::new("publication", &key, json!({"events":[]})));
            row.owner = target.into();
            row.category = category(kind).into();
            row.state = "pending".into();
            row.available = 0;
            row.source = format!(
                "{}@{}",
                message.as_str().unwrap_or(""),
                value["revision"].as_str().unwrap_or("")
            );
            row.order = kind.priority();
            for (key, value) in [
                ("id", json!(id)),
                ("document", value.clone()),
                ("checksum", json!(digest)),
                ("attempts", json!(0)),
                ("published_at", Value::Null),
                ("in_flight", json!(false)),
            ] {
                row.payload[key] = value;
            }
            row.bytes = row.payload.to_string().len() as u64;
            Ok(row)
        })?;
        Ok(())
    }
    fn flush_events(&self, kind: &str, row: &Record) -> Result<()> {
        let event_kind = if kind == "receipt" {
            "custody_event"
        } else {
            "publication_event"
        };
        let events = row.payload["events"]
            .as_array()
            .ok_or_else(Error::unavailable)?;
        for (i, event) in events.iter().enumerate() {
            let key = format!("{}:{i}", row.key);
            let old = self.store.get(event_kind, &key)?;
            let mut value = old
                .as_ref()
                .map(|d| d.record.clone())
                .unwrap_or_else(|| Record::new(event_kind, &key, event.clone()));
            if old.is_none() {
                value.order = self.store.next(event_kind)?;
            }
            value.source = row.source.clone();
            value.owner = row.key.clone();
            value.category = row.category.clone();
            value.state = event["state"].as_str().unwrap_or("").into();
            if old.as_ref().is_none_or(|d| d.record.source != value.source) {
                self.store.put(&value, old.as_ref())?;
            }
        }
        Ok(())
    }
    fn flush_receipts(&self) -> Result<()> {
        let rows = self.store.list(
            "receipt",
            vec![json!({"terms":{"flags":["events_pending","audit_pending"]}})],
            4,
        )?;
        for doc in rows {
            self.flush_events("receipt", &doc.record)?;
            for audit in doc.record.payload["audit"]
                .as_array()
                .ok_or_else(Error::unavailable)?
            {
                self.enqueue(
                    Kind::Audit,
                    audit["id"].as_str().ok_or_else(Error::unavailable)?,
                    AUDIT,
                    audit,
                )?;
            }
            let mut row = doc.record.clone();
            row.flags
                .retain(|f| !matches!(f.as_str(), "audit_pending" | "events_pending"));
            row.payload["audit_state"] = json!("queued");
            // A concurrent intake append keeps its flags and will be replayed.
            match self.store.put(&row, Some(&doc)) {
                Ok(_) | Err(parse_command_state::Error("state_conflict")) => {}
                Err(e) => return Err(e.into()),
            }
        }
        for doc in self.store.list(
            "publication",
            vec![json!({"term":{"flags":"events_pending"}})],
            16,
        )? {
            self.flush_events("publication", &doc.record)?;
            let mut row = doc.record.clone();
            row.flags.retain(|f| f != "events_pending");
            self.store.put(&row, Some(&doc))?;
        }
        Ok(())
    }
    fn expand(&self) -> Result<()> {
        self.store.refresh()?;
        self.flush_receipts()?;
        for doc in self
            .store
            .list("projection", vec![json!({"term":{"state":"pending"}})], 1)?
        {
            let core = &doc.record.payload["core"];
            let id = core["id"].as_str().ok_or_else(Error::unavailable)?;
            let revision = core["revision"].as_str().ok_or_else(Error::unavailable)?;
            let mut raw = None;
            let mut records = std::collections::BTreeMap::new();
            let audits = doc.record.payload["audits"]
                .as_array()
                .ok_or_else(Error::unavailable)?;
            if audits.len() > 8192 {
                return Err(Error::config("Audit selection bound"));
            }
            for audit in audits {
                if audit["kind"] == "source_preserved" {
                    raw = audit["payload"]["source"]["raw_text"]
                        .as_str()
                        .map(str::to_owned);
                }
                let source_set = audit["payload"]["set_id"].as_str();
                let shared_passage = matches!(source_set, Some("GENTEXT" | "NARR" | "AMPN"));
                let casualty_passage = core["type"] == "CASREP"
                    && matches!(
                        source_set,
                        Some(
                            "CASLTY"
                                | "ESTIMATE"
                                | "ASSIST"
                                | "TECHDATA"
                                | "PARTS"
                                | "REQNDATA"
                                | "RCPTDATA"
                                | "CORRSTAT"
                        )
                    );
                let movement_passage = core["type"] == "MOVEREP"
                    && matches!(
                        source_set,
                        Some(
                            "REF"
                                | "MARACT"
                                | "TASKORG"
                                | "SAIL"
                                | "CANX"
                                | "FYPOS"
                                | "ROUTE"
                                | "AREA"
                        )
                    );
                if matches!(
                    audit["kind"].as_str(),
                    Some("record_interpreted" | "fact_interpreted")
                ) && (shared_passage || casualty_passage || movement_passage)
                {
                    records.insert(
                        audit["payload"]["record_sequence"]
                            .as_u64()
                            .ok_or_else(Error::unavailable)?,
                        audit["payload"].clone(),
                    );
                }
            }
            let raw = raw.ok_or_else(|| Error::config("Preserved source is missing"))?;
            if raw.len() > 524288 || format!("sha256:{}", hash(raw.as_bytes())) != id {
                return Err(Error::config("Preserved source identity mismatch"));
            }
            let mut derived = Vec::new();
            let mut ordinal = 0usize;
            for record in records.values() {
                let left = record["span"]["start_byte"]
                    .as_u64()
                    .ok_or_else(Error::unavailable)? as usize;
                let right = record["span"]["end_byte"]
                    .as_u64()
                    .ok_or_else(Error::unavailable)? as usize;
                let text = raw
                    .get(left..right)
                    .ok_or_else(|| Error::config("Source byte span"))?;
                for (start, end, text) in chunks(text, &self.tokenizer)? {
                    ordinal += 1;
                    if ordinal > 2048 {
                        return Err(Error::config("Passage bound"));
                    }
                    let pid = format!(
                        "sha256:{}",
                        hash(
                            format!(
                                "{id}\0{revision}\0{CHUNKER}\0{}\0{}",
                                left + start,
                                left + end
                            )
                            .as_bytes()
                        )
                    );
                    let mut passage = json!({"id":pid,"message_id":id,"revision":revision,"ordinal":ordinal,"text":text,"embedding_status":"pending","mentioned_units":[]});
                    if let Some(movements) = core["movements"].as_array() {
                        passage["movements"] = json!(
                            movements
                                .iter()
                                .map(|movement| {
                                    let fields = [
                                        "id",
                                        "kind",
                                        "action",
                                        "activity",
                                        "unit_names",
                                        "location",
                                        "effective_at",
                                        "sail_arrival_at",
                                        "sail_location",
                                        "sail_departure_at",
                                    ];
                                    Value::Object(
                                        fields
                                            .into_iter()
                                            .filter_map(|field| {
                                                movement
                                                    .get(field)
                                                    .map(|value| (field.to_owned(), value.clone()))
                                            })
                                            .collect(),
                                    )
                                })
                                .collect::<Vec<_>>()
                        );
                    }
                    if let Some(casualty) = core.get("casualty") {
                        let metadata: serde_json::Map<String, Value> = [
                            "serial",
                            "reporting_uic",
                            "eic",
                            "category",
                            "report_type",
                            "identifiers",
                        ]
                        .into_iter()
                        .filter_map(|key| casualty.get(key).map(|v| (key.to_owned(), v.clone())))
                        .collect();
                        passage["casualty"] = json!(metadata);
                    }
                    for key in [
                        "type",
                        "originator",
                        "issued_at",
                        "expires_at",
                        "security",
                        "command_ids",
                        "subject",
                    ] {
                        passage[key] = core[key].clone();
                    }
                    let aid = hash(format!("passage_prepared\0{pid}").as_bytes());
                    let mut audit = json!({"id":aid,"message_id":id,"revision":revision,"kind":"passage_prepared","recorded_at":now(),"security":core["security"],"payload":{"passage_id":pid,"chunker":CHUNKER,"set_id":record["set_id"],"model_sha256":MODEL_HASH,"span":{"start_byte":left+start,"end_byte":left+end,"representation":"decoded_utf8_body"}}});
                    if !core["issued_at"].is_null() {
                        audit["issued_at"] = core["issued_at"].clone();
                    }
                    derived.push((passage, audit));
                }
            }

            self.enqueue(Kind::Message, &format!("{id}:{revision}"), MESSAGES, core)?;
            for (passage, audit) in derived {
                let pid = passage["id"].as_str().ok_or_else(Error::unavailable)?;
                self.enqueue(Kind::Passage, pid, PASSAGES, &passage)?;
                self.enqueue(Kind::Enrichment, pid, PASSAGES, &passage)?;
                self.enqueue(
                    Kind::Audit,
                    audit["id"].as_str().ok_or_else(Error::unavailable)?,
                    AUDIT,
                    &audit,
                )?;
            }
            for audit in audits {
                self.enqueue(
                    Kind::Audit,
                    audit["id"].as_str().ok_or_else(Error::unavailable)?,
                    AUDIT,
                    audit,
                )?;
            }
            let mut row = doc.record.clone();
            row.state = "queued".into();
            // If intake selected a newer subject while expanding, the newer
            // projection remains pending and replaces these jobs on the next cycle.
            match self.store.put(&row, Some(&doc)) {
                Ok(_) | Err(parse_command_state::Error("state_conflict")) => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(())
    }
    fn record_delivery(&self, doc: &Document, outcome: Outcome) -> Result<Document> {
        let code = outcome_code(outcome);
        let kind = delivery(&doc.record)?.kind;
        let mut row = doc.record.clone();
        row.payload["in_flight"] = json!(false);
        let attempt = row.payload["attempts"].clone();
        let events = row.payload["events"]
            .as_array_mut()
            .ok_or_else(Error::unavailable)?;
        let last_failed = events
            .last()
            .is_some_and(|e| e["state"] != "publication_succeeded");
        let at = now();
        let completion = publication::complete(kind, outcome, events.len(), last_failed)
            .map_err(|_| Error::config("Publication history bound"))?;
        if completion.record_event {
            events.push(json!({"state":code,"code":code,"at":at,"attempt":attempt}));
            if !row.flags.iter().any(|f| f == "events_pending") {
                row.flags.push("events_pending".into());
            }
        }
        if completion.published {
            row.state = "published".into();
            row.payload["published_at"] = json!(at);
            row.payload["last_error"] = Value::Null;
        } else {
            row.payload["last_error"] = json!(code);
        }
        if completion.commit_message {
            self.store.update("availability_log", "committed", |old| {
                crate::briefing::append(old, &row.payload["document"], &at)
            })?;
        }
        let saved = self.store.put(&row, Some(doc))?;
        if completion.commit_message {
            self.store.update("projection", &row.source, |old| {
                let mut record = old
                    .cloned()
                    .ok_or(parse_command_state::Error("state_record"))?;
                if record.payload["core"] == row.payload["document"] {
                    record.state = "published".into();
                }
                Ok(record)
            })?;
        }
        Ok(saved)
    }
    fn deliver(&self) -> Result<usize> {
        let rows = self.store.list(
            "publication",
            vec![
                json!({"term":{"state":"pending"}}),
                json!({"range":{"available":{"lte":epoch()}}}),
            ],
            16,
        )?;
        let mut payload = String::new();
        let mut selected = Vec::new();
        for candidate in rows {
            // Search is near-real-time. Never deliver a stale source or an already
            // published job from an earlier refresh.
            let Some(mut doc) = self.store.get("publication", &candidate.record.key)? else {
                continue;
            };
            let job = delivery(&doc.record)?;
            let kind = job.kind;
            let target = &doc.record.owner;
            let id = doc.record.payload["id"]
                .as_str()
                .ok_or_else(Error::unavailable)?;
            let passage_published = kind == Kind::Enrichment
                && self
                    .store
                    .get("publication", &format!("passage:{id}"))?
                    .is_some_and(|d| d.record.state == "published");
            let now = epoch();
            let mut claim = job.claim(now, passage_published);
            if claim == Claim::Wait {
                continue;
            }
            let action = bulk_action(kind);
            let pipeline = if kind == Kind::Enrichment {
                INGEST
            } else {
                "_none"
            };
            let line = format!(
                "{}\n{}\n",
                json!({action:{"_index":target,"_id":id,"pipeline":pipeline}}),
                doc.record.payload["document"]
            );
            if payload.len() + line.len() > 2_097_152 {
                if selected.is_empty() {
                    return Err(Error::config("Publication document exceeds bound"));
                }
                break;
            }
            if claim == Claim::Recover {
                // Claim exactly the version returned by the conditional recovery
                // write. A concurrent replacement invalidates the next write.
                doc = self.record_delivery(&doc, Outcome::MissingConfirmation)?;
                claim = delivery(&doc.record)?.claim(now, passage_published);
            }
            let Claim::Send { attempt, retry_at } = claim else {
                return Err(Error::unavailable());
            };
            let mut row = doc.record.clone();
            row.payload["attempts"] = json!(attempt);
            row.payload["in_flight"] = json!(true);
            row.available = retry_at;
            let claimed = self.store.put(&row, Some(&doc))?;
            selected.push(claimed);
            payload.push_str(&line);
        }
        if selected.is_empty() {
            return Ok(0);
        }
        let bulk = (|| -> Result<Value> {
            let response = self
                .client
                .post(format!("{}/_bulk?refresh=wait_for", self.config.search))
                .header("Content-Type", "application/x-ndjson")
                .body(payload)
                .send()
                .map_err(|_| Error::unavailable())?;
            if !response.status().is_success() {
                return Err(Error::unavailable());
            }
            let mut bytes = Vec::new();
            response
                .take(MAX_RESPONSE as u64 + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() > MAX_RESPONSE {
                return Err(Error::unavailable());
            }
            serde_json::from_slice(&bytes).map_err(|_| Error::unavailable())
        })();
        let result = match bulk {
            Ok(value) => value,
            Err(error) => {
                for doc in &selected {
                    let _ = self.record_delivery(doc, Outcome::Unavailable);
                }
                return Err(error);
            }
        };
        let items = result["items"]
            .as_array()
            .filter(|v| v.len() == selected.len())
            .ok_or_else(Error::unavailable)?;
        for (doc, item) in selected.iter().zip(items) {
            let row = &doc.record;
            let kind = delivery(row)?.kind;
            let target = &row.owner;
            let id = row.payload["id"].as_str().ok_or_else(Error::unavailable)?;
            let write = match item[bulk_action(kind)]["status"].as_u64() {
                Some(200 | 201) => Write::Accepted,
                Some(409) => Write::Exists,
                _ => Write::Failed,
            };
            let success = match kind.confirmation(write) {
                Confirmation::Published => true,
                Confirmation::Failed => false,
                Confirmation::CompareAudit => {
                    let old = self.request(
                        reqwest::Method::GET,
                        &format!("/{target}/_doc/{id}"),
                        json!({}),
                    )?;
                    same_audit(&old["_source"], &row.payload["document"])?
                }
                Confirmation::CheckEmbedding => {
                    let value = self.request(
                        reqwest::Method::GET,
                        &format!("/{target}/_doc/{id}?_source_includes=embedding_status"),
                        json!({}),
                    )?;
                    self.status.confirm_embedding(&value)
                }
                Confirmation::UpdateProjection => {
                    let core = &row.payload["document"];
                    core["type"] != "CASREP" || self.refresh_casualties(core).is_ok()
                }
            };
            self.record_delivery(
                doc,
                if success {
                    Outcome::Published
                } else {
                    Outcome::Failed
                },
            )?;
        }
        Ok(selected.len())
    }

    fn rebuild_casualties(&self) -> Result<()> {
        let mut after = None;
        loop {
            let mut query = json!({"size":0,"query":{"term":{"type":"CASREP"}},"aggs":{"families":{"composite":{"size":32,"sources":[{"uic":{"terms":{"field":"casualty.reporting_uic"}}},{"serial":{"terms":{"field":"casualty.serial"}}}]}}}});
            if let Some(value) = after {
                query["aggs"]["families"]["composite"]["after"] = value;
            }
            let response = self.request(
                reqwest::Method::POST,
                &format!("/{MESSAGES}/_search"),
                query,
            )?;
            if response["timed_out"] == true
                || response["_shards"]["failed"].as_u64().unwrap_or(1) > 0
            {
                return Err(Error::unavailable());
            }
            let buckets = response["aggregations"]["families"]["buckets"]
                .as_array()
                .ok_or_else(Error::unavailable)?;
            for bucket in buckets {
                self.refresh_casualties(&json!({"casualty":{"reporting_uic":bucket["key"]["uic"],"serial":bucket["key"]["serial"]}}))?;
            }
            if buckets.len() < 32 {
                break;
            }
            after = response["aggregations"]["families"]
                .get("after_key")
                .cloned();
            if after.is_none() {
                return Err(Error::unavailable());
            }
        }
        Ok(())
    }
    fn refresh_casualties(&self, core: &Value) -> Result<()> {
        let response=self.request(reqwest::Method::POST,&format!("/{MESSAGES}/_search"),json!({"size":crate::casualties::MAX_HISTORY+1,"track_total_hits":true,"_source":["id","revision","type","issued_at","security","command_ids","casualty.report_type","casualty.serial","casualty.reporting_uic","casualty.initial_report_label","casualty.update_sequence","casualty.equipment","casualty.eic","casualty.category","casualty.cause","casualty.repair_estimate_date"],"query":{"bool":{"filter":[{"term":{"type":"CASREP"}},{"term":{"casualty.reporting_uic":core["casualty"]["reporting_uic"]}},{"term":{"casualty.serial":core["casualty"]["serial"]}}]}},"sort":["id","revision"]}))?;
        if response["timed_out"] == true || response["_shards"]["failed"].as_u64().unwrap_or(1) > 0
        {
            return Err(Error::unavailable());
        }
        let hits = response["hits"]["hits"]
            .as_array()
            .ok_or_else(Error::unavailable)?;
        let reports = hits
            .iter()
            .take(crate::casualties::MAX_HISTORY)
            .map(|h| h["_source"].clone())
            .collect::<Vec<_>>();
        for view in
            crate::casualties::project(&reports, hits.len() > crate::casualties::MAX_HISTORY)
        {
            let id = view["id"].as_str().ok_or_else(Error::unavailable)?;
            self.request(
                reqwest::Method::PUT,
                &format!("/{}/_doc/{id}?refresh=wait_for", crate::casualties::INDEX),
                view.clone(),
            )?;
        }
        Ok(())
    }
    pub fn run(mut self, cancelled: Arc<AtomicBool>) {
        let mut cycles = 0u64;
        while !cancelled.load(Ordering::Relaxed) {
            let result = (|| {
                if cycles.is_multiple_of(30) {
                    self.bootstrap()?;
                }
                self.expand()?;
                self.deliver()
            })();
            match result {
                Ok(_) => self.status.ready.store(true, Ordering::Relaxed),
                Err(_) => {
                    self.status.ready.store(false, Ordering::Relaxed);
                    self.status
                        .publication_failures
                        .fetch_add(1, Ordering::Relaxed);
                    eprintln!(
                        "{}",
                        json!({"event":"publication_error","outcome":"retry_pending"})
                    );
                    cycles = u64::MAX;
                }
            }
            cycles = cycles.wrapping_add(1);
            for _ in 0..5 {
                if cancelled.load(Ordering::Relaxed) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }
}
pub fn chunks(
    text: &str,
    tokenizer: &tokenizers::Tokenizer,
) -> Result<Vec<(usize, usize, String)>> {
    let encoding = tokenizer
        .encode(text, false)
        .map_err(|_| Error::config("Passage tokenization failed"))?;
    let offsets = encoding.get_offsets();
    let mut output = Vec::new();
    let mut cursor = 0;
    while cursor < offsets.len() {
        let mut last = (cursor + 240).min(offsets.len());
        let start = offsets[cursor].0;
        let mut end = offsets[last - 1].1;
        while last > cursor + 1
            && (end - start > 8192
                || tokenizer
                    .encode(&text[start..end], true)
                    .map_err(|_| Error::unavailable())?
                    .len()
                    > 256)
        {
            last -= 1;
            end = offsets[last - 1].1;
        }
        if end - start > 8192 {
            let mut pos = start;
            while pos < end {
                let mut stop = (pos + 1024).min(end);
                while !text.is_char_boundary(stop) {
                    stop -= 1;
                }
                while tokenizer
                    .encode(&text[pos..stop], true)
                    .map_err(|_| Error::unavailable())?
                    .len()
                    > 256
                {
                    stop = pos + (stop - pos) / 2;
                    while !text.is_char_boundary(stop) {
                        stop -= 1;
                    }
                    if stop <= pos {
                        return Err(Error::config("Passage splitting failed"));
                    }
                }
                output.push((pos, stop, text[pos..stop].into()));
                pos = stop;
            }
        } else {
            if tokenizer
                .encode(&text[start..end], true)
                .map_err(|_| Error::unavailable())?
                .len()
                > 256
            {
                return Err(Error::config("Passage token limit"));
            }
            output.push((start, end, text[start..end].into()));
        }
        if output.len() > 2048 {
            return Err(Error::config("Passage limit"));
        }
        if last == offsets.len() {
            break;
        }
        cursor = (cursor + 1).max(last.saturating_sub(24));
    }
    Ok(output)
}
fn recurrence_mapping_update(mapping: &Value, expected: &Value) -> Result<Option<Value>> {
    let current = &mapping["properties"]["recurrences"];
    if !current.is_null() && current != expected {
        return Err(Error::config(
            "Existing recurrence mapping is incompatible; operator migration required",
        ));
    }
    let version = mapping["_meta"]["icd_version"].as_str();
    if !matches!(version, Some("1.1.0" | "1.2.0" | "1.3.0" | "1.4.0")) {
        return Err(Error::config(
            "Verify canonical message schema before recurrence mapping upgrade",
        ));
    }
    if !current.is_null() && version == Some(parse_command_types::ICD_VERSION) {
        return Ok(None);
    }
    // Add only this field; preserve all other properties and metadata keys.
    let mut metadata = mapping["_meta"].as_object().cloned().unwrap_or_default();
    metadata.insert(
        "icd_version".into(),
        json!(parse_command_types::ICD_VERSION),
    );
    Ok(Some(
        json!({"properties":{"recurrences":expected},"_meta":metadata}),
    ))
}
fn movement_mapping_update(mapping: &Value, expected: &Value) -> Result<Option<Value>> {
    let current = &mapping["properties"]["movements"];
    if !current.is_null() && current != expected {
        return Err(Error::config(
            "Existing MOVEREP mapping is incompatible; operator migration required",
        ));
    }
    let version = mapping["_meta"]["icd_version"].as_str();
    if !matches!(version, Some("1.1.0" | "1.2.0" | "1.3.0" | "1.4.0")) {
        return Err(Error::config(
            "Verify canonical message schema before MOVEREP mapping upgrade",
        ));
    }
    if !current.is_null() && version == Some(parse_command_types::ICD_VERSION) {
        return Ok(None);
    }
    let mut metadata = mapping["_meta"].as_object().cloned().unwrap_or_default();
    metadata.insert(
        "icd_version".into(),
        json!(parse_command_types::ICD_VERSION),
    );
    Ok(Some(
        json!({"properties":{"movements":expected},"_meta":metadata}),
    ))
}
fn templates(model: Option<&str>) -> Vec<(String, String)> {
    let filters = json!({"bool":{"filter":"__FILTERS__"}});
    let lexical = json!({"bool":{"should":[{"multi_match":{"query":"__QUERY__","fields":["text","subject"],"operator":"or"}},{"match":{"casualty.identifiers":{"query":"__QUERY__","boost":8}}}],"minimum_should_match":1}});
    let neural = json!({"neural":{"embedding":{"query_text":"__QUERY__","model_id":model.unwrap_or(""),"k":100,"filter":{"bool":{"filter":[filters,{"term":{"embedding_status":"ready"}}]}}}}});
    let mut templates = Vec::new();
    for (mode, query) in [
        (
            "keyword",
            json!({"bool":{"must":[lexical],"filter":"__FILTERS__"}}),
        ),
        ("semantic", neural.clone()),
        (
            "hybrid",
            json!({"hybrid":{"pagination_depth":100,"queries":[{"bool":{"must":[lexical],"filter":"__FILTERS__"}},neural]}}),
        ),
    ] {
        if mode != "keyword" && model.is_none() {
            continue;
        }
        templates.push((format!("parse-command-passages-{mode}-v2"),json!({"size":100,"timeout":"5s","track_total_hits":false,"_source":["id","message_id","revision","text","embedding_status"],"query":query}).to_string()));
    }
    templates.push(("parse-command-message-detail-v1".into(),json!({"size":2,"timeout":"5s","query":{"bool":{"filter":[{"term":{"id":"__ID__"}},{"term":{"revision":"__REV__"}}]}}}).to_string()));
    templates.push(("parse-command-messages-list-v1".into(),json!({"size":21,"_source":["id","revision","type","originator","subject","issued_at","command_ids","security","status","review_flags","casualty.serial","casualty.reporting_uic","casualty.category","casualty.report_type","casualty.eic","casualty.identifiers"],"timeout":"5s","track_total_hits":false,"query":filters,"sort":[{"issued_at":{"order":"desc","missing":"_last"}},"id","revision"],"search_after":"__AFTER__","pit":{"id":"__PIT__","keep_alive":"60s"}}).to_string()));
    templates.push(("parse-command-messages-list-v2".into(),json!({"size":21,"_source":["id","revision","type","originator","subject","issued_at","command_ids","security","status","review_flags","casualty.serial","casualty.reporting_uic","casualty.category","casualty.report_type","casualty.eic","casualty.identifiers"],"timeout":"5s","track_total_hits":10000,"query":filters,"sort":"__SORT__","search_after":"__AFTER__","pit":{"id":"__PIT__","keep_alive":"120s"}}).to_string()));
    templates.push(("parse-command-message-options-v1".into(),json!({"size":0,"timeout":"5s","track_total_hits":false,"query":filters,"aggs":{"types":{"terms":{"field":"type","size":32,"order":{"_key":"asc"}}},"originators":{"terms":{"field":"originator","size":256,"order":{"_key":"asc"}}}}}).to_string()));
    // Recurrences include unsupported/unanchored rules for review in every view;
    // their occurrences are bounded in Rust, never by issue/receipt time.
    templates.push((TIMELINE_TEMPLATE.into(),json!({"size":101,"timeout":"5s","track_total_hits":false,"query":{"bool":{"filter":"__FILTERS__","should":[{"nested":{"path":"activities","query":{"bool":{"should":[{"range":{"activities.start_at":{"lt":"__TO__"}}},{"bool":{"must_not":{"exists":{"field":"activities.start_at"}}}}],"minimum_should_match":1}}}},{"nested":{"path":"recurrences","query":{"match_all":{}}}},{"nested":{"path":"movements","query":{"bool":{"should":[{"range":{"movements.effective_at":{"gte":"__FROM__","lt":"__TO__"}}},{"range":{"movements.sail_arrival_at":{"gte":"__FROM__","lt":"__TO__"}}},{"range":{"movements.sail_departure_at":{"gte":"__FROM__","lt":"__TO__"}}},{"bool":{"must_not":{"exists":{"field":"movements.effective_at"}}}}],"minimum_should_match":1}}}}],"minimum_should_match":1}},"sort":["id","revision"]}).to_string()));
    templates.push(("parse-command-evidence-list-v1".into(),json!({"size":65,"timeout":"5s","query":{"bool":{"filter":"__FILTERS__"}},"sort":["id"],"search_after":"__AFTER__"}).to_string()));
    templates.push(("parse-command-source-status-v1".into(),json!({"size":0,"track_total_hits":true,"aggs":{"embedding_states":{"terms":{"field":"embedding_status","size":3}}}}).to_string()));
    templates
        .into_iter()
        .map(|(id, s)| {
            (
                id,
                s.replace(
                    "\"search_after\":\"__AFTER__\",",
                    "{{#has_after}}\"search_after\":{{#toJson}}after{{/toJson}},{{/has_after}}",
                )
                .replace("\"__FILTERS__\"", "{{#toJson}}filters{{/toJson}}")
                .replace("\"__SORT__\"", "{{#toJson}}sort{{/toJson}}")
                .replace("\"__QUERY__\"", "\"{{query}}\"")
                .replace("\"__ID__\"", "\"{{message_id}}\"")
                .replace("\"__REV__\"", "\"{{revision}}\"")
                .replace("\"__AFTER__\"", "{{#toJson}}after{{/toJson}}")
                .replace("\"__PIT__\"", "\"{{pit_id}}\"")
                .replace("\"__FROM__\"", "\"{{from}}\"")
                .replace("\"__TO__\"", "\"{{to}}\""),
            )
        })
        .collect()
}
pub async fn journal_counts(store: &parse_command_state::Store) -> Result<Value> {
    let response=store.search(json!({"size":0,"query":{"term":{"kind":"publication"}},"aggs":{"states":{"multi_terms":{"terms":[{"field":"category"},{"field":"state"}],"size":32}}}})).await?;
    Ok(json!(response["aggregations"]["states"]["buckets"]))
}

fn order_backfill(row: &mut Record) -> Result<()> {
    let entries = row.payload["entries"]
        .as_array_mut()
        .ok_or_else(Error::unavailable)?;
    entries.sort_by(|a, b| {
        a["availableAt"]
            .as_str()
            .cmp(&b["availableAt"].as_str())
            .then(a["messageKey"].as_str().cmp(&b["messageKey"].as_str()))
    });
    for (index, entry) in entries.iter_mut().enumerate() {
        entry["sequence"] = json!(index + 1);
    }
    let count = entries.len();
    row.payload["next"] = json!(count);
    Ok(())
}
#[cfg(test)]
mod backfill_tests {
    use super::*;
    #[test]
    fn upgrade_backfill_orders_publication_times_before_assigning_sequences() {
        let mut row = Record::new(
            "availability_log",
            "committed",
            json!({"entries":[{"messageKey":"body@new","availableAt":"2026-11-05T12:00:00.000Z","sequence":1},{"messageKey":"body@old","availableAt":"2026-11-05T11:00:00.000Z","sequence":2}],"next":2}),
        );
        order_backfill(&mut row).unwrap();
        assert_eq!(row.payload["entries"][0]["messageKey"], "body@old");
        assert_eq!(row.payload["entries"][0]["sequence"], 1);
        assert_eq!(row.payload["entries"][1]["messageKey"], "body@new");
        assert_eq!(row.payload["entries"][1]["sequence"], 2);
    }
}

#[cfg(test)]
mod recurrence_tests {
    use super::*;
    #[test]
    fn mapping_upgrade_is_additive_and_rejects_unknown_or_conflicting_schemas() {
        let schema: Value = serde_json::from_str(include_str!(
            "../../../../docs/opensearch/messages.ui-index.json"
        ))
        .unwrap();
        let field = &schema["mappings"]["properties"]["recurrences"];
        let original = json!({"_meta":{"icd_version":"1.1.0","operator_note":"preserve"},"properties":{"subject":{"type":"text"}}});
        let update = recurrence_mapping_update(&original, field)
            .unwrap()
            .unwrap();
        assert_eq!(update["_meta"]["operator_note"], "preserve");
        assert_eq!(update["properties"].as_object().unwrap().len(), 1);
        assert!(original["properties"].get("recurrences").is_none());
        assert!(
            recurrence_mapping_update(&schema["mappings"], field)
                .unwrap()
                .is_none()
        );
        assert!(
            recurrence_mapping_update(&json!({"_meta":{"icd_version":"9.0.0"}}), field).is_err()
        );
        assert!(recurrence_mapping_update(&json!({"_meta":{"icd_version":"1.1.0"},"properties":{"recurrences":{"type":"text"}}}),field).is_err());
    }
    #[test]
    fn timeline_keeps_recurrence_only_and_unanchored_candidates_with_the_same_filters_and_bound() {
        assert_eq!(TIMELINE_TEMPLATE, "parse-command-timeline-v2");
        let published = templates(None);
        assert!(
            published
                .iter()
                .all(|(name, _)| name != "parse-command-timeline-v1")
        );
        let (_, template) = published
            .into_iter()
            .find(|(name, _)| name == TIMELINE_TEMPLATE)
            .unwrap();
        let value: Value = serde_json::from_str(
            &template
                .replace("{{#toJson}}filters{{/toJson}}", "[]")
                .replace("{{to}}", "2026-11-06T00:00:00Z"),
        )
        .unwrap();
        assert_eq!(value["size"], 101);
        assert_eq!(value["query"]["bool"]["filter"], json!([]));
        assert_eq!(value["query"]["bool"]["minimum_should_match"], 1);
        assert!(
            value["query"]["bool"]["should"]
                .as_array()
                .unwrap()
                .iter()
                .any(|q| q["nested"]["path"] == "recurrences"
                    && q["nested"]["query"]["match_all"] == json!({}))
        );
    }
}

#[cfg(test)]
mod model_tests {
    use super::reconcile_model;

    #[test]
    fn individual_passages_cannot_override_inference_readiness() {
        use super::{Ordering, Status, json};
        let status = Status::default();
        for available in [false, true] {
            status.model.store(available, Ordering::Relaxed);
            for (result, accepted) in [("failed", false), ("pending", false), ("ready", true)] {
                assert_eq!(
                    status.confirm_embedding(&json!({"_source":{"embedding_status":result}})),
                    accepted
                );
                assert_eq!(status.model.load(Ordering::Relaxed), available);
            }
        }
        assert_eq!(status.embedding_failures.load(Ordering::Relaxed), 4);
    }

    #[test]
    fn pending_models_never_start_another_deployment() {
        for state in ["DEPLOYING", "REGISTERING", "UNDEPLOYING", "unknown"] {
            assert!(!reconcile_model(
                state,
                || panic!("unexpected probe"),
                || panic!("unexpected deployment")
            ));
        }
    }

    #[test]
    fn deployment_is_requested_once_and_only_verified_inference_is_ready() {
        for state in ["REGISTERED", "UNDEPLOYED", "DEPLOY_FAILED"] {
            let mut requests = 0;
            assert!(!reconcile_model(
                state,
                || panic!("probe before deployment"),
                || requests += 1
            ));
            assert_eq!(requests, 1);
        }
        for state in ["DEPLOYED", "PARTIALLY_DEPLOYED"] {
            let mut requests = 0;
            assert!(reconcile_model(state, || true, || requests += 1));
            assert_eq!(requests, 0);
            assert!(!reconcile_model(state, || false, || requests += 1));
            assert_eq!(requests, 1);
        }
    }
}

#[cfg(test)]
mod outbox_tests {
    use super::*;

    #[test]
    fn prepared_audits_ignore_only_the_generated_timestamp() {
        let audit = json!({"kind":"passage_prepared","recorded_at":"first","payload":{"id":"a"}});
        let mut duplicate = audit.clone();
        duplicate["recorded_at"] = json!("later");
        assert!(same_audit(&audit, &duplicate).unwrap());
        duplicate["payload"]["id"] = json!("b");
        assert!(!same_audit(&audit, &duplicate).unwrap());
        assert!(
            !same_audit(
                &json!({"recorded_at":"first"}),
                &json!({"recorded_at":"later"})
            )
            .unwrap()
        );
        assert!(same_audit(&Value::Null, &audit).is_err());
    }
    #[test]
    fn persisted_job_categories_and_delivery_state_round_trip() {
        let mut row = Record::new("publication", "id", json!({"attempts":4,"in_flight":true}));
        row.available = 101;
        row.state = "pending".into();
        for kind in [Kind::Message, Kind::Audit, Kind::Passage, Kind::Enrichment] {
            row.category = category(kind).into();
            assert_eq!(
                delivery(&row).unwrap(),
                Delivery {
                    kind,
                    pending: true,
                    available_at: 101,
                    attempts: 4,
                    in_flight: true
                }
            );
        }
        row.category = "unknown".into();
        assert!(delivery(&row).is_err());
    }
}

#[cfg(test)]
mod tests;
