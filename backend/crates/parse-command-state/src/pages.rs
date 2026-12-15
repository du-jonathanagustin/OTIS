//! Checked search_after paging for sequential scans of the state index.
use crate::{Error, MAX_HITS, Result};
use serde_json::{Value, json};

#[derive(Clone, Copy, Debug)]
pub enum PageOrder {
    Key,
    OldestFirst,
    NewestFirst,
}

/// Each query uses the same ordering that validates the response. The
/// unique key is always ascending, including for newest-first scans.
pub struct StatePages {
    size: usize,
    order: PageOrder,
    after: Option<Value>,
    finished: bool,
}

impl StatePages {
    pub fn new(size: usize, order: PageOrder) -> Self {
        Self {
            size,
            order,
            after: None,
            finished: false,
        }
    }

    pub fn query(&self, filter: Value) -> Value {
        let sort = match self.order {
            PageOrder::Key => json!(["key"]),
            PageOrder::OldestFirst => json!(["order", "key"]),
            PageOrder::NewestFirst => json!([{"order":"desc"},"key"]),
        };
        let mut query = json!({"size":self.size, "query":filter, "sort":sort});
        if let Some(cursor) = &self.after {
            query["search_after"] = cursor.clone();
        }
        query
    }

    fn position<'a>(&self, sort: &'a Value) -> Result<(i128, &'a str)> {
        let fields = sort.as_array().ok_or(Error("state_sort"))?;
        let (order, key) = match (self.order, fields.as_slice()) {
            (PageOrder::Key, [key]) => (0, key),
            (PageOrder::OldestFirst | PageOrder::NewestFirst, [order, key]) => {
                let order = i128::from(order.as_i64().ok_or(Error("state_sort"))?);
                (
                    if matches!(self.order, PageOrder::NewestFirst) {
                        -order
                    } else {
                        order
                    },
                    key,
                )
            }
            _ => return Err(Error("state_sort")),
        };
        Ok((order, key.as_str().ok_or(Error("state_sort"))?))
    }

    /// Validate the whole page before consumers write output or mutate records.
    /// An empty page after an exact multiple of the page size finishes the scan.
    pub fn advance<'a>(&mut self, response: &'a Value) -> Result<(&'a [Value], bool)> {
        // Never restart a completed scan at the beginning of the index.
        if self.finished {
            return Err(Error("state_finished"));
        }
        let hits = response["hits"]["hits"]
            .as_array()
            .ok_or(Error("state_hits"))?;
        if self.size == 0 || self.size > MAX_HITS || hits.len() > self.size {
            return Err(Error("state_page_size"));
        }
        let mut previous = self.after.as_ref().map(|v| self.position(v)).transpose()?;
        for hit in hits {
            let cursor = self.position(&hit["sort"])?;
            if previous.is_some_and(|prior| cursor <= prior) {
                return Err(Error("state_cursor"));
            }
            previous = Some(cursor);
        }
        self.finished = hits.len() < self.size;
        if let Some(hit) = hits.last() {
            self.after = Some(hit["sort"].clone());
        }
        Ok((hits, !self.finished))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(keys: Value) -> Value {
        let hits: Vec<_> = keys
            .as_array()
            .unwrap()
            .iter()
            .map(|sort| json!({"sort":sort}))
            .collect();
        json!({"hits":{"hits":hits}})
    }

    #[test]
    fn full_pages_advance_and_partial_or_empty_pages_finish() {
        let mut scan = StatePages::new(2, PageOrder::OldestFirst);
        let first = scan.query(json!({"match_all":{}}));
        assert!(first.get("search_after").is_none());
        assert_eq!(first["sort"], json!(["order", "key"]));
        let rows = page(json!([[1, "a"], [1, "b"]]));
        assert!(scan.advance(&rows).unwrap().1);
        assert_eq!(scan.query(json!({}))["search_after"], json!([1, "b"]));
        assert_eq!(scan.advance(&rows).unwrap_err(), Error("state_cursor"));
        assert!(!scan.advance(&page(json!([[2, "a"]]))).unwrap().1);
        assert_eq!(
            scan.advance(&page(json!([]))).unwrap_err(),
            Error("state_finished")
        );

        let mut exact = StatePages::new(2, PageOrder::OldestFirst);
        assert!(exact.advance(&rows).unwrap().1);
        assert!(!exact.advance(&page(json!([]))).unwrap().1);
        assert_eq!(exact.query(json!({}))["search_after"], json!([1, "b"]));
        assert_eq!(exact.advance(&rows).unwrap_err(), Error("state_finished"));
    }

    #[test]
    fn descending_order_keeps_the_tie_breaker_ascending() {
        let mut scan = StatePages::new(2, PageOrder::NewestFirst);
        assert_eq!(
            scan.query(json!({}))["sort"],
            json!([{"order":"desc"},"key"])
        );
        assert!(scan.advance(&page(json!([[5, "a"], [5, "b"]]))).unwrap().1);
        for sort in [json!([5, "a"]), json!([5, "b"]), json!([6, "a"])] {
            assert_eq!(
                scan.advance(&page(json!([sort]))).unwrap_err(),
                Error("state_cursor")
            );
        }
        assert!(
            scan.advance(&page(json!([[4, "a"], [i64::MIN, "a"]])))
                .unwrap()
                .1
        );
    }

    #[test]
    fn malformed_unsorted_and_oversized_responses_fail_closed() {
        let mut scan = StatePages::new(2, PageOrder::Key);
        assert_eq!(scan.query(json!({}))["sort"], json!(["key"]));
        assert!(scan.advance(&json!({})).is_err());
        for keys in [
            json!([null]),
            json!([[]]),
            json!([[1]]),
            json!([[1, "a"]]),
            json!([["a"], ["a"]]),
            json!([["b"], ["a"]]),
            json!([["a"], ["b"], ["c"]]),
        ] {
            assert!(scan.advance(&page(keys)).is_err());
        }
        assert!(scan.advance(&page(json!([["a"], ["b"]]))).unwrap().1);
        assert!(scan.advance(&page(json!([["b"]]))).is_err());
        for size in [0, MAX_HITS + 1] {
            assert!(
                StatePages::new(size, PageOrder::Key)
                    .advance(&page(json!([])))
                    .is_err()
            );
        }
        for sort in [json!([1]), json!(["1", "a"]), json!([1, null])] {
            assert!(
                StatePages::new(2, PageOrder::OldestFirst)
                    .advance(&page(json!([sort])))
                    .is_err()
            );
        }
    }
}
