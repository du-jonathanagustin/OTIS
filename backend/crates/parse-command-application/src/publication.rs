//! Outbox rules for one target document. The worker owns network I/O and
//! conditional writes. A claim never implies that a document was published.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Message,
    Passage,
    Audit,
    Enrichment,
}

impl Kind {
    pub fn priority(self) -> i64 {
        match self {
            Self::Message => 0,
            Self::Passage => 1,
            Self::Audit => 2,
            Self::Enrichment => 3,
        }
    }

    /// Only the preparation timestamp may vary when replaying a derived audit.
    pub fn replay(self, same_content: bool) -> Replay {
        match (self, same_content) {
            (_, true) => Replay::Keep,
            (Self::Audit, false) => Replay::Conflict,
            (_, false) => Replay::Replace,
        }
    }

    pub fn confirmation(self, write: Write) -> Confirmation {
        match (self, write) {
            (Self::Audit, Write::Exists) => Confirmation::CompareAudit,
            (_, Write::Exists | Write::Failed) => Confirmation::Failed,
            (Self::Enrichment, Write::Accepted) => Confirmation::CheckEmbedding,
            (Self::Message, Write::Accepted) => Confirmation::UpdateProjection,
            (_, Write::Accepted) => Confirmation::Published,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Replay {
    Keep,
    Replace,
    Conflict,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Write {
    Accepted,
    Exists,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Confirmation {
    Published,
    CompareAudit,
    CheckEmbedding,
    UpdateProjection,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Published,
    Failed,
    Unavailable,
    MissingConfirmation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Delivery {
    pub kind: Kind,
    pub pending: bool,
    pub available_at: i64,
    pub in_flight: bool,
    pub attempts: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Claim {
    Wait,
    Recover,
    Send { attempt: u64, retry_at: i64 },
}

impl Delivery {
    /// Enrichment depends on the corresponding published passage. Before
    /// retrying an interrupted claim, record the missing confirmation.
    pub fn claim(&self, now: i64, passage_published: bool) -> Claim {
        if !self.pending
            || self.available_at > now
            || (self.kind == Kind::Enrichment && !passage_published)
        {
            return Claim::Wait;
        }
        if self.in_flight {
            return Claim::Recover;
        }
        let delay = (1i64 << self.attempts.min(6)).min(60);
        Claim::Send {
            attempt: self.attempts.saturating_add(1),
            retry_at: now.saturating_add(delay),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct HistoryFull;

#[derive(Debug, PartialEq, Eq)]
pub struct Completion {
    pub record_event: bool,
    pub commit_message: bool,
    pub published: bool,
}

pub fn complete(
    kind: Kind,
    outcome: Outcome,
    history_len: usize,
    last_failed: bool,
) -> Result<Completion, HistoryFull> {
    let published = outcome == Outcome::Published;
    let record_event = !published || kind == Kind::Message || last_failed;
    if record_event && history_len >= 10_000 {
        return Err(HistoryFull);
    }
    Ok(Completion {
        record_event,
        published,
        commit_message: published && kind == Kind::Message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retries_are_due_in_order_and_capped_at_one_minute() {
        let mut job = Delivery {
            kind: Kind::Passage,
            pending: true,
            available_at: 100,
            in_flight: false,
            attempts: 0,
        };
        assert_eq!(job.claim(99, false), Claim::Wait);
        for (attempts, delay) in [1, 2, 4, 8, 16, 32, 60, 60].into_iter().enumerate() {
            job.attempts = attempts as u64;
            assert_eq!(
                job.claim(100, false),
                Claim::Send {
                    attempt: attempts as u64 + 1,
                    retry_at: 100 + delay
                }
            );
        }
        job.attempts = u64::MAX;
        assert_eq!(
            job.claim(i64::MAX, false),
            Claim::Send {
                attempt: u64::MAX,
                retry_at: i64::MAX
            }
        );
        job.in_flight = true;
        assert_eq!(job.claim(100, false), Claim::Recover);
        job.pending = false;
        assert_eq!(job.claim(100, false), Claim::Wait);
    }

    #[test]
    fn enrichment_requires_a_published_passage_and_verified_embedding() {
        let job = Delivery {
            kind: Kind::Enrichment,
            pending: true,
            available_at: 0,
            in_flight: false,
            attempts: 0,
        };
        assert_eq!(job.claim(1, false), Claim::Wait);
        assert_eq!(
            job.claim(1, true),
            Claim::Send {
                attempt: 1,
                retry_at: 2
            }
        );
        assert_eq!(
            job.kind.confirmation(Write::Accepted),
            Confirmation::CheckEmbedding
        );
        assert_eq!(job.kind.confirmation(Write::Failed), Confirmation::Failed);
        assert_eq!(
            Kind::Message.confirmation(Write::Accepted),
            Confirmation::UpdateProjection
        );
    }

    #[test]
    fn audit_replay_requires_exact_content_and_is_the_only_reconcilable_conflict() {
        for kind in [Kind::Message, Kind::Passage, Kind::Enrichment, Kind::Audit] {
            assert_eq!(kind.replay(true), Replay::Keep);
            assert_eq!(
                kind.replay(false),
                if kind == Kind::Audit {
                    Replay::Conflict
                } else {
                    Replay::Replace
                }
            );
            assert_eq!(
                kind.confirmation(Write::Exists),
                if kind == Kind::Audit {
                    Confirmation::CompareAudit
                } else {
                    Confirmation::Failed
                }
            );
        }
    }

    #[test]
    fn events_track_failures_and_recovery_without_filling_history_on_routine_success() {
        for outcome in [
            Outcome::Failed,
            Outcome::Unavailable,
            Outcome::MissingConfirmation,
        ] {
            assert_eq!(
                complete(Kind::Message, outcome, 9999, false).unwrap(),
                Completion {
                    record_event: true,
                    published: false,
                    commit_message: false
                }
            );
            assert_eq!(
                complete(Kind::Passage, outcome, 10_000, false),
                Err(HistoryFull)
            );
        }
        assert_eq!(
            complete(Kind::Passage, Outcome::Published, 10_000, false).unwrap(),
            Completion {
                record_event: false,
                published: true,
                commit_message: false
            }
        );
        assert!(
            complete(Kind::Audit, Outcome::Published, 0, true)
                .unwrap()
                .record_event
        );
        assert_eq!(
            complete(Kind::Message, Outcome::Published, 0, false).unwrap(),
            Completion {
                record_event: true,
                published: true,
                commit_message: true
            }
        );
        assert_eq!(
            complete(Kind::Message, Outcome::Published, 10_000, false),
            Err(HistoryFull)
        );
    }
}
