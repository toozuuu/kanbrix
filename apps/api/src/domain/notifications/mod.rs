pub mod dto;
pub mod handlers;
pub(crate) mod mentions;

use crate::common::state::AppState;
use axum::{
    routing::{get, post},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(handlers::list_notifications))
        .route("/live", get(handlers::live_notifications))
        .route("/{notification_id}/read", post(handlers::mark_read))
}
