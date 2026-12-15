//! Shared field access, layout checks and compact UTC timestamps.
use crate::{ErrorKind, FieldView, ParseFailure, RecordView, types::UtcTimestamp};
use std::borrow::Cow;

pub fn required<'a>(
    record: &'a RecordView<'_>,
    position: usize,
) -> Result<Cow<'a, str>, ParseFailure> {
    position
        .checked_sub(1)
        .and_then(|index| record.fields.get(index))
        .map(FieldView::normalized)
        .ok_or(ParseFailure::new(ErrorKind::MalformedInput, "missing_field").at(record.span.start))
}

pub fn field(record: &RecordView<'_>, position: usize) -> String {
    required(record, position).unwrap_or_default().into_owned()
}

pub fn fits(record: &RecordView<'_>, min: usize, max: usize) -> bool {
    (min..=max).contains(&record.fields.len()) && record.rows.is_empty()
}

pub fn arity(
    record: &RecordView<'_>,
    min: usize,
    max: usize,
    error: ParseFailure,
) -> Result<(), ParseFailure> {
    if fits(record, min, max) {
        Ok(())
    } else {
        Err(error.at(record.span.start))
    }
}

pub fn compact_utc(raw: &str) -> Result<UtcTimestamp, ParseFailure> {
    if !raw.is_ascii() || raw.len() != 16 || &raw[8..9] != "T" || !raw.ends_with('Z') {
        return Err(ParseFailure::new(ErrorKind::InvalidValue, "issue_format"));
    }
    UtcTimestamp::new(format!(
        "{}-{}-{}T{}:{}:{}Z",
        &raw[..4],
        &raw[4..6],
        &raw[6..8],
        &raw[9..11],
        &raw[11..13],
        &raw[13..15]
    ))
    .map_err(|_| ParseFailure::new(ErrorKind::InvalidValue, "issue_calendar"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compact_time_checks_format_and_calendar_without_an_implicit_clock() {
        assert_eq!(
            compact_utc("20240229T151000Z").unwrap().as_str(),
            "2024-02-29T15:10:00Z"
        );
        assert_eq!(
            compact_utc("20260229T151000Z").unwrap_err().code,
            "issue_calendar"
        );
        assert_eq!(compact_utc("2026é").unwrap_err().code, "issue_format");
    }
}
