//! Stage authored synthetic email through the existing durable MIME/parser API.
//! Run before the normal application server. Never accesses IMAP or sends mail.
use base64::Engine;
use parse_command_intake::{config::Config, journal::Receipt, service::Service};
use parse_command_server::{
    config::Config as ServerConfig,
    publisher::{Publisher, Status},
    work,
};
use parse_command_state::BlockingStore;
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

// CI needs real search documents but does not run an IMAP poller, a web
// server or an inference model. Keep this mode confined to the disposable node.
fn test_publisher(path: &Path, intake: &Config) -> Result<Publisher, Box<dyn std::error::Error>> {
    let store = BlockingStore::new(&intake.opensearch_url, &intake.custody_index)?;
    let (status, health) = store.run(store.store.request(
        reqwest::Method::GET,
        "/_cluster/health",
        None,
    ))?;
    if !status.is_success()
        || health["cluster_name"] != "otis-ci"
        || !matches!(health["status"].as_str(), Some("green" | "yellow"))
    {
        return Err("Expected a ready, isolated otis-ci cluster".into());
    }
    let mut server = ServerConfig::load(path)?;
    server.search = intake.opensearch_url.clone();
    server.intake = intake.clone();
    let file = tempfile::NamedTempFile::new()?;
    let bytes = br#"{"pre_tokenizer":{"type":"WhitespaceSplit"},"model":{"type":"WordLevel","vocab":{"[UNK]":0},"unk_token":"[UNK]"}}"#;
    std::fs::write(file.path(), bytes)?;
    server.tokenizer = file.path().to_owned();
    server.tokenizer_hash = format!("{:x}", Sha256::digest(bytes));
    Ok(Publisher::open(server, Status::default())?)
}

fn publish(
    publisher: Publisher,
    store: &BlockingStore,
    keys: &[&str],
) -> Result<(), Box<dyn std::error::Error>> {
    let cancelled = Arc::new(AtomicBool::new(false));
    let stop = cancelled.clone();
    let worker = std::thread::spawn(move || publisher.run(stop));
    let deadline = Instant::now() + Duration::from_secs(120);
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut pending = keys.to_vec();
        while let Some(key) = pending.last() {
            if worker.is_finished() || Instant::now() >= deadline {
                return Err("Synthetic publication did not complete".into());
            }
            if store
                .get("projection", key)?
                .is_some_and(|d| d.record.state == "published")
            {
                pending.pop();
            } else {
                std::thread::sleep(Duration::from_millis(250));
            }
        }
        Ok(())
    })();
    cancelled.store(true, Ordering::Relaxed);
    worker
        .join()
        .map_err(|_| "Synthetic publisher stopped unexpectedly")?;
    result
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args()
        .nth(1)
        .ok_or("usage: priority_scenario <isolated-intake.json> [--duplicate] [--anchor] [--publish-for-tests]")?;
    let flags: Vec<_> = std::env::args().skip(2).collect();
    if flags.iter().any(|flag| {
        !matches!(
            flag.as_str(),
            "--duplicate" | "--anchor" | "--publish-for-tests"
        )
    }) {
        return Err("Unknown priority_scenario option".into());
    }
    let duplicate = flags.iter().any(|flag| flag == "--duplicate");
    let mut config = Config::load(Path::new(&path))?;
    let publish_for_tests = flags.iter().any(|flag| flag == "--publish-for-tests");
    if publish_for_tests {
        config.opensearch_url = std::env::var("PARSE_COMMAND_TEST_OPENSEARCH_URL")?;
        config.validate()?;
    }
    if !config
        .custody_index
        .starts_with(".parse-command-priority-1-")
        || config.revision != "priority-1-demo-v1"
        || !matches!(
            reqwest::Url::parse(&config.opensearch_url)?.host_str(),
            Some("127.0.0.1" | "localhost")
        )
    {
        return Err(
            "Use a dedicated local priority-1 custody index and pinned scenario revision".into(),
        );
    }
    let publisher = publish_for_tests
        .then(|| test_publisher(Path::new(&path), &config))
        .transpose()?;
    let include_anchor = flags.iter().any(|flag| flag == "--anchor");
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../config/priority-1");
    let mut service = Service::open(config.clone())?;
    let mut sources: Vec<_> = work::bindings()?
        .into_iter()
        .map(|binding| (directory.clone(), binding))
        .collect();
    if include_anchor {
        let bindings: Vec<work::Binding> =
            serde_json::from_str(include_str!("../../../config/priority-2/sources.json"))?;
        sources.extend(
            bindings
                .into_iter()
                .map(|binding| (directory.with_file_name("priority-2"), binding)),
        );
    }
    for (index, (directory, binding)) in sources.iter().enumerate() {
        let body = std::fs::read(directory.join(&binding.file))?;
        let raw = format!(
            "From: scenario@example.invalid\r\nSubject: SUBJ: Fictional Meridian {}\r\nMessage-ID: <priority-1-{}@example.invalid>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n",
            binding.name,
            index,
            base64::engine::general_purpose::STANDARD.encode(&body)
        );
        service.journal.accept(
            &config,
            Receipt {
                validity: 20261110,
                uid: index as u32 + 1 + if duplicate { 100 } else { 0 },
                size: raw.len() as u32,
                raw: Some(raw.as_bytes()),
                state: "staged",
                code: None,
                received_at: "2026-11-10T08:05:00Z",
                server_received_at: Some("2026-11-10T08:04:00Z"),
            },
        )?;
    }
    service.process(&AtomicBool::new(false))?;
    if let Some(publisher) = publisher {
        let keys: Vec<_> = sources
            .iter()
            .map(|(_, binding)| binding.source_key.as_str())
            .collect();
        publish(publisher, &service.journal.store, &keys)?;
        println!("Published {} synthetic workflow records", keys.len());
        return Ok(());
    }
    println!("{}", service.journal.status()?);
    service.journal.export(std::io::stdout().lock())?;
    Ok(())
}
