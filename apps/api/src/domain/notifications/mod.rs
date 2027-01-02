pub mod dto;
pub mod handlers;
pub(crate) mod mentions;
pub mod push;

use crate::common::state::AppState;
use axum::{
    routing::{delete, get, post},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/", get(handlers::list_notifications))
        .route("/live", get(handlers::live_notifications))
        .route("/{notification_id}/read", post(handlers::mark_read))
        .route("/push/config", get(push::get_config))
        .route(
            "/push/subscriptions",
            get(push::list_subscriptions).post(push::register_subscription),
        )
        .route(
            "/push/subscriptions/{sub_id}",
            delete(push::delete_subscription),
        )
}
