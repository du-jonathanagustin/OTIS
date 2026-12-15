//! Shared HTTP router and security boundary, exercised by integration tests.
use crate::{Error, api::App, rpc, web};
use axum::{
    extract::{Request, State},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, patch, post},
};
use std::{sync::Arc, time::Duration};
pub fn router(app: Arc<App>) -> axum::Router {
    router_with_monitoring(app, Default::default())
}

pub fn router_with_monitoring(
    app: Arc<App>,
    monitoring: crate::telemetry::Monitoring,
) -> axum::Router {
    let metrics = Arc::new(crate::telemetry::Metrics::new(monitoring));
    let rpc_router = rpc::router(app.clone());
    let rpc_service = rpc_router
        .into_axum_service()
        .with_limits(
            connectrpc::Limits::default()
                .with_max_message_size(2_097_152)
                .with_max_request_body_size(131072),
        )
        .with_deadline_policy(
            connectrpc::DeadlinePolicy::new()
                .with_default_timeout(Duration::from_secs(7))
                .with_max(Duration::from_secs(10)),
        );
    let mut routes = axum::Router::new();
    if metrics.collector_enabled() {
        routes = routes.route("/internal/metrics", get(crate::telemetry::collector));
    }
    if crate::work::enabled(&app) {
        routes = routes
            .route("/api/v1/work/{operation}", post(crate::work::handle))
            .route("/api/v1/anchor/{operation}", post(crate::anchor::handle))
            .route("/api/v1/planning/{operation}", post(crate::pb4t::handle));
    }
    routes
        .route("/api/health", get(web::health))
        .route("/api/metrics", get(crate::telemetry::scrape))
        .route(
            "/api/v1/calendar/outlook-sync",
            post(crate::calendar::handle),
        )
        .route("/api/ready", get(web::ready))
        .route("/auth/login", get(web::oidc_login))
        .route("/auth/callback", get(web::callback))
        .route("/auth/session", get(web::session))
        .route("/auth/refresh", post(web::renew))
        .route("/auth/logout", post(web::logout))
        .route(
            "/api/v1/settings/{operation}",
            post(crate::settings::handle),
        )
        .route("/api/v1/auth/session", get(crate::accounts::profile))
        .route(
            "/api/v1/account/settings",
            patch(crate::accounts::save_settings),
        )
        .route("/api/v1/users", get(crate::accounts::users))
        .route("/api/v1/users/{id}", patch(crate::accounts::update_user))
        .route(
            "/api/v1/responsibilities",
            get(crate::responsibilities::get).post(crate::responsibilities::create),
        )
        .route(
            "/api/v1/responsibilities/{id}",
            patch(crate::responsibilities::edit),
        )
        .route("/api/v1/briefing", post(crate::briefing::handle))
        .route(
            "/api/v1/briefing/responsibilities",
            get(crate::responsibilities::get).post(crate::responsibilities::create),
        )
        .route(
            "/api/v1/briefing/responsibilities/{id}",
            patch(crate::responsibilities::edit),
        )
        .route("/api/v1/briefing/commands", get(crate::briefing::commands))
        .route("/api/v1/account/commands", get(crate::briefing::commands))
        .route("/api/v1/commands/list", post(crate::commands::list))
        .route("/api/v1/xnet/{operation}", post(crate::xnet::handle))
        .route("/api/v1/changes/list", post(crate::changes::list))
        .route("/api/v1/changes/review", post(crate::changes::review))
        .route(
            "/api/v1/changes/review-all",
            post(crate::changes::review_all),
        )
        .route(
            "/api/v1/changes/demo-reset",
            post(crate::changes::demo_reset),
        )
        .route(
            "/api/v1/watch-context/{operation}",
            post(crate::watch_context::handle),
        )
        .route("/api/v1/source/status", get(crate::api::status))
        .route("/api/v1/messages/{operation}", post(crate::api::read))
        .route("/api/v1/summary", post(crate::summary::handle))
        .route(
            "/api/v1/account/interests",
            patch(crate::recommendations::save),
        )
        .route("/api/v1/recommendations", get(crate::recommendations::list))
        .route(
            "/api/v1/message-drafts",
            get(crate::builder::list).post(crate::builder::save),
        )
        .route(
            "/api/v1/notifications/{operation}",
            post(crate::notifications::handle),
        )
        .route("/__ark/mock-whoami", get(web::whoami))
        .route("/__ark/mock-roles", get(web::roles))
        .route("/__ark/mock-login", get(web::login_page).post(web::login))
        .fallback_service(rpc_service)
        .layer(axum::extract::DefaultBodyLimit::max(131072))
        .layer(middleware::from_fn_with_state(app.clone(), same_origin))
        .with_state(app)
        .layer(middleware::from_fn_with_state(
            Arc::new(tokio::sync::Semaphore::new(8)),
            bounds,
        ))
        .layer(axum::Extension(metrics.clone()))
        .layer(middleware::from_fn_with_state(
            metrics,
            crate::telemetry::observe,
        ))
}
async fn same_origin(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    if !matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    ) {
        let origin = request
            .headers()
            .get("origin")
            .and_then(|v| v.to_str().ok());
        if origin != Some(app.config.auth.public_url.as_str()) {
            return Error::new("permission_denied", "Same-origin request required").into_response();
        }
    }
    next.run(request).await
}
async fn bounds(
    State(limit): State<Arc<tokio::sync::Semaphore>>,
    request: Request,
    next: Next,
) -> Response {
    let Ok(_permit) = limit.try_acquire_owned() else {
        return Error::new(
            "resource_exhausted",
            "Request concurrency bound reached; retry shortly",
        )
        .into_response();
    };
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        "cache-control",
        axum::http::HeaderValue::from_static("no-store"),
    );
    response.headers_mut().insert(
        "x-content-type-options",
        axum::http::HeaderValue::from_static("nosniff"),
    );
    response
}
