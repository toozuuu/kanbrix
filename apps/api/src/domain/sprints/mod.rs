pub mod dto;
pub mod handlers;
pub mod scope;

use crate::common::state::AppState;
use axum::{
    routing::{get, post},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/{sprint_id}/start", post(handlers::start_sprint))
        .route("/{sprint_id}/complete", post(handlers::complete_sprint))
        .route("/{sprint_id}/scope-report", get(scope::get_scope_report))
}

pub fn project_routes() -> Router<AppState> {
    Router::new().route(
        "/{project_id}/sprints",
        get(handlers::list_project_sprints).post(handlers::create_sprint),
    )
}
