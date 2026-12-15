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
    #[serde(skip)]
    pub station_revision: u64,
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
    #[serde(default)]
    pub station_assignment: crate::station::AssignmentPatch,
}
pub async fn account(store: &Store, owner: &str) -> Result<User> {
    let doc = store
        .get("user", owner)
        .await?
        .ok_or_else(|| Error::new("not_found", "Account not found"))?;
    decode_user(&doc.record)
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
        station_revision: p["stationRevision"].as_u64().unwrap_or(0),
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
    let Some(change) = AssignmentChange::plan(update.station_assignment, before.station_revision)?
    else {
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
    let revision = row.payload["stationRevision"].as_u64().unwrap_or(0);
    let epoch = row.payload["epoch"].as_u64().unwrap_or(0);
    let next = change
        .next_epoch(revision, epoch)
        .map_err(|err| match err {
            ChangeError::Conflict => parse_command_state::Error("state_conflict"),
            ChangeError::EpochExhausted => parse_command_state::Error("state_capacity"),
        })?;
    row.payload["epoch"] = json!(next);
    row.payload["stationAssignment"] = json!(change.assignment());
    row.payload["stationRevision"] = json!(change.revision());
    let mut audit = row.payload["access_audit"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    audit.push(json!({"actor":actor,"at":at,"action":"profile_updated","stationAssignment":change.assignment()}));
    audit.drain(..audit.len().saturating_sub(accounts::ACCESS_HISTORY_LIMIT));
    row.payload["access_audit"] = json!(audit);
    Ok(row)
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(saved.payload["access_audit"].as_array().unwrap().len(), 100);
        assert_eq!(saved.payload["access_audit"][99]["actor"], "admin");
        assert_eq!(saved.payload["enabled"], true);
        assert!(matches!(
            persist_assignment(Some(&saved), &change, "admin", "time"),
            Err(parse_command_state::Error("state_conflict"))
        ));
    }
}
