use parse_command_types::{Passage, PassageEmbeddingStatus, UtcTimestamp, Validate};
use serde_json::json;

#[test]
fn timestamp_preserves_nanoseconds_and_rejects_finer_precision() {
    let value = "2026-12-17T03:04:05.123456789Z";
    assert_eq!(UtcTimestamp::new(value).unwrap().as_str(), value);
    assert_eq!(
        UtcTimestamp::new("2026-12-17T03:04:05.1234567890Z")
            .unwrap_err()
            .rule,
        "precision_exceeds_nanoseconds"
    );
}

#[test]
fn only_ready_passages_have_vectors() {
    let mut passage:Passage=serde_json::from_value(json!({
        "id":format!("sha256:{}","a".repeat(64)),"message_id":format!("sha256:{}","b".repeat(64)),
        "revision":"demo-1","ordinal":1,"type":"CASREP","originator":"DEMO",
        "issued_at":null,"expires_at":null,"subject":null,
        "security":{"policy":"test","classification":null,"release_to":[],"status":"unvalidated"},
        "command_ids":[],"mentioned_units":[],"text":"Fictional passage","embedding_status":"pending"
    })).unwrap();
    passage.validate().unwrap();
    passage.embedding = Some(vec![0.5]);
    assert_eq!(passage.validate().unwrap_err().rule, "readiness");
    passage.embedding_status = PassageEmbeddingStatus::Ready;
    passage.validate().unwrap();
    passage.embedding = None;
    assert_eq!(passage.validate().unwrap_err().rule, "readiness");
}
