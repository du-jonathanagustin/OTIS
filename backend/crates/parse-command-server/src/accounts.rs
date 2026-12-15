//! Profile metadata shares native authentication's stable user records and ownership.
pub use crate::private::{random_token, token_hash as digest};
use crate::{Error, Result, api::App};
use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use parse_command_application::accounts::{
    self, AssignmentChange, ChangeError, InvalidProfile, Role,
};
use parse_command_state::{Record, Store};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;

impl From<InvalidProfile> for Error {
    fn from(value: InvalidProfile) -> Self {
        match value {
            InvalidProfile::Invalid(reason) => Self::invalid(reason),
            InvalidProfile::AssignmentRequired => Self::new(
                "permission_denied",
                "Your account needs a station assignment from an administrator",
            ),
            InvalidProfile::RevisionExhausted => Self::new(
                "resource_exhausted",
                "Station assignment revision limit reached",
            ),
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub email: String,
    pub role: String,
    pub active: bool,
    pub created_at: String,
    pub last_login_at: Option<String>,
    pub previous_login_at: Option<String>,
    pub station_assignment: Option<crate::station::Assignment>,
    #[serde(serialize_with = "serialize_revision")]
    pub station_revision: u64,
}
// A decimal string round-trips through JavaScript even above Number.MAX_SAFE_INTEGER.
fn serialize_revision<S: serde::Serializer>(
    value: &u64,
    serializer: S,
) -> std::result::Result<S::Ok, S::Error> {
    serializer.collect_str(value)
}

impl User {
    pub fn permissions(&self) -> Vec<&'static str> {
        Role::from_account(&self.role, self.active)
            .permissions()
            .to_vec()
    }
    pub fn require(&self, permission: &str) -> Result<()> {
        if self.permissions().contains(&permission) {
            Ok(())
        } else {
            Err(Error::new(
                "permission_denied",
                "Your account does not have permission for this action",
            ))
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub timezone: String,
    pub calendar_refresh_seconds: u32,
    pub default_calendar_view: String,
    #[serde(default)]
    pub message_scope: crate::briefing::MessageScope,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            timezone: "UTC".into(),
            calendar_refresh_seconds: 30,
            default_calendar_view: "day".into(),
            message_scope: Default::default(),
        }
    }
}
impl Settings {
    pub fn validate(&self) -> Result<()> {
        if self.timezone.parse::<chrono_tz::Tz>().is_err() {
            return Err(Error::invalid(
                "Choose a supported timezone, refresh interval and calendar view",
            ));
        }
        accounts::validate_calendar(self.calendar_refresh_seconds, &self.default_calendar_view)?;
        self.message_scope.validate()?;
        Ok(())
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UserUpdate {
    #[serde(default, deserialize_with = "parse_revision")]
    expected_station_revision: Option<u64>,
    #[serde(default)]
    pub station_assignment: crate::station::AssignmentPatch,
}
fn parse_revision<'de, D: serde::Deserializer<'de>>(
    de: D,
) -> std::result::Result<Option<u64>, D::Error> {
    let raw = String::deserialize(de)?;
    raw.parse::<u64>()
        .ok()
        .filter(|n| n.to_string() == raw)
        .map(Some)
        .ok_or_else(|| serde::de::Error::custom("Expected a decimal station revision"))
}

impl UserUpdate {
    fn plan(self, current: u64) -> Result<Option<AssignmentChange>> {
        if matches!(
            self.station_assignment,
            crate::station::AssignmentPatch::Keep
        ) {
            return Ok(None);
        }
        let expected = self
            .expected_station_revision
            .ok_or_else(|| Error::invalid("Reload the user before updating their station"))?;
        if expected != current {
            return Err(Error::new(
                "aborted",
                "Station assignment changed. Reload the user before saving.",
            ));
        }
        Ok(AssignmentChange::plan(self.station_assignment, expected)?)
    }
}

pub async fn account(store: &Store, owner: &str) -> Result<User> {
    let doc = store
        .get("user", owner)
        .await?
        .ok_or_else(|| Error::new("not_found", "Account not found"))?;
    decode_user(&doc.record)
}
fn station_revision(payload: &Value) -> parse_command_state::Result<u64> {
    match payload.get("stationRevision") {
        // Accounts created before the first assignment have no revision yet.
        None if payload["stationAssignment"].is_null() => Ok(0),
        Some(value) => value
            .as_u64()
            .ok_or(parse_command_state::Error("state_revision")),
        None => Err(parse_command_state::Error("state_revision")),
    }
}
fn decode_user(row: &Record) -> Result<User> {
    let p = &row.payload;
    Ok(User {
        id: row.key.clone(),
        username: crate::private::text(p, "username").into(),
        display_name: p["displayName"]
            .as_str()
            .unwrap_or(crate::private::text(p, "username"))
            .into(),
        email: crate::private::text(p, "email").into(),
        role: row.category.clone(),
        active: p["enabled"] == true,
        created_at: crate::private::text(p, "created_at").into(),
        last_login_at: p["last_login"].as_str().map(str::to_owned),
        previous_login_at: p["previous_login"].as_str().map(str::to_owned),
        station_assignment: serde_json::from_value(p["stationAssignment"].clone())
            .map_err(|_| Error::unavailable())?,
        station_revision: station_revision(p)?,
    })
}
pub async fn preferences(store: &Store, owner: &str) -> Result<Settings> {
    let doc = store
        .get("user", owner)
        .await?
        .ok_or_else(Error::unavailable)?;
    let p = &doc.record.payload;
    let mut out: Settings = if p["accountSettings"].is_object() {
        serde_json::from_value(p["accountSettings"].clone()).map_err(|_| Error::unavailable())?
    } else {
        Settings::default()
    };
    out.timezone = p["timezone"].as_str().unwrap_or("UTC").into();
    Ok(out)
}
pub async fn profile(State(app): State<Arc<App>>, headers: HeaderMap) -> Result<Json<Value>> {
    let identity = app.headers_identity(&headers).await?;
    let mut user = account(&app.private.state, &identity.owner).await?;
    user.role = identity.role.clone();
    let settings = preferences(&app.private.state, &identity.owner).await?;
    let interests = crate::recommendations::preferences(&app, &identity.owner).await?;
    let window = crate::briefing::session_window(&app, &headers).await?;
    Ok(Json(
        json!({"authenticated":true,"planningDemo":crate::work::enabled(&app),"interests":interests,"authMode":app.config.auth.mode,"loginUrl":"/auth/login","permissions":user.permissions(),"user":user,"settings":settings,"login":window,"openBriefing":false,"stationAssignmentRequired":crate::station::required()?}),
    ))
}
pub async fn save_settings(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(settings): Json<Settings>,
) -> Result<Json<Value>> {
    let identity = app.headers_identity(&headers).await?;
    settings.validate()?;
    crate::responsibilities::resolve(
        &app.private.state,
        &settings.message_scope.responsibility_ids,
    )
    .await?;
    app.private
        .state
        .update("user", &identity.owner, |old| {
            let mut row = old
                .cloned()
                .ok_or(parse_command_state::Error("state_missing"))?;
            row.payload["timezone"] = json!(settings.timezone);
            row.payload["accountSettings"] = json!(settings);
            Ok(row)
        })
        .await?;
    Ok(Json(json!(settings)))
}
pub async fn users(State(app): State<Arc<App>>, headers: HeaderMap) -> Result<Json<Value>> {
    let identity = app.headers_identity(&headers).await?;
    crate::settings::admin(&identity)?;
    let docs = app.private.state.list("user", vec![], 1000).await?;
    // Search can lag a conditional update. Read current account records by key.
    let mut items = Vec::with_capacity(docs.len());
    for doc in docs {
        items.push(account(&app.private.state, &doc.record.key).await?);
    }
    Ok(Json(json!({"users":items})))
}
pub async fn update_user(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(update): Json<UserUpdate>,
) -> Result<Json<Value>> {
    let identity = app.headers_identity(&headers).await?;
    crate::settings::admin(&identity)?;
    let before = account(&app.private.state, &id).await?;
    let Some(change) = update.plan(before.station_revision)? else {
        return Ok(Json(json!({"user":before})));
    };
    if let Some(assignment) = change.assignment() {
        crate::responsibilities::resolve(
            &app.private.state,
            &assignment.details.responsibility_ids,
        )
        .await?;
    }
    let at = crate::private::now();
    let saved = app
        .private
        .state
        .update("user", &id, |old| {
            persist_assignment(old, &change, &identity.owner, &at)
        })
        .await?;
    Ok(Json(json!({"user":decode_user(&saved.record)?})))
}

fn persist_assignment(
    old: Option<&Record>,
    change: &AssignmentChange,
    actor: &str,
    at: &str,
) -> parse_command_state::Result<Record> {
    let mut row = old
        .cloned()
        .ok_or(parse_command_state::Error("state_missing"))?;
    let revision = station_revision(&row.payload)?;
    let epoch = row.payload["epoch"]
        .as_u64()
        .ok_or(parse_command_state::Error("state_epoch"))?;
    let next = change
        .next_epoch(revision, epoch)
        .map_err(|err| match err {
            ChangeError::Conflict => parse_command_state::Error("state_conflict"),
            ChangeError::EpochExhausted => parse_command_state::Error("state_capacity"),
        })?;
    row.payload["epoch"] = json!(next);
    row.payload["stationAssignment"] = json!(change.assignment());
    row.payload["stationRevision"] = json!(change.revision());
    append_access_event(
        &mut row,
        json!({"actor":actor,"at":at,"action":"profile_updated","stationAssignment":change.assignment()}),
    )?;
    Ok(row)
}

pub(crate) fn append_access_event(
    row: &mut Record,
    event: Value,
) -> parse_command_state::Result<()> {
    let history = &mut row.payload["access_audit"];
    if history.is_null() {
        *history = json!([]);
    }
    let events = history
        .as_array_mut()
        .ok_or(parse_command_state::Error("state_record"))?;
    if !accounts::can_record_access(events.len()) {
        return Err(parse_command_state::Error("access_audit_full"));
    }
    events.push(event);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn station_patch_requires_the_displayed_revision_even_after_removal() {
        let patch = |v| serde_json::from_value::<UserUpdate>(v).unwrap();
        assert!(patch(json!({})).plan(8).unwrap().is_none());
        assert_eq!(
            patch(json!({"stationAssignment":null}))
                .plan(8)
                .unwrap_err()
                .code,
            "invalid_argument"
        );
        assert_eq!(
            patch(json!({"stationAssignment":null,"expectedStationRevision":"7"}))
                .plan(8)
                .unwrap_err()
                .code,
            "aborted"
        );
        for invalid in [
            json!(null),
            json!("01"),
            json!("+1"),
            json!(7),
            json!("18446744073709551616"),
        ] {
            assert!(
                serde_json::from_value::<UserUpdate>(json!({"expectedStationRevision":invalid}))
                    .is_err()
            );
        }
        let change = patch(json!({"stationAssignment":null,"expectedStationRevision":"8"}))
            .plan(8)
            .unwrap()
            .unwrap();
        assert_eq!(change.revision(), 9);
        let row = Record::new(
            "user",
            "u",
            json!({"stationRevision":u64::MAX,"stationAssignment":null}),
        );
        assert_eq!(
            json!(decode_user(&row).unwrap())["stationRevision"],
            u64::MAX.to_string()
        );
    }

    #[test]
    fn mixed_audit_history_is_never_truncated_or_replaced() {
        let mut row = Record::new(
            "user",
            "u",
            json!({"epoch":0,"access_audit":vec![json!({"action":"revoke"});9_999]}),
        );
        let change = AssignmentChange::plan(crate::station::AssignmentPatch::Clear, 0)
            .unwrap()
            .unwrap();
        row = persist_assignment(Some(&row), &change, "admin", "time").unwrap();
        assert_eq!(row.payload["access_audit"][0]["action"], "revoke");
        assert_eq!(
            row.payload["access_audit"][9999]["action"],
            "profile_updated"
        );
        assert!(append_access_event(&mut row, json!({})).is_err());
        let next = AssignmentChange::plan(crate::station::AssignmentPatch::Clear, 1)
            .unwrap()
            .unwrap();
        assert!(persist_assignment(Some(&row), &next, "admin", "time").is_err());
        row.payload["access_audit"] = json!("malformed");
        assert!(append_access_event(&mut row, json!({})).is_err());
        assert_eq!(row.payload["access_audit"], "malformed");
    }

    #[test]
    fn corrupt_assignment_counters_cannot_reset_an_account() {
        let patch =
            serde_json::from_value::<UserUpdate>(json!({"stationAssignment":null})).unwrap();
        let change = AssignmentChange::plan(patch.station_assignment, 0)
            .unwrap()
            .unwrap();
        let initial = Record::new("user", "u", json!({"epoch":2}));
        assert_eq!(decode_user(&initial).unwrap().station_revision, 0);
        let first = persist_assignment(Some(&initial), &change, "actor", "time").unwrap();
        assert_eq!(first.payload["epoch"], 3);
        assert_eq!(first.payload["stationRevision"], 1);
        for invalid in [json!(null), json!(-1), json!(1.5), json!("0"), json!(false)] {
            let mut row = initial.clone();
            row.payload["stationRevision"] = invalid.clone();
            assert!(decode_user(&row).is_err());
            assert!(persist_assignment(Some(&row), &change, "actor", "time").is_err());
            let mut row = initial.clone();
            row.payload["epoch"] = invalid;
            assert!(persist_assignment(Some(&row), &change, "actor", "time").is_err());
        }
        assert!(station_revision(&json!({"stationAssignment":{"revision":1}})).is_err());
        let missing = Record::new("user", "u", json!({}));
        assert!(persist_assignment(Some(&missing), &change, "actor", "time").is_err());
    }

    #[test]
    fn absent_and_null_assignment_fields_have_distinct_effects() {
        let patch = |v| {
            serde_json::from_value::<UserUpdate>(v)
                .unwrap()
                .station_assignment
        };
        assert!(
            AssignmentChange::plan(patch(json!({})), 3)
                .unwrap()
                .is_none()
        );
        let change = AssignmentChange::plan(patch(json!({"stationAssignment":null})), 3)
            .unwrap()
            .unwrap();
        let row = Record::new(
            "user",
            "u",
            json!({"epoch":7,"stationRevision":3,"enabled":true,"access_audit":vec![json!({});100]}),
        );
        let saved = persist_assignment(Some(&row), &change, "admin", "time").unwrap();
        assert_eq!(saved.payload["epoch"], 8);
        assert_eq!(saved.payload["stationRevision"], 4);
        assert_eq!(saved.payload["access_audit"].as_array().unwrap().len(), 101);
        assert_eq!(saved.payload["access_audit"][100]["actor"], "admin");
        assert_eq!(saved.payload["enabled"], true);
        assert!(matches!(
            persist_assignment(Some(&saved), &change, "admin", "time"),
            Err(parse_command_state::Error("state_conflict"))
        ));
    }
}
