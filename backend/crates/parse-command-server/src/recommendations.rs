//! OpenSearch and HTTP adapters for personal semantic recommendations.
use crate::{
    Error, Result,
    api::App,
    contracts_generated::{
        RecommendationsMatch, RecommendationsPreferences as Preferences, RecommendationsResults,
        RecommendationsStored as Stored,
    },
    search::{INGEST, MODEL_HASH, PASSAGES, split_key},
    station::{ResolvedScope, effective_scope},
};
use axum::{Json, extract::State, http::HeaderMap};
use parse_command_application::recommendations::{self, Catalog};
use parse_command_state::Record;
use serde_json::json;
use std::{sync::Arc, time::Duration};

const KIND: &str = "interests";

pub async fn preferences(app: &App, owner: &str) -> Result<Option<Preferences>> {
    let Some(doc) = app.private.state.get(KIND, owner).await? else {
        return Ok(None);
    };
    serde_json::from_value(doc.record.payload["preferences"].clone())
        .map(Some)
        .map_err(|_| Error::unavailable())
}

pub async fn save(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(mut input): Json<Preferences>,
) -> Result<Json<Preferences>> {
    let owner = app.headers_identity(&headers).await?.owner;
    let text=recommendations::interest_text(&input.tags,&input.description).ok_or_else(||Error::invalid("Choose up to 12 distinct topics of 40 characters and a description of up to 400 characters."))?;
    input.description = input.description.trim().into();
    let store = &app.private.state;
    let old = store.get(KIND, &owner).await?;
    if text.is_empty() {
        if let Some(doc) = old {
            store.delete(&doc).await?;
        }
        return Ok(Json(input));
    }
    let _permit = app.inference.clone().try_acquire_owned().map_err(|_| {
        Error::new(
            "resource_exhausted",
            "Search model busy. Try again shortly.",
        )
    })?;
    let result = app
        .search
        .post(
            &format!("/_ingest/pipeline/{INGEST}/_simulate"),
            json!({"docs":[{"_index":PASSAGES,"_id":"interests","_source":{"text":text}}]}),
        )
        .await?;
    let src = &result["docs"][0]["doc"]["_source"];
    let embedding: Vec<f64> = serde_json::from_value(src["embedding"].clone())
        .map_err(|_| Error::config("Interest embedding unavailable"))?;
    if src["embedding_status"] != "ready" || embedding.len() != 384 {
        return Err(Error::config("Interest embedding unavailable"));
    }
    let mut row = Record::new(
        KIND,
        &owner,
        json!(Stored {
            model: MODEL_HASH.into(),
            preferences: input.clone(),
            embedding
        }),
    );
    row.owner = owner;
    store.put(&row, old.as_ref()).await?;
    Ok(Json(input))
}

struct ScopedCatalog<'a> {
    app: &'a App,
    scope: ResolvedScope,
}
impl Catalog for ScopedCatalog<'_> {
    type Error = Error;
    async fn nearest(&self, vector: &[f64]) -> Result<Vec<String>> {
        let mut filters = self.scope.search_filters()?;
        filters.push(json!({"term":{"embedding_status":"ready"}}));
        let response=self.app.search.post(&format!("/{PASSAGES}/_search?allow_partial_search_results=false"),json!({
            "timeout":"4s","size":20,"_source":["message_id","revision"],
            "query":{"knn":{"embedding":{"vector":vector,"k":20,"filter":{"bool":{"filter":filters}}}}}
        })).await?;
        if response["timed_out"] != false || response["_shards"]["failed"] != 0 {
            return Err(Error::unavailable());
        }
        let hits = response["hits"]["hits"]
            .as_array()
            .ok_or_else(Error::unavailable)?;
        Ok(hits
            .iter()
            .filter_map(|hit| {
                let src = &hit["_source"];
                Some(format!(
                    "{}@{}",
                    src["message_id"].as_str()?,
                    src["revision"].as_str()?
                ))
            })
            .collect())
    }
    async fn readable_title(&self, key: &str) -> Result<Option<String>> {
        let (id, revision) = split_key(key)?;
        let core = match self.app.search.canonical(id, revision).await {
            Ok(core) => core,
            Err(e) if e.code == "not_found" => return Ok(None),
            Err(e) => return Err(e),
        };
        if !self.scope.matches(&core)? {
            return Ok(None);
        }
        let title = core["subject"]
            .as_str()
            .filter(|v| !v.trim().is_empty())
            .or(core["type"].as_str())
            .unwrap_or("Message");
        Ok(Some(title.into()))
    }
}

pub async fn list(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
) -> Result<Json<RecommendationsResults>> {
    let owner = app.headers_identity(&headers).await?.owner;
    let scope = effective_scope(&app.private, &owner).await?;
    let Some(doc) = app.private.state.get(KIND, &owner).await? else {
        return Ok(Json(RecommendationsResults { items: vec![] }));
    };
    let stored: Stored =
        serde_json::from_value(doc.record.payload).map_err(|_| Error::unavailable())?;
    if stored.model != MODEL_HASH || stored.embedding.len() != 384 {
        return Err(Error::config(
            "Save your interests again to refresh the search model.",
        ));
    }
    let catalog = ScopedCatalog { app: &app, scope };
    let matches = tokio::time::timeout(
        Duration::from_secs(7),
        recommendations::matches(&catalog, &stored.embedding),
    )
    .await
    .map_err(|_| Error::unavailable())??;
    let items = matches
        .into_iter()
        .map(|(message_key, title)| RecommendationsMatch { message_key, title })
        .collect();
    Ok(Json(RecommendationsResults { items }))
}
