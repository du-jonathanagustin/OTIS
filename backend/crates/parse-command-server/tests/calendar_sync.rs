use axum::{
    body::{Body, to_bytes},
    extract::{Request, State},
    http::StatusCode,
    routing::any,
};
use parse_command_application::calendar::{safe_name, split_calendar};
use parse_command_server::{calendar::sync_calendar, config::DemoCalendar, http};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::Mutex;
use tower::ServiceExt;
mod support;

fn config(endpoint: &str) -> DemoCalendar {
    DemoCalendar::from_values("true", endpoint, "sailor", &std::process::id().to_string())
        .unwrap()
        .unwrap()
}
fn calendar(uid: &str) -> String {
    format!(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:{uid}\r\nDTSTAMP:20261105T070000Z\r\nDTSTART:20261105T080000Z\r\nDTEND:20261105T083000Z\r\nSUMMARY:Reading room hours\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
    )
}
#[derive(Default)]
struct DavState {
    exists: bool,
    creates: usize,
    objects: HashMap<String, String>,
    fail: bool,
}
async fn dav(State(state): State<Arc<Mutex<DavState>>>, request: Request) -> StatusCode {
    if !request
        .headers()
        .get("authorization")
        .is_some_and(|value| value.to_str().unwrap_or("").starts_with("Basic "))
    {
        return StatusCode::UNAUTHORIZED;
    }
    let method = request.method().as_str().to_owned();
    let path = request.uri().path().to_owned();
    let mut state = state.lock().await;
    if state.fail {
        return StatusCode::SERVICE_UNAVAILABLE;
    }
    match method.as_str() {
        "PROPFIND" => {
            if state.exists {
                StatusCode::MULTI_STATUS
            } else {
                StatusCode::NOT_FOUND
            }
        }
        "MKCALENDAR" => {
            state.exists = true;
            state.creates += 1;
            StatusCode::CREATED
        }
        "PUT" if state.exists => {
            let body = String::from_utf8(
                to_bytes(request.into_body(), 2 * 1024 * 1024)
                    .await
                    .unwrap()
                    .to_vec(),
            )
            .unwrap();
            if state.objects.insert(path, body).is_some() {
                StatusCode::NO_CONTENT
            } else {
                StatusCode::CREATED
            }
        }
        _ => StatusCode::BAD_REQUEST,
    }
}

#[tokio::test]
async fn creates_collection_and_idempotently_upserts_one_resource_per_uid() {
    let state = Arc::new(Mutex::new(DavState::default()));
    let routes = axum::Router::new()
        .route("/{*path}", any(dav))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/sailor/otis/", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    let config = config(&url);
    let input = calendar("synthetic-a");
    let first = sync_calendar(&config, split_calendar(&input).unwrap())
        .await
        .unwrap();
    assert_eq!((first.synced, first.created, first.updated), (1, 1, 0));
    assert_eq!(first.calendar, "sailor · OTIS");
    let second = sync_calendar(
        &config,
        split_calendar(&input.replace("SUMMARY:", "SUMMARY:Changed ")).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!((second.synced, second.created, second.updated), (1, 0, 1));
    {
        let state = state.lock().await;
        assert_eq!(state.creates, 1);
        assert_eq!(state.objects.len(), 1);
        assert!(
            state.objects[&format!("/sailor/otis/{}", safe_name("synthetic-a"))]
                .contains("SUMMARY:Changed")
        );
    }
    state.lock().await.fail = true;
    let error = sync_calendar(&config, split_calendar(&input).unwrap())
        .await
        .unwrap_err();
    assert_eq!(error.code, "calendar_unavailable");
    assert!(!error.message.contains(&config.password));
    server.abort();
}

#[tokio::test]
async fn upstream_failures_are_plain_bad_gateway_responses() {
    use axum::response::IntoResponse;
    let error = sync_calendar(
        &config("http://127.0.0.1:9/sailor/otis/"),
        split_calendar(&calendar("a")).unwrap(),
    )
    .await
    .unwrap_err();
    let response = error.into_response();
    assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
    let text =
        String::from_utf8(to_bytes(response.into_body(), 4096).await.unwrap().to_vec()).unwrap();
    assert!(text.contains("calendar_unavailable"));
    assert!(!text.contains("127.0.0.1"));
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn sync_is_gated_and_updates_only_the_isolated_demo_calendar() {
    let mut app = support::app().await;
    let make_request = |origin: &str| {
        Request::post("/api/v1/calendar/outlook-sync")
            .header("origin", origin)
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({"ics":calendar("library")}).to_string(),
            ))
            .unwrap()
    };
    let origin = "http://127.0.0.1:8080";
    let response = http::router(app.clone())
        .oneshot(make_request(origin))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let state = Arc::new(Mutex::new(DavState::default()));
    let routes = axum::Router::new()
        .route("/{*path}", any(dav))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/sailor/otis/", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    Arc::get_mut(&mut app).unwrap().config.demo_calendar = Some(config(&url));
    let response = http::router(app.clone())
        .oneshot(make_request("http://other.invalid"))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    for field in ["created", "updated"] {
        let response = http::router(app.clone())
            .oneshot(make_request(origin))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let value: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 4096).await.unwrap()).unwrap();
        assert_eq!(value[field], 1);
    }
    assert_eq!(state.lock().await.objects.len(), 1);
    server.abort();
    support::cleanup(&app.private.state).await;
}
