//! Demo-only calendar writes; no mail or scheduling messages are sent.
use crate::contracts_generated::{
    CalendarSyncReply as SyncReply, CalendarSyncRequest as SyncRequest,
};
use crate::{Error, Result, api::App, config::DemoCalendar};
use axum::{
    Json,
    body::to_bytes,
    extract::{Request, State},
    http::HeaderMap,
};
use parse_command_application::calendar::{CalendarObject, MAX_BODY, split_calendar};
use std::{sync::Arc, time::Duration};

fn unavailable() -> Error {
    Error::new(
        "calendar_unavailable",
        "Mailbox calendar unavailable. Some events may have synced. Retrying uses the same event IDs.",
    )
}
pub async fn handle(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    request: Request,
) -> Result<Json<SyncReply>> {
    if app.config.auth.mode != "local_demo" {
        return Err(Error::new(
            "not_found",
            "Direct calendar sync is not configured",
        ));
    }
    let config = app
        .config
        .demo_calendar
        .as_ref()
        .ok_or_else(|| Error::new("not_found", "Direct calendar sync is not configured"))?;
    app.headers_identity(&headers).await?;
    if headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        != Some("application/json")
    {
        return Err(Error::invalid("Expected application/json"));
    }
    let bytes = to_bytes(request.into_body(), MAX_BODY)
        .await
        .map_err(|_| Error::new("payload_too_large", "Calendar request exceeds 128 KiB"))?;
    Ok(Json(sync_calendar(config, decode_request(&bytes)?).await?))
}

pub fn decode_request(bytes: &[u8]) -> Result<Vec<CalendarObject>> {
    if bytes.len() > MAX_BODY {
        return Err(Error::new(
            "payload_too_large",
            "Calendar request exceeds 128 KiB",
        ));
    }
    let request: SyncRequest =
        serde_json::from_slice(bytes).map_err(|_| Error::invalid("Expected only an ics string"))?;
    split_calendar(&request.ics).map_err(|_| {
        Error::invalid("Expected up to 500 distinct events in the OTIS calendar export format")
    })
}

async fn ensure_collection(client: &reqwest::Client, config: &DemoCalendar) -> Result<()> {
    let probe = || {
        client
            .request(
                reqwest::Method::from_bytes(b"PROPFIND").expect("static method"),
                config.url.clone(),
            )
            .basic_auth(&config.user, Some(&config.password))
            .header("Depth", "0")
    };
    let response = probe().send().await.map_err(|_| unavailable())?;
    if response.status().is_success() {
        return Ok(());
    }
    if response.status() != reqwest::StatusCode::NOT_FOUND {
        return Err(unavailable());
    }
    let status = client.request(reqwest::Method::from_bytes(b"MKCALENDAR").expect("static method"), config.url.clone())
        .basic_auth(&config.user, Some(&config.password))
        .header("Content-Type", "application/xml; charset=utf-8")
        .body("<?xml version=\"1.0\"?><c:mkcalendar xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\"><d:set><d:prop><d:displayname>OTIS</d:displayname><c:supported-calendar-component-set><c:comp name=\"VEVENT\"/></c:supported-calendar-component-set></d:prop></d:set></c:mkcalendar>")
        .send().await.map_err(|_| unavailable())?.status();
    // Another request may have created it between PROPFIND and MKCALENDAR.
    if status.is_success()
        || probe()
            .send()
            .await
            .map_err(|_| unavailable())?
            .status()
            .is_success()
    {
        Ok(())
    } else {
        Err(unavailable())
    }
}

pub async fn sync_calendar(
    config: &DemoCalendar,
    objects: Vec<CalendarObject>,
) -> Result<SyncReply> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| unavailable())?;
    let work = async {
        ensure_collection(&client, config).await?;
        let mut reply = SyncReply {
            synced: 0,
            created: 0,
            updated: 0,
            calendar: format!("{} · OTIS", config.user),
        };
        let mut pending = objects.into_iter();
        loop {
            let mut batch = tokio::task::JoinSet::new();
            for object in pending.by_ref().take(8) {
                let client = client.clone();
                let config = config.clone();
                batch.spawn(async move {
                    let url = config.url.join(&object.name).map_err(|_| unavailable())?;
                    client
                        .put(url)
                        .basic_auth(&config.user, Some(&config.password))
                        .header("Content-Type", "text/calendar; charset=utf-8")
                        .body(object.ics)
                        .send()
                        .await
                        .map(|r| r.status())
                        .map_err(|_| unavailable())
                });
            }
            if batch.is_empty() {
                break;
            }
            while let Some(result) = batch.join_next().await {
                match result.map_err(|_| unavailable())?? {
                    reqwest::StatusCode::CREATED => reply.created += 1,
                    reqwest::StatusCode::OK | reqwest::StatusCode::NO_CONTENT => reply.updated += 1,
                    _ => return Err(unavailable()),
                }
                reply.synced += 1;
            }
        }
        Ok(reply)
    };
    tokio::time::timeout(Duration::from_secs(10), work)
        .await
        .map_err(|_| unavailable())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_json_request() {
        assert!(decode_request(br#"{"ics":"","extra":true}"#).is_err());
        assert!(decode_request(br#"{"ics":5}"#).is_err());
        assert_eq!(
            decode_request(&vec![b'x'; MAX_BODY + 1]).unwrap_err().code,
            "payload_too_large"
        );
    }
}
