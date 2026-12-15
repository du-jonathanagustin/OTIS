use parse_command_parser_api::{ScanLimits, scan};

#[test]
fn administrative_export_retains_set_boundaries() {
    let example = include_str!("fixtures/genadmin.txt");
    let message = scan(
        example,
        ScanLimits {
            max_source_bytes: 4096,
            max_records: 6,
            max_set_bytes: 2100,
            max_fields_per_record: 6,
            max_total_fields: 20,
        },
    )
    .unwrap();
    assert_eq!(message.message_type(), "GENADMIN");
    assert!(message.diagnostics.is_empty());
    let ids: Vec<_> = message.records.iter().map(|r| r.set_id).collect();
    assert_eq!(ids, ["MSGID", "SUBJ", "REF", "POC", "AKNLDG", "RMKS"]);
    assert_eq!(message.records[1].fields[0].raw(), "Reading room hours");
    assert_eq!(message.records[2].fields[3].raw(), "151400ZDEC2026");
    assert_eq!(
        message.records[5].fields[0].raw(),
        "The library opens at 0900."
    );
}
