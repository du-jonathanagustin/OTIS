//! Authenticated private draft storage. Message text is prepared in the client.
use crate::{
    Error, Result, accounts,
    api::App,
    contracts_generated::{BuilderSave, BuilderShelf},
};
use axum::{Json, extract::State, http::HeaderMap};
use parse_command_application::drafts::{Change, Rejection, plan};
use parse_command_state::{Document, Record};
use serde_json::json;
use std::sync::Arc;

const KIND: &str = "message_drafts";

async fn read(app: &App, headers: &HeaderMap) -> Result<(String, Option<Document>, BuilderShelf)> {
    let owner = app.headers_identity(headers).await?.owner;
    let store = &app.private.state;
    accounts::account(store, &owner)
        .await?
        .require("draft:write")?;
    let old = store.get(KIND, &owner).await?;
    let shelf = match &old {
        Some(doc) if doc.record.owner == owner => {
            serde_json::from_value(doc.record.payload.clone()).map_err(|_| Error::unavailable())?
        }
        Some(_) => return Err(Error::unavailable()),
        None => BuilderShelf { items: Vec::new() },
    };
    Ok((owner, old, shelf))
}

pub async fn list(State(app): State<Arc<App>>, headers: HeaderMap) -> Result<Json<BuilderShelf>> {
    let (_, _, shelf) = read(&app, &headers).await?;
    Ok(Json(shelf))
}

pub async fn save(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(input): Json<BuilderSave>,
) -> Result<Json<BuilderShelf>> {
    let (owner, old, mut shelf) = read(&app, &headers).await?;
    let mut draft = input.draft;
    if draft.profile != "genadmin-1" || !draft.fields.within_limits() || draft.id.len() > 64 {
        return Err(Error::invalid("Check the draft profile and field lengths."));
    }
    let change = plan(
        shelf
            .items
            .iter()
            .map(|item| (item.id.as_str(), item.revision)),
        &draft.id,
        draft.revision,
        input.remove,
    )
    .map_err(|reason| match reason {
        Rejection::Invalid => Error::invalid("Invalid draft identifier or revision."),
        Rejection::Full => Error::new(
            "resource_exhausted",
            "Remove a draft before adding another. The limit is 24.",
        ),
        Rejection::Conflict => Error::new(
            "aborted",
            "This draft has changed. Reload your drafts before editing.",
        ),
    })?;
    match change {
        Change::Create => draft.id = accounts::random_token()?,
        Change::Remove(index) | Change::Replace(index) => {
            shelf.items.remove(index);
        }
    }
    if !input.remove {
        draft.revision += 1;
        shelf.items.insert(0, draft);
    }
    let mut row = Record::new(KIND, &owner, json!(shelf));
    row.owner = owner;
    app.private.state.put(&row, old.as_ref()).await?;
    Ok(Json(shelf))
}
