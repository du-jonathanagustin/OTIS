//! Poll one bounded range. Cursor commits are conditional on staging the entire range.
use std::num::NonZeroU32;

#[derive(Clone, Copy)]
pub struct Selection {
    pub uidvalidity: u32,
    pub uidnext: u32,
}

#[derive(Clone)]
pub struct Metadata {
    pub uid: u32,
    pub size: u32,
    pub received_at: String,
}

pub struct Receipt<'a> {
    pub validity: u32,
    pub uid: u32,
    pub size: u32,
    pub raw: Option<&'a [u8]>,
    pub state: &'a str,
    pub code: Option<&'a str>,
    pub received_at: &'a str,
    pub server_received_at: Option<&'a str>,
}

pub trait Inbox {
    type Error;
    fn metadata(&mut self, first: u32, last: u32) -> Result<Vec<Metadata>, Self::Error>;
    fn body(&mut self, uid: u32) -> Result<Option<Vec<u8>>, Self::Error>;
}

pub trait Custody {
    type Error;
    fn missing_times(&self, epoch: u32) -> Result<Vec<u32>, Self::Error>;
    fn backfill(&mut self, epoch: u32, uid: u32, at: &str) -> Result<(), Self::Error>;
    fn cursor(&self, epoch: u32) -> Result<u32, Self::Error>;
    fn check_capacity(&self) -> Result<(), Self::Error>;
    fn accept(&mut self, receipt: Receipt<'_>) -> Result<bool, Self::Error>;
    fn advance(&mut self, epoch: u32, end: u32) -> Result<(), Self::Error>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    Cancelled,
    UidExhausted,
    SizeChanged,
}

pub struct Poll {
    pub selection: Selection,
    pub window: NonZeroU32,
    pub max_raw_bytes: usize,
}

impl Poll {
    pub fn run<E: From<Failure>>(
        &self,
        inbox: &mut impl Inbox<Error = E>,
        custody: &mut impl Custody<Error = E>,
        now: impl Fn() -> Result<String, E>,
        cancelled: impl Fn() -> bool,
    ) -> Result<usize, E> {
        let epoch = self.selection.uidvalidity;
        for uid in custody.missing_times(epoch)? {
            if cancelled() {
                return Err(Failure::Cancelled.into());
            }
            for entry in inbox.metadata(uid, uid)? {
                custody.backfill(epoch, uid, &entry.received_at)?;
            }
        }
        let start = custody
            .cursor(epoch)?
            .checked_add(1)
            .ok_or(Failure::UidExhausted)?;
        if start >= self.selection.uidnext {
            return Ok(0);
        }
        let end = start
            .saturating_add(self.window.get() - 1)
            .min(self.selection.uidnext - 1);
        let mut accepted = 0;
        for entry in inbox.metadata(start, end)? {
            if cancelled() {
                return Err(Failure::Cancelled.into());
            }
            custody.check_capacity()?;
            let at = now()?;
            let oversized = entry.size as usize > self.max_raw_bytes;
            let body = if oversized {
                None
            } else {
                inbox.body(entry.uid)?
            };
            let (state, code) = match body.as_ref() {
                None if oversized => ("oversized_upstream", Some("raw_size_limit")),
                None => ("vanished_upstream", Some("uid_disappeared")),
                Some(b) if b.len() != entry.size as usize => {
                    return Err(Failure::SizeChanged.into());
                }
                Some(_) => ("staged", None),
            };
            let fresh = custody.accept(Receipt {
                validity: epoch,
                uid: entry.uid,
                size: entry.size,
                raw: body.as_deref(),
                state,
                code,
                received_at: &at,
                server_received_at: Some(&entry.received_at),
            })?;
            if fresh && !oversized {
                accepted += 1;
            }
        }
        custody.advance(epoch, end)?;
        Ok(accepted)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Default)]
    struct Store {
        cursor: u32,
        log: Vec<String>,
        missing: Vec<u32>,
    }
    impl Custody for Store {
        type Error = Failure;
        fn missing_times(&self, _: u32) -> Result<Vec<u32>, Failure> {
            Ok(self.missing.clone())
        }
        fn backfill(&mut self, _: u32, uid: u32, at: &str) -> Result<(), Failure> {
            self.log.push(format!("{uid}:{at}"));
            Ok(())
        }
        fn cursor(&self, _: u32) -> Result<u32, Failure> {
            Ok(self.cursor)
        }
        fn check_capacity(&self) -> Result<(), Failure> {
            Ok(())
        }
        fn accept(&mut self, r: Receipt<'_>) -> Result<bool, Failure> {
            self.log.push(r.state.into());
            Ok(true)
        }
        fn advance(&mut self, _: u32, end: u32) -> Result<(), Failure> {
            self.cursor = end;
            Ok(())
        }
    }
    struct Mail;
    impl Inbox for Mail {
        type Error = Failure;
        fn metadata(&mut self, first: u32, last: u32) -> Result<Vec<Metadata>, Failure> {
            Ok((first..=last)
                .map(|uid| Metadata {
                    uid,
                    size: if uid == 2 { 12 } else { 1 },
                    received_at: "t".into(),
                })
                .collect())
        }
        fn body(&mut self, uid: u32) -> Result<Option<Vec<u8>>, Failure> {
            match uid {
                1 => Ok(Some(vec![0])),
                2 => panic!("oversized body fetched"),
                3 => Ok(None),
                _ => Ok(Some(vec![])),
            }
        }
    }
    #[test]
    fn only_complete_windows_advance() {
        let poll = Poll {
            selection: Selection {
                uidvalidity: 7,
                uidnext: 5,
            },
            window: NonZeroU32::new(3).unwrap(),
            max_raw_bytes: 2,
        };
        let mut store = Store::default();
        let clock = || Ok("now".to_owned());
        assert_eq!(
            poll.run(&mut Mail, &mut store, clock, || true),
            Err(Failure::Cancelled)
        );
        assert_eq!(store.cursor, 0);
        assert_eq!(poll.run(&mut Mail, &mut store, clock, || false), Ok(2));
        assert_eq!(
            store.log,
            ["staged", "oversized_upstream", "vanished_upstream"]
        );
        assert_eq!(
            poll.run(&mut Mail, &mut store, clock, || false),
            Err(Failure::SizeChanged)
        );
        assert_eq!(store.cursor, 3);
    }

    #[test]
    fn cancellation_stops_backfill_before_fetching_another_receipt() {
        let poll = Poll {
            selection: Selection {
                uidvalidity: 7,
                uidnext: 3,
            },
            window: NonZeroU32::new(2).unwrap(),
            max_raw_bytes: 2,
        };
        let mut store = Store {
            cursor: 2,
            missing: vec![1, 2],
            ..Default::default()
        };
        let cancelled = std::cell::Cell::new(false);
        assert_eq!(
            poll.run(
                &mut Mail,
                &mut store,
                || Ok("now".into()),
                || cancelled.replace(true)
            ),
            Err(Failure::Cancelled)
        );
        assert_eq!(store.log, ["1:t"]);
        assert_eq!(store.cursor, 2);
    }
}
