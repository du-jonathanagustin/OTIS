//! Private draft changes use an expected revision. Storage also checks the entire shelf on write.
#[derive(Debug, PartialEq)]
pub enum Change {
    Create,
    Replace(usize),
    Remove(usize),
}

#[derive(Debug, PartialEq)]
pub enum Rejection {
    Invalid,
    Full,
    Conflict,
}

pub fn plan<'a>(
    items: impl ExactSizeIterator<Item = (&'a str, i64)>,
    id: &str,
    revision: i64,
    remove: bool,
) -> Result<Change, Rejection> {
    if id.is_empty() {
        if remove || revision != 0 {
            return Err(Rejection::Invalid);
        }
        if items.len() >= 24 {
            return Err(Rejection::Full);
        }
        return Ok(Change::Create);
    }
    if revision < 1 || revision == i64::MAX {
        return Err(Rejection::Invalid);
    }
    let index = items
        .enumerate()
        .find(|(_, item)| *item == (id, revision))
        .map(|(index, _)| index)
        .ok_or(Rejection::Conflict)?;
    Ok(if remove {
        Change::Remove(index)
    } else {
        Change::Replace(index)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changes_require_current_owner_shelf_and_revision() {
        let items = [("a", 7); 24];
        let shelf = || items.into_iter();
        assert_eq!(plan(shelf(), "", 0, false), Err(Rejection::Full));
        assert_eq!(plan(shelf(), "", 0, true), Err(Rejection::Invalid));
        assert_eq!(plan(shelf(), "a", 7, false), Ok(Change::Replace(0)));
        assert_eq!(plan(shelf(), "a", 7, true), Ok(Change::Remove(0)));
        assert_eq!(plan(shelf(), "a", 5, false), Err(Rejection::Conflict));
        assert_eq!(plan(shelf(), "b", 7, true), Err(Rejection::Conflict));
        assert_eq!(plan(std::iter::empty(), "", 0, false), Ok(Change::Create));
    }
}
