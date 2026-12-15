use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use parse_command_server::{
    api::App, auth, config::Config, http, private::Private, publisher::Status, search::Search,
};
use parse_command_state::Store;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tower::ServiceExt;
mod support;
use parse_command_server::telemetry::Monitoring;

#[tokio::test]
async fn collector_token_is_scoped_to_metrics_and_duplicate_headers_are_rejected() {
    let file = tempfile::NamedTempFile::new().unwrap();
    for invalid in ["bad".to_owned(), "x".repeat(129), "invalid ".repeat(6)] {
        std::fs::write(file.path(), invalid).unwrap();
        assert!(Monitoring::new(Some(file.path()), None).is_err());
    }
    let token = "a".repeat(48);
    std::fs::write(file.path(), format!("{token}\n")).unwrap();
    let monitoring = Monitoring::new(Some(file.path()), None).unwrap();
    let router = http::router_with_monitoring(inert_native_app(), monitoring);
    let bearer = format!("Bearer {token}");
    for (route, headers, status) in [
        ("/internal/metrics", vec![], 401),
        ("/internal/metrics", vec!["Bearer wrong"], 401),
        ("/internal/metrics", vec![&bearer[..], &bearer], 401),
        ("/internal/metrics", vec![&bearer], 200),
        ("/api/metrics", vec![&bearer], 401),
        ("/api/v1/users", vec![&bearer], 401),
    ] {
        let mut req = Request::get(route);
        for header in headers {
            req = req.header("authorization", header);
        }
        let res = router
            .clone()
            .oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status().as_u16(), status, "{route}");
        let body =
            String::from_utf8(to_bytes(res.into_body(), 4096).await.unwrap().to_vec()).unwrap();
        assert!(!body.contains(&token));
        assert_eq!(body.contains("otis_model_ready"), status == 200);
    }
}

#[test]
fn otlp_exports_correlated_spans_without_request_values() {
    use opentelemetry_proto::tonic::collector::trace::v1::ExportTraceServiceRequest;
    use prost::Message;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let listener = runtime
        .block_on(tokio::net::TcpListener::bind("127.0.0.1:0"))
        .unwrap();
    let url = format!("http://{}/v1/traces", listener.local_addr().unwrap());
    let (tx, rx) = std::sync::mpsc::channel();
    let endpoint = axum::Router::new().route(
        "/v1/traces",
        axum::routing::post(move |data: axum::body::Bytes| async move {
            tx.send(data).unwrap();
            ([("content-type", "application/x-protobuf")], "")
        }),
    );
    let server = runtime.spawn(async move { axum::serve(listener, endpoint).await.unwrap() });
    let monitoring = Monitoring::new(None, Some(&url)).unwrap();
    let id = runtime.block_on(async {
        let app = http::router_with_monitoring(inert_native_app(), monitoring.clone());
        let res = app
            .oneshot(
                Request::get("/api/v1/users?ignored=private-marker")
                    .header("cookie", "private-marker")
                    .header("baggage", "user=private-marker")
                    .header(
                        "traceparent",
                        "00-11111111111111111111111111111111-2222222222222222-01",
                    )
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::UNAUTHORIZED);
        res.headers()["x-request-id"].to_str().unwrap().to_owned()
    });
    monitoring.shutdown();
    let bytes = rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains("private-marker"));
    let data = ExportTraceServiceRequest::decode(bytes).unwrap();
    let span = &data.resource_spans[0].scope_spans[0].spans[0];
    assert_eq!(span.trace_id, vec![0x11; 16]);
    assert_eq!(span.parent_span_id, vec![0x22; 8]);
    assert_eq!(
        span.span_id,
        u64::from_str_radix(&id, 16).unwrap().to_be_bytes()
    );
    assert_eq!(span.name, "/api/v1/users");
    server.abort();
}

// These stores are deliberately unreachable and never provisioned: liveness,
// readiness and missing-session rejection must not depend on a live backend.
fn inert_native_app() -> Arc<App> {
    let endpoint = "http://127.0.0.1:9";
    let state = Store::new(endpoint, ".parse-command-readiness-test").unwrap();
    let mut auth = support::auth_config();
    auth.mode = "oidc".into();
    auth.public_url = "https://parse-command.uds.dev".into();
    auth.issuer = "https://sso.uds.dev/realms/uds".into();
    auth.client_id = "parse-command".into();
    auth.client_secret = "unused-synthetic-client-secret".into();
    auth.key = Some([7; 32]);
    let intake = parse_command_intake::config::Config::load(std::path::Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../config/demo-compose-intake.json"
    )))
    .unwrap();
    let config = Config {
        intake,
        search: endpoint.into(),
        state_index: state.index().into(),
        auth,
        tokenizer: "unused".into(),
        tokenizer_hash: String::new(),
        listen: "127.0.0.1:0".into(),
        auto_role: None,
        allow_fixtures: false,
        demo_calendar: None,
    };
    Arc::new(App {
        auth: auth::Auth::new(config.auth.clone(), state.clone()).unwrap(),
        search: Search::new(config.search.clone()).unwrap(),
        config,
        private: Private::new(state.clone()),
        custody: state,
        notification_sync: Arc::new(tokio::sync::Mutex::new(())),
        status: Status {
            ready: Arc::new(AtomicBool::new(false)),
            model: Arc::new(AtomicBool::new(false)),
            ..Status::default()
        },
        inference: Arc::new(tokio::sync::Semaphore::new(1)),
    })
}

#[tokio::test]
async fn shared_router_exposes_readiness_separately_from_liveness_without_auth_or_storage() {
    let app = inert_native_app();
    let routes = http::router(app.clone());
    for (publication, model) in [(false, false), (false, true), (true, false), (true, true)] {
        app.status.ready.store(publication, Ordering::Relaxed);
        app.status.model.store(model, Ordering::Relaxed);
        let ready = routes
            .clone()
            .oneshot(Request::get("/api/ready").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(
            ready.status(),
            if publication && model {
                StatusCode::OK
            } else {
                StatusCode::SERVICE_UNAVAILABLE
            }
        );
        let body = to_bytes(ready.into_body(), 4096).await.unwrap();
        let value: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(value["publicationReady"], publication);
        assert_eq!(value["modelReady"], model);
        let live = routes
            .clone()
            .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(live.status(), StatusCode::OK);
    }
}

#[tokio::test]
async fn native_rest_and_rpc_reject_forged_identity_headers_and_demo_cookie_fallback() {
    let routes = http::router(inert_native_app());
    for path in [
        "/api/v1/messages/list",
        "/app.v1.AppService/GetIdentity",
        "/app.v1.DraftService/ReadDraft",
    ] {
        let response = routes
            .clone()
            .oneshot(
                Request::post(path)
                    .header("content-type", "application/json")
                    .header("connect-protocol-version", "1")
                    .header("origin", "https://parse-command.uds.dev")
                    .header("cookie", "parse_command_session=pretend-admin")
                    .header("authorization", "Bearer untrusted-token")
                    .header("x-auth-request-user", "admin")
                    .header("x-auth-request-groups", "/Parse Command/Admin")
                    .body(Body::from("{}"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
    for path in ["/__ark/mock-login", "/__ark/mock-roles"] {
        let response = routes
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
    }
}

#[tokio::test]
async fn metrics_require_authentication_and_failures_get_correlation_ids() {
    let response = http::router(inert_native_app())
        .oneshot(Request::get("/api/metrics").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let id = response.headers()["x-request-id"].to_str().unwrap();
    assert_eq!(id.len(), 16);
    assert!(id.bytes().all(|b| b.is_ascii_hexdigit()));
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn metrics_reject_viewers_and_never_export_request_values() {
    let app = support::app().await;
    let routes = http::router(app.clone());
    for (role, status) in [("viewer", StatusCode::FORBIDDEN), ("admin", StatusCode::OK)] {
        let token = app.private.create_session(role).await.unwrap();
        let response = routes
            .clone()
            .oneshot(
                Request::get("/api/metrics?ignored=private-marker")
                    .header("cookie", format!("parse_command_session={token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), status);
        if status.is_success() {
            assert!(
                response.headers()["content-type"]
                    .to_str()
                    .unwrap()
                    .starts_with("text/plain")
            );
            let text =
                String::from_utf8(to_bytes(response.into_body(), 4096).await.unwrap().to_vec())
                    .unwrap();
            assert!(text.contains("otis_http_requests_total{class=\"4xx\"} 1"));
            assert!(!text.contains(&token));
            assert!(!text.contains("private-marker"));
        }
    }
    support::cleanup(&app.private.state).await;
}
