//! Process-local counters and request spans. Never copy paths, query strings,
//! identities, payloads, cookies, or arbitrary headers to logs or metric labels.
use crate::{Error, Result, api::App, publisher::Status, settings};
use axum::{
    Extension,
    extract::{MatchedPath, Request, State},
    http::{HeaderMap, HeaderValue, header},
    middleware::Next,
    response::Response,
};
use opentelemetry::{
    Context, KeyValue,
    context::FutureExt,
    trace::{
        SpanContext, SpanId, SpanKind, TraceContextExt, TraceFlags, TraceId, TraceState, Tracer,
        TracerProvider,
    },
};
use opentelemetry_otlp::{WithExportConfig, WithHttpConfig};
use opentelemetry_sdk::{Resource, trace::SdkTracerProvider};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fmt::Write,
    io::Read,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;

/// Optional infrastructure adapters, constructed outside the Tokio runtime.
#[derive(Clone, Default)]
pub struct Monitoring {
    token_digest: Option<[u8; 32]>,
    provider: Option<SdkTracerProvider>,
}

impl Monitoring {
    pub fn from_env() -> Result<Self> {
        let token = std::env::var_os("PARSE_COMMAND_METRICS_TOKEN_FILE");
        let endpoint = std::env::var_os("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT");
        let endpoint = endpoint
            .as_ref()
            .map(|s| {
                s.to_str()
                    .ok_or_else(|| Error::config("Invalid OTLP endpoint"))
            })
            .transpose()?;
        Self::new(token.as_deref().map(Path::new), endpoint)
    }

    pub fn new(token_file: Option<&Path>, endpoint: Option<&str>) -> Result<Self> {
        Ok(Self {
            token_digest: token_file.map(read_digest).transpose()?,
            provider: endpoint.map(tracing_provider).transpose()?,
        })
    }

    pub fn shutdown(&self) {
        if let Some(provider) = &self.provider
            && provider
                .shutdown_with_timeout(Duration::from_secs(5))
                .is_err()
        {
            eprintln!("{}", json!({"event":"trace_shutdown_failed"}));
        }
    }
}

fn read_digest(file: &Path) -> Result<[u8; 32]> {
    let invalid = || Error::config("Invalid monitoring token file");
    let mut data = String::new();
    std::fs::File::open(file)
        .and_then(|f| f.take(131).read_to_string(&mut data))
        .map_err(|_| invalid())?;
    let token = data
        .strip_suffix("\r\n")
        .or_else(|| data.strip_suffix('\n'))
        .unwrap_or(&data);
    if !(32..=128).contains(&token.len())
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return Err(invalid());
    }
    Ok(Sha256::digest(token).into())
}

fn tracing_provider(endpoint: &str) -> Result<SdkTracerProvider> {
    let invalid = || Error::config("Expected an in-mesh or loopback OTLP HTTP traces endpoint");
    let url = reqwest::Url::parse(endpoint).map_err(|_| invalid())?;
    let host = url.host_str().ok_or_else(invalid)?;
    if url.scheme() != "http"
        || url.path() != "/v1/traces"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !(host == "127.0.0.1"
            || host == "[::1]"
            || (host.ends_with(".svc.cluster.local") && url.port() == Some(4318)))
    {
        return Err(invalid());
    }
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| invalid())?;
    let exporter = opentelemetry_otlp::SpanExporter::builder()
        .with_http()
        .with_endpoint(endpoint)
        .with_http_client(client)
        .build()
        .map_err(|_| Error::config("Could not configure OTLP trace export"))?;
    Ok(SdkTracerProvider::builder()
        .with_resource(
            Resource::builder_empty()
                .with_service_name("otis-server")
                .build(),
        )
        .with_batch_exporter(exporter)
        .build())
}

#[derive(Default)]
pub(crate) struct Metrics {
    monitoring: Monitoring,
    responses: [AtomicU64; 5],
    micros: AtomicU64,
}

impl Metrics {
    pub(crate) fn new(monitoring: Monitoring) -> Self {
        Self {
            monitoring,
            ..Self::default()
        }
    }
    pub(crate) fn collector_enabled(&self) -> bool {
        self.monitoring.token_digest.is_some()
    }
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
    Ok(exposition(&metrics, &app.status))
}

pub(crate) async fn collector(
    State(app): State<Arc<App>>,
    Extension(metrics): Extension<Arc<Metrics>>,
    headers: HeaderMap,
) -> Result<impl axum::response::IntoResponse> {
    let denied = || Error::new("unauthenticated", "Monitoring token required");
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let token = values
        .next()
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .ok_or_else(denied)?;
    let digest = metrics.monitoring.token_digest.ok_or_else(denied)?;
    if values.next().is_some() || !bool::from(digest.ct_eq(&Sha256::digest(token))) {
        return Err(denied());
    }
    Ok(exposition(&metrics, &app.status))
}

fn exposition(metrics: &Metrics, status: &Status) -> impl axum::response::IntoResponse + use<> {
    (
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        metrics.render(status),
    )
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

fn request_context(provider: &SdkTracerProvider, route: &str, incoming: Option<&str>) -> Context {
    let tracer = provider.tracer("otis.http");
    let mut base = Context::new();
    if let Some(raw) = incoming
        && let Some((trace, span)) = parent(raw)
    {
        // Deliberately exclude inbound baggage and vendor tracestate.
        base = base.with_remote_span_context(SpanContext::new(
            TraceId::from_hex(trace).unwrap(),
            SpanId::from_hex(span).unwrap(),
            TraceFlags::new(u8::from_str_radix(&raw[53..], 16).unwrap() & 1),
            true,
            TraceState::default(),
        ));
    }
    let span = tracer
        .span_builder(route.to_owned())
        .with_kind(SpanKind::Server)
        .with_attributes([KeyValue::new("http.route", route.to_owned())])
        .start_with_context(&tracer, &base);
    base.with_span(span)
}

/// Forward only the current span identity to our internal search service.
pub(crate) fn outgoing_traceparent() -> Option<String> {
    let context = Context::current();
    let span = context.span();
    let sc = span.span_context();
    sc.is_valid().then(|| {
        format!(
            "00-{}-{}-{:02x}",
            sc.trace_id(),
            sc.span_id(),
            u8::from(sc.is_sampled())
        )
    })
}

pub(crate) async fn observe(
    State(metrics): State<Arc<Metrics>>,
    request: Request,
    next: Next,
) -> Response {
    let start = Instant::now();
    let route = request.extensions().get::<MatchedPath>().cloned();
    let route = route
        .as_ref()
        .map_or("rpc_or_unmatched", MatchedPath::as_str);
    let probe = matches!(
        route,
        "/api/ready" | "/api/health" | "/api/metrics" | "/internal/metrics"
    );
    let incoming = request.headers().get("traceparent").cloned();
    let raw = incoming.as_ref().and_then(|s| s.to_str().ok());
    let context = metrics
        .monitoring
        .provider
        .as_ref()
        .filter(|_| !probe)
        .map(|p| request_context(p, route, raw));
    let mut response = if let Some(cx) = &context {
        next.run(request).with_context(cx.clone()).await
    } else {
        next.run(request).await
    };
    let micros = start.elapsed().as_micros() as u64;
    let status = response.status().as_u16();
    metrics.observe(status, micros);
    if status < 400 && probe {
        return response;
    }
    let incoming = raw.and_then(parent);
    let ids = if let Some(cx) = context {
        let span = cx.span();
        span.set_attribute(KeyValue::new(
            "http.response.status_code",
            i64::from(status),
        ));
        if status >= 500 {
            span.set_status(opentelemetry::trace::Status::error("Server error"));
        }
        let sc = span.span_context();
        let ids = (sc.trace_id().to_string(), sc.span_id().to_string());
        span.end();
        Some(ids)
    } else {
        crate::private::random_token().ok().map(|token| {
            (
                incoming.map_or(&token[..32], |pair| pair.0).to_owned(),
                token[32..48].to_owned(),
            )
        })
    };
    if let Some((trace, span)) = ids {
        response
            .headers_mut()
            .insert("x-request-id", HeaderValue::from_str(&span).unwrap());
        eprintln!(
            "{}",
            json!({"event":"http_request","route":route,"status":status,
            "trace_id":trace,"span_id":span,"parent_span_id":incoming.map(|pair|pair.1),"duration_us":micros})
        );
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_propagates_only_span_identity_within_request_scope() {
        let provider = SdkTracerProvider::builder().build();
        let trace = "0123456789abcdef0123456789abcdef";
        assert!(outgoing_traceparent().is_none());
        for sampled in ["00", "01"] {
            let raw = format!("00-{trace}-0123456789abcdef-{sampled}");
            let context = request_context(&provider, "/safe", Some(&raw));
            let _guard = context.attach();
            let header = outgoing_traceparent().unwrap();
            assert_eq!(parent(&header).unwrap().0, trace);
            assert_ne!(header, raw);
            assert!(header.ends_with(sampled));
        }
        assert!(outgoing_traceparent().is_none());
    }

    #[test]
    fn exporter_rejects_external_or_credential_bearing_addresses() {
        for url in [
            "http://public.example:4318/v1/traces",
            "http://token@127.0.0.1/v1/traces",
            "http://127.0.0.1/v1/traces?key=unsafe",
            "http://127.0.0.1/v1/traces#unsafe",
            "http://127.0.0.1/v1/logs",
            "http://otel.monitor.svc.cluster.local:8100/v1/traces",
        ] {
            assert!(tracing_provider(url).is_err(), "{url}");
        }
    }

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
