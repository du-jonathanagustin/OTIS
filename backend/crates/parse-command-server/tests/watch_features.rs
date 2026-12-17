use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use parse_command_server::{
    accounts, briefing, changes, notifications, settings, station, watch_context,
};
use parse_command_state::Record;
use serde_json::{Value, json};
mod support;
fn scope(ids: Option<Vec<String>>) -> station::ResolvedScope {
    station::ResolvedScope {
        visibility: parse_command_application::accounts::Visibility::new(
            ids,
            false,
            Some(vec!["OPTASK COMMS".into()]),
        ),
        fingerprint: "station-a".into(),
        context: json!({}),
    }
}
fn core(id: &str, rev: &str, ship: &str) -> Value {
    json!({"id":parse_command_types::message_id(id),"revision":rev,"subject":id,"type":"OPTASK COMMS","originator":"FICTIONAL","command_ids":[ship],"issued_at":"2026-11-05T10:00:00Z"})
}
fn window() -> briefing::LoginWindow {
    briefing::LoginWindow {
        started_at: "2026-11-05T12:00:00Z".into(),
        previous_login_at: None,
        briefing_available: true,
        since: None,
        lower: None,
        upper: Some(2),
        window_id: "session-a".into(),
    }
}
#[test]
fn ledger_replay_is_immutable_and_frozen_windows_use_latest_revision_before_login() {
    let first =
        briefing::append(None, &core("one", "r1", "ship-a"), "2026-11-05T10:01:00Z").unwrap();
    let replay = briefing::append(
        Some(&first),
        &core("one", "r1", "ship-b"),
        "2026-11-05T11:00:00Z",
    )
    .unwrap();
    assert_eq!(first.payload, replay.payload);
    let second = briefing::append(
        Some(&first),
        &core("two", "r1", "ship-a"),
        "2026-11-05T10:02:00Z",
    )
    .unwrap();
    let revised = briefing::append(
        Some(&second),
        &core("one", "r2", "ship-b"),
        "2026-11-05T12:01:00Z",
    )
    .unwrap();
    let entries = revised.payload["entries"].as_array().unwrap();
    let result = briefing::read_page(
        entries,
        &window(),
        &scope(Some(vec!["ship-a".into()])),
        None,
    )
    .unwrap();
    assert_eq!(result["totalRecords"], 2);
    assert!(
        result["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["messageKey"] == format!("{}@r1", parse_command_types::message_id("one")))
    );
    let mut later = window();
    later.upper = Some(3);
    later.lower = Some(2);
    assert_eq!(
        briefing::read_page(entries, &later, &scope(None), None).unwrap()["totalRecords"],
        0,
        "reinterpretation is not a new body"
    );
    assert!(briefing::read_page(entries, &window(), &scope(None), Some("different:1")).is_err());
}
#[test]
fn station_filter_and_turnover_do_not_expose_other_stations_and_use_source_time() {
    let first =
        briefing::append(None, &core("one", "r1", "ship-a"), "2026-11-06T10:01:00Z").unwrap();
    let second = briefing::append(
        Some(&first),
        &core("two", "r1", "ship-b"),
        "2026-11-06T10:02:00Z",
    )
    .unwrap();
    let request: changes::Request = serde_json::from_value(
        json!({"since":"2026-11-05T09:00:00Z","until":"2026-11-05T11:00:00Z"}),
    )
    .unwrap();
    let result = changes::read_entries(
        second.payload["entries"].as_array().unwrap(),
        &request,
        &scope(Some(vec!["ship-a".into()])),
    )
    .unwrap();
    assert_eq!(result["items"].as_array().unwrap().len(), 1);
    assert_eq!(
        result["items"][0]["messageKey"],
        format!("{}@r1", parse_command_types::message_id("one"))
    );
    assert_eq!(
        result["hiddenCount"], 0,
        "other stations never appear in hidden counts"
    );
    assert_eq!(result["items"][0]["basis"], "source_issue_time");
    assert!(
        !scope(Some(vec!["ship-a".into()]))
            .matches(&core("b", "r1", "ship-b"))
            .unwrap()
    );
}
#[test]
fn preferences_use_iana_and_profile_writes_cannot_change_roles_or_active_state() {
    let mut prefs = accounts::Settings {
        timezone: "America/Chicago".into(),
        ..Default::default()
    };
    assert!(prefs.validate().is_ok());
    prefs.timezone = "local".into();
    assert!(prefs.validate().is_err());
    assert!(serde_json::from_value::<accounts::UserUpdate>(json!({"role":"admin"})).is_err());
    assert!(serde_json::from_value::<accounts::UserUpdate>(json!({"active":false})).is_err());
    assert_eq!(
        parse_command_server::web::shift_return("https://attacker.invalid"),
        "/shift?returnTo=%2Fcalendar"
    );
    assert_eq!(
        parse_command_server::web::shift_return("/settings"),
        "/shift?returnTo=%2Fsettings"
    );
    assert_eq!(
        parse_command_server::web::shift_return("/shift?returnTo=/calendar"),
        "/shift"
    );
}

#[test]
fn watch_context_uses_indexed_commands_without_demo_roster() {
    let snapshot: watch_context::Snapshot = serde_json::from_value(json!({
        "context":{"ownShipId":"","shipName":"","operationName":"","groupCommand":"","defaultShips":[],"turnoverUtc":["0400Z"]},
        "confirmations":{},"updatedBy":null,"updatedAt":null,"dismissed":[]
    })).unwrap();
    let request = || {
        serde_json::from_value(json!({"changes":[
            {"field":"ownShipId","values":["SHIP-REAL"]},
            {"field":"defaultShips","values":["unit:SHIP-REAL","unassigned:"]}
        ]}))
        .unwrap()
    };
    assert!(
        watch_context::update_with_commands(
            snapshot.clone(),
            request(),
            "admin",
            &Default::default(),
            false,
            &[]
        )
        .is_err()
    );
    let result = watch_context::update_with_commands(
        snapshot,
        request(),
        "admin",
        &Default::default(),
        false,
        &["SHIP-REAL".into()],
    )
    .unwrap();
    assert_eq!(result.context.own_ship_id, "SHIP-REAL");
    assert!(
        result
            .context
            .default_ships
            .contains(&"unit:SHIP-REAL".into())
    );
}
fn headers(token: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        "cookie",
        format!("parse_command_session={token}").parse().unwrap(),
    );
    headers
}
#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn native_profile_metadata_persists_and_station_profiles_only_narrow_preferences() {
    let app = support::app().await;
    let admin = app.private.create_session("admin").await.unwrap();
    let viewer = app.private.create_session("viewer").await.unwrap();
    app.private.state.put(&Record::new("responsibility","ops",json!({"id":"ops","name":"Operations","kind":"department","messageTypes":["OPTASK COMMS"]})),None).await.unwrap();
    let input:accounts::UserUpdate=serde_json::from_value(json!({"expectedStationRevision":"0","stationAssignment":{"shipName":"A","commandIds":["ship-a"],"department":"Ops","watchStation":"Watch","responsibilityIds":["ops"],"includeUnassigned":false}})).unwrap();
    let response = accounts::update_user(
        State(app.clone()),
        Path("demo:dev-user".into()),
        headers(&admin),
        Json(input),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(response["user"]["role"], "viewer");
    assert_eq!(response["user"]["stationRevision"], "1");
    let stale =
        serde_json::from_value(json!({"expectedStationRevision":"0","stationAssignment":null}))
            .unwrap();
    let conflict = accounts::update_user(
        State(app.clone()),
        Path("demo:dev-user".into()),
        headers(&admin),
        Json(stale),
    )
    .await
    .unwrap_err();
    assert_eq!(conflict.code, "aborted");
    assert!(
        app.private.session(&viewer).await.unwrap().is_none(),
        "assignment change revokes prior native session epoch"
    );
    let viewer = app.private.create_session("viewer").await.unwrap();
    let input = accounts::Settings {
        timezone: "Pacific/Honolulu".into(),
        message_scope: briefing::MessageScope {
            all_commands: false,
            command_ids: vec!["ship-a".into(), "ship-b".into()],
            include_unassigned: true,
            responsibility_ids: vec!["ops".into()],
        },
        ..Default::default()
    };
    let response = accounts::save_settings(State(app.clone()), headers(&viewer), Json(input))
        .await
        .unwrap()
        .0;
    assert_eq!(response["timezone"], "Pacific/Honolulu");
    let effective = station::effective_scope(&app.private, "demo:dev-user")
        .await
        .unwrap();
    assert_eq!(effective.visibility.commands().unwrap(), ["ship-a"]);
    assert!(!effective.visibility.includes_unassigned());
    assert!(!effective.matches(&core("other", "r1", "ship-b")).unwrap());
    let identity = parse_command_server::api::role_identity("viewer").unwrap();
    assert_eq!(
        settings::execute(&app, &identity, "preferences", settings::Request::default())
            .await
            .unwrap()["timezone"],
        "Pacific/Honolulu"
    );
    settings::execute(
        &app,
        &identity,
        "save-preferences",
        settings::Request {
            timezone: Some("America/New_York".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        accounts::preferences(&app.private.state, "demo:dev-user")
            .await
            .unwrap()
            .timezone,
        "America/New_York"
    );
    assert!(
        accounts::account(&app.private.state, "demo:dev-user")
            .await
            .unwrap()
            .permissions()
            .contains(&"draft:write")
    );
    let before = effective.fingerprint;
    app.private
        .state
        .update("responsibility", "ops", |old| {
            let mut row = old.unwrap().clone();
            row.payload["messageTypes"] = json!(["OTHER"]);
            Ok(row)
        })
        .await
        .unwrap();
    assert_ne!(
        before,
        station::effective_scope(&app.private, "demo:dev-user")
            .await
            .unwrap()
            .fingerprint
    );
    support::cleanup(&app.private.state).await;
}
#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn native_login_snapshot_does_not_advance_on_profile_reads() {
    let app = support::app().await;
    app.custody
        .update("availability_log", "committed", |old| {
            briefing::append(old, &core("one", "r1", "ship-a"), "2026-11-05T10:00:00Z")
        })
        .await
        .unwrap();
    let token = app.private.create_session("viewer").await.unwrap();
    briefing::capture(&app, &token).await.unwrap();
    let first = briefing::session_window(&app, &headers(&token))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(first.upper, Some(1));
    assert_eq!(first.lower, None);
    app.custody
        .update("availability_log", "committed", |old| {
            briefing::append(old, &core("two", "r1", "ship-a"), "2026-11-05T11:00:00Z")
        })
        .await
        .unwrap();
    briefing::capture(&app, &token).await.unwrap();
    let again = briefing::session_window(&app, &headers(&token))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(again.upper, Some(1));
    let result = accounts::profile(State(app.clone()), headers(&token))
        .await
        .unwrap()
        .0;
    assert_eq!(result["openBriefing"], false);
    let next = app.private.create_session("viewer").await.unwrap();
    briefing::capture(&app, &next).await.unwrap();
    let second = briefing::session_window(&app, &headers(&next))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(second.lower, Some(1));
    assert_eq!(second.upper, Some(2));
    assert_eq!(
        briefing::session_window(&app, &headers(&token))
            .await
            .unwrap()
            .unwrap()
            .upper,
        Some(1)
    );
    support::cleanup(&app.private.state).await;
}
#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn notification_counts_members_and_reads_are_scope_bound() {
    let app = support::app().await;
    for (id, ship) in [("one", "ship-a"), ("two", "ship-b")] {
        app.custody
            .update("availability_log", "committed", |old| {
                briefing::append(old, &core(id, "r1", ship), "2026-11-05T10:00:00Z")
            })
            .await
            .unwrap();
    }
    let mut notification = Record::new(
        "notification",
        "traffic:1",
        json!({"id":1,"kind":"traffic","count":2,"members":{"one":{"messageKey":format!("{}@r1", parse_command_types::message_id("one")),"subject":"Allowed","context":"A","at":"2026-11-05T10:00:00Z","version":1},"two":{"messageKey":format!("{}@r1", parse_command_types::message_id("two")),"subject":"Hidden","context":"B","at":"2026-11-05T10:01:00Z","version":2}}}),
    );
    notification.order = 2;
    app.private.state.put(&notification, None).await.unwrap();
    app.private
        .state
        .put(
            &Record::new("notification_id", "1", json!({"key":"traffic:1"})),
            None,
        )
        .await
        .unwrap();
    let mut counter = Record::new("counter", "notifications", json!({}));
    counter.order = 2;
    app.private.state.put(&counter, None).await.unwrap();
    app.private.state.refresh().await.unwrap();
    let a = scope(Some(vec!["ship-a".into()]));
    let list = notifications::execute_scoped(&app, "owner", "list", Default::default(), &a)
        .await
        .unwrap();
    assert_eq!(list["items"][0]["count"], 1);
    assert_eq!(list["items"][0]["context"], "A");
    assert_eq!(
        list["items"][0]["messageKey"],
        format!("{}@r1", parse_command_types::message_id("one"))
    );
    assert_eq!(list["nextBefore"], Value::Null);
    assert_eq!(list["items"][0]["version"], 1);
    assert_eq!(list["unread"], 1);
    assert!(!list.to_string().contains("Hidden"));
    let members = notifications::execute_scoped(
        &app,
        "owner",
        "members",
        notifications::Request {
            id: Some(1),
            ..Default::default()
        },
        &a,
    )
    .await
    .unwrap();
    assert_eq!(members["items"].as_array().unwrap().len(), 1);
    assert_eq!(members["nextBefore"], Value::Null);
    for (id, version) in [(1, 2), (2, 1)] {
        let request = notifications::Request {
            id: Some(id),
            version: Some(version),
            ..Default::default()
        };
        assert!(
            notifications::execute_scoped(&app, "owner", "read", request, &a)
                .await
                .is_err()
        );
    }
    notifications::execute_scoped(
        &app,
        "owner",
        "read",
        notifications::Request {
            id: Some(1),
            version: Some(1),
            ..Default::default()
        },
        &a,
    )
    .await
    .unwrap();
    notifications::execute_scoped(
        &app,
        "owner",
        "read",
        notifications::Request {
            through: Some(1),
            ..Default::default()
        },
        &a,
    )
    .await
    .unwrap();
    assert_eq!(
        notifications::execute_scoped(&app, "owner", "list", Default::default(), &a)
            .await
            .unwrap()["unread"],
        0
    );
    let mut b = scope(Some(vec!["ship-b".into()]));
    b.fingerprint = "station-b".into();
    assert_eq!(
        notifications::execute_scoped(&app, "owner", "list", Default::default(), &b)
            .await
            .unwrap()["unread"],
        1
    );
    support::cleanup(&app.private.state).await;
}
#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn watch_context_batches_validate_before_cas_and_preserve_server_actor() {
    let store = support::store().await;
    let snapshot = watch_context::read(&store, false).await.unwrap();
    let invalid=serde_json::from_value(json!({"changes":[{"field":"operationName","values":["SHOULD NOT SAVE"]},{"field":"turnoverUtc","values":["2400Z"]}]})).unwrap();
    assert!(
        watch_context::update(
            snapshot.clone(),
            invalid,
            "admin",
            &Default::default(),
            false
        )
        .is_err()
    );
    let request=serde_json::from_value(json!({"changes":[{"field":"operationName","values":["FICTIONAL"]},{"field":"turnoverUtc","values":["0400Z","0800Z"]}]})).unwrap();
    let updated = watch_context::update(
        snapshot,
        request,
        "verified-owner",
        &Default::default(),
        false,
    )
    .unwrap();
    store
        .put(
            &Record::new("watch_context", "shared", json!(updated)),
            None,
        )
        .await
        .unwrap();
    let saved = watch_context::read(&store, false).await.unwrap();
    assert_eq!(saved.updated_by.as_deref(), Some("verified-owner"));
    assert_eq!(saved.context.operation_name, "FICTIONAL");
    support::cleanup(&store).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn watch_context_and_native_settings_share_one_authoritative_cas_document() {
    let store = support::store().await;
    settings::bootstrap(&store).await.unwrap();
    let (mut native, before) = settings::shared(&store).await.unwrap();
    native.operation_name = "NATIVE SETTINGS".into();
    let mut row = before.record.clone();
    settings::apply(
        &mut row.payload,
        &native,
        "native-admin",
        &settings::revision(&before),
        None,
    )
    .unwrap();
    store.put(&row, Some(&before)).await.unwrap();
    let snapshot = watch_context::read(&store, false).await.unwrap();
    assert_eq!(snapshot.context.operation_name, "NATIVE SETTINGS");

    let request = serde_json::from_value(json!({"changes":[
        {"field":"operationName","values":["WATCH SETTINGS"]},
        {"field":"ownShipId","values":["TEST-01"]},
        {"field":"shipName","values":["Test ship"]},
        {"field":"groupCommand","values":["Test group"]},
        {"field":"defaultShips","values":["unit:TEST-01","unassigned:"]},
        {"field":"turnoverUtc","values":["0400Z","0800Z"]}
    ]}))
    .unwrap();
    let updated = watch_context::update_with_commands(
        snapshot,
        request,
        "watch-admin",
        &Default::default(),
        false,
        &["TEST-01".into()],
    )
    .unwrap();
    let (_, before) = settings::shared(&store).await.unwrap();
    watch_context::save(&store, updated.clone(), &before, "watch-admin")
        .await
        .unwrap();
    assert!(
        watch_context::save(&store, updated, &before, "stale-admin")
            .await
            .is_err()
    );
    let (mut native, doc) = settings::shared(&store).await.unwrap();
    assert_eq!(native.operation_name, "WATCH SETTINGS");
    assert_eq!(native.own_ship(), Some("TEST-01"));
    assert_eq!(native.turnover_utc, ["0400Z", "0800Z"]);
    assert_eq!(
        doc.record.payload["watch_context"]["confirmations"]["operationName"]["actor"],
        "watch-admin"
    );
    assert!(
        store
            .get("watch_context", "shared")
            .await
            .unwrap()
            .is_none()
    );

    native.operation_name = "NATIVE UPDATE".into();
    let mut row = doc.record.clone();
    settings::apply(
        &mut row.payload,
        &native,
        "native-admin",
        &settings::revision(&doc),
        None,
    )
    .unwrap();
    store.put(&row, Some(&doc)).await.unwrap();
    let snapshot = watch_context::read(&store, false).await.unwrap();
    assert_eq!(snapshot.context.operation_name, "NATIVE UPDATE");
    for field in [
        watch_context::Field::OwnShipId,
        watch_context::Field::ShipName,
        watch_context::Field::GroupCommand,
        watch_context::Field::DefaultShips,
    ] {
        assert!(snapshot.confirmations.contains_key(&field), "{field:?}");
    }
    assert!(
        !snapshot
            .confirmations
            .contains_key(&watch_context::Field::OperationName)
    );
    assert!(
        snapshot
            .confirmations
            .contains_key(&watch_context::Field::TurnoverUtc)
    );

    let (_, doc) = settings::shared(&store).await.unwrap();
    let mut row = doc.record.clone();
    settings::dismiss(&mut row.payload, "context:native-dismissal").unwrap();
    store.put(&row, Some(&doc)).await.unwrap();
    let mut snapshot = watch_context::read(&store, false).await.unwrap();
    assert!(
        snapshot
            .dismissed
            .contains(&"context:native-dismissal".into())
    );
    snapshot.dismissed.push("context:watch-dismissal".into());
    let (_, doc) = settings::shared(&store).await.unwrap();
    watch_context::save(&store, snapshot, &doc, "watch-admin")
        .await
        .unwrap();
    let (_, doc) = settings::shared(&store).await.unwrap();
    assert_eq!(
        doc.record.payload["dismissed"],
        json!(["context:native-dismissal", "context:watch-dismissal"])
    );
    support::cleanup(&store).await;
}

#[test]
fn ship_defaults_accept_thirty_two_units_plus_unassigned_and_require_explicit_hiding() {
    let snapshot: watch_context::Snapshot = serde_json::from_value(json!({
        "context":{"ownShipId":"","shipName":"","operationName":"","groupCommand":"","defaultShips":[],"turnoverUtc":["0400Z"]},
        "confirmations":{},"updatedBy":null,"updatedAt":null,"dismissed":[]
    })).unwrap();
    let commands: Vec<_> = (0..33).map(|i| format!("TEST-{i:02}")).collect();
    let update = |values: &[String], confirm| {
        let request = serde_json::from_value(
            json!({"field":"defaultShips","values":values,"confirmHideUnassigned":confirm}),
        )
        .unwrap();
        watch_context::update_with_commands(
            snapshot.clone(),
            request,
            "admin",
            &Default::default(),
            false,
            &commands,
        )
    };
    let mut ships: Vec<_> = commands
        .iter()
        .take(32)
        .rev()
        .map(|id| format!("unit:{id}"))
        .collect();
    assert!(update(&ships, false).is_err());
    assert!(update(&ships, true).is_ok());
    ships.push("unassigned:".into());
    let saved = update(&ships, false).unwrap();
    let mut expected = ships.clone();
    expected.sort();
    assert_eq!(saved.context.default_ships, expected);
    ships.push("unit:TEST-32".into());
    assert!(update(&ships, false).is_err());
}

#[test]
fn timeline_preserves_cancellations_unit_matching_and_unpaired_endpoints() {
    let roster = [parse_command_intake::demo::Command {
        id: "ship-1".into(),
        name: "USS Example".into(),
        short_label: "EX".into(),
        group: "TEST".into(),
        color_index: 0,
        is_own_ship: false,
    }];
    let core = json!({"id":"test","revision":"1","command_ids":[],
        "movements":[{"id":"m1","kind":"cancellation","unit_names":[]},
          {"id":"m2","unit_names":["USS EXAMPLE"],"action":"REPORT","activity":"ARRIVE"}],
        "activities":[{"id":"a1","type":"test","start_at":"2026-11-05T01:00:00Z"}]});
    let (_, review) = parse_command_server::presentation::timeline_with_roster(
        &core,
        "2026-11-05T00:00:00Z",
        "2026-11-06T00:00:00Z",
        10,
        &roster,
    )
    .unwrap();
    assert_eq!(review[0]["title"], "MOVEREP cancellation");
    assert_eq!(review[0]["unitMatchReview"], true);
    assert_eq!(review[1]["title"], "REPORT ARRIVE");
    assert_eq!(review[1]["placementIds"], json!(["ship-1"]));
    assert_eq!(review[1]["unitMatchReview"], false);
    assert_eq!(
        review[2]["timeDetails"],
        json!([{"endpoint":"start","at":"2026-11-05T01:00:00Z"}])
    );
}

#[test]
fn assigned_only_scopes_exclude_messages_without_commands() {
    let types = json!({"terms":{"type":["OPTASK COMMS"]}});
    assert_eq!(
        scope(None).search_filters().unwrap(),
        vec![json!({"exists":{"field":"command_ids"}}), types.clone()]
    );
    assert_eq!(
        scope(Some(vec!["ship-a".into()])).search_filters().unwrap(),
        vec![json!({"terms":{"command_ids":["ship-a"]}}), types]
    );
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn summaries_omit_payload_and_events_only_infer_unambiguous_units() {
    use parse_command_server::presentation::message;
    let app = support::app().await;
    let mut source = core("example", "r1", "ship-a");
    source["activities"] = json!([{"id":"a1","type":"test_activity"}]);
    let summary = message(&source, &app.private, false, None, None)
        .await
        .unwrap();
    assert!(summary.get("structuredPayloadJson").is_none());
    assert_eq!(summary["events"][0]["unit"], "ship-a");
    source["command_ids"] = json!(["ship-a", "ship-b"]);
    let detail = message(&source, &app.private, true, None, None)
        .await
        .unwrap();
    assert_eq!(detail["structuredPayloadJson"], source.to_string());
    assert!(detail["events"][0].get("unit").is_none());
    support::cleanup(&app.private.state).await;
}

#[test]
fn operation_suggestions_require_evidence_and_cannot_be_reused_after_dismissal() {
    use parse_command_server::context_metadata::{Metadata, Suggestion};
    let snapshot:watch_context::Snapshot=serde_json::from_value(json!({
        "context":{"ownShipId":"","shipName":"","operationName":"OLD","groupCommand":"","defaultShips":[],"turnoverUtc":["0400Z"]},
        "confirmations":{},"updatedBy":null,"updatedAt":null,"dismissed":[]
    })).unwrap();
    let suggestion=Suggestion{id:"s1".into(),field:"operationName",values:vec!["NEW".into()],
        sources:vec![serde_json::from_value(json!({"messageKey":"one@r1","auditId":"a","setId":"OPER","recordedAt":"2026-11-05T10:00:00Z","startByte":0,"endByte":10,"lineStart":1,"lineEnd":1})).unwrap()]};
    let mut metadata = Metadata {
        suggestions: vec![suggestion],
        limited: false,
    };
    let apply = |snapshot, body, meta: &Metadata| {
        watch_context::update(
            snapshot,
            serde_json::from_value(body).unwrap(),
            "admin",
            meta,
            false,
        )
    };
    let accept = json!({"suggestionId":"s1"});
    let dismiss = json!({"suggestionId":"s1","dismiss":true});
    let accepted = apply(snapshot.clone(), accept.clone(), &metadata).unwrap();
    assert_eq!(accepted.context.operation_name, "NEW");
    assert!(accepted.dismissed.is_empty());
    assert_eq!(
        accepted.confirmations[&watch_context::Field::OperationName].sources[0].audit_id,
        "a"
    );
    let dismissed = apply(snapshot.clone(), dismiss.clone(), &metadata).unwrap();
    assert_eq!(dismissed.context.operation_name, "OLD");
    assert_eq!(dismissed.dismissed, ["s1"]);
    assert!(apply(dismissed, accept.clone(), &metadata).is_err());
    let mut full = snapshot.clone();
    full.dismissed = (0..200).map(|i| format!("other-{i}")).collect();
    assert!(apply(full, dismiss, &metadata).is_err());
    for invalid in [
        json!({"suggestionId":"unknown"}),
        json!({"field":"shipName","values":["TEST"],"dismiss":true}),
        json!({"field":"shipName","values":["TEST"],"confirmHideUnassigned":true}),
        json!({"field":"defaultShips","values":["unassigned:"],"confirmHideUnassigned":true}),
    ] {
        assert!(apply(snapshot.clone(), invalid, &metadata).is_err());
    }
    metadata.suggestions[0].field = "shipName";
    assert!(apply(snapshot.clone(), accept.clone(), &metadata).is_err());
    metadata.suggestions[0].field = "operationName";
    metadata.suggestions[0].sources.clear();
    assert!(apply(snapshot, accept, &metadata).is_err());
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn watch_context_routes_separate_admin_writes_from_viewer_reads() {
    let app = support::app().await;
    let admin = app.private.create_session("admin").await.unwrap();
    let viewer = app.private.create_session("viewer").await.unwrap();
    let call = |op: &str, token: &str, body| {
        watch_context::handle(
            State(app.clone()),
            Path(op.into()),
            headers(token),
            Json(serde_json::from_value(body).unwrap()),
        )
    };
    let edit = json!({"field":"operationName","values":["EXAMPLE"]});
    assert_eq!(
        call("other", &admin, json!({})).await.unwrap_err().code,
        "not_found"
    );
    assert!(call("get", &admin, edit.clone()).await.is_err());
    assert!(call("update", &viewer, edit.clone()).await.is_err());
    let saved = call("update", &admin, edit).await.unwrap().0;
    assert_eq!(saved["context"]["operationName"], "EXAMPLE");
    assert_eq!(saved["suggestionState"], "not_requested");
    let read = call("get", &viewer, json!({"includeSuggestions":true}))
        .await
        .unwrap()
        .0;
    assert_eq!(read["canEdit"], false);
    assert_eq!(read["context"]["operationName"], "EXAMPLE");
    assert_eq!(read["suggestionState"], "available");
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn responsibility_names_are_unique_per_kind_and_edits_keep_the_profile_id() {
    use parse_command_server::responsibilities::{create, edit, get};
    let app = support::app().await;
    let admin = app.private.create_session("admin").await.unwrap();
    let viewer = app.private.create_session("viewer").await.unwrap();
    let input = |name: &str, kind: &str| {
        Json(
            serde_json::from_value(
                json!({"kind":kind,"name":name,"messageTypes":["OPTASK COMMS"]}),
            )
            .unwrap(),
        )
    };
    assert!(
        create(
            State(app.clone()),
            headers(&viewer),
            input("Ops", "department")
        )
        .await
        .is_err()
    );
    let created = create(
        State(app.clone()),
        headers(&admin),
        input("Ops", "department"),
    )
    .await
    .unwrap()
    .0;
    let id = created["item"]["id"].as_str().unwrap().to_owned();
    assert!(
        create(
            State(app.clone()),
            headers(&admin),
            input("OPS", "department")
        )
        .await
        .is_err()
    );
    let other = create(
        State(app.clone()),
        headers(&admin),
        input("Ops", "watch_role"),
    )
    .await
    .unwrap()
    .0;
    assert_ne!(other["item"]["id"], id);
    let updated = edit(
        State(app.clone()),
        Path(id.clone()),
        headers(&admin),
        input("OPS", "department"),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(updated["item"]["id"], id);
    let catalog = get(State(app.clone()), headers(&viewer)).await.unwrap().0;
    assert_eq!(catalog["items"].as_array().unwrap().len(), 2);
    assert_eq!(catalog["messageTypesLimited"], false);
    assert!(
        catalog["messageTypes"]
            .as_array()
            .unwrap()
            .contains(&json!("OPTASK COMMS"))
    );
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn legacy_reads_require_opt_in_and_only_detail_exposes_raw_text() {
    use parse_command_server::api::{Dataset, ReadRequest, read};
    let mut app = support::app().await;
    let key = "legacy:test";
    let viewer = app.private.create_session("viewer").await.unwrap();
    let owner = "demo:dev-user";
    let req = || ReadRequest {
        dataset: Dataset::Legacy,
        key: Some(key.into()),
        ..Default::default()
    };
    app.private.state.put(&Record::new("legacy_message",key,json!({"source_key":key,"subject":"Synthetic","raw_text":"Example","structured_payload_json":"{}","events":[{"id":1,"title":"Exercise","unit":"Demo","revisions":[{"id":2,"description":"Amended"}]}]})),None).await.unwrap();
    app.private.state.refresh().await.unwrap();
    assert!(app.scope(key, owner).await.is_err());
    assert!(app.execute("list", req(), owner).await.is_err());
    std::sync::Arc::get_mut(&mut app)
        .unwrap()
        .config
        .allow_fixtures = true;
    app.scope(key, owner).await.unwrap();
    assert_eq!(
        app.execute("similar", req(), owner).await.unwrap_err().code,
        "permission_denied"
    );
    let all = || ReadRequest { key: None, ..req() };
    assert!(app.execute("detail", all(), owner).await.is_err());
    let summary = app.execute("list", all(), owner).await.unwrap();
    assert_eq!(summary["messages"][0]["rawText"], "");
    assert!(
        summary["messages"][0]
            .get("structuredPayloadJson")
            .is_none()
    );
    let detail = read(
        State(app.clone()),
        Path("detail".into()),
        headers(&viewer),
        Json(req()),
    )
    .await
    .unwrap()
    .0;
    let event = &detail["messages"][0]["events"][0];
    assert_eq!(event["unit"], "Demo");
    assert!(event.get("location").is_none());
    assert_eq!(event["revisions"][0]["description"], "Amended");
    assert!(event["revisions"][0].get("sourceMessageId").is_none());
    assert_eq!(detail["messages"][0]["rawText"], "Example");
    assert_eq!(detail["messages"][0]["structuredPayloadJson"], "{}");
    let long = ReadRequest {
        query: "x".repeat(241),
        ..req()
    };
    assert!(
        read(
            State(app.clone()),
            Path("list".into()),
            headers(&viewer),
            Json(long)
        )
        .await
        .is_err()
    );
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn incompatible_recommendations_can_be_cleared_without_a_model() {
    use parse_command_server::{recommendations, search::MODEL_HASH};
    let app = support::app().await;
    let viewer = app.private.create_session("viewer").await.unwrap();
    for (model, size) in [("old-model", 384), (MODEL_HASH, 383)] {
        let row = Record::new(
            "interests",
            "demo:dev-user",
            json!({"preferences":{"tags":["topic"],"description":""},"model":model,"embedding":vec![0.;size]}),
        );
        app.private.state.put(&row, None).await.unwrap();
        let error = recommendations::list(State(app.clone()), headers(&viewer))
            .await
            .unwrap_err();
        assert!(error.message.contains("Save your interests again"));
        let clear = serde_json::from_value(json!({"tags":[],"description":"  "})).unwrap();
        let saved = recommendations::save(State(app.clone()), headers(&viewer), Json(clear))
            .await
            .unwrap()
            .0;
        assert!(saved.description.is_empty());
        assert!(
            recommendations::preferences(&app, "demo:dev-user")
                .await
                .unwrap()
                .is_none()
        );
    }
    support::cleanup(&app.private.state).await;
}

#[test]
fn briefing_pages_keep_the_latest_revision_and_reject_stale_or_foreign_tokens() {
    let mut entries:Vec<_>=(1..=21).map(|n|json!({"sequence":n,"core":core(&format!("item-{n}"),"r1","ship-a"),"messageKey":format!("item-{n}@r1")})).collect();
    entries
        .push(json!({"sequence":22,"core":core("item-1","r2","ship-a"),"messageKey":"item-1@r2"}));
    let mut login = window();
    login.upper = Some(22);
    let station = scope(None);
    let first = briefing::read_page(&entries, &login, &station, None).unwrap();
    assert_eq!(first["totalRecords"], 21);
    let token = first["nextPageToken"].as_str().unwrap();
    let second = briefing::read_page(&entries, &login, &station, Some(token)).unwrap();
    assert_eq!(second["items"][0]["messageKey"], "item-1@r2");
    assert!(second["nextPageToken"].is_null());
    assert!(briefing::read_page(&entries[..20], &login, &station, Some(token)).is_err());
    login.window_id = "new-session".into();
    assert!(briefing::read_page(&entries, &login, &station, Some(token)).is_err());
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn briefing_command_choices_are_sorted_and_flag_truncation() {
    let app = support::app().await;
    let token = app.private.create_session("viewer").await.unwrap();
    let entries: Vec<_> = (0..257)
        .rev()
        .map(|n| json!({"core":core(&format!("item-{n}"),"r1",&format!("ship-{n:03}"))}))
        .collect();
    let log = Record::new("availability_log", "committed", json!({"entries":entries}));
    app.custody.put(&log, None).await.unwrap();
    let result = briefing::commands(State(app.clone()), headers(&token))
        .await
        .unwrap()
        .0;
    assert_eq!(result["limited"], true);
    let ids = result["commandIds"].as_array().unwrap();
    assert_eq!(ids.len(), 256);
    assert_eq!(ids[0], "ship-000");
    assert_eq!(ids[255], "ship-255");
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn demo_roster_defaults_include_unassigned_but_do_not_authorize_own_ship() {
    let app = support::app_with_demo(true).await;
    let token = app.private.create_session("admin").await.unwrap();
    let request = |field: &str, values: Value| {
        serde_json::from_value(json!({"field":field,"values":values})).unwrap()
    };
    let snapshot = watch_context::read(&app.private.state, true).await.unwrap();
    assert!(
        watch_context::update_with_commands(
            snapshot,
            request("ownShipId", json!(["demo-meridian"])),
            "admin",
            &Default::default(),
            true,
            &[]
        )
        .is_err()
    );
    let ships = json!(["unit:demo-meridian", "unassigned:"]);
    let _ = watch_context::handle(
        State(app.clone()),
        Path("update".into()),
        headers(&token),
        Json(request("defaultShips", ships.clone())),
    )
    .await
    .unwrap();
    let list = parse_command_server::commands::list(
        State(app.clone()),
        headers(&token),
        Json(parse_command_server::commands::Request {}),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(
        list["defaultShips"],
        json!(["unassigned:", "unit:demo-meridian"])
    );
    support::cleanup(&app.private.state).await;
}
