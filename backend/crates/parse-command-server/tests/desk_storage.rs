//! Exercise Watch Desk handlers against a fresh state index per test.
mod support;
use axum::{
    Form, Json,
    extract::{Query, State},
    http::{HeaderMap, header},
};
use parse_command_server::{builder, contracts_generated::BuilderSave, web, xnet};
use parse_command_state::Record;
use serde_json::json;

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn draft_revision_and_owner_are_checked_before_replacing_or_removing_text() {
    let app = support::app().await;
    let token = app.private.create_session("admin").await.unwrap();
    let mut headers = HeaderMap::new();
    headers.insert(
        header::COOKIE,
        format!("parse_command_session={token}").parse().unwrap(),
    );
    let input:BuilderSave=serde_json::from_value(json!({"remove":false,"draft":{"id":"","revision":0,"profile":"genadmin-1","fields":{
        "originator":"","serial":"","subject":"Example","referenceType":"","referenceOriginator":"","referenceDtg":"","referenceSerial":"","contact":"","acknowledgement":"","instructions":"","remarks":""
    }}})).unwrap();
    let save = |body| builder::save(State(app.clone()), headers.clone(), Json(body));
    let created = save(input.clone()).await.unwrap().0.items.remove(0);
    assert_eq!(created.revision, 1);
    assert!(!created.id.is_empty());
    assert_eq!(
        builder::list(State(app.clone()), headers.clone())
            .await
            .unwrap()
            .0
            .items,
        std::slice::from_ref(&created)
    );
    let mut edit = BuilderSave {
        draft: created,
        remove: false,
    };
    edit.draft.fields.subject = "Updated".into();
    let saved = save(edit.clone()).await.unwrap().0.items.remove(0);
    assert_eq!(saved.revision, 2);
    assert_eq!(save(edit).await.unwrap_err().code, "aborted");
    assert!(
        save(BuilderSave {
            draft: saved,
            remove: true
        })
        .await
        .unwrap()
        .0
        .items
        .is_empty()
    );
    let mut invalid = input;
    invalid.draft.profile = "unknown".into();
    assert!(save(invalid).await.is_err());
    app.private
        .state
        .update("message_drafts", "demo:dev-admin", |old| {
            let mut row = old.unwrap().clone();
            row.owner = "other".into();
            Ok(row)
        })
        .await
        .unwrap();
    assert!(builder::list(State(app.clone()), headers).await.is_err());
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn saved_read_windows_reject_a_changed_scope_and_oversized_replacements() {
    let app = support::app().await;
    let private = &app.private;
    let id = private
        .put_read_window("scope", &json!({"page":1}))
        .await
        .unwrap();
    private
        .save_read_window(&id, "scope", &json!({"page":2}))
        .await
        .unwrap();
    assert!(
        private
            .save_read_window(&id, "other", &json!({}))
            .await
            .is_err()
    );
    assert_eq!(
        private
            .save_read_window(&id, "scope", &json!("a".repeat(524288)))
            .await
            .unwrap_err()
            .code,
        "resource_exhausted"
    );
    assert_eq!(
        private.read_window(&id, "scope").await.unwrap(),
        json!({"page":2})
    );
    support::cleanup(&private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn arrival_labels_preserve_message_identity_and_skip_legacy_entries() {
    let app = support::app().await;
    let mut data = json!({"messages":[{"sourceMessageId":"a@r1"},{"sourceMessageId":"legacy:b"},{"sourceMessageId":"missing@r1"}],"meta":{}});
    app.custody
        .put(
            &Record::new(
                "projection",
                "a@r1",
                json!({"arrivals":{"LOW":{},"HIGH":{}}}),
            ),
            None,
        )
        .await
        .unwrap();
    xnet::view::decorate(&app.custody, &mut data).await.unwrap();
    assert_eq!(
        data["meta"]["arrivalNetworks"],
        json!({"a@r1":["HIGH","LOW"],"missing@r1":[]})
    );
    let mut empty = json!({"messages":[]});
    xnet::view::decorate(&app.custody, &mut empty)
        .await
        .unwrap();
    assert!(empty.get("meta").is_none());
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn demo_login_preserves_local_return_paths_and_secures_https_cookies() {
    let mut app = support::app().await;
    assert!(
        app.auth
            .begin("/calendar")
            .await
            .unwrap_err()
            .message
            .contains("OIDC is disabled")
    );
    let login = || serde_json::from_value(json!({"role":"viewer","return":"/calendar"})).unwrap();
    let response = web::oidc_login(State(app.clone()), Query(login()))
        .await
        .unwrap();
    assert_eq!(
        response.headers()[header::LOCATION],
        "/__ark/mock-login?return=%2Fcalendar"
    );
    for (url, secure) in [("http://localhost", false), ("https://localhost", true)] {
        std::sync::Arc::get_mut(&mut app)
            .unwrap()
            .config
            .auth
            .public_url = url.into();
        let result = web::login(State(app.clone()), Form(login())).await.unwrap();
        let cookie = result.headers()[header::SET_COOKIE].to_str().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            cookie.split(';').next().unwrap().parse().unwrap(),
        );
        let session = web::renew(State(app.clone()), headers).await.unwrap().0;
        assert_eq!(session["mode"], "local_demo");
        assert_eq!(session["identity"]["role"], "viewer");
        assert!(cookie.contains("HttpOnly"));
        assert_eq!(cookie.contains("; Secure"), secure);
    }
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn suggestion_writes_require_matching_source_and_a_fresh_settings_revision() {
    use parse_command_server::{
        api::role_identity,
        settings::{self, Request},
        watch_context,
    };
    use parse_command_types::{event_id, message_id};
    let app = support::app().await;
    let token = app.private.create_session("admin").await.unwrap();
    let actor = role_identity("admin").unwrap();
    let raw = "EXER/SYNTHETIC//";
    let id = message_id(raw);
    let key = format!("{id}@r1");
    let mut projection = Record::new(
        "projection",
        &key,
        json!({
            "core":{"id":id,"revision":"r1","type":"OPTASK COMMS","command_ids":["ship-a"]},
            "audits":[
              {"kind":"source_preserved","payload":{"source":{"raw_text":raw,"sha256":id.trim_start_matches("sha256:")}}},
              {"id":event_id(&[&id,"parse_completed"]),"kind":"parse_completed","recorded_at":"2026-11-05T00:00:00Z",
               "payload":{"profile":"observed-optask-extensions-v1","records":[{"set_id":"EXER","fields":[{"position":1,"raw_text":"SYNTHETIC","start_byte":5,"end_byte":14}]}]}}
            ]
        }),
    );
    projection.state = "published".into();
    app.custody.put(&projection, None).await.unwrap();
    app.custody.refresh().await.unwrap();
    let call = |op: &'static str, request| settings::execute(&app, &actor, op, request);
    let suggestions = call("suggestions", Request::default()).await.unwrap();
    assert_eq!(suggestions["limited"], false);
    let first = &suggestions["suggestions"][0];
    assert_eq!(first["values"], json!(["SYNTHETIC"]));
    let request = |revision: &serde_json::Value| Request {
        suggestion: Some(first["id"].as_str().unwrap().into()),
        revision: Some(revision.as_str().unwrap().into()),
        ..Default::default()
    };
    let mut headers = HeaderMap::new();
    headers.insert(
        header::COOKIE,
        format!("parse_command_session={token}").parse().unwrap(),
    );
    // Watch context tracks visible citations, while native Settings records the choice in its audit.
    let confirmed = watch_context::handle(
        State(app.clone()),
        axum::extract::Path("update".into()),
        headers.clone(),
        Json(serde_json::from_value(json!({"suggestionId":first["id"]})).unwrap()),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(
        confirmed["confirmations"]["operationName"]["sources"][0]["messageKey"],
        key
    );
    let read = || {
        watch_context::handle(
            State(app.clone()),
            axum::extract::Path("get".into()),
            headers.clone(),
            Json(serde_json::from_value(json!({})).unwrap()),
        )
    };
    assert_eq!(
        read().await.unwrap().0["context"]["operationName"],
        "SYNTHETIC"
    );
    app.custody
        .update("projection", &key, |old| {
            let mut row = old.unwrap().clone();
            row.state = "withdrawn".into();
            Ok(row)
        })
        .await
        .unwrap();
    assert_eq!(read().await.unwrap().0["context"]["operationName"], "");
    app.custody
        .update("projection", &key, |old| {
            let mut row = old.unwrap().clone();
            row.state = "published".into();
            Ok(row)
        })
        .await
        .unwrap();
    app.custody.refresh().await.unwrap();
    let suggestions = call("suggestions", Request::default()).await.unwrap();
    let saved = call("use-suggestion", request(&suggestions["revision"]))
        .await
        .unwrap();
    assert_eq!(saved["settings"]["operationName"], "SYNTHETIC");
    assert_eq!(
        call("dismiss-suggestion", request(&suggestions["revision"]))
            .await
            .unwrap_err()
            .code,
        "aborted"
    );
    let hidden = call("dismiss-suggestion", request(&saved["revision"]))
        .await
        .unwrap();
    assert!(
        call("use-suggestion", request(&hidden["revision"]))
            .await
            .is_err()
    );
    assert_eq!(
        call("suggestions", Request::default()).await.unwrap()["suggestions"],
        json!([])
    );
    support::cleanup(&app.private.state).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch with priority-1/2 parsed and published"]
async fn fictional_desk_preferences_filter_canonical_browse_and_decorate_the_results() {
    use parse_command_server::{
        api::{ReadRequest, role_identity},
        settings, work,
        xnet::model::DeskNetwork,
    };
    let mut app = support::app().await;
    std::sync::Arc::get_mut(&mut app)
        .unwrap()
        .config
        .intake
        .arrival_network = Some(parse_command_intake::network::Network::High);
    let viewer = role_identity("viewer").unwrap();
    app.private.create_session("viewer").await.unwrap();
    let key = work::bindings().unwrap()[0].source_key.clone();
    let (id, revision) = key.split_once('@').unwrap();
    let mut projection = Record::new(
        "projection",
        &key,
        json!({"core":{"id":id,"revision":revision},"arrivals":{"HIGH":{}}}),
    );
    projection.flags.push("arrival:HIGH".into());
    app.custody.put(&projection, None).await.unwrap();
    app.custody.refresh().await.unwrap();
    for network in [DeskNetwork::Low, DeskNetwork::High] {
        settings::execute(
            &app,
            &viewer,
            "save-preferences",
            settings::Request {
                desk_network: Some(network),
                timezone: Some("UTC".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let response = app
            .execute("list", ReadRequest::default(), &viewer.owner)
            .await
            .unwrap();
        if matches!(network, DeskNetwork::Low) {
            assert_eq!(response["messages"], json!([]));
        } else {
            assert_eq!(response["messages"].as_array().unwrap().len(), 1);
            assert_eq!(response["meta"]["arrivalNetworks"][&key], json!(["HIGH"]));
        }
    }
    support::cleanup(&app.private.state).await;
}

#[test]
fn server_rejects_unknown_commands_before_loading_configuration() {
    for args in [vec![], vec!["install", "missing.json"]] {
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_parse-command-server"))
            .args(args)
            .output()
            .unwrap();
        let error = String::from_utf8(output.stderr).unwrap();
        eprint!("{error}");
        assert!(!output.status.success());
        assert!(error.contains("usage: parse-command-server"));
    }
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn startup_checks_migration_and_waits_for_the_previous_writer() {
    use std::{
        process::{Command, Stdio},
        time::Duration,
    };
    let state = support::store().await;
    let custody = support::store().await;
    let path = std::env::temp_dir().join(format!("{}.json", custody.index()));
    let mut config: serde_json::Value =
        serde_json::from_str(include_str!("../../../config/demo-intake.json")).unwrap();
    config["custody_index"] = json!(custody.index());
    std::fs::write(&path, config.to_string()).unwrap();
    let launch = || {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_parse-command-server"));
        for (key, _) in std::env::vars_os() {
            if key.to_string_lossy().starts_with("PARSE_COMMAND_") {
                cmd.env_remove(key);
            }
        }
        cmd.env("PARSE_COMMAND_AUTH_MODE", "local_demo")
            .env("PARSE_COMMAND_REQUIRE_STATE_MIGRATION", "true")
            .env(
                "PARSE_COMMAND_OPENSEARCH_URL",
                std::env::var("PARSE_COMMAND_TEST_OPENSEARCH_URL").unwrap(),
            )
            .env("PARSE_COMMAND_STATE_INDEX", state.index())
            // Stop after acquisition, before workers run, with a deliberately mismatched tokenizer.
            .env("PARSE_COMMAND_TOKENIZER", &path)
            .env("PARSE_COMMAND_TOKENIZER_SHA256", "0".repeat(64))
            .arg("serve")
            .arg(&path)
            .stderr(Stdio::piped());
        cmd.spawn().unwrap()
    };
    let finish = |mut child: std::process::Child| {
        for _ in 0..100 {
            if child.try_wait().unwrap().is_some() {
                let output = child.wait_with_output().unwrap();
                let error = String::from_utf8(output.stderr).unwrap();
                eprint!("{error}");
                assert!(!output.status.success());
                return error;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        child.kill().unwrap();
        child.wait().unwrap();
        panic!("server did not stop at the startup guard")
    };
    let mut migration = Record::new("migration", "sqlite-to-opensearch-v1", json!({}));
    migration.state = "pending".into();
    let pending = state.put(&migration, None).await.unwrap();
    let blocked = finish(launch());
    assert!(
        blocked.contains("verified state migration is required"),
        "{blocked}"
    );
    assert!(
        custody
            .get("server_lease", "application")
            .await
            .unwrap()
            .is_none()
    );
    migration.state = "complete".into();
    state.put(&migration, Some(&pending)).await.unwrap();
    custody.put(&migration, None).await.unwrap();
    let mut lease = Record::new("server_lease", "application", json!({"token":"previous"}));
    lease.available = parse_command_state::epoch() + 60;
    let previous = custody.put(&lease, None).await.unwrap();
    let mut child = launch();
    tokio::time::sleep(Duration::from_millis(1300)).await;
    assert!(child.try_wait().unwrap().is_none());
    lease.available = 0;
    custody.put(&lease, Some(&previous)).await.unwrap();
    let stopped = finish(child);
    assert!(
        stopped.contains("Approved tokenizer checksum mismatch"),
        "{stopped}"
    );
    let current = custody
        .get("server_lease", "application")
        .await
        .unwrap()
        .unwrap();
    assert_ne!(current.record.payload["token"], "previous");
    assert!(current.record.available > parse_command_state::epoch());
    std::fs::remove_file(path).unwrap();
    support::cleanup(&state).await;
    support::cleanup(&custody).await;
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn watch_boundary_only_moves_after_a_visit_gap() {
    use chrono::{Duration, Utc};
    use parse_command_server::watch;
    let store = support::store().await;
    for (owner, age) in [("recent", 60), ("active", 600), ("returning", 3600)] {
        let last = watch::millis(Utc::now() - Duration::seconds(age));
        let original = json!({"since":"2026-01-01T00:00:00Z","basis":"turnover"});
        let row = Record::new(
            "user",
            owner,
            json!({"last_seen_at":last,"watch_since":original}),
        );
        store.put(&row, None).await.unwrap();
        watch::touch(&store, owner).await.unwrap();
        let after = store.get("user", owner).await.unwrap().unwrap();
        let payload = &after.record.payload;
        assert_eq!(
            payload[watch::LAST_SEEN] == last,
            age < watch::SEEN_INTERVAL
        );
        if age >= watch::VISIT_GAP {
            assert_eq!(
                payload[watch::PIN],
                json!({"since":last,"basis":"last_seen"})
            );
        } else {
            assert_eq!(payload[watch::PIN], original);
        }
    }
    support::cleanup(&store).await;
}

#[tokio::test]
async fn state_client_rejects_forbidden_creation_but_accepts_a_missing_delete_target() {
    use axum::{Router, http::StatusCode, routing::get};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let routes = Router::new().route(
        "/.parse-command-test-refused",
        get(|| async { (StatusCode::NOT_FOUND, Json(json!({}))) }).put(|| async {
            (
                StatusCode::FORBIDDEN,
                Json(json!({"error":{"type":"security_exception"}})),
            )
        }),
    );
    let routes = routes.route(
        "/.parse-command-test-refused/_doc/{id}",
        axum::routing::delete(|| async {
            (StatusCode::NOT_FOUND, Json(json!({"result":"not_found"})))
        }),
    );
    let server = tokio::spawn(async move { axum::serve(listener, routes).await.unwrap() });
    let store = parse_command_state::Store::new(&endpoint, ".parse-command-test-refused").unwrap();
    assert_eq!(store.provision().await.unwrap_err().0, "state_provision");
    let document = parse_command_state::Document {
        record: Record::new("test", "discard", json!({})),
        seq: 1,
        term: 1,
    };
    store.delete(&document).await.unwrap();
    server.abort();
}

#[test]
fn generated_acknowledgements_preserve_the_exercise_context_before_the_message_id() {
    let mut fields = json!({"outgoing":"DESK","letter":"A","type":"GENADMIN","originator":"EXAMPLE","dtg":"051200ZNOV2026","authority":"DESK","family":"ACTAGCY","response":"ACK","confirmed":true});
    let generate = |value: &serde_json::Value| {
        parse_command_server::preparation::prepare(&value.to_string(), true)
            .unwrap()
            .1
    };
    let plain = generate(&fields);
    assert!(plain.starts_with("MSGID/AKNLDG/DESK//"));
    fields["contextKind"] = json!("EXER");
    fields["context"] = json!("TRAINING");
    assert_eq!(generate(&fields), format!("EXER/TRAINING//\n{plain}"));
}

#[tokio::test]
#[ignore = "requires isolated OpenSearch test indices"]
async fn preparation_capacity_rejects_the_next_edit_without_replacing_the_saved_draft() {
    let app = support::app().await;
    let owner = "viewer";
    let source = "message";
    let state = &app.private.state;
    let key = parse_command_server::private::owned_key(owner, source);
    let mut record = Record::new(
        "preparation",
        &key,
        json!({"history":vec![json!({});10000],"fields_json":"original"}),
    );
    record.owner = owner.into();
    record.source = source.into();
    let original = state.put(&record, None).await.unwrap();
    assert!(
        app.private
            .save_preparation(owner, source, "{}", false)
            .await
            .is_err()
    );
    let after = state.get("preparation", &key).await.unwrap().unwrap();
    assert_eq!(after.seq, original.seq);
    assert_eq!(after.record.payload["fields_json"], "original");
    support::cleanup(state).await;
}
