use crate::{
    IntakeError, Result,
    config::Config,
    journal::{AccountJournal, Journal},
    mailbox::{ConnectedInbox, Mailbox},
};
use parse_command_core::{ParserHost, Registry};
use parse_command_parser_api::{
    DecodedMessage, ErrorKind, MessageParser, ParseContext, WorkBudget,
};
use parse_command_types::UtcTimestamp;
use std::sync::atomic::{AtomicBool, Ordering};

pub struct Service {
    pub journal: Journal,
    host: ParserHost,
    config: Config,
    demo: Option<crate::demo::Catalog>,
}
impl Service {
    pub fn open(config: Config) -> Result<Self> {
        config.validate()?;
        let parser: Box<dyn MessageParser> = if config.demo_fixture_assignments {
            Box::new(crate::demo_recurrence::DemoOptaskParser)
        } else {
            Box::new(parse_command_optask::OptaskParser)
        };
        let registry = Registry::new(
            vec![
                parser,
                Box::new(parse_command_casrep::CasrepParser),
                Box::new(parse_command_moverep::MoverepParser),
            ],
            config.enabled_types.iter().cloned().collect(),
        )
        .map_err(|_| IntakeError("parser_registry"))?;
        let host =
            ParserHost::new(registry, config.parser).map_err(|_| IntakeError("parser_config"))?;
        let journal = Journal::open(&config)?;
        let demo = if config.demo_fixture_assignments {
            Some(crate::demo::Catalog::load()?)
        } else {
            None
        };
        Ok(Self {
            journal,
            host,
            config,
            demo,
        })
    }
    pub fn poll(&mut self, password: &str, cancelled: &AtomicBool) -> Result<usize> {
        let c = &self.config;
        self.journal.check_capacity(c)?;
        let (mailbox, selection) = Mailbox::connect(c, password)?;
        parse_command_application::intake::Poll {
            selection,
            window: std::num::NonZeroU32::new(c.uid_window).ok_or(IntakeError("config_limits"))?,
            max_raw_bytes: c.max_raw_bytes,
        }
        .run(
            &mut ConnectedInbox(mailbox, c),
            &mut AccountJournal(&mut self.journal, c),
            crate::now,
            || cancelled.load(Ordering::Relaxed),
        )
    }
    pub fn process(&mut self, cancelled: &AtomicBool) -> Result<usize> {
        self.journal.begin_cycle()?;
        let mut done = 0;
        for _ in 0..self.config.jobs_per_cycle {
            if cancelled.load(Ordering::Relaxed) {
                break;
            }
            let Some(job) = self.journal.next_job(&self.config)? else {
                break;
            };
            if job.attempts >= self.config.max_parse_attempts {
                self.journal
                    .quarantine(&job.receipt_id, "quarantined", "attempt_limit")?;
                continue;
            }
            self.journal.attempt(&job.receipt_id)?;
            let email = match crate::mime::decode(&job.raw, self.config.mime) {
                Ok(email) => email,
                Err(error) => {
                    self.journal
                        .quarantine(&job.receipt_id, "quarantined", error.0)?;
                    done += 1;
                    continue;
                }
            };
            let budget = WorkBudget::new(self.config.parser_work_units, cancelled);
            self.journal
                .identify_body(&job.receipt_id, &email.body, &self.config.revision)?;
            let at =
                UtcTimestamp::new(&job.received_at).map_err(|_| IntakeError("receipt_time"))?;
            let assignment = self.demo.as_ref().and_then(|c| c.assignment(&email.body));
            // Baseline has no source security marking. Only this exact fictional
            // allowlist may supply its declared, unvalidated demo policy.
            let security =
                assignment
                    .filter(|f| f.baseline_security)
                    .map(|_| parse_command_types::Security {
                        policy: "FICTIONAL_DEMO_ONLY".into(),
                        classification: Some(
                            parse_command_types::SecurityClassification::Unclassified,
                        ),
                        release_to: Vec::new(),
                        status: parse_command_types::SecurityStatus::Unvalidated,
                    });
            let command_ids = if self.config.arrival_network.is_some() {
                match crate::network::envelope(
                    &job.raw,
                    self.config.mime,
                    &self.config.demo_command_ids,
                ) {
                    Ok(envelope) => envelope.command_ids,
                    Err(error) => {
                        self.journal
                            .quarantine(&job.receipt_id, "quarantined", error.0)?;
                        done += 1;
                        continue;
                    }
                }
            } else {
                self.config.command_ids_for(&email.body)?
            };
            let context = ParseContext {
                revision: &self.config.revision,
                recorded_at: &at,
                command_ids: &command_ids,
                security_override: security.as_ref(),
                reference_time: None,
                budget: &budget,
            };
            let parsed = self.host.parse(
                DecodedMessage {
                    body: &email.body,
                    subject: email.subject.as_deref(),
                },
                &context,
            );
            match parsed {
                Ok(value) => {
                    let core = value.core.into_inner();
                    let mut audit: Vec<_> =
                        value.audit.into_iter().map(|e| e.into_inner()).collect();
                    if let (Some(catalog), Some(fixture)) = (&self.demo, assignment) {
                        audit.push(catalog.audit(fixture, &core, &at));
                    }
                    if let Err(error) = self.journal.finish(&self.config, &job, core, audit, email)
                    {
                        self.journal.record_retry(&job.receipt_id, error.0)?;
                        self.journal.release_attempt(&job.receipt_id)?;
                        return Err(error);
                    }
                }
                Err(error) if error.kind == ErrorKind::Cancelled => {
                    self.journal.release_attempt(&job.receipt_id)?;
                    break;
                }
                Err(error) => self.journal.quarantine(
                    &job.receipt_id,
                    if error.kind == ErrorKind::UnsupportedProfile {
                        "unsupported"
                    } else {
                        "quarantined"
                    },
                    error.code,
                )?,
            }
            done += 1;
        }
        Ok(done)
    }
    pub fn delay(&self) -> u64 {
        self.config.poll_seconds
    }
    pub fn retry_limit(&self) -> u64 {
        self.config.retry_max_seconds
    }
}

impl From<parse_command_application::intake::Failure> for IntakeError {
    fn from(value: parse_command_application::intake::Failure) -> Self {
        use parse_command_application::intake::Failure;
        Self(match value {
            Failure::Cancelled => "cancelled",
            Failure::UidExhausted => "uid_exhausted",
            Failure::SizeChanged => "imap_size_changed",
        })
    }
}
