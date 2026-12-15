//! Account access and station assignments. A personal selection can only narrow access.
use serde::{Deserialize, Deserializer, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Admin,
    Viewer,
    Disabled,
}
impl Role {
    pub fn from_account(role: &str, active: bool) -> Self {
        match (role, active) {
            ("admin", true) => Self::Admin,
            ("viewer", true) => Self::Viewer,
            _ => Self::Disabled,
        }
    }

    pub fn permissions(self) -> &'static [&'static str] {
        match self {
            Self::Admin => &["schedule:read", "draft:write", "users:manage"],
            Self::Viewer => &["schedule:read", "draft:write"],
            Self::Disabled => &[],
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum InvalidProfile {
    Invalid(&'static str),
    AssignmentRequired,
    RevisionExhausted,
}

pub fn validate_calendar(refresh: u32, view: &str) -> Result<(), InvalidProfile> {
    if !matches!(refresh, 0 | 30 | 60 | 300) || !matches!(view, "day" | "week" | "month") {
        return Err(InvalidProfile::Invalid(
            "Choose a supported timezone, refresh interval and calendar view",
        ));
    }
    Ok(())
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MessageScope {
    pub all_commands: bool,
    pub command_ids: Vec<String>,
    pub include_unassigned: bool,
    #[serde(default)]
    pub responsibility_ids: Vec<String>,
}
impl Default for MessageScope {
    fn default() -> Self {
        Self {
            all_commands: true,
            command_ids: vec![],
            include_unassigned: true,
            responsibility_ids: vec![],
        }
    }
}
impl MessageScope {
    pub fn validate(&self) -> Result<(), InvalidProfile> {
        if self.command_ids.len() > 32
            || self
                .command_ids
                .iter()
                .any(|id| id.trim().is_empty() || id.len() > 256)
        {
            return Err(InvalidProfile::Invalid(
                "Select at most 32 exact command IDs of at most 256 bytes",
            ));
        }
        if self.responsibility_ids.len() > 32
            || self.responsibility_ids.iter().any(|id| {
                id.trim().is_empty() || id.len() > 128 || id.chars().any(char::is_control)
            })
        {
            return Err(InvalidProfile::Invalid(
                "Select at most 32 responsibility profiles",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignmentInput {
    pub ship_name: String,
    pub command_ids: Vec<String>,
    pub department: String,
    pub watch_station: String,
    pub responsibility_ids: Vec<String>,
    pub include_unassigned: bool,
}
impl AssignmentInput {
    pub fn validate(&self) -> Result<(), InvalidProfile> {
        if [&self.ship_name, &self.department, &self.watch_station]
            .iter()
            .any(|name| {
                name.trim().is_empty()
                    || name.chars().count() > 100
                    || name.chars().any(char::is_control)
            })
        {
            return Err(InvalidProfile::Invalid(
                "Ship, department and watch station names must have 1–100 characters",
            ));
        }
        for (ids, max) in [(&self.command_ids, 256), (&self.responsibility_ids, 128)] {
            if ids.is_empty()
                || ids.len() > 32
                || ids.iter().any(|id| {
                    id.trim().is_empty() || id.len() > max || id.chars().any(char::is_control)
                })
            {
                return Err(InvalidProfile::Invalid(
                    "A station assignment requires 1–32 exact command IDs and responsibility profile IDs",
                ));
            }
        }
        Ok(())
    }
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    #[serde(flatten)]
    pub details: AssignmentInput,
    pub revision: u64,
    pub source: String,
}
#[derive(Default, Debug)]
pub enum AssignmentPatch {
    #[default]
    Keep,
    Clear,
    Set(AssignmentInput),
}
impl<'de> Deserialize<'de> for AssignmentPatch {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        Ok(Option::<AssignmentInput>::deserialize(deserializer)?
            .map(Self::Set)
            .unwrap_or(Self::Clear))
    }
}

impl MessageScope {
    pub fn validate_for(
        &self,
        assignment: Option<&AssignmentInput>,
        required: bool,
    ) -> Result<(), InvalidProfile> {
        self.validate()?;
        match assignment {
            Some(details) => details.validate(),
            None if required => Err(InvalidProfile::AssignmentRequired),
            None => Ok(()),
        }
    }
}

/// A missing field preserves the assignment. Explicit removal still advances
/// both counters so that a stale writer cannot undo it or reuse an old session.
#[derive(Debug)]
pub struct AssignmentChange {
    expected: u64,
    assignment: Option<Assignment>,
    revision: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ChangeError {
    Conflict,
    EpochExhausted,
}

impl AssignmentChange {
    pub fn plan(patch: AssignmentPatch, expected: u64) -> Result<Option<Self>, InvalidProfile> {
        if matches!(patch, AssignmentPatch::Keep) {
            return Ok(None);
        }
        let revision = expected
            .checked_add(1)
            .ok_or(InvalidProfile::RevisionExhausted)?;
        let assignment = if let AssignmentPatch::Set(details) = patch {
            details.validate()?;
            Some(Assignment {
                details,
                revision,
                source: "admin".into(),
            })
        } else {
            None
        };
        Ok(Some(Self {
            expected,
            assignment,
            revision,
        }))
    }

    pub fn assignment(&self) -> Option<&Assignment> {
        self.assignment.as_ref()
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Called on every conditional-write retry with the latest persisted values.
    pub fn next_epoch(&self, revision: u64, epoch: u64) -> Result<u64, ChangeError> {
        if revision != self.expected {
            return Err(ChangeError::Conflict);
        }
        next_epoch(epoch)
    }
}

fn next_epoch(epoch: u64) -> Result<u64, ChangeError> {
    epoch.checked_add(1).ok_or(ChangeError::EpochExhausted)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessAction {
    Enable,
    Disable,
    Revoke,
}

#[derive(Debug, PartialEq, Eq)]
pub struct AccessChange {
    pub enabled: bool,
    pub epoch: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum AccessError {
    SelfDisable,
    EpochExhausted,
}

impl AccessAction {
    pub fn apply(
        self,
        own_account: bool,
        enabled: bool,
        epoch: u64,
    ) -> Result<AccessChange, AccessError> {
        let enabled = match self {
            Self::Disable if own_account => return Err(AccessError::SelfDisable),
            Self::Disable => false,
            Self::Enable => true,
            Self::Revoke => enabled,
        };
        Ok(AccessChange {
            enabled,
            epoch: next_epoch(epoch).map_err(|_| AccessError::EpochExhausted)?,
        })
    }
}

/// A full history requires archival. No account edit implicitly deletes earlier evidence.
pub const ACCESS_HISTORY_LIMIT: usize = 10_000;

pub fn can_record_access(history_len: usize) -> bool {
    history_len < ACCESS_HISTORY_LIMIT
}

fn intersection(left: Option<Vec<String>>, right: Option<Vec<String>>) -> Option<Vec<String>> {
    match (left, right) {
        (None, value) | (value, None) => value,
        (Some(left), Some(right)) => Some(left.into_iter().filter(|v| right.contains(v)).collect()),
    }
}

/// None means unrestricted. An empty list means no matching assigned records.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Visibility {
    commands: Option<Vec<String>>,
    include_unassigned: bool,
    message_types: Option<Vec<String>>,
}

impl Visibility {
    pub fn new(
        commands: Option<Vec<String>>,
        include_unassigned: bool,
        message_types: Option<Vec<String>>,
    ) -> Self {
        Self {
            commands,
            include_unassigned,
            message_types,
        }
    }

    pub fn resolve(
        assignment: Option<&AssignmentInput>,
        personal: &MessageScope,
        assigned_types: Vec<String>,
        selected_types: Vec<String>,
    ) -> Self {
        let commands = intersection(
            assignment.map(|a| a.command_ids.clone()),
            (!personal.all_commands).then(|| personal.command_ids.clone()),
        );
        let include_unassigned =
            personal.include_unassigned && assignment.is_none_or(|a| a.include_unassigned);
        let message_types = intersection(
            assignment.map(|_| assigned_types),
            (!personal.responsibility_ids.is_empty()).then_some(selected_types),
        );
        Self::new(commands, include_unassigned, message_types)
    }

    pub fn commands(&self) -> Option<&[String]> {
        self.commands.as_deref()
    }
    pub fn message_types(&self) -> Option<&[String]> {
        self.message_types.as_deref()
    }
    pub fn includes_unassigned(&self) -> bool {
        self.include_unassigned
    }

    pub fn is_empty(&self) -> bool {
        (self.commands.as_ref().is_some_and(Vec::is_empty) && !self.include_unassigned)
            || self.message_types.as_ref().is_some_and(Vec::is_empty)
    }
    pub fn unrestricted(&self) -> bool {
        self.commands.is_none() && self.include_unassigned && self.message_types.is_none()
    }
    pub fn command_visible(&self, id: &str) -> bool {
        !self.is_empty()
            && self
                .commands
                .as_ref()
                .is_none_or(|ids| ids.iter().any(|v| v == id))
    }
    pub fn matches<'a>(
        &self,
        mut commands: impl ExactSizeIterator<Item = Option<&'a str>>,
        kind: Option<&str>,
    ) -> bool {
        if self.is_empty()
            || self
                .message_types
                .as_ref()
                .is_some_and(|types| !types.iter().any(|v| Some(v.as_str()) == kind))
        {
            return false;
        }
        if commands.len() == 0 {
            return self.include_unassigned;
        }
        self.commands.is_none() || commands.any(|id| id.is_some_and(|id| self.command_visible(id)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lifecycle_edits_invalidate_sessions_and_preserve_disabled_users_on_revoke() {
        for active in [true, false] {
            for (action, enabled) in [
                (AccessAction::Revoke, active),
                (AccessAction::Enable, true),
                (AccessAction::Disable, false),
            ] {
                assert_eq!(
                    action.apply(false, active, 6),
                    Ok(AccessChange { enabled, epoch: 7 })
                );
                assert_eq!(
                    action.apply(false, active, u64::MAX),
                    Err(AccessError::EpochExhausted)
                );
            }
        }
        assert_eq!(
            AccessAction::Disable.apply(true, true, 1),
            Err(AccessError::SelfDisable)
        );
        assert!(AccessAction::Revoke.apply(true, true, 1).is_ok());
        assert!(can_record_access(9_999));
        assert!(!can_record_access(10_000));
        assert!(!can_record_access(10_001));
    }

    fn assignment() -> AssignmentInput {
        AssignmentInput {
            ship_name: "Example".into(),
            command_ids: vec!["a".into(), "b".into()],
            department: "Desk".into(),
            watch_station: "A".into(),
            responsibility_ids: vec!["p".into()],
            include_unassigned: false,
        }
    }

    #[test]
    fn unknown_and_inactive_roles_have_no_permissions() {
        assert!(
            Role::from_account("admin", true)
                .permissions()
                .contains(&"users:manage")
        );
        assert_eq!(
            Role::from_account("viewer", true).permissions(),
            ["schedule:read", "draft:write"]
        );
        for (name, active) in [
            ("admin", false),
            ("viewer", false),
            ("platform_admin", true),
            ("", true),
        ] {
            assert!(Role::from_account(name, active).permissions().is_empty());
        }
    }

    #[test]
    fn removal_invalidates_old_access_and_counters_never_wrap() {
        assert!(
            AssignmentChange::plan(AssignmentPatch::Keep, u64::MAX)
                .unwrap()
                .is_none()
        );
        let set = AssignmentChange::plan(AssignmentPatch::Set(assignment()), 4)
            .unwrap()
            .unwrap();
        assert_eq!(set.assignment().unwrap().revision, 5);
        assert_eq!(set.next_epoch(4, 11), Ok(12));
        assert_eq!(set.next_epoch(5, 11), Err(ChangeError::Conflict));
        let clear = AssignmentChange::plan(AssignmentPatch::Clear, 5)
            .unwrap()
            .unwrap();
        assert_eq!(clear.assignment(), None);
        assert_eq!(clear.revision(), 6);
        assert_eq!(clear.next_epoch(5, 12), Ok(13));
        assert_eq!(
            clear.next_epoch(5, u64::MAX),
            Err(ChangeError::EpochExhausted)
        );
        assert_eq!(
            AssignmentChange::plan(AssignmentPatch::Clear, u64::MAX).unwrap_err(),
            InvalidProfile::RevisionExhausted
        );
    }

    #[test]
    fn personal_preferences_cannot_add_commands_or_message_types() {
        let scope = MessageScope {
            all_commands: false,
            command_ids: vec!["b".into(), "c".into()],
            responsibility_ids: vec!["personal".into()],
            include_unassigned: true,
        };
        assert_eq!(
            scope.validate_for(None, true),
            Err(InvalidProfile::AssignmentRequired)
        );
        let visible = Visibility::resolve(
            Some(&assignment()),
            &scope,
            vec!["note".into()],
            vec!["note".into(), "other".into()],
        );
        assert!(!visible.unrestricted());
        assert!(visible.matches([Some("b")].into_iter(), Some("note")));
        assert!(!visible.matches([Some("a"), Some("c")].into_iter(), Some("note")));
        assert!(!visible.matches([Some("b")].into_iter(), Some("other")));
        assert!(!visible.matches([].into_iter(), Some("note")));
        assert!(!visible.matches([None].into_iter(), Some("note")));
        assert!(
            Visibility::resolve(
                Some(&assignment()),
                &scope,
                vec!["note".into()],
                vec!["other".into()]
            )
            .is_empty()
        );
    }

    #[test]
    fn unassigned_only_and_unrestricted_are_distinct() {
        let visible = Visibility::new(Some(vec![]), true, None);
        assert!(!visible.unrestricted());
        assert!(visible.matches([].into_iter(), None));
        assert!(!visible.command_visible("a"));
        assert!(!visible.matches([Some("a")].into_iter(), None));
        assert!(Visibility::new(None, true, None).unrestricted());
        assert!(Visibility::new(Some(vec![]), false, None).is_empty());
    }
}
