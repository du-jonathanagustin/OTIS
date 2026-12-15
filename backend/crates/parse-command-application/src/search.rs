//! Ranked search returns a bounded, stable window of readable message revisions.
//! The catalog is responsible for applying the authorized scope on both reads.
use serde::Deserialize;
use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
    future::Future,
    ops::Range,
};

pub const PAGE_SIZE: usize = 20;
pub const SEARCH_DEPTH: usize = 100;
pub const MAX_PAGE: usize = 10_000;
const QUERY_BYTES: usize = 240;
const EXCERPTS_PER_REVISION: usize = 2;
const EXCERPT_CHARS: usize = 800;

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum InvalidSearch {
    Empty,
    TooLong,
    NoTerms,
    InvalidPage,
    MissingPage,
    IncompleteResponse,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Keyword,
    Semantic,
    #[default]
    Hybrid,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Keyword => "keyword",
            Self::Semantic => "semantic",
            Self::Hybrid => "hybrid",
        }
    }
    pub fn needs_model(self) -> bool {
        self != Self::Keyword
    }
    pub fn supports_similarity(self) -> bool {
        self != Self::Semantic
    }
}

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Sort {
    #[default]
    Relevance,
    IssuedDesc,
    IssuedAsc,
}
impl Sort {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Relevance => "relevance",
            Self::IssuedDesc => "issued_desc",
            Self::IssuedAsc => "issued_asc",
        }
    }
    /// Use normalized UTC times. Missing times sort last in either direction.
    pub fn compare(
        self,
        left: Option<&str>,
        right: Option<&str>,
        a: &Revision,
        b: &Revision,
    ) -> Ordering {
        if self == Self::Relevance {
            return Ordering::Equal;
        }
        match (left, right) {
            (Some(l), Some(r)) if self == Self::IssuedDesc => r.cmp(l),
            (Some(l), Some(r)) => l.cmp(r),
            (None, Some(_)) => Ordering::Greater,
            (Some(_), None) => Ordering::Less,
            (None, None) => Ordering::Equal,
        }
        .then_with(|| a.cmp(b))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Query<'a>(&'a str);
impl<'a> Query<'a> {
    pub fn new(text: &'a str) -> Result<Self, InvalidSearch> {
        if text.trim().is_empty() {
            return Err(InvalidSearch::Empty);
        }
        if text.len() > QUERY_BYTES {
            return Err(InvalidSearch::TooLong);
        }
        Ok(Self(text))
    }
    pub fn as_str(self) -> &'a str {
        self.0
    }
}

/// Prefer the first occurrence of each plain term. Keep later short terms
/// even if a preceding term would have exceeded the byte budget.
pub fn similar_query(parts: impl IntoIterator<Item = String>) -> Result<String, InvalidSearch> {
    let mut query = String::new();
    let mut seen = BTreeSet::new();
    for part in parts {
        for word in part.split(|c: char| !c.is_alphanumeric()) {
            if word.chars().count() < 2 || word.len() > 64 || !seen.insert(word.to_lowercase()) {
                continue;
            }
            let space = usize::from(!query.is_empty());
            if query.len() + space + word.len() > QUERY_BYTES {
                continue;
            }
            if !query.is_empty() {
                query.push(' ');
            }
            query.push_str(word);
        }
    }
    if query.is_empty() {
        return Err(InvalidSearch::NoTerms);
    }
    Ok(query)
}

pub fn page_range(page: usize, count: usize) -> Result<Range<usize>, InvalidSearch> {
    if page > MAX_PAGE {
        return Err(InvalidSearch::InvalidPage);
    }
    let start = page * PAGE_SIZE;
    if page > 0 && start >= count {
        return Err(InvalidSearch::MissingPage);
    }
    Ok(start..count.min(start + PAGE_SIZE))
}

/// An existing anchor is part of a frozen result window. Reading backwards
/// must not replace it or change the continuation on the next forward read.
pub fn record_anchor<T: PartialEq>(
    anchors: &mut Vec<T>,
    page: usize,
    next: T,
) -> Result<(), InvalidSearch> {
    if page >= MAX_PAGE || page >= anchors.len() {
        return Err(InvalidSearch::InvalidPage);
    }
    if anchors[page] == next {
        return Err(InvalidSearch::IncompleteResponse);
    }
    match anchors.get(page + 1) {
        Some(saved) if *saved != next => Err(InvalidSearch::IncompleteResponse),
        Some(_) => Ok(()),
        None => {
            anchors.push(next);
            Ok(())
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Revision {
    pub id: String,
    pub revision: String,
}

#[derive(Debug)]
pub struct Passage {
    pub message: Revision,
    pub passage_id: Option<String>,
    pub text: String,
    pub embedding_status: Option<String>,
}

pub struct PassageResults {
    pub hits: Vec<Passage>,
    pub took_ms: Option<u64>,
}

pub struct Document<T> {
    pub message: Revision,
    pub issued_at: Option<String>,
    pub content: T,
}

pub type Lookup<T> = Vec<Option<Document<T>>>;

pub trait Catalog {
    type Content;
    type Error: From<InvalidSearch>;
    fn passages(
        &self,
        query: Query<'_>,
        mode: Mode,
    ) -> impl Future<Output = Result<PassageResults, Self::Error>> + Send;
    /// Return one slot per requested revision, in order. Absent or out-of-scope
    /// documents must leave an empty slot.
    fn readable(
        &self,
        keys: &[Revision],
    ) -> impl Future<Output = Result<Lookup<Self::Content>, Self::Error>> + Send;
}

pub struct RankedMatch<T> {
    pub document: Document<T>,
    pub excerpts: Vec<Passage>,
}
pub struct Window<T> {
    pub matches: Vec<RankedMatch<T>>,
    pub limited: bool,
    pub stale: usize,
    pub took_ms: Option<u64>,
}

/// Rank once, hydrate once, and discard excerpts with their stale or excluded
/// document. A search index hit on its own never authorizes a result.
pub async fn rank<C: Catalog>(
    catalog: &C,
    query: Query<'_>,
    mode: Mode,
    sort: Sort,
    exclude_id: Option<&str>,
) -> Result<Window<C::Content>, C::Error> {
    let PassageResults { hits, took_ms } = catalog.passages(query, mode).await?;
    let limited = hits.len() >= SEARCH_DEPTH;
    let mut keys = Vec::new();
    let mut excerpts = BTreeMap::new();
    for mut passage in hits {
        if !excerpts.contains_key(&passage.message) {
            if keys.len() == SEARCH_DEPTH {
                continue;
            }
            keys.push(passage.message.clone());
        }
        let group = excerpts
            .entry(passage.message.clone())
            .or_insert_with(Vec::new);
        if group.len() < EXCERPTS_PER_REVISION {
            passage.text = passage.text.chars().take(EXCERPT_CHARS).collect();
            group.push(passage);
        }
    }
    let documents = if keys.is_empty() {
        Vec::new()
    } else {
        catalog.readable(&keys).await?
    };
    if keys.len() != documents.len() {
        return Err(InvalidSearch::IncompleteResponse.into());
    }
    let mut matches = Vec::new();
    let mut stale = 0;
    for (key, slot) in keys.into_iter().zip(documents) {
        let Some(document) =
            slot.filter(|d| d.message == key && Some(key.id.as_str()) != exclude_id)
        else {
            stale += 1;
            continue;
        };
        matches.push(RankedMatch {
            document,
            excerpts: excerpts.remove(&key).unwrap_or_default(),
        });
    }
    if sort != Sort::Relevance {
        matches.sort_by(|a, b| {
            sort.compare(
                a.document.issued_at.as_deref(),
                b.document.issued_at.as_deref(),
                &a.document.message,
                &b.document.message,
            )
        });
    }
    Ok(Window {
        matches,
        limited,
        stale,
        took_ms,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fake {
        hits: Vec<String>,
        truncate: bool,
    }

    fn key(id: &str) -> Revision {
        Revision {
            id: id.into(),
            revision: "r1".into(),
        }
    }
    impl Catalog for Fake {
        type Content = String;
        type Error = InvalidSearch;
        async fn passages(
            &self,
            query: Query<'_>,
            mode: Mode,
        ) -> Result<PassageResults, InvalidSearch> {
            assert_eq!(query.as_str(), "library");
            assert_eq!(mode, Mode::Hybrid);
            Ok(PassageResults {
                took_ms: Some(27),
                hits: self
                    .hits
                    .iter()
                    .enumerate()
                    .map(|(i, id)| Passage {
                        message: key(id),
                        passage_id: Some(i.to_string()),
                        text: "é".repeat(801),
                        embedding_status: None,
                    })
                    .collect(),
            })
        }
        async fn readable(
            &self,
            keys: &[Revision],
        ) -> Result<Vec<Option<Document<String>>>, InvalidSearch> {
            assert!(!keys.is_empty());
            assert!(keys.len() <= SEARCH_DEPTH);
            let mut docs = keys
                .iter()
                .map(|key| {
                    if key.id == "hidden" {
                        return None;
                    }
                    let mut message = key.clone();
                    if key.id == "stale" {
                        message.revision = "r2".into();
                    }
                    Some(Document {
                        content: key.id.clone(),
                        message,
                        issued_at: match key.id.as_str() {
                            "a" | "b" => Some("2026-01-02".into()),
                            "c" => Some("2026-01-03".into()),
                            _ => None,
                        },
                    })
                })
                .collect::<Vec<_>>();
            if self.truncate {
                docs.pop();
            }
            Ok(docs)
        }
    }
    impl Fake {
        async fn run(&self, sort: Sort) -> Result<Window<String>, InvalidSearch> {
            rank(
                self,
                Query::new("library").unwrap(),
                Mode::Hybrid,
                sort,
                Some("seed"),
            )
            .await
        }
    }
    #[tokio::test]
    async fn revision_lookup_rejects_stale_and_unauthorized_excerpts() {
        let catalog = Fake {
            hits: [
                "b", "a", "stale", "b", "b", "hidden", "seed", "unknown", "c",
            ]
            .map(str::to_owned)
            .to_vec(),
            truncate: false,
        };
        for (sort, expected) in [
            (Sort::Relevance, ["b", "a", "unknown", "c"]),
            (Sort::IssuedAsc, ["a", "b", "c", "unknown"]),
            (Sort::IssuedDesc, ["c", "a", "b", "unknown"]),
        ] {
            let window = catalog.run(sort).await.unwrap();
            assert_eq!(window.stale, 3);
            assert_eq!(window.took_ms, Some(27));
            assert!(!window.limited);
            assert_eq!(
                window
                    .matches
                    .iter()
                    .map(|m| m.document.content.as_str())
                    .collect::<Vec<_>>(),
                expected
            );
            for m in window.matches {
                assert!(
                    m.excerpts
                        .iter()
                        .all(|p| p.message == m.document.message && p.text == "é".repeat(800))
                );
                if m.document.content == "b" {
                    assert_eq!(
                        m.excerpts
                            .iter()
                            .map(|p| p.passage_id.as_deref().unwrap())
                            .collect::<Vec<_>>(),
                        ["0", "3"]
                    );
                } else {
                    assert_eq!(m.excerpts.len(), 1);
                }
            }
        }
    }

    #[tokio::test]
    async fn empty_windows_skip_lookup_and_incomplete_lookups_fail_closed() {
        let mut catalog = Fake {
            hits: vec![],
            truncate: false,
        };
        assert!(
            catalog
                .run(Sort::Relevance)
                .await
                .unwrap()
                .matches
                .is_empty()
        );
        catalog.hits = (0..SEARCH_DEPTH + 1).map(|n| n.to_string()).collect();
        let full = catalog.run(Sort::Relevance).await.unwrap();
        assert!(full.limited);
        assert_eq!(full.matches.len(), SEARCH_DEPTH);
        catalog.truncate = true;
        assert!(matches!(
            catalog.run(Sort::Relevance).await,
            Err(InvalidSearch::IncompleteResponse)
        ));
    }

    #[test]
    fn queries_use_a_byte_budget_and_similarity_only_uses_plain_terms() {
        assert_eq!(Query::new("   "), Err(InvalidSearch::Empty));
        assert!(Query::new(&"é".repeat(120)).is_ok());
        assert_eq!(Query::new(&"é".repeat(121)), Err(InvalidSearch::TooLong));
        assert_eq!(
            similar_query(["Book: BOOK / éa a".into(), "room".into()]).unwrap(),
            "Book éa room"
        );
        assert_eq!(similar_query(["? /".into()]), Err(InvalidSearch::NoTerms));
        assert!(!Mode::Keyword.needs_model());
        assert!(Mode::Hybrid.needs_model());
        assert!(Mode::Semantic.needs_model());
        assert!(!Mode::Semantic.supports_similarity());
    }

    #[test]
    fn windows_only_extend_at_the_last_known_page() {
        assert_eq!(page_range(0, 0), Ok(0..0));
        assert_eq!(page_range(1, 21), Ok(20..21));
        assert_eq!(page_range(1, 20), Err(InvalidSearch::MissingPage));
        assert_eq!(page_range(usize::MAX, 0), Err(InvalidSearch::InvalidPage));
        let mut anchors = vec![0];
        record_anchor(&mut anchors, 0, 20).unwrap();
        record_anchor(&mut anchors, 0, 20).unwrap();
        assert!(record_anchor(&mut anchors, 0, 21).is_err());
        assert!(record_anchor(&mut anchors, 1, 20).is_err());
        assert!(record_anchor(&mut anchors, 2, 40).is_err());
        assert_eq!(anchors, vec![0, 20]);
    }
}
