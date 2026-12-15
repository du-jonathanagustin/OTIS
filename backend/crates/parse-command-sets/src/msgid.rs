use parse_command_parser_api::{
    MessageView, RecordView,
    linear::{field, fits, required},
};
use parse_command_types::{Security, SecurityClassification, SecurityStatus};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layout {
    Baseline,
    Extended,
}

/// Unknown standard-bearing editions cannot fall back to the older positional layout.
pub fn layout(input: &MessageView<'_>, edition: &str) -> Option<Layout> {
    let record = input.records.iter().find(|r| r.set_id == "MSGID")?;
    let second = required(record, 2).ok()?;
    if second == "MIL-STD-6040(SERIES)" {
        return (fits(record, 10, 11) && required(record, 3).ok()? == edition)
            .then_some(Layout::Extended);
    }
    (!second.starts_with("MIL-STD") && fits(record, 2, 6)).then_some(Layout::Baseline)
}

/// Decodes header text without granting authority or marking the source validated.
pub fn security(record: &RecordView<'_>) -> Security {
    let classification = match field(record, 10).as_str() {
        "UNCLASSIFIED" => Some(SecurityClassification::Unclassified),
        "CONFIDENTIAL" => Some(SecurityClassification::Confidential),
        "SECRET" => Some(SecurityClassification::Secret),
        "TOP SECRET" => Some(SecurityClassification::TopSecret),
        _ => None,
    };
    Security {
        policy: field(record, 9),
        classification,
        release_to: field(record, 11)
            .split_whitespace()
            .filter(|s| *s != "-")
            .map(str::to_owned)
            .collect(),
        status: if classification.is_some() {
            SecurityStatus::Unvalidated
        } else {
            SecurityStatus::Conflict
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use parse_command_parser_api::{ScanLimits, scan};
    #[test]
    fn exact_edition_and_optional_release_field() {
        let source = "MSGID/GENADMIN/MIL-STD-6040(SERIES)/EXAMPLE/LIBRARY/001/20261215T140000Z/-/-/TEST/UNCLASSIFIED/-//";
        let msg = scan(
            source,
            ScanLimits {
                max_source_bytes: 1024,
                max_set_bytes: 1024,
                max_records: 2,
                max_fields_per_record: 12,
                max_total_fields: 12,
            },
        )
        .unwrap();
        assert_eq!(layout(&msg.view(None), "EXAMPLE"), Some(Layout::Extended));
        assert_eq!(layout(&msg.view(None), "OTHER"), None);
        let record = &msg.records[0];
        assert!(required(record, 0).is_err());
        let info = security(record);
        assert_eq!(
            info.classification,
            Some(SecurityClassification::Unclassified)
        );
        assert_eq!(info.status, SecurityStatus::Unvalidated);
        assert!(info.release_to.is_empty());
    }
}
