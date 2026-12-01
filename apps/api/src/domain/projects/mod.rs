pub mod boards;
pub mod docs;
pub mod dto;
pub mod handlers;
pub mod workflow;

use crate::common::state::AppState;
use axum::{
    routing::{delete, get},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/{project_id}/docs", get(docs::list).post(docs::create))
        .route(
            "/{project_id}/docs/{doc_id}",
            axum::routing::patch(docs::update).delete(docs::remove),
        )
        .route(
            "/{project_id}/docs/{doc_id}/versions",
            get(docs::list_versions),
        )
        .route(
            "/{project_id}/docs/{doc_id}/versions/{version_id}/restore",
            axum::routing::post(docs::restore_version),
        )
        .route(
            "/{project_id}/workflow",
            get(workflow::read).put(workflow::publish),
        )
        .route(
            "/{project_id}/filters",
            get(handlers::list_filters).post(handlers::create_filter),
        )
        .route(
            "/{project_id}/filters/{filter_id}",
            delete(handlers::delete_filter),
        )
        .route(
            "/{project_id}/boards",
            get(boards::list_boards).post(boards::create_board),
        )
        .route(
            "/{project_id}/boards/{board_id}",
            axum::routing::patch(boards::update_board).delete(boards::delete_board),
        )
        .route(
            "/{project_id}",
            get(handlers::get_project)
                .patch(handlers::update_project)
                .delete(handlers::delete_project),
        )
}

pub fn workspace_routes() -> Router<AppState> {
    Router::new().route(
        "/{workspace_id}/projects",
        get(handlers::list_workspace_projects).post(handlers::create_project),
    )
}
