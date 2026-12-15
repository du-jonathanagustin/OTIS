//! Bounded, owner/query-bound result windows. Paging never reruns hybrid ranking.
use crate::{Error, Result, private::timestamp};
use parse_command_application::search::{MAX_PAGE, Revision};
pub use parse_command_application::search::{PAGE_SIZE, SEARCH_DEPTH, Sort};
use serde_json::{Value, json};

pub fn browse(sort: Sort) -> Value {
    json!([{"issued_at":{"order":if sort == Sort::IssuedAsc {"asc"} else {"desc"},"missing":"_last"}}, "id", "revision"])
}
pub fn split_token(token: &str) -> Result<(&str, usize)> {
    let (id, page) = token
        .split_once('@')
        .ok_or_else(|| Error::invalid("Invalid result page"))?;
    if id.len() != 64
        || !id
            .bytes()
            .all(|v| v.is_ascii_digit() || (b'a'..=b'f').contains(&v))
        || page.len() > 5
        || page.is_empty()
        || !page.bytes().all(|v| v.is_ascii_digit())
    {
        return Err(Error::invalid("Invalid result page"));
    }
    let page = page
        .parse::<usize>()
        .map_err(|_| Error::invalid("Invalid result page"))?;
    if page > MAX_PAGE {
        return Err(Error::invalid("Result page limit"));
    }
    Ok((id, page))
}
pub fn token(id: &str, page: usize) -> String {
    format!("{id}@{page}")
}
pub fn metadata(
    id: Option<&str>,
    page: usize,
    total: u64,
    relation: &str,
    more: bool,
    scope: &str,
) -> Value {
    let mut fields = json!({
        "previousPageToken": id.and_then(|id|page.checked_sub(1).map(|v|token(id,v))),
        "nextPageToken": id.filter(|_|more && page < MAX_PAGE).map(|id|token(id,page+1)),
        "page":page+1, "pageSize":PAGE_SIZE, "limit":PAGE_SIZE, "totalRecords":total,
        "totalRelation":relation,
        "totalPages":if relation=="eq" {Some(total.div_ceil(PAGE_SIZE as u64).max(1))}else{None},
        "countScope":scope,
    });
    if let Some(id) = id {
        fields["currentPageToken"] = json!(token(id, page));
    }
    fields
}
pub fn sort_documents(documents: &mut Vec<Value>, sort: Sort) -> Result<()> {
    if sort == Sort::Relevance {
        return Ok(());
    }
    let mut keyed = documents
        .iter()
        .cloned()
        .map(|doc| {
            let at = doc["issued_at"].as_str().map(timestamp).transpose()?;
            let key = Revision {
                id: doc["id"].as_str().unwrap_or("").to_owned(),
                revision: doc["revision"].as_str().unwrap_or("").to_owned(),
            };
            Ok((at, key, doc))
        })
        .collect::<Result<Vec<_>>>()?;
    keyed.sort_by(|a, b| sort.compare(a.0.as_deref(), b.0.as_deref(), &a.1, &b.1));
    *documents = keyed.into_iter().map(|v| v.2).collect();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn last_accepted_page_never_advertises_an_invalid_token() {
        let id = "b".repeat(64);
        let before = metadata(Some(&id), MAX_PAGE - 1, 1, "gte", true, "records");
        assert_eq!(
            split_token(before["nextPageToken"].as_str().unwrap()).unwrap(),
            (id.as_str(), MAX_PAGE)
        );
        let last = metadata(Some(&id), MAX_PAGE, 1, "gte", true, "records");
        assert!(last["nextPageToken"].is_null());
        assert!(last["previousPageToken"].is_string());
    }
}
