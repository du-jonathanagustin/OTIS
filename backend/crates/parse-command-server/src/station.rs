//! Explicit station assignments constrain personal relevance; authorization roles stay separate.
use crate::{
    Error, Result, accounts::User, briefing::MessageScope, private::Private, responsibilities,
};
use parse_command_application::accounts::Visibility;
pub use parse_command_application::accounts::{Assignment, AssignmentInput, AssignmentPatch};
use parse_command_state::Store;
use serde_json::{Value, json};
use std::collections::BTreeSet;
#[derive(Clone, Debug)]
pub struct ResolvedScope {
    pub visibility: Visibility,
    pub fingerprint: String,
    pub context: Value,
}
fn types(profiles: &[responsibilities::Profile]) -> Vec<String> {
    profiles
        .iter()
        .flat_map(|p| p.message_types.iter().cloned())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}
pub async fn effective_scope(store: &Private, owner: &str) -> Result<ResolvedScope> {
    let user = crate::accounts::account(&store.state, owner).await?;
    let personal = crate::accounts::preferences(&store.state, owner)
        .await?
        .message_scope;
    resolve(&store.state, &user, &personal, required()?).await
}
pub fn required() -> Result<bool> {
    match std::env::var("PARSE_COMMAND_REQUIRE_STATION_ASSIGNMENT") {
        Err(std::env::VarError::NotPresent) => Ok(false),
        Ok(value) if value == "true" => Ok(true),
        Ok(value) if value == "false" => Ok(false),
        _ => Err(Error::config(
            "PARSE_COMMAND_REQUIRE_STATION_ASSIGNMENT must be true or false",
        )),
    }
}
pub async fn resolve(
    db: &Store,
    user: &User,
    personal: &MessageScope,
    required: bool,
) -> Result<ResolvedScope> {
    user.require("schedule:read")?;
    let assignment = user.station_assignment.as_ref().map(|a| &a.details);
    personal.validate_for(assignment, required)?;
    let selected = responsibilities::resolve(db, &personal.responsibility_ids).await?;
    let assigned_profiles = match assignment {
        Some(details) => responsibilities::resolve(db, &details.responsibility_ids).await?,
        None => Vec::new(),
    };
    let visibility = Visibility::resolve(
        assignment,
        personal,
        types(&assigned_profiles),
        types(&selected),
    );
    let context = json!({"stationAssignment":user.station_assignment,"effectiveScope": {
        "allCommands":visibility.commands().is_none(),
        "commandIds":visibility.commands().unwrap_or_default(),
        "includeUnassigned":visibility.includes_unassigned(),
        "messageTypes":visibility.message_types(),
        "matchNone":visibility.is_empty()
    }});
    let fingerprint = crate::accounts::digest(
        &json!({
            "owner":user.id, "revision":user.station_revision,
            "assignment":user.station_assignment, "personal":personal, "required":required,
            "assignedProfiles":assigned_profiles, "selectedProfiles":selected
        })
        .to_string(),
    );
    Ok(ResolvedScope {
        visibility,
        fingerprint,
        context,
    })
}
impl ResolvedScope {
    pub fn matches(&self, core: &Value) -> Result<bool> {
        let ids = core["command_ids"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        Ok(self
            .visibility
            .matches(ids.iter().map(Value::as_str), core["type"].as_str()))
    }
    pub fn search_filters(&self) -> Result<Vec<Value>> {
        if self.visibility.is_empty() {
            return Ok(vec![json!({"match_none":{}})]);
        }
        let mut filters = vec![];
        let unassigned = json!({"bool":{"must_not":[{"exists":{"field":"command_ids"}}]}});
        match self.visibility.commands() {
            None => {
                if !self.visibility.includes_unassigned() {
                    filters.push(json!({"exists":{"field":"command_ids"}}));
                }
            }
            Some([]) => filters.push(unassigned),
            Some(ids) => {
                if self.visibility.includes_unassigned() {
                    filters.push(json!({"bool":{"should":[{"terms":{"command_ids":ids}},unassigned],"minimum_should_match":1}}));
                } else {
                    filters.push(json!({"terms":{"command_ids":ids}}));
                }
            }
        }
        if let Some(types) = self.visibility.message_types() {
            filters.push(json!({"terms":{"type":types}}));
        }
        Ok(filters)
    }

    pub fn command_visible(&self, id: &str) -> bool {
        self.visibility.command_visible(id)
    }
    pub fn unrestricted(&self) -> bool {
        self.visibility.unrestricted()
    }
}
