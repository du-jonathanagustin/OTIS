//! Check model configuration and discovery against synthetic endpoints only.
use axum::{
    Router,
    body::Bytes,
    extract::OriginalUri,
    http::{HeaderMap, StatusCode},
    routing::get,
};
use parse_command_server::{
    api::role_identity,
    settings::{self, Ai, Request, Settings},
};
use serde_json::json;
use std::{
    env,
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
mod support;

const KEY: &str = "PARSE_COMMAND_AI_SECRET_TEST_1";
const ENDPOINTS: &str = "PARSE_COMMAND_AI_ENDPOINTS";
const REFS: &str = "PARSE_COMMAND_AI_SECRET_REFS";

fn child(name: &str) -> Command {
    let mut cmd = Command::new(env::current_exe().unwrap());
    cmd.args(["--exact", name, "--nocapture"]);
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("PARSE_COMMAND_AI_") {
            cmd.env_remove(key);
        }
    }
    cmd
}

fn configured(endpoint: &str, reference: &str) -> Settings {
    Settings {
        ai: Some(Ai {
            endpoint: endpoint.into(),
            model: "demo-model".into(),
            secret_ref: reference.into(),
        }),
        ..Default::default()
    }
}

#[test]
fn deployment_controls_endpoint_and_credential_selection() {
    const CASE: &str = "OTIS_TEST_MODEL_SETTINGS";
    if let Ok(case) = env::var(CASE) {
        let endpoint = env::var("OTIS_TEST_MODEL_URL").unwrap();
        let reference = env::var("OTIS_TEST_MODEL_REF").unwrap();
        let result = configured(&endpoint, &reference).validate();
        if case == "ok" {
            result.unwrap();
        } else {
            assert_eq!(result.unwrap_err().code, case);
        }
        return;
    }
    let check = |url: &str,
                 approved: &str,
                 reference: &str,
                 refs: &str,
                 value: Option<&str>,
                 expected: &str| {
        let mut cmd = child("deployment_controls_endpoint_and_credential_selection");
        cmd.env(CASE, expected)
            .env("OTIS_TEST_MODEL_URL", url)
            .env("OTIS_TEST_MODEL_REF", reference)
            .env(ENDPOINTS, approved)
            .env(REFS, refs);
        if let Some(value) = value {
            cmd.env(KEY, value);
        }
        assert!(
            cmd.status().unwrap().success(),
            "model settings case {expected}"
        );
    };
    let base = "https://model.test/v1";
    check(base, " https://model.test/v1/ , ", "", "", None, "ok");
    check(
        base,
        "https://other.test/v1",
        "",
        "",
        None,
        "invalid_argument",
    );
    for url in [
        "https://model.test/?key=x",
        "https://model.test/#fragment",
        "https://user@model.test/",
        "file:///tmp/model",
    ] {
        check(url, url, "", "", None, "invalid_argument");
    }
    for len in [512, 513] {
        let url = format!("{base}{}", "a".repeat(len - base.len()));
        check(
            &url,
            &url,
            "",
            "",
            None,
            if len == 512 { "ok" } else { "invalid_argument" },
        );
    }
    check(
        base,
        base,
        KEY,
        &format!(" {KEY} "),
        Some(&"x".repeat(8192)),
        "ok",
    );
    check(
        base,
        base,
        KEY,
        "PARSE_COMMAND_AI_SECRET_OTHER",
        Some("example"),
        "invalid_argument",
    );
    for id in ["PARSE_COMMAND_AI_SECRET_lower", "OTHER"] {
        check(base, base, id, id, None, "invalid_argument");
    }
    for value in [
        None,
        Some(""),
        Some("test\n"),
        Some("test\r"),
        Some("x".repeat(8193).as_str()),
    ] {
        check(base, base, KEY, KEY, value, "failed_precondition");
    }
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn discovery_checks_model_status_and_size_without_exposing_credentials() {
    const CASE: &str = "OTIS_TEST_MODEL_DISCOVERY";
    if let Ok(endpoint) = env::var(CASE) {
        let app = support::app().await;
        let store = &app.private.state;
        let admin = role_identity("admin").unwrap();
        let viewer = role_identity("viewer").unwrap();
        let (_, doc) = settings::shared(store).await.unwrap();
        let saved = settings::execute(
            &app,
            &admin,
            "update",
            Request {
                settings: Some(configured(&endpoint, KEY)),
                revision: Some(settings::revision(&doc)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert!(!saved.to_string().contains("fixture-credential"));
        let read = settings::execute(&app, &viewer, "get", Request::default())
            .await
            .unwrap();
        assert!(read["settings"]["ai"].is_null());
        assert_eq!(read["revision"], saved["revision"]);
        let discover = || settings::execute(&app, &admin, "test-ai", Request::default());
        assert_eq!(discover().await.unwrap(), json!({"connected":true}));
        for expected in [
            "resource_exhausted",
            "unavailable",
            "failed_precondition",
            "unavailable",
        ] {
            assert_eq!(discover().await.unwrap_err().code, expected);
        }
        support::cleanup(store).await;
        return;
    }

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    let route = get(
        move |OriginalUri(uri): OriginalUri, headers: HeaderMap, body: Bytes| {
            let n = count.fetch_add(1, Ordering::SeqCst);
            async move {
                assert!(uri.query().is_none() && body.is_empty());
                assert_eq!(headers["authorization"], "Bearer fixture-credential");
                let valid = r#"{"data":[{"id":"other"},{"id":"demo-model"}]}"#;
                match n {
                    0 | 1 => (
                        StatusCode::OK,
                        valid.to_owned() + &" ".repeat(262_144 + n - valid.len()),
                    ),
                    2 => (StatusCode::SERVICE_UNAVAILABLE, valid.into()),
                    3 => (StatusCode::OK, r#"{"data":[{"id":"other"}]}"#.into()),
                    4 => (StatusCode::OK, "invalid JSON".into()),
                    _ => panic!("unexpected model request"),
                }
            }
        },
    );
    let server = tokio::spawn(async move {
        axum::serve(listener, Router::new().route("/v1/models", route))
            .await
            .unwrap();
    });
    let status = tokio::task::spawn_blocking(move || {
        child("discovery_checks_model_status_and_size_without_exposing_credentials")
            .arg("--ignored")
            .env(CASE, &endpoint)
            .env(ENDPOINTS, &endpoint)
            .env(REFS, KEY)
            .env(KEY, "fixture-credential")
            .status()
            .unwrap()
    })
    .await
    .unwrap();
    server.abort();
    assert!(status.success());
    assert_eq!(calls.load(Ordering::SeqCst), 5);
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch with priority-1/2 parsed and published"]
async fn summary_generation_uses_the_preserved_source_and_reuses_completed_work() {
    use axum::{Json, extract::State, routing::post};
    use parse_command_server::{contracts_generated::SummaryRequest, summary, work};
    use std::sync::atomic::AtomicBool;
    const CASE: &str = "OTIS_TEST_SUMMARY_URL";
    if let Ok(endpoint) = env::var(CASE) {
        let app = support::app().await;
        let store = &app.private.state;
        let token = app.private.create_session("admin").await.unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            "cookie",
            format!("parse_command_session={token}").parse().unwrap(),
        );
        let (_, doc) = settings::shared(store).await.unwrap();
        settings::execute(
            &app,
            &role_identity("admin").unwrap(),
            "update",
            Request {
                settings: Some(configured(&endpoint, "")),
                revision: Some(settings::revision(&doc)),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let key = work::bindings().unwrap()[0].source_key.clone();
        let request = |generate| {
            summary::handle(
                State(app.clone()),
                headers.clone(),
                Json(SummaryRequest {
                    key: key.clone(),
                    generate,
                }),
            )
        };
        assert_eq!(request(false).await.unwrap().0["status"], "absent");
        assert_eq!(request(true).await.unwrap().0["status"], "pending");
        let pending = store.get("message_summary", &key).await.unwrap().unwrap();
        assert_eq!(request(true).await.unwrap().0["status"], "pending");
        assert_eq!(
            store
                .get("message_summary", &key)
                .await
                .unwrap()
                .unwrap()
                .seq,
            pending.seq
        );
        store.refresh().await.unwrap();
        // A changed model invalidates the cursor, even when it already points past the ledger.
        let ledger = parse_command_state::Record::new(
            "availability_log",
            "committed",
            json!({"entries":[{"messageKey":key}]}),
        );
        store.put(&ledger, None).await.unwrap();
        let mut cursor = parse_command_state::Record::new("summary_cursor", "committed", json!({}));
        cursor.order = 10;
        cursor.category = "old-model".into();
        store.put(&cursor, None).await.unwrap();
        let worker = tokio::spawn(summary::worker(
            app.clone(),
            Arc::new(AtomicBool::new(false)),
        ));
        let ready = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let response = request(false).await.unwrap().0;
                if response["status"] == "ready" {
                    break response;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
        })
        .await;
        let current = store
            .get("summary_cursor", "committed")
            .await
            .unwrap()
            .unwrap();
        if env::var("PARSE_COMMAND_AUTO_SUMMARIES").unwrap() == "true" {
            assert_eq!(current.record.order, 1);
            assert_eq!(current.record.category, pending.record.category);
        } else {
            assert_eq!(current.record.order, 10);
            assert_eq!(current.record.category, "old-model");
        }
        worker.abort();
        let ready = ready.unwrap();
        assert_eq!(ready["summary"]["text"], "Synthetic summary");
        assert_eq!(ready["summary"]["truncated"], true);
        assert_eq!(request(true).await.unwrap().0, ready);
        support::cleanup(store).await;
        return;
    }
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    let route = post(move |Json(value): Json<serde_json::Value>| async move {
        assert_eq!(value["model"], "demo-model");
        assert!(
            value["messages"][1]["content"]
                .as_str()
                .unwrap()
                .contains("MSGID")
        );
        count.fetch_add(1, Ordering::SeqCst);
        Json(
            json!({"choices":[{"finish_reason":"length","message":{"content":" Synthetic summary "}}]}),
        )
    });
    let server = tokio::spawn(async move {
        axum::serve(listener, Router::new().route("/v1/chat/completions", route))
            .await
            .unwrap();
    });
    for auto in ["false", "true"] {
        let endpoint = endpoint.clone();
        let status = tokio::task::spawn_blocking(move || {
            child("summary_generation_uses_the_preserved_source_and_reuses_completed_work")
                .arg("--ignored")
                .env(CASE, &endpoint)
                .env(ENDPOINTS, &endpoint)
                .env("PARSE_COMMAND_AUTO_SUMMARIES", auto)
                .status()
                .unwrap()
        })
        .await
        .unwrap();
        assert!(status.success());
        assert_eq!(calls.swap(0, Ordering::SeqCst), 1);
    }
    server.abort();
}
