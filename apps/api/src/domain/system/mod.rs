pub mod backup;
pub mod status;

use axum::{routing::get, Router};

use crate::common::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/status", get(status::get_status))
        .nest("/backups", backup::routes())
}
