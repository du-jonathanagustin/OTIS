//! Exercise the server's search adapter against controlled responses, keeping session and
//! pagination state in a separate disposable OpenSearch index for each test.
mod support;
use axum::{
    Json, Router,
    extract::State,
    http::{HeaderMap, Uri, header},
};
use parse_command_server::{api::App, recommendations, search::Search};
use parse_command_types::message_id;
use serde_json::{Value, json};
use std::sync::{Arc, atomic::Ordering};

fn core(n: usize) -> Value {
    json!({
        "id":message_id(&n.to_string()), "revision":"r1", "subject":format!("Exercise {n}"),
        "type":"CASREP", "originator":"DEMO", "command_ids":["demo-meridian"],
        "issued_at":format!("2026-11-05T{n:02}:00:00Z")
    })
}
fn hits(rows: Vec<Value>) -> Value {
    json!({"timed_out":false,"_shards":{"failed":0},"hits":{"total":{"relation":"eq","value":rows.len()},"hits":rows}})
}
fn passage(n: usize) -> Value {
    json!({"_source":{
        "id":message_id(&format!("passage-{n}")), "message_id":core(n)["id"],
        "revision":"r1", "text":"exercise report", "embedding_status":"ready"
    }})
}
struct Fixture {
    app: Arc<App>,
    headers: HeaderMap,
    server: tokio::task::JoinHandle<()>,
}
impl Fixture {
    async fn start(reply: impl Fn(Uri, Value) -> Value + Send + Sync + 'static) -> Self {
        let mut app = support::app().await;
        let token = app.private.create_session("viewer").await.unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            format!("parse_command_session={token}").parse().unwrap(),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        Arc::get_mut(&mut app).unwrap().search =
            Search::new(format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let reply = Arc::new(reply);
        let routes = Router::new().fallback(move |uri: Uri, Json(body): Json<Value>| {
            let reply = reply.clone();
            async move { Json(reply(uri, body)) }
        });
        let server = tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
        Self {
            app,
            headers,
            server,
        }
    }
    async fn read(&self, op: &str, body: Value) -> parse_command_server::Result<Value> {
        self.app
            .execute(op, serde_json::from_value(body).unwrap(), "demo:dev-user")
            .await
    }
    async fn close(self) {
        self.server.abort();
        support::cleanup(&self.app.private.state).await;
    }
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn recommendations_require_complete_vectors_and_skip_removed_sources() {
    let fixture = Fixture::start(|uri, body| {
        if uri.path().ends_with("/_simulate") {
            let text = body["docs"][0]["_source"]["text"].as_str().unwrap();
            let size = if text.contains("short") { 383 } else { 384 };
            let status = if text.contains("pending") {
                "pending"
            } else {
                "ready"
            };
            json!({"docs":[{"doc":{"_source":{
                "embedding":vec![0.1;size],"embedding_status":status
            }}}]})
        } else if uri.path().ends_with("/_search") {
            hits(vec![passage(1), passage(2)])
        } else if body["params"]["message_id"] == core(1)["id"] {
            hits(vec![json!({"_source":core(1)})])
        } else {
            hits(vec![])
        }
    })
    .await;
    for (tag, valid) in [("short", false), ("pending", false), ("complete", true)] {
        let input = serde_json::from_value(json!({"tags":[tag],"description":""})).unwrap();
        let result = recommendations::save(
            State(fixture.app.clone()),
            fixture.headers.clone(),
            Json(input),
        )
        .await;
        assert_eq!(result.is_ok(), valid, "{tag}");
    }
    let matches = recommendations::list(State(fixture.app.clone()), fixture.headers.clone())
        .await
        .unwrap()
        .0;
    assert_eq!(matches.items.len(), 1);
    assert_eq!(matches.items[0].title, "Exercise 1");
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn ranked_results_page_through_a_frozen_hybrid_search() {
    let fixture = Fixture::start(|uri, body| {
        if uri.path().ends_with("/_mget") {
            let docs = body["ids"]
                .as_array()
                .unwrap()
                .iter()
                .map(|id| {
                    let n = (0..21)
                        .find(|&n| json!(format!("{}:r1", message_id(&n.to_string()))) == *id)
                        .unwrap();
                    json!({"found":true,"_source":core(n)})
                })
                .collect::<Vec<_>>();
            json!({"docs":docs})
        } else if uri
            .query()
            .unwrap_or_default()
            .contains("search_pipeline=parse-command-hybrid-rrf-v1")
        {
            hits((0..21).map(passage).collect())
        } else {
            hits(vec![])
        }
    })
    .await;
    fixture.app.status.model.store(true, Ordering::Relaxed);
    let mut query = json!({"mode":"hybrid","query":"exercise","sort":"issued_desc"});
    let first = fixture.read("search", query.clone()).await.unwrap();
    let messages = first["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 20);
    assert_eq!(messages[0]["subject"], "Exercise 20");
    query["pageToken"] = first["meta"]["nextPageToken"].clone();
    assert!(query["pageToken"].is_string());
    let second = fixture.read("search", query).await.unwrap();
    assert_eq!(second["messages"].as_array().unwrap().len(), 1);
    assert_eq!(second["messages"][0]["subject"], "Exercise 0");
    assert!(second["meta"]["nextPageToken"].is_null());
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn browse_requires_a_sort_anchor_before_exposing_the_next_page() {
    for with_sort in [true, false] {
        let fixture = Fixture::start(move |uri, _| {
            if uri.path().ends_with("point_in_time") {
                return json!({"pit_id":"isolated"});
            }
            hits(
                (0..21)
                    .map(|n| {
                        let mut row = json!({"_source":core(n)});
                        if with_sort {
                            row["sort"] = json!([n]);
                        }
                        row
                    })
                    .collect(),
            )
        })
        .await;
        let result = fixture.read("list", json!({})).await;
        if with_sort {
            assert!(result.unwrap()["meta"]["nextPageToken"].is_string());
        } else {
            assert_eq!(result.unwrap_err().code, "unavailable");
        }
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn detail_uses_the_latest_receipt_and_only_matching_history_and_evidence() {
    let fixture = Fixture::start(|uri, body| {
        if uri.path().contains("casualties") {
            let id = &body["query"]["term"]["id"];
            return hits(vec![json!({"_source":{
                "id":id,"type":"CASREP","command_ids":["demo-meridian"]
            }})]);
        }
        if body["id"] == "parse-command-evidence-list-v1" {
            return hits(vec![
                json!({"_source":{"kind":"email_received","recorded_at":"2026-11-05T12:00:00Z"}}),
                json!({"_source":{"kind":"email_received","recorded_at":"2026-11-05T10:00:00Z"}}),
                json!({"_source":{"kind":"passage_prepared","payload":{"passage_id":message_id("one")}}}),
                json!({"_source":{"kind":"passage_prepared","payload":{"passage_id":message_id("two")}}}),
            ]);
        }
        hits(vec![json!({"_source":core(1)})])
    }).await;
    let key = format!("{}@r1", message_id("1"));
    let detail = fixture.read("detail", json!({"key":key})).await.unwrap();
    let message = &detail["messages"][0];
    assert!(
        message["receivedAt"]
            .as_str()
            .unwrap()
            .starts_with("2026-11-05T12:00:00")
    );
    let payload: Value =
        serde_json::from_str(message["structuredPayloadJson"].as_str().unwrap()).unwrap();
    assert!(payload["casualty_history"]["id"].is_string());
    let evidence = fixture
        .read("evidence", json!({"key":key,"passageId":message_id("one")}))
        .await
        .unwrap();
    assert_eq!(evidence["records"].as_array().unwrap().len(), 1);
    assert_eq!(
        evidence["records"][0]["payload"]["passage_id"],
        message_id("one")
    );
    fixture.close().await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn similar_messages_reject_passages_for_other_revisions() {
    for (number, revision, valid) in [(1, "r1", true), (2, "r1", false), (1, "r2", false)] {
        let fixture = Fixture::start(move |uri, body| {
            if uri.path().ends_with("/_search") {
                let mut source = passage(number);
                source["_source"]["revision"] = json!(revision);
                return hits(vec![source]);
            }
            if body["id"] == "parse-command-message-detail-v1" {
                return hits(vec![json!({"_source":core(1)})]);
            }
            hits(vec![])
        })
        .await;
        let result = fixture
            .read(
                "similar",
                json!({"key":format!("{}@r1",message_id("1")),"mode":"keyword"}),
            )
            .await;
        if valid {
            assert_eq!(
                result.unwrap()["meta"]["similarTo"]["subject"],
                "Exercise 1"
            );
        } else {
            assert_eq!(result.unwrap_err().code, "unavailable");
        }
        fixture.close().await;
    }
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn lifecycle_reports_failures_once_and_omits_successful_publication_attempts() {
    use parse_command_state::Record;
    let store = support::store().await;
    for (n, (kind, state)) in [
        ("custody_event", "parsed"),
        ("publication_event", "publication_succeeded"),
        ("publication_event", "failed"),
    ]
    .into_iter()
    .enumerate()
    {
        let mut row = Record::new(
            kind,
            &n.to_string(),
            json!({"at":format!("2026-11-05T10:00:0{n}Z")}),
        );
        row.state = state.into();
        row.source = "demo@r1".into();
        row.category = "passage".into();
        row.order = n as i64;
        store.put(&row, None).await.unwrap();
    }
    store.refresh().await.unwrap();
    let data = parse_command_server::lifecycle::read(&store, "demo", "r1")
        .await
        .unwrap();
    assert_eq!(data["limited"], false);
    let entries = data["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0]["milestone"], "parsed");
    assert_eq!(entries[1]["detail"], "Search indexing failed");
    support::cleanup(&store).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn indexed_commands_round_trip_through_both_settings_interfaces() {
    use axum::extract::Path;
    use parse_command_server::{api::role_identity, settings, watch_context};
    let f = Fixture::start(
        |_, _| json!({"aggregations":{"commands":{"buckets":[{"key":"TEST-SHIP"}]}}}),
    )
    .await;
    let admin = role_identity("admin").unwrap();
    let token = f.app.private.create_session("admin").await.unwrap();
    let mut headers = HeaderMap::new();
    headers.insert(
        header::COOKIE,
        format!("parse_command_session={token}").parse().unwrap(),
    );
    let changes = json!({"changes":[
        {"field":"ownShipId","values":["TEST-SHIP"]},
        {"field":"shipName","values":["Example"]}
    ]});
    let result = watch_context::handle(
        State(f.app.clone()),
        Path("update".into()),
        headers,
        Json(serde_json::from_value(changes).unwrap()),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(result["context"]["ownShipId"], "TEST-SHIP");
    assert_eq!(result["context"]["shipName"], "Example");
    let mut request = settings::execute(
        &f.app,
        &admin,
        "get",
        serde_json::from_value(json!({})).unwrap(),
    )
    .await
    .unwrap();
    request["settings"]["commandIds"] = json!(["TEST-SHIP"]);
    let saved = settings::execute(
        &f.app,
        &admin,
        "update",
        serde_json::from_value(request).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(saved["settings"]["commandIds"], json!(["TEST-SHIP"]));
    f.close().await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn only_timeline_queries_expand_ship_filters_to_movement_names() {
    let requests = Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = requests.clone();
    let mut f = Fixture::start(move |uri, body| {
        if uri.path().ends_with("point_in_time") {
            return json!({"pit_id":"isolated"});
        }
        seen.lock().unwrap().push(body.to_string());
        hits(vec![])
    })
    .await;
    Arc::get_mut(&mut f.app)
        .unwrap()
        .config
        .intake
        .demo_fixture_assignments = true;
    let filters = json!({"commandIds":["demo-meridian"]});
    f.read(
        "timeline",
        json!({"from":"2026-11-10T00:00:00Z","to":"2026-11-11T00:00:00Z","filters":filters}),
    )
    .await
    .unwrap();
    assert!(
        requests
            .lock()
            .unwrap()
            .iter()
            .any(|v| v.contains("movements.unit_names"))
    );
    requests.lock().unwrap().clear();
    f.read("list", json!({"filters":filters})).await.unwrap();
    assert!(
        requests
            .lock()
            .unwrap()
            .iter()
            .any(|v| v.contains("demo-meridian"))
    );
    assert!(
        !requests
            .lock()
            .unwrap()
            .iter()
            .any(|v| v.contains("movements.unit_names"))
    );
    f.close().await;
}
