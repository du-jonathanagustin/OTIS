use axum::{
    Json, Router,
    http::StatusCode,
    routing::{get, post},
};
use tokio::runtime::Runtime;

use super::*;
use std::path::Path;
use tokenizers::{
    Tokenizer, models::wordlevel::WordLevel, pre_tokenizers::whitespace::WhitespaceSplit,
};

fn tokenizer() -> Tokenizer {
    let model = WordLevel::builder()
        .vocab([("[UNK]".to_owned(), 0)].into_iter().collect())
        .unk_token("[UNK]".into())
        .build()
        .unwrap();
    let mut tokenizer = Tokenizer::new(model);
    tokenizer.with_pre_tokenizer(Some(WhitespaceSplit));
    tokenizer
}

#[test]
fn chunks_preserve_offsets_and_overlap_at_the_token_limit() {
    let tokenizer = tokenizer();
    assert!(chunks("  ", &tokenizer).unwrap().is_empty());
    let text = "a ".repeat(241);
    let parts = chunks(&text, &tokenizer).unwrap();
    assert_eq!(
        parts,
        [
            (0, 479, text[..479].into()),
            (432, 481, text[432..481].into())
        ]
    );
}

#[test]
fn oversized_words_split_only_on_character_boundaries() {
    let text = "界".repeat(2731) + " café";
    let parts = chunks(&text, &tokenizer()).unwrap();
    let (word, suffix) = parts.split_at(9);
    assert_eq!(suffix, [(8194, 8199, "café".into())]);
    let mut cursor = 0;
    for (start, end, part) in word {
        assert_eq!(*start, cursor);
        assert!(!part.is_empty() && part.len() <= 1024);
        assert_eq!(part, &text[*start..*end]);
        cursor = *end;
    }
    assert_eq!(cursor, 8193);
}

#[test]
fn keyword_search_remains_available_without_a_model() {
    let modes = |model| {
        templates(model)
            .into_iter()
            .filter(|(name, _)| name.starts_with("parse-command-passages-"))
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    let lexical = modes(None);
    let all = modes(Some("test-model"));
    let keyword = "parse-command-passages-keyword-v2";
    assert_eq!(lexical.len(), 1);
    assert_eq!(lexical[keyword], all[keyword]);
    assert_eq!(all.len(), 3);
    for mode in ["semantic", "hybrid"] {
        assert!(
            all[&format!("parse-command-passages-{mode}-v2")]
                .contains(r#""model_id":"test-model""#)
        );
    }
}

#[test]
fn mapping_upgrade_preserves_metadata_and_never_replaces_an_incompatible_field() {
    let expected = json!({"type":"nested"});
    let mut mapping = json!({"_meta":{"icd_version":"1.2.0","origin":"test"}});
    let update = movement_mapping_update(&mapping, &expected)
        .unwrap()
        .unwrap();
    assert_eq!(
        update,
        json!({"_meta":{"icd_version":parse_command_types::ICD_VERSION,"origin":"test"},"properties":{"movements":expected}})
    );
    assert!(
        movement_mapping_update(&update, &expected)
            .unwrap()
            .is_none()
    );
    assert!(movement_mapping_update(&update, &json!({"type":"keyword"})).is_err());
    mapping["_meta"]["icd_version"] = json!("unknown");
    assert!(movement_mapping_update(&mapping, &expected).is_err());
}

fn config(path: &Path) -> Config {
    let mut intake = parse_command_intake::config::Config::load(Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../config/demo-compose-intake.json"
    )))
    .unwrap();
    static NEXT: AtomicU64 = AtomicU64::new(0);
    intake.custody_index = format!(
        ".parse-command-test-publication-{}-{}-{}",
        NEXT.fetch_add(1, Ordering::Relaxed),
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    Config {
        intake,
        search: String::new(),
        state_index: ".parse-command-test-unused".into(),
        auth: crate::auth::Config {
            mode: "local_demo".into(),
            public_url: "http://127.0.0.1:8080".into(),
            issuer: String::new(),
            client_id: String::new(),
            client_secret: String::new(),
            ca: None,
            key: None,
            admin_group: "/Parse Command/Admin".into(),
            viewer_group: "/Parse Command/Viewer".into(),
        },
        tokenizer: path.into(),
        tokenizer_hash: hash(&std::fs::read(path).unwrap()),
        listen: "127.0.0.1:0".into(),
        auto_role: None,
        allow_fixtures: false,
        demo_calendar: None,
    }
}

#[test]
fn unapproved_tokenizer_is_rejected_before_connecting() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let settings = config(file.path());
    tokenizer().save(file.path(), false).unwrap();
    let error = Publisher::open(settings, Status::default()).err().unwrap();
    assert_eq!(error.message, "Approved tokenizer checksum mismatch");
    file.as_file().set_len(4_194_305).unwrap();
    let error = Publisher::open(config(file.path()), Status::default())
        .err()
        .unwrap();
    assert_eq!(error.message, "Approved tokenizer checksum mismatch");
}

// Each test owns one isolated journal. Never run bootstrap against the shared cluster.
struct Fixture(Publisher);

impl Fixture {
    fn open() -> Self {
        let file = tempfile::NamedTempFile::new().unwrap();
        tokenizer().save(file.path(), false).unwrap();
        let mut settings = config(file.path());
        settings.search = std::env::var("PARSE_COMMAND_TEST_OPENSEARCH_URL")
            .expect("Set isolated OpenSearch test endpoint");
        let mut publisher = Publisher::open(settings, Status::default()).unwrap();
        // Only the journal talks to OpenSearch. Delivery must opt into a test HTTP server.
        publisher.config.search.clear();
        Self(publisher)
    }

    fn serve(&mut self, router: Router) -> Runtime {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            self.0.config.search = format!("http://{}", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        });
        runtime
    }

    fn get(&self, kind: &str, key: &str) -> Document {
        self.0.store.get(kind, key).unwrap().unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let store = &self.0.store;
        let cleanup = store.run(store.store.request(
            reqwest::Method::DELETE,
            &format!("/{}", store.store.index()),
            None,
        ));
        if !std::thread::panicking() {
            cleanup.unwrap();
        }
    }
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn audit_replay_deduplicates_only_the_generated_timestamp() {
    let fixture = Fixture::open();
    let publisher = &fixture.0;
    let mut audit = json!({"kind":"passage_prepared","message_id":"item","revision":"r1","recorded_at":"first","payload":{"ordinal":1}});
    let queue = |value: &Value| publisher.enqueue(Kind::Audit, "entry", AUDIT, value);
    queue(&audit).unwrap();
    let original = fixture.get("publication", "audit:entry");
    assert_eq!(original.record.source, "item@r1");
    publisher
        .record_delivery(&original, Outcome::Published)
        .unwrap();
    audit["recorded_at"] = json!("replayed");
    queue(&audit).unwrap();
    audit["payload"]["ordinal"] = json!(2);
    assert!(queue(&audit).is_err());
    let persisted = fixture.get("publication", "audit:entry").record;
    assert_eq!(persisted.state, "published");
    assert_eq!(
        persisted.payload["document"],
        original.record.payload["document"]
    );
    assert_eq!(persisted.payload["events"], json!([]));
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn retries_commit_once_and_leave_a_newer_projection_pending() {
    let f = Fixture::open();
    let p = &f.0;
    let mut core = json!({"id":"item","revision":"r1","subject":"Committee minutes"});
    let key = "item@r1";
    let mut projection = Record::new("projection", key, json!({"core":core}));
    projection.state = "queued".into();
    let old = p.store.put(&projection, None).unwrap();
    p.enqueue(Kind::Message, "item:r1", MESSAGES, &core)
        .unwrap();
    let job = f.get("publication", "message:item:r1");
    assert_eq!(job.record.source, key);
    let failed = p.record_delivery(&job, Outcome::Failed).unwrap();
    assert_eq!(failed.record.state, "pending");
    assert_eq!(
        failed.record.payload["last_error"],
        "publication_item_failed"
    );
    assert!(
        p.store
            .get("availability_log", "committed")
            .unwrap()
            .is_none()
    );
    assert_eq!(f.get("projection", key).record.state, "queued");

    // Intake changes the subject after publication starts.
    projection.state = "pending".into();
    projection.payload["core"]["subject"] = json!("Revised minutes");
    p.store.put(&projection, Some(&old)).unwrap();
    let published = p.record_delivery(&failed, Outcome::Published).unwrap();
    assert_eq!(published.record.flags, ["events_pending"]);
    assert!(published.record.payload["last_error"].is_null());
    assert_eq!(
        published.record.payload["events"][0]["state"],
        "publication_item_failed"
    );
    assert_eq!(
        published.record.payload["events"][1]["state"],
        "publication_succeeded"
    );
    assert_eq!(f.get("projection", key).record.state, "pending");
    p.enqueue(Kind::Message, "item:r1", MESSAGES, &core)
        .unwrap();
    assert_eq!(
        f.get("publication", "message:item:r1").record.state,
        "published"
    );
    core = projection.payload["core"].clone();
    p.enqueue(Kind::Message, "item:r1", MESSAGES, &core)
        .unwrap();
    let replacement = f.get("publication", "message:item:r1");
    assert_eq!(replacement.record.state, "pending");
    assert!(replacement.record.payload["published_at"].is_null());
    p.record_delivery(&replacement, Outcome::Published).unwrap();
    assert_eq!(f.get("projection", key).record.state, "published");
    let ledger = f.get("availability_log", "committed").record.payload;
    assert_eq!(ledger["next"], 1);
    assert_eq!(ledger["entries"][0]["messageKey"], key);
    assert_eq!(
        ledger["entries"][0]["availableAt"],
        published.record.payload["published_at"]
    );

    p.store.refresh().unwrap();
    p.flush_receipts().unwrap();
    let row = f.get("publication", "message:item:r1").record;
    assert!(row.flags.is_empty());
    let event = |n| f.get("publication_event", &format!("message:item:r1:{n}"));
    let first = event(0);
    assert_eq!(first.record.payload, row.payload["events"][0]);
    assert!(
        first.record.order < event(1).record.order && event(1).record.order < event(2).record.order
    );
    p.flush_events("publication", &row).unwrap();
    assert_eq!(event(0).seq, first.seq);
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn receipt_replay_retains_order_and_unrelated_flags_while_binding_the_source() {
    let f = Fixture::open();
    let p = &f.0;
    let mut row = Record::new(
        "receipt",
        "receipt-1",
        json!({
            "events":[{"state":"accepted"}],
            "audit":[{"id":"proof","kind":"received"}]
        }),
    );
    row.flags = vec![
        "events_pending".into(),
        "audit_pending".into(),
        "retain".into(),
    ];
    p.store.put(&row, None).unwrap();
    p.store.refresh().unwrap();
    p.flush_receipts().unwrap();
    let saved = f.get("receipt", "receipt-1").record;
    assert_eq!(saved.flags, ["retain"]);
    assert_eq!(saved.payload["audit_state"], "queued");
    assert_eq!(f.get("publication", "audit:proof").record.state, "pending");
    let event = || f.get("custody_event", "receipt-1:0").record;
    let initial = event();
    assert_eq!(initial.state, "accepted");
    assert!(initial.order > 0);
    row.source = "item@r1".into();
    p.flush_events("receipt", &row).unwrap();
    let bound = event();
    assert_eq!(bound.source, "item@r1");
    assert_eq!(bound.order, initial.order);
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn backfill_uses_first_success_and_requeues_only_replaced_indexes() {
    let f = Fixture::open();
    let p = &f.0;
    p.reset_index(MESSAGES, "original").unwrap();
    let mut job = Record::new(
        "publication",
        "message:item",
        json!({
            "document":{"id":"item","revision":"r1"},
            "published_at":"2026-06-03T12:00:00.000Z",
            "events":[
                {"state":"publication_item_failed","at":"2026-06-01T12:00:00.000Z"},
                {"state":"publication_succeeded","at":"2026-06-02T12:00:00.000Z"}
            ]
        }),
    );
    job.owner = MESSAGES.into();
    job.category = "message".into();
    job.state = "published".into();
    job.available = 123;
    p.store.put(&job, None).unwrap();
    p.initialize_availability().unwrap();
    let log = f.get("availability_log", "committed");
    assert_eq!(
        log.record.payload["entries"][0]["availableAt"],
        "2026-06-02T12:00:00.000000000Z"
    );
    p.reset_index(MESSAGES, "original").unwrap();
    assert_eq!(f.get("publication", &job.key).record.state, "published");
    p.reset_index(MESSAGES, "replacement").unwrap();
    let reset = f.get("publication", &job.key).record;
    assert_eq!(reset.state, "pending");
    assert_eq!(reset.available, 0);
    assert!(reset.payload["published_at"].is_null());
    assert_eq!(reset.payload["events"], job.payload["events"]);
    p.initialize_availability().unwrap();
    assert_eq!(f.get("availability_log", "committed").seq, log.seq);
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn expansion_validates_the_preserved_source_before_queuing_work() {
    let f = Fixture::open();
    let p = &f.0;
    let text = "Library committee café";
    let id = format!("sha256:{}", hash(text.as_bytes()));
    let mut row = Record::new(
        "projection",
        &format!("{id}@r1"),
        json!({
            "core":{"id":id,"revision":"r1","type":"NOTE","issued_at":"2026-06-01T11:00:00Z"},
            "audits":[
                {"kind":"source_preserved","id":"proof","message_id":id,"revision":"r1","payload":{"source":{"raw_text":"edited"}}},
                {"kind":"record_interpreted","id":"line","message_id":id,"revision":"r1","payload":{"record_sequence":1,"set_id":"NARR","span":{"start_byte":0,"end_byte":text.len()}}}
            ]
        }),
    );
    row.state = "pending".into();
    let invalid = p.store.put(&row, None).unwrap();
    assert_eq!(
        p.expand().unwrap_err().message,
        "Preserved source identity mismatch"
    );
    p.store.refresh().unwrap();
    assert!(p.store.list("publication", vec![], 1).unwrap().is_empty());
    row.payload["audits"][0]["payload"]["source"]["raw_text"] = json!(text);
    p.store.put(&row, Some(&invalid)).unwrap();
    p.expand().unwrap();
    assert_eq!(f.get("projection", &row.key).record.state, "queued");
    p.store.refresh().unwrap();
    let jobs = p.store.list("publication", vec![], 16).unwrap();
    assert_eq!(jobs.len(), 6);
    let passage = jobs
        .iter()
        .find(|d| d.record.category == "passage")
        .unwrap();
    let doc = &passage.record.payload["document"];
    assert_eq!(doc["text"], text);
    let pid = doc["id"].as_str().unwrap();
    assert_eq!(
        &f.get("publication", &format!("enrich:{pid}"))
            .record
            .payload["document"],
        doc
    );
    let proof = jobs
        .iter()
        .find(|d| d.record.payload["document"]["kind"] == "passage_prepared")
        .unwrap();
    let audit = &proof.record.payload["document"];
    assert_eq!(audit["issued_at"], row.payload["core"]["issued_at"]);
    assert_eq!(audit["payload"]["passage_id"], pid);
    assert_eq!(audit["payload"]["span"]["end_byte"], text.len());
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn bulk_distinguishes_per_item_results_and_defers_enrichment_until_passage_is_visible() {
    let mut f = Fixture::open();
    let (send, requests) = std::sync::mpsc::channel();
    let router = Router::new()
        .route(
            "/_bulk",
            post(move |body: String| async move {
                let lines: Vec<Value> = body
                    .lines()
                    .map(|line| serde_json::from_str(line).unwrap())
                    .collect();
                let first = lines.len() > 2;
                send.send(lines).unwrap();
                Json(if first {
                    json!({"items":[
                        {"index":{"status":201}},
                        {"index":{"status":200}},
                        {"create":{"status":429}}
                    ]})
                } else {
                    json!({"items":[{"index":{"status":200}}]})
                })
            }),
        )
        .route(
            &format!("/{PASSAGES}/_doc/part"),
            get(|| async { Json(json!({"_source":{"embedding_status":"ready"}})) }),
        );
    let _server = f.serve(router);
    let p = &f.0;
    let core = json!({"id":"item","revision":"r1","type":"NOTE"});
    let part = json!({"message_id":"item","revision":"r1","text":"Reading hours"});
    p.store
        .put(
            &Record::new("projection", "item@r1", json!({"core":core})),
            None,
        )
        .unwrap();
    p.enqueue(Kind::Message, "item:r1", MESSAGES, &core)
        .unwrap();
    p.enqueue(Kind::Passage, "part", PASSAGES, &part).unwrap();
    p.enqueue(Kind::Enrichment, "part", PASSAGES, &part)
        .unwrap();
    p.enqueue(Kind::Audit, "proof", AUDIT, &json!({"id":"proof"}))
        .unwrap();
    p.store.refresh().unwrap();
    assert_eq!(p.deliver().unwrap(), 3);
    let first = requests.try_recv().unwrap();
    assert_eq!(first.len(), 6);
    assert_eq!(first[0]["index"]["_index"], MESSAGES);
    assert_eq!(first[1], core);
    assert_eq!(first[2]["index"]["pipeline"], "_none");
    assert_eq!(first[3], part);
    assert_eq!(first[4]["create"]["_index"], AUDIT);
    let job = |key| f.get("publication", key).record;
    assert_eq!(job("message:item:r1").state, "published");
    assert_eq!(job("passage:part").state, "published");
    assert_eq!(job("enrich:part").payload["attempts"], 0);
    let failed = f.get("publication", "audit:proof");
    assert_eq!(failed.record.state, "pending");
    assert_eq!(
        failed.record.payload["last_error"],
        "publication_item_failed"
    );
    // Hold the failed job back without relying on wall clock speed.
    let mut deferred = failed.record.clone();
    deferred.available = i64::MAX;
    p.store.put(&deferred, Some(&failed)).unwrap();
    p.store.refresh().unwrap();
    assert_eq!(p.deliver().unwrap(), 1);
    assert_eq!(requests.try_recv().unwrap()[0]["index"]["pipeline"], INGEST);
    assert_eq!(job("enrich:part").state, "published");
    assert_eq!(p.deliver().unwrap(), 0);
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn incomplete_bulk_confirmation_retries_and_compares_existing_audit() {
    let mut f = Fixture::open();
    let attempts = Arc::new(AtomicU64::new(0));
    let router = Router::new()
        .route(
            "/_bulk",
            post(move || {
                let attempt = attempts.fetch_add(1, Ordering::Relaxed);
                let body = if attempt == 0 {
                    json!({"items":[]})
                } else {
                    json!({"items":[{"create":{"status":409}}]})
                };
                async move { Json(body) }
            }),
        )
        .route(
            &format!("/{AUDIT}/_doc/entry"),
            get(|| async { Json(json!({"_source":{"id":"entry"}})) }),
        );
    let _server = f.serve(router);
    let p = &f.0;
    p.enqueue(Kind::Audit, "entry", AUDIT, &json!({"id":"entry"}))
        .unwrap();
    p.store.refresh().unwrap();
    assert_eq!(p.deliver().unwrap_err().code, "unavailable");
    let pending = f.get("publication", "audit:entry");
    assert_eq!(pending.record.payload["in_flight"], true);
    let mut due = pending.record.clone();
    due.available = 0;
    p.store.put(&due, Some(&pending)).unwrap();
    p.store.refresh().unwrap();
    assert_eq!(p.deliver().unwrap(), 1);
    let completed = f.get("publication", "audit:entry").record;
    assert_eq!(completed.state, "published");
    assert_eq!(completed.payload["attempts"], 2);
    assert_eq!(completed.payload["in_flight"], false);
    assert_eq!(
        completed.payload["events"][0]["state"],
        "publication_confirmation_missing"
    );
    assert_eq!(
        completed.payload["events"][1]["state"],
        "publication_succeeded"
    );
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn rejected_bulk_has_no_success_and_oversized_input_is_never_claimed() {
    let mut f = Fixture::open();
    let _server = f.serve(Router::new().route(
        "/_bulk",
        post(|| async {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({"items":[{"index":{"status":200}}]})),
            )
        }),
    ));
    let p = &f.0;
    p.enqueue(Kind::Passage, "part", PASSAGES, &json!({"text":"summary"}))
        .unwrap();
    p.store.refresh().unwrap();
    assert_eq!(p.deliver().unwrap_err().code, "unavailable");
    let row = f.get("publication", "passage:part").record;
    assert_eq!(row.state, "pending");
    assert_eq!(row.payload["last_error"], "publication_unavailable");
    assert_eq!(row.payload["in_flight"], false);
    p.enqueue(
        Kind::Passage,
        "part",
        PASSAGES,
        &json!({"text":"x".repeat(2_097_152)}),
    )
    .unwrap();
    p.store.refresh().unwrap();
    assert_eq!(
        p.deliver().unwrap_err().message,
        "Publication document exceeds bound"
    );
    let row = f.get("publication", "passage:part").record;
    assert_eq!(row.payload["attempts"], 0);
    assert_eq!(row.payload["in_flight"], false);
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn bootstrap_provisions_indexes_once_and_probes_only_the_approved_model() {
    use axum::http::{Method, Uri};
    use std::{collections::BTreeMap, sync::Mutex};

    let mut f = Fixture::open();
    let definitions = Arc::new(Mutex::new(BTreeMap::<String, Value>::new()));
    let indexes = definitions.clone();
    let updates = Arc::new(Mutex::new(Vec::new()));
    let writes = updates.clone();
    let scans = Arc::new(AtomicU64::new(0));
    let rebuilds = scans.clone();
    let router = Router::new().fallback(move |method: Method, uri: Uri, Json(body): Json<Value>| async move {
        let name = uri.path().trim_start_matches('/');
        let response = match (method, name) {
            (Method::GET, "_cluster/health") => json!({"status":"yellow"}),
            (Method::GET, name) => {
                let Some(mut index) = indexes.lock().unwrap().get(name).cloned() else {
                    return (StatusCode::NOT_FOUND, Json(Value::Null));
                };
                index["settings"]["index"] = json!({"uuid":format!("uuid-{name}")});
                json!({name:index})
            }
            (Method::PUT, path) if path.ends_with("/_mapping") => {
                writes.lock().unwrap().push((path.to_owned(),body));
                json!({"acknowledged":true})
            }
            (Method::PUT, name) if !name.contains('/') => {
                indexes.lock().unwrap().insert(name.to_string(), body);
                json!({"acknowledged":true})
            }
            (Method::POST, "_plugins/_ml/models/_search") => json!({"hits":{"hits":[
                {"_id":"approved","_source":{"model_content_hash_value":MODEL_HASH,"model_state":"DEPLOYED"}},
                {"_id":"other","_source":{"model_content_hash_value":"unrelated","model_state":"REGISTERED"}}
            ]}}),
            (Method::POST, path) if path.ends_with("/_simulate") => {
                json!({"docs":[{"doc":{"_source":{"embedding_status":"ready","embedding":vec![0.5;384]}}}]})
            }
            (Method::POST, path) if path == format!("{MESSAGES}/_search") => {
                rebuilds.fetch_add(1, Ordering::Relaxed);
                json!({"timed_out":false,"_shards":{"failed":0},"aggregations":{"families":{"buckets":[]}}})
            }
            _ => json!({"acknowledged":true})
        };
        (StatusCode::OK, Json(response))
    });
    let _server = f.serve(router);
    f.0.bootstrap().unwrap();
    assert!(f.0.status.model.load(Ordering::Relaxed));
    assert!(updates.lock().unwrap().is_empty());
    {
        let mut indexes = definitions.lock().unwrap();
        for (index, field) in [(MESSAGES, "recurrences"), (PASSAGES, "movements")] {
            indexes.get_mut(index).unwrap()["mappings"]["properties"]
                .as_object_mut()
                .unwrap()
                .remove(field);
        }
    }
    f.0.bootstrap().unwrap();
    let updates = updates.lock().unwrap();
    assert_eq!(updates.len(), 2);
    for (index, field) in [(MESSAGES, "recurrences"), (PASSAGES, "movements")] {
        assert!(
            updates
                .iter()
                .any(|(path, body)| path == &format!("{index}/_mapping")
                    && body["properties"][field].is_object())
        );
    }
    assert_eq!(scans.load(Ordering::Relaxed), 1);
    let indexes = definitions.lock().unwrap();
    assert_eq!(indexes.len(), 4);
    assert_eq!(indexes[PASSAGES]["settings"]["index.knn"], true);
    assert!(indexes[MESSAGES]["settings"].get("index.knn").is_none());
    for name in indexes.keys() {
        assert_eq!(
            f.get("publication_index", name).record.payload["uuid"],
            format!("uuid-{name}")
        );
    }
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn partial_search_results_cannot_be_used_to_rebuild_a_projection() {
    let mut f = Fixture::open();
    for (timed_out, failed) in [(true, 0), (false, 1), (false, 0)] {
        let response = json!({
            "timed_out":timed_out, "_shards":{"failed":failed},
            "aggregations":{"families":{"buckets":[]}}, "hits":{"hits":[]}
        });
        let _server = f.serve(Router::new().fallback(move || async move { Json(response) }));
        let complete = !timed_out && failed == 0;
        assert_eq!(f.0.rebuild_casualties().is_ok(), complete);
        assert_eq!(f.0.refresh_casualties(&json!({})).is_ok(), complete);
    }
}

#[test]
#[ignore = "requires isolated OpenSearch"]
fn publication_indexes_only_the_sets_for_each_report_type() {
    let f = Fixture::open();
    let p = &f.0;
    for kind in ["CASREP", "MOVEREP"] {
        let text = format!("damage route {kind}");
        let id = format!("sha256:{}", hash(text.as_bytes()));
        let mut row = Record::new(
            "projection",
            &format!("{id}@r1"),
            json!({
            "core":{"id":id,"revision":"r1","type":kind,"issued_at":"2026-06-01T11:00:00Z"},
            "audits":[
            {"kind":"source_preserved","id":format!("proof-{kind}"),"message_id":id,"revision":"r1","payload":{"source":{"raw_text":text}}},
            {"kind":"record_interpreted","id":format!("cas-{kind}"),"message_id":id,"revision":"r1","payload":{"record_sequence":1,"set_id":"CASLTY","span":{"start_byte":0,"end_byte":6}}},
            {"kind":"record_interpreted","id":format!("move-{kind}"),"message_id":id,"revision":"r1","payload":{"record_sequence":2,"set_id":"ROUTE","span":{"start_byte":7,"end_byte":12}}}
            ]}),
        );
        row.state = "pending".into();
        p.store.put(&row, None).unwrap();
        p.expand().unwrap();
    }

    p.store.refresh().unwrap();
    let mut passages = p
        .store
        .list("publication", vec![], 32)
        .unwrap()
        .into_iter()
        .filter(|d| d.record.category == "passage")
        .map(|d| {
            let doc = &d.record.payload["document"];
            (
                doc["message_id"].as_str().unwrap().to_owned(),
                doc["text"].as_str().unwrap().to_owned(),
            )
        })
        .collect::<Vec<_>>();
    passages.sort();
    let mut expected = ["CASREP", "MOVEREP"].map(|kind| {
        (
            format!("sha256:{}", hash(format!("damage route {kind}").as_bytes())),
            if kind == "CASREP" {
                "damage".to_string()
            } else {
                "route".to_string()
            },
        )
    });
    expected.sort();
    assert_eq!(passages, expected);
}
