pub mod avatar;
pub mod dto;
pub mod handlers;
pub mod preferences;
pub mod tokens;

use crate::common::state::AppState;
use axum::{
    routing::{delete, get, post},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/register", post(handlers::register))
        .route("/login", post(handlers::login))
        .route("/logout", post(handlers::logout))
        .route(
            "/preferences",
            get(preferences::read).put(preferences::save),
        )
        .route("/me", get(handlers::me))
        .route(
            "/tokens",
            get(tokens::list_tokens).post(tokens::create_token),
        )
        .route("/tokens/{token_id}", delete(tokens::revoke_token))
        .route(
            "/avatar",
            post(avatar::upload).delete(avatar::remove).layer(
                axum::extract::DefaultBodyLimit::max(avatar::MAX_BYTES + 65536),
            ),
        )
        .route("/avatars/{user_id}", get(avatar::download))
}
