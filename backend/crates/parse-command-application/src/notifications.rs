//! Read progress for one user's inbox in a single authorized scope.
//! A new version of a previously read notice becomes unread again.
use std::collections::BTreeMap;

pub const INBOX_LIMIT: usize = 5_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadMark {
    Through(i64),
    Version { id: i64, version: i64 },
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ReadProgress {
    through: i64,
    versions: BTreeMap<i64, i64>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct InboxFull;

impl ReadProgress {
    pub fn restore(through: i64, versions: BTreeMap<i64, i64>) -> Self {
        Self { through, versions }
    }

    pub fn through(&self) -> i64 {
        self.through
    }

    pub fn versions(&self) -> &BTreeMap<i64, i64> {
        &self.versions
    }

    pub fn is_unread(&self, id: i64, version: i64) -> bool {
        version
            > self
                .through
                .max(self.versions.get(&id).copied().unwrap_or(0))
    }

    /// Apply a mark authorized against the caller's snapshot. Retries and
    /// out-of-order delivery cannot lower the read position. The retention
    /// floor retires markers for versions that no longer exist.
    pub fn apply(mut self, mark: ReadMark, retained_through: i64) -> Result<Self, InboxFull> {
        self.through = self.through.max(retained_through);
        if let ReadMark::Through(snapshot) = mark {
            self.through = self.through.max(snapshot);
        }
        self.versions.retain(|_, version| *version > self.through);
        if let ReadMark::Version { id, version } = mark
            && self.is_unread(id, version)
        {
            self.versions.insert(id, version);
        }
        if self.versions.len() > INBOX_LIMIT {
            return Err(InboxFull);
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::{ReadMark::*, *};

    #[test]
    fn new_versions_are_unread_and_other_notices_are_independent() {
        let progress = ReadProgress::default()
            .apply(Version { id: 7, version: 9 }, 0)
            .unwrap();
        assert!(!progress.is_unread(7, 8));
        assert!(!progress.is_unread(7, 9));
        assert!(progress.is_unread(7, 10));
        assert!(progress.is_unread(8, 9));
        assert_eq!(progress.through(), 0);
    }

    #[test]
    fn stale_and_replayed_marks_commute_with_the_snapshot() {
        let actions = [
            Through(3),
            Version { id: 1, version: 2 },
            Version { id: 1, version: 6 },
            Version { id: 1, version: 5 },
            Through(1),
            Through(3),
        ];
        for order in [actions.to_vec(), actions.into_iter().rev().collect()] {
            let mut progress = ReadProgress::default();
            for mark in order {
                progress = progress.apply(mark, 0).unwrap();
            }
            assert_eq!(progress.through(), 3);
            assert_eq!(progress.versions(), &BTreeMap::from([(1, 6)]));
            assert!(!progress.is_unread(2, 3));
            assert!(progress.is_unread(2, 4));
        }
    }

    #[test]
    fn advancing_the_retention_floor_prunes_old_individual_marks() {
        let progress = ReadProgress::restore(3, BTreeMap::from([(7, 4), (8, 5), (9, 6)]))
            .apply(Version { id: 10, version: 5 }, 5)
            .unwrap();
        assert_eq!(progress.through(), 5);
        assert_eq!(progress.versions(), &BTreeMap::from([(9, 6)]));
        let progress = progress.apply(Through(6), 2).unwrap();
        assert!(progress.versions().is_empty());
        assert_eq!(progress.through(), 6);
    }

    #[test]
    fn pruning_precedes_the_capacity_check() {
        let at_limit =
            || ReadProgress::restore(0, (1..=INBOX_LIMIT as i64).map(|id| (id, id)).collect());
        let extra = Version {
            id: INBOX_LIMIT as i64 + 1,
            version: INBOX_LIMIT as i64 + 1,
        };
        assert_eq!(at_limit().apply(extra, 0), Err(InboxFull));
        assert_eq!(
            at_limit().apply(extra, 1).unwrap().versions().len(),
            INBOX_LIMIT
        );
        assert_eq!(
            at_limit().apply(Through(0), 0).unwrap().versions().len(),
            INBOX_LIMIT
        );
    }
}
