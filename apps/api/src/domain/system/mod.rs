pub mod backup;

use axum::Router;

use crate::common::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new().nest("/backups", backup::routes())
}
