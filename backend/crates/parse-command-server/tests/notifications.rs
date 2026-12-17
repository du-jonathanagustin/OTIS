use parse_command_server::notifications::{self, Request};
use parse_command_state::Record;
use serde_json::json;
mod support;
#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn notifications_replay_without_duplicates_and_read_state_is_owner_scoped() {
    let store = support::store().await;
    let custody = support::store().await;
    for n in 1..=2 {
        let source = format!("body{n}@r1");
        let mut row = Record::new(
            "projection",
            &source,
            json!({"core":{"type":"OPTASK COMMS","originator":"EXAMPLE","subject":"Example"}}),
        );
        row.state = "published".into();
        custody.put(&row, None).await.unwrap();
        let mut event = Record::new(
            "publication_event",
            &n.to_string(),
            json!({"at":format!("2026-11-04T10:00:0{n}Z")}),
        );
        event.source = source;
        event.category = "message".into();
        event.owner = n.to_string();
        event.order = n;
        event.state = "publication_succeeded".into();
        custody.put(&event, None).await.unwrap();
    }
    custody.refresh().await.unwrap();
    notifications::sync(&store, &custody).await.unwrap();
    store.refresh().await.unwrap();
    let initial = notifications::execute(&store, "one", "list", Request::default())
        .await
        .unwrap();
    assert_eq!(initial["items"].as_array().unwrap().len(), 1);
    assert_eq!(initial["items"][0]["count"], 2);
    assert_eq!(initial["unread"], 1);
    assert_eq!(initial["items"][0]["at"], "2026-11-04T10:00:02.000000000Z");
    assert_eq!(initial["nextBefore"], serde_json::Value::Null);
    let members = notifications::execute(
        &store,
        "one",
        "members",
        Request {
            id: initial["items"][0]["id"].as_i64(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(members["items"].as_array().unwrap().len(), 2);
    assert_eq!(members["nextBefore"], serde_json::Value::Null);
    let older = notifications::execute(
        &store,
        "one",
        "members",
        Request {
            id: initial["items"][0]["id"].as_i64(),
            before: members["items"][0]["version"].as_i64(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(older["items"], json!([members["items"][1]]));
    assert_eq!(initial["catchingUp"], false);
    assert_eq!(
        store
            .list("notification_id", vec![], 10)
            .await
            .unwrap()
            .len(),
        1
    );
    store
        .update("notification_cursor", "publication_event", |old| {
            let mut row = old.unwrap().clone();
            row.order = 0;
            Ok(row)
        })
        .await
        .unwrap();
    notifications::sync(&store, &custody).await.unwrap();
    store.refresh().await.unwrap();
    let repeated = notifications::execute(&store, "one", "list", Request::default())
        .await
        .unwrap();
    assert_eq!(initial, repeated);
    notifications::execute(
        &store,
        "one",
        "read",
        Request {
            through: initial["watermark"].as_i64(),
            ..Request::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        notifications::execute(&store, "one", "list", Request::default())
            .await
            .unwrap()["unread"],
        0
    );
    assert_eq!(
        notifications::execute(&store, "two", "list", Request::default())
            .await
            .unwrap()["unread"],
        1
    );
    support::cleanup(&store).await;
    support::cleanup(&custody).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn repeated_fetch_failures_close_once_and_a_new_failure_starts_another_incident() {
    let store = support::store().await;
    let custody = support::store().await;
    for (n, state) in [
        "fetch_failed",
        "fetch_failed",
        "parsed",
        "duplicate",
        "fetch_failed",
    ]
    .into_iter()
    .enumerate()
    {
        let mut row = Record::new(
            "custody_event",
            &format!("e{n}"),
            json!({"at":format!("2026-11-04T10:00:0{n}Z"),"code":"fetch_failed"}),
        );
        row.owner = "mailbox".into();
        row.state = state.into();
        row.order = n as i64 + 1;
        custody.put(&row, None).await.unwrap();
    }
    custody.refresh().await.unwrap();
    notifications::sync(&store, &custody).await.unwrap();
    store.refresh().await.unwrap();
    let list = notifications::execute(&store, "one", "list", Request::default())
        .await
        .unwrap();
    let items = list["items"].as_array().unwrap();
    assert_eq!(items.len(), 3);
    assert_eq!(items[0]["kind"], "failed");
    assert!(items[0]["resolvedAt"].is_null());
    assert_eq!(items[1]["kind"], "recovered");
    assert_eq!(items[2]["detail"], "Email retrieval failed");
    assert_eq!(items[2]["resolvedAt"], items[1]["at"]);
    assert_eq!(items[1]["at"], "2026-11-04T10:00:02.000000000Z");
    let version = items[0]["version"].as_i64().unwrap();
    let mark = |v| Request {
        id: items[0]["id"].as_i64(),
        version: Some(v),
        ..Default::default()
    };
    assert!(
        notifications::execute(&store, "one", "read", mark(version + 1))
            .await
            .is_err()
    );
    notifications::execute(&store, "one", "read", mark(version))
        .await
        .unwrap();
    support::cleanup(&store).await;
    support::cleanup(&custody).await;
}
