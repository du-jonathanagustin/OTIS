use crate::{IntakeError, Result};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{io::Read, path::PathBuf};

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub account_id: String,
    #[serde(default)]
    pub arrival_network: Option<crate::network::Network>,
    #[serde(default)]
    pub demo_command_ids: Vec<String>,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub mailbox: String,
    pub password_env: String,
    pub transport: Transport,
    #[serde(default = "default_search")]
    pub opensearch_url: String,
    #[serde(default = "default_index")]
    pub custody_index: String,
    #[serde(default)]
    pub tls_ca: Option<PathBuf>,
    pub revision: String,
    pub poll_seconds: u64,
    pub retry_max_seconds: u64,
    pub io_timeout_seconds: u64,
    pub uid_window: u32,
    pub jobs_per_cycle: usize,
    pub max_raw_bytes: usize,
    pub max_response_bytes: usize,
    pub max_wire_bytes_per_poll: usize,
    pub max_responses_per_command: usize,
    pub max_receipts: u64,
    pub max_retained_bytes: u64,
    pub max_parse_attempts: u32,
    pub parser_work_units: u64,
    pub mime: MimeLimits,
    pub parser: parse_command_core::HostLimits,
    pub enabled_types: Vec<String>,
    pub subject_policy: SubjectPolicy,
    /// Opt-in exact-hash assignments for fictional Watch Desk fixtures only.
    #[serde(default)]
    pub demo_fixture_assignments: bool,
    #[serde(default, rename = "sourceRouting")]
    pub source_routing: Option<SourceRouting>,
}
fn default_search() -> String {
    std::env::var("PARSE_COMMAND_OPENSEARCH_URL")
        .unwrap_or_else(|_| "http://opensearch:9200".into())
}
fn default_index() -> String {
    std::env::var("PARSE_COMMAND_CUSTODY_INDEX")
        .unwrap_or_else(|_| ".parse-command-custody-v1".into())
}
/// Operator-approved applicability for every message received from this source.
/// This never derives recipient authority or access grants from message contents.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceRouting {
    pub policy_id: String,
    pub command_ids: Vec<String>,
}
impl SourceRouting {
    fn validate(&self) -> Result<()> {
        parse_command_types::validate_revision(&self.policy_id, "policy_id")
            .map_err(|_| IntakeError("source_routing_policy_id"))?;
        if self.command_ids.is_empty()
            || self.command_ids.len() > 32
            || self.command_ids.iter().any(|id| {
                id.is_empty()
                    || id.len() > 256
                    || id.trim() != id
                    || id.chars().any(char::is_control)
            })
            || self
                .command_ids
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len()
                != self.command_ids.len()
        {
            return Err(IntakeError("source_routing_command_ids"));
        }
        Ok(())
    }
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Transport {
    PlaintextDemo,
    /// Implicit TLS with certificate and hostname verification; never STARTTLS downgrade.
    Tls,
}
#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SubjectPolicy {
    LatestReceived,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MimeLimits {
    pub max_depth: usize,
    pub max_parts: usize,
    pub max_header_bytes: usize,
    pub max_headers: usize,
    pub max_decoded_bytes: usize,
}
impl Config {
    pub fn load(path: &std::path::Path) -> Result<Self> {
        let mut bytes = Vec::new();
        std::fs::File::open(path)?
            .take(65537)
            .read_to_end(&mut bytes)?;
        if bytes.len() > 65536 {
            return Err(IntakeError("config_size"));
        }
        let value: Self = serde_json::from_slice(&bytes).map_err(|_| IntakeError("config_json"))?;
        value.validate()?;
        Ok(value)
    }
    pub fn validate(&self) -> Result<()> {
        parse_command_types::validate_revision(&self.account_id, "account_id")
            .map_err(|_| IntakeError("account_id"))?;
        parse_command_types::validate_revision(&self.revision, "revision")
            .map_err(|_| IntakeError("revision"))?;
        if let Some(routing) = &self.source_routing {
            routing.validate()?;
            if self.demo_fixture_assignments {
                return Err(IntakeError("conflicting_source_routing_modes"));
            }
        }
        // Only the fictional local mailboxes accept demo routing headers.
        if self.arrival_network.is_some() {
            let catalog = crate::demo::Catalog::load()?;
            if !matches!(self.transport, Transport::PlaintextDemo)
                || self.source_routing.is_some()
                || self.demo_fixture_assignments
                || self.demo_command_ids.len() > 32
                || self
                    .demo_command_ids
                    .iter()
                    .any(|id| !catalog.commands.iter().any(|c| &c.id == id))
            {
                return Err(IntakeError("demo_network_config"));
            }
        } else if !self.demo_command_ids.is_empty() {
            return Err(IntakeError("demo_command_ids"));
        }
        // This explicit demo transport never sends credentials to a remote Exchange host.
        if matches!(self.transport, Transport::PlaintextDemo)
            && !matches!(self.host.as_str(), "127.0.0.1" | "::1" | "mailserver")
        {
            return Err(IntakeError("demo_host_only"));
        }
        if self.host.is_empty()
            || self.host.len() > 253
            || self.host.contains(['/', '\\', '\r', '\n', '\0'])
        {
            return Err(IntakeError("imap_host"));
        }
        if self.port == 0
            || self.username.is_empty()
            || self.mailbox.is_empty()
            || self.password_env.is_empty()
            || self.io_timeout_seconds > 300
            || self.poll_seconds > 3600
            || self.retry_max_seconds > 3600
            || self.jobs_per_cycle > 10000
            || self.max_retained_bytes > i64::MAX as u64
            || self.max_receipts > i64::MAX as u64
            || self.uid_window == 0
            || self.uid_window > 4096
            || self.jobs_per_cycle == 0
            || self.max_parse_attempts == 0
            || [
                self.poll_seconds,
                self.retry_max_seconds,
                self.io_timeout_seconds,
                self.max_receipts,
                self.max_retained_bytes,
                self.parser_work_units,
            ]
            .contains(&0)
            || [
                self.max_raw_bytes,
                self.max_response_bytes,
                self.max_wire_bytes_per_poll,
                self.max_responses_per_command,
                self.mime.max_depth,
                self.mime.max_parts,
                self.mime.max_header_bytes,
                self.mime.max_headers,
                self.mime.max_decoded_bytes,
            ]
            .contains(&0)
            || self.mime.max_depth > 32
            || self.max_raw_bytes > u32::MAX as usize
            || self.max_response_bytes < self.max_raw_bytes.saturating_add(16384)
            || self.max_wire_bytes_per_poll < self.max_response_bytes
            || self.retry_max_seconds < self.poll_seconds
            || self.enabled_types.is_empty()
        {
            return Err(IntakeError("config_limits"));
        }
        self.parser
            .scan
            .validate()
            .map_err(|_| IntakeError("parser_limits"))?;
        self.parser
            .output
            .validate()
            .map_err(|_| IntakeError("parser_limits"))?;
        if self.parser.max_subject_bytes == 0 {
            return Err(IntakeError("parser_limits"));
        }
        Ok(())
    }
    pub fn command_ids(&self) -> Vec<String> {
        let mut ids = self
            .source_routing
            .as_ref()
            .map(|v| v.command_ids.clone())
            .unwrap_or_default();
        ids.sort();
        ids
    }
    pub fn routing_fingerprint(&self) -> String {
        if self.arrival_network.is_some() {
            return routing_fingerprint(Some("fictional-arrivals-v1"), &self.demo_command_ids);
        }
        if self.demo_fixture_assignments {
            return format!(
                "{:x}",
                Sha256::digest(
                    concat!(
                        "watchdesk-demo:",
                        include_str!("../../../config/watchdesk-demo.json")
                    )
                    .as_bytes()
                )
            );
        }
        routing_fingerprint(
            self.source_routing.as_ref().map(|v| v.policy_id.as_str()),
            &self.command_ids(),
        )
    }
    pub fn command_ids_for(&self, body: &str) -> Result<Vec<String>> {
        if self.demo_fixture_assignments {
            return Ok(crate::demo::Catalog::load()?
                .assignment(body)
                .map(|fixture| fixture.command_ids.clone())
                .unwrap_or_default());
        }
        Ok(self.command_ids())
    }
}
pub(crate) fn routing_fingerprint(policy: Option<&str>, command_ids: &[String]) -> String {
    format!(
        "{:x}",
        Sha256::digest(
            serde_json::json!({"policyId":policy,"commandIds":command_ids})
                .to_string()
                .as_bytes()
        )
    )
}

#[cfg(test)]
mod transport_tests {
    use super::*;
    #[test]
    fn remote_mail_requires_tls_and_plaintext_demo_stays_restricted() {
        let mut c = Config::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../config/demo-intake.json"),
        )
        .unwrap();
        c.host = "mail.example.invalid".into();
        assert_eq!(c.validate().unwrap_err().0, "demo_host_only");
        c.transport = Transport::Tls;
        c.port = 993;
        assert!(c.validate().is_ok());
        c.host = "mail.example.invalid/attacker".into();
        assert!(c.validate().is_err());
    }
}
