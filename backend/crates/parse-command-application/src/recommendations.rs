//! Match private preferences against readable documents, never expose passage text.
use std::{collections::HashSet, future::Future};

pub fn interest_text(tags: &[String], description: &str) -> Option<String> {
    if tags.len() > 12
        || description.chars().count() > 400
        || description.chars().any(char::is_control)
    {
        return None;
    }
    let mut seen = HashSet::new();
    if tags.iter().any(|t| {
        t.trim().is_empty()
            || t.trim() != t
            || t.chars().count() > 40
            || t.contains(',')
            || t.chars().any(char::is_control)
            || !seen.insert(t.to_lowercase())
    }) {
        return None;
    }
    Some(
        tags.iter()
            .map(String::as_str)
            .chain([description.trim()])
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(". "),
    )
}

pub trait Catalog {
    type Error;
    fn nearest(
        &self,
        vector: &[f64],
    ) -> impl Future<Output = Result<Vec<String>, Self::Error>> + Send;
    fn readable_title(
        &self,
        key: &str,
    ) -> impl Future<Output = Result<Option<String>, Self::Error>> + Send;
}

pub async fn matches<C: Catalog>(
    catalog: &C,
    vector: &[f64],
) -> Result<Vec<(String, String)>, C::Error> {
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for key in catalog.nearest(vector).await?.into_iter().take(20) {
        if seen.insert(key.clone()) {
            if let Some(title) = catalog.readable_title(&key).await? {
                results.push((key, title));
                if results.len() == 5 {
                    break;
                }
            }
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Sample;
    impl Catalog for Sample {
        type Error = ();
        async fn nearest(&self, _: &[f64]) -> Result<Vec<String>, ()> {
            Ok(["unreadable", "first", "first", "second"]
                .map(str::to_owned)
                .to_vec())
        }
        async fn readable_title(&self, key: &str) -> Result<Option<String>, ()> {
            Ok((key != "unreadable").then(|| key.to_owned()))
        }
    }
    #[tokio::test]
    async fn preserves_rank_and_excludes_duplicates_and_unreadable_documents() {
        let items = matches(&Sample, &[]).await.unwrap();
        assert_eq!(
            items,
            vec![
                ("first".into(), "first".into()),
                ("second".into(), "second".into())
            ]
        );
    }
    #[test]
    fn valid_interests_preserve_unicode_and_normalize_only_description_edges() {
        let tag = "é".repeat(40);
        assert_eq!(
            interest_text(&[tag.clone(), "News".into()], "  Local events  "),
            Some(format!("{tag}. News. Local events"))
        );
        for invalid in ["é".repeat(41), " padded".into(), "padded ".into()] {
            assert!(interest_text(&[invalid], "").is_none());
        }
    }

    #[test]
    fn clearing_is_explicit_and_tags_are_bounded() {
        assert_eq!(interest_text(&[], " "), Some(String::new()));
        assert!(interest_text(&["Test".into(), "test".into()], "").is_none());
        assert!(interest_text(&[], "x".repeat(401).as_str()).is_none());
    }
}
