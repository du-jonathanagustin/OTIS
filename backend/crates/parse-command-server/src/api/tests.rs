use super::Filters;
use parse_command_intake::demo::Command;
use serde_json::{Value, json};

const START: &str = "2026-01-01T12:00:00Z";
const END: &str = "2026-01-01T12:01:00Z";

#[test]
fn metadata_constraints_apply_together_with_alternatives_inside_each_field() {
    let filter = Filters {
        command_ids: vec!["office".into()],
        message_types: vec!["notice".into(), "memo".into()],
        originators: vec!["desk".into()],
        classifications: vec!["public".into()],
        casualty_serials: vec!["sample-1".into()],
        casualty_identifiers: vec!["ref-2".into()],
        ..Filters::default()
    };
    let record = json!({
        "command_ids": ["other", "office"], "type": "memo", "originator": "desk",
        "security": {"classification": "public"},
        "casualty": {"serial": "sample-1", "identifiers": ["ref-1", "ref-2"]}
    });
    assert!(filter.matches(&record).unwrap());
    for field in [
        "/command_ids/1",
        "/type",
        "/originator",
        "/security/classification",
        "/casualty/serial",
        "/casualty/identifiers/1",
    ] {
        let mut changed = record.clone();
        *changed.pointer_mut(field).unwrap() = json!("different");
        assert!(!filter.matches(&changed).unwrap(), "{field}");
    }
}

#[test]
fn timeline_expands_only_selected_roster_names_and_preserves_other_filters() {
    assert_eq!(
        Filters::default().validate().unwrap(),
        json!([{"match_all":{}}])
    );
    let roster = [Command {
        id: "office".into(),
        name: "Main Office".into(),
        short_label: "MO".into(),
        group: "sample".into(),
        color_index: 0,
        is_own_ship: false,
    }];
    let mut filter = Filters {
        command_ids: vec!["office".into()],
        unassigned_only: true,
        message_types: vec!["memo".into()],
        ..Filters::default()
    };
    let office = json!({"terms":{"command_ids":["office"]}});
    let unassigned = json!({"bool":{"must_not":[{"exists":{"field":"command_ids"}}]}});
    let kind = json!({"terms":{"type":["memo"]}});
    let names = json!({"nested":{"path":"movements","query":{"bool":{
        "minimum_should_match":1,"should":[
            {"term":{"movements.unit_names":{"value":"Main Office","case_insensitive":true}}},
            {"term":{"movements.unit_names":{"value":"MO","case_insensitive":true}}}
        ]
    }}}});
    assert_eq!(
        filter.validate().unwrap(),
        json!([
            {"bool":{"should":[office,unassigned],"minimum_should_match":1}},kind
        ])
    );
    assert_eq!(
        filter.timeline_validate(&roster).unwrap(),
        json!([
            kind,{"bool":{"should":[office,names,unassigned],"minimum_should_match":1}}
        ])
    );
    filter.unassigned_only = false;
    assert_eq!(
        filter.timeline_validate(&[]).unwrap(),
        json!([
            kind,{"bool":{"should":[office],"minimum_should_match":1}}
        ])
    );
    filter.command_ids.clear();
    filter.unassigned_only = true;
    assert_eq!(
        filter.timeline_validate(&roster).unwrap(),
        json!([
            kind,{"bool":{"should":[unassigned],"minimum_should_match":1}}
        ])
    );
}

#[test]
fn issue_time_filters_include_the_start_and_exclude_the_end() {
    let filter = Filters {
        issued_from: Some(START.into()),
        issued_to: Some(END.into()),
        ..Filters::default()
    };
    for (at, expected) in [
        ("2026-01-01T11:59:59.999999999Z", false),
        ("2026-01-01T13:00:00+01:00", true),
        ("2026-01-01T12:00:59.999Z", true),
        (END, false),
    ] {
        assert_eq!(
            filter.matches(&json!({"issued_at":at})).unwrap(),
            expected,
            "{at}"
        );
    }
    assert!(!filter.matches(&Value::Null).unwrap());
}

#[test]
fn nested_filters_require_one_matching_record_within_the_window() {
    let mut filter = Filters {
        movement_locations: vec!["OFFICE".into()],
        movement_units: vec!["clerks".into()],
        movement_from: Some(START.into()),
        movement_to: Some(END.into()),
        ..Filters::default()
    };
    let mut record = json!({"movements":[
        {"location":"office", "unit_names":["Clerks"], "effective_at":END},
        {"location":"lobby", "unit_names":["Clerks"], "effective_at":START}
    ]});
    assert!(!filter.matches(&record).unwrap());
    record["movements"][0]["sail_arrival_at"] = json!(START);
    assert!(filter.matches(&record).unwrap());
    for invalid in [START, "2025-12-31T00:00:00Z"] {
        filter.movement_to = Some(invalid.into());
        assert_eq!(filter.validate().unwrap_err().code, "invalid_argument");
    }
    filter.movement_to = Some(END.into());
    filter.movement_units = vec!["clerks".into(); 32];
    assert!(filter.validate().is_ok());
    filter.movement_units.push("one too many".into());
    assert_eq!(filter.validate().unwrap_err().code, "invalid_argument");
    filter.movement_units = vec!["é".repeat(128)];
    assert!(filter.validate().is_ok());
    filter.movement_units[0].push('x');
    assert_eq!(filter.validate().unwrap_err().code, "invalid_argument");
}

#[test]
fn nested_time_ranges_compare_instants_regardless_of_source_precision() {
    let filter = Filters {
        movement_from: Some("2026-01-01T12:00:00.100Z".into()),
        movement_to: Some("2026-01-01T12:00:00.500Z".into()),
        ..Filters::default()
    };
    for (at, expected) in [
        (START, false),
        ("2026-01-01T12:00:00.100Z", true),
        ("2026-01-01T12:00:00.490Z", true),
        ("2026-01-01T12:00:00.500Z", false),
        ("2026-01-01T12:00:00.1Z", true),
        ("2026-01-01T12:00:00.50Z", false),
    ] {
        let record = json!({"movements":[{"effective_at":at}]});
        assert_eq!(filter.matches(&record).unwrap(), expected, "{at}");
    }

    let before = Filters {
        movement_to: filter.movement_to.clone(),
        ..Filters::default()
    };
    let after = Filters {
        movement_from: filter.movement_to,
        ..Filters::default()
    };
    let record = json!({"movements":[{"effective_at":START}]});
    assert!(before.matches(&record).unwrap());
    assert!(!after.matches(&record).unwrap());
    let malformed = json!({"movements":[{"effective_at":"invalid"}]});
    assert!(!before.matches(&malformed).unwrap());
    assert!(!after.matches(&malformed).unwrap());
}
