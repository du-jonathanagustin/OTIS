//! Process-local counters and request spans. Never copy paths, query strings,
//! identities, payloads, cookies, or arbitrary headers to logs or metric labels.
use crate::{Result, api::App, publisher::Status, settings};
use axum::{
    Extension,
    extract::{MatchedPath, Request, State},
    http::{HeaderMap, HeaderValue, header},
    middleware::Next,
    response::Response,
};
use serde_json::json;
use std::{
    fmt::Write,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::Instant,
};

#[derive(Default)]
pub(crate) struct Metrics {
    responses: [AtomicU64; 5],
    micros: AtomicU64,
}

impl Metrics {
    fn observe(&self, status: u16, elapsed: u64) {
        let class = (status / 100).clamp(1, 5);
        self.responses[usize::from(class - 1)].fetch_add(1, Relaxed);
        self.micros.fetch_add(elapsed, Relaxed);
    }

    fn render(&self, status: &Status) -> String {
        let mut out = String::from(
            "# HELP otis_http_requests_total HTTP responses by status class.\n\
             # TYPE otis_http_requests_total counter\n",
        );
        let mut count = 0;
        for (index, counter) in self.responses.iter().enumerate() {
            let n = counter.load(Relaxed);
            count += n;
            writeln!(
                out,
                "otis_http_requests_total{{class=\"{}xx\"}} {n}",
                index + 1
            )
            .unwrap();
        }
        out.push_str(
            "# HELP otis_http_request_duration_seconds Time to produce response headers in seconds.\n\
             # TYPE otis_http_request_duration_seconds summary\n",
        );
        writeln!(out, "otis_http_request_duration_seconds_count {count}").unwrap();
        writeln!(
            out,
            "otis_http_request_duration_seconds_sum {:.6}",
            self.micros.load(Relaxed) as f64 / 1_000_000.0
        )
        .unwrap();
        for (name, kind, help, value) in [
            (
                "otis_publication_ready",
                "gauge",
                "Whether the latest publication cycle succeeded.",
                u64::from(status.ready.load(Relaxed)),
            ),
            (
                "otis_model_ready",
                "gauge",
                "Whether the model passed its latest inference check.",
                u64::from(status.model.load(Relaxed)),
            ),
            (
                "otis_embedding_confirmation_failures_total",
                "counter",
                "Passage embedding checks that did not confirm readiness.",
                status.embedding_failures.load(Relaxed),
            ),
            (
                "otis_publication_failures_total",
                "counter",
                "Publication cycles that failed.",
                status.publication_failures.load(Relaxed),
            ),
        ] {
            writeln!(
                out,
                "# HELP {name} {help}\n# TYPE {name} {kind}\n{name} {value}"
            )
            .unwrap();
        }
        out
    }
}

pub(crate) async fn scrape(
    State(app): State<Arc<App>>,
    Extension(metrics): Extension<Arc<Metrics>>,
    headers: HeaderMap,
) -> Result<impl axum::response::IntoResponse> {
    settings::admin(&app.headers_identity(&headers).await?)?;
    Ok((
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        metrics.render(&app.status),
    ))
}

/// Accept only a complete W3C version 00 context. Start a new trace on malformed input.
fn parent(value: &str) -> Option<(&str, &str)> {
    let mut parts = value.split('-');
    let (version, trace, span, flags) =
        (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
    let hex = |s: &str, n| {
        s.len() == n
            && s.bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    };
    (version == "00"
        && parts.next().is_none()
        && hex(trace, 32)
        && hex(span, 16)
        && hex(flags, 2)
        && trace.bytes().any(|c| c != b'0')
        && span.bytes().any(|c| c != b'0'))
    .then_some((trace, span))
}

pub(crate) async fn observe(
    State(metrics): State<Arc<Metrics>>,
    request: Request,
    next: Next,
) -> Response {
    let start = Instant::now();
    let route = request.extensions().get::<MatchedPath>().cloned();
    let incoming = request.headers().get("traceparent").cloned();
    let mut response = next.run(request).await;
    let micros = start.elapsed().as_micros() as u64;
    let status = response.status().as_u16();
    metrics.observe(status, micros);
    let route = route
        .as_ref()
        .map_or("rpc_or_unmatched", MatchedPath::as_str);
    if status < 400 && matches!(route, "/api/ready" | "/api/health" | "/api/metrics") {
        return response;
    }
    if let Ok(token) = crate::private::random_token() {
        let context = incoming
            .as_ref()
            .and_then(|s| s.to_str().ok())
            .and_then(parent);
        let trace = context.map_or(&token[..32], |pair| pair.0);
        let span = &token[32..48];
        response
            .headers_mut()
            .insert("x-request-id", HeaderValue::from_str(span).unwrap());
        eprintln!(
            "{}",
            json!({"event":"http_request","route":route,"status":status,
            "trace_id":trace,"span_id":span,"parent_span_id":context.map(|pair|pair.1),"duration_us":micros})
        );
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_is_strict_and_never_accepts_header_suffixes() {
        let trace = "112233445566778899aabbccddeeff00";
        let span = "0123456789abcdef";
        let valid = format!("00-{trace}-{span}-01");
        assert_eq!(parent(&valid), Some((trace, span)));
        for malformed in [
            valid.to_uppercase(),
            format!("{valid}-extra"),
            valid.replace(trace, &"0".repeat(32)),
            valid.replace(span, &"0".repeat(16)),
            valid.replace("00-112", "01-112"),
            valid.replace("-01", "-zz"),
            valid.replace(trace, "ab"),
            valid.replace(span, "xyz"),
            format!("{valid} "),
        ] {
            assert!(parent(&malformed).is_none());
        }
    }

    #[test]
    fn metrics_have_fixed_labels_and_use_seconds() {
        let metrics = Metrics::default();
        metrics.observe(200, 100_000);
        metrics.observe(429, 23);
        metrics.observe(503, 900_000);
        let status = Status::default();
        status.ready.store(true, Relaxed);
        status.embedding_failures.store(7, Relaxed);
        let rendered = metrics.render(&status);
        let mut families = 0;
        for line in rendered.lines().filter(|line| line.starts_with("# TYPE ")) {
            let name = line.split_whitespace().nth(2).unwrap();
            let prefix = format!("# HELP {name} ");
            let help = rendered.lines().find_map(|s| s.strip_prefix(&prefix));
            assert!(help.is_some_and(|s| !s.is_empty()), "{name}");
            families += 1;
        }
        assert_eq!(families, 6);
        for line in [
            "otis_http_requests_total{class=\"2xx\"} 1",
            "otis_http_requests_total{class=\"4xx\"} 1",
            "otis_http_requests_total{class=\"5xx\"} 1",
            "otis_http_request_duration_seconds_count 3",
            "otis_http_request_duration_seconds_sum 1.000023",
            "otis_model_ready 0",
            "otis_publication_ready 1",
            "otis_embedding_confirmation_failures_total 7",
        ] {
            assert!(rendered.lines().any(|s| s == line), "{line}");
        }
    }
}
