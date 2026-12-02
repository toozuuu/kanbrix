pub mod avatar;
pub mod dto;
pub mod handlers;
pub mod mfa;
pub mod oauth_provider;
pub mod oidc;
pub mod password;
pub mod preferences;
pub mod sessions;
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
        .route("/oidc/config", get(oidc::config))
        .route("/oidc/start", get(oidc::start))
        .route("/oidc/callback", get(oidc::callback))
        .route("/password-reset", post(password::request_reset))
        .route("/password-reset/confirm", post(password::confirm_reset))
        .route("/mfa/status", get(mfa::status))
        .route("/mfa/setup", post(mfa::setup))
        .route("/mfa/confirm", post(mfa::confirm))
        .route("/mfa/disable", post(mfa::disable))
        .route(
            "/preferences",
            get(preferences::read).put(preferences::save),
        )
        .route("/me", get(handlers::me))
        .route(
            "/sessions",
            get(sessions::list_sessions).delete(sessions::revoke_other_sessions),
        )
        .route("/sessions/{session_id}", delete(sessions::revoke_session))
        .route(
            "/tokens",
            get(tokens::list_tokens).post(tokens::create_token),
        )
        .route("/tokens/{token_id}", delete(tokens::revoke_token))
        .nest("/oauth", oauth_provider::user_app_routes())
        .route(
            "/avatar",
            post(avatar::upload).delete(avatar::remove).layer(
                axum::extract::DefaultBodyLimit::max(avatar::MAX_BYTES + 65536),
            ),
        )
        .route("/avatars/{user_id}", get(avatar::download))
}
