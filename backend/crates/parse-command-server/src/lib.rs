//! Canonical publication, typed application RPCs and private UI state.
pub mod proto {
    connectrpc::include_generated!();
}
pub mod auth;
pub mod builder;
pub mod calendar;
pub mod casualties;
pub mod changes;
pub mod commands;
pub mod config;
pub mod context_metadata;
pub mod contracts_generated;
pub mod error;
pub mod http;
pub mod lifecycle;
pub mod notifications;
pub mod pagination;
pub mod preparation;
pub mod presentation;
pub mod private;
pub mod publisher;
pub mod recommendations;
pub mod recurrence;
pub mod search;
pub mod settings;
pub mod summary;
pub mod telemetry;
pub mod watch;
pub use error::{Error, Result};

pub mod api;
pub mod rpc;
pub mod web;

pub mod accounts;
pub mod briefing;
pub mod responsibilities;
pub mod station;
pub mod watch_context;

pub mod xnet;
pub use parse_command_application::anchor_lineage;
pub mod anchor;
pub mod anchor_timeline;
pub mod pb4t;
pub mod work;
