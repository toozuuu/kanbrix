pub mod engine;
pub mod handlers;
pub mod pull_requests;
pub mod smart_http;
pub mod ssh_keys;

use crate::common::state::AppState;
use axum::{
    extract::DefaultBodyLimit,
    routing::{delete, get, patch, post},
    Router,
};

const MAX_GIT_PUSH_BYTES: usize = 250 * 1024 * 1024; // 250 MiB Smart HTTP pack limit

pub fn project_routes() -> Router<AppState> {
    Router::new().route(
        "/{project_id}/repositories",
        get(handlers::list_project_repositories).post(handlers::create_project_repository),
    )
}

pub fn repository_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{repo_id}",
            get(handlers::get_repository)
                .patch(handlers::update_repository)
                .delete(handlers::delete_repository),
        )
        .route("/{repo_id}/branches", get(handlers::list_branches))
        .route("/{repo_id}/tags", get(handlers::list_tags))
        .route("/{repo_id}/tree", get(handlers::get_tree))
        .route("/{repo_id}/blob", get(handlers::get_blob))
        .route("/{repo_id}/commits", get(handlers::list_commits))
        .route("/{repo_id}/commits/{oid}", get(handlers::get_commit_detail))
        .route("/{repo_id}/archive", get(handlers::download_archive))
        .route(
            "/{repo_id}/branch-protection",
            get(handlers::list_branch_protection).post(handlers::upsert_branch_protection),
        )
        .route(
            "/{repo_id}/branch-protection/{rule_id}",
            delete(handlers::delete_branch_protection),
        )
        .route(
            "/{repo_id}/pulls",
            get(pull_requests::list_pull_requests).post(pull_requests::create_pull_request),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}",
            get(pull_requests::get_pull_request).patch(pull_requests::update_pull_request),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}/diff",
            get(pull_requests::get_pull_request_diff),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}/merge",
            post(pull_requests::merge_pull_request),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}/reviews",
            post(pull_requests::create_review),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}/comments",
            post(pull_requests::create_line_comment),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}/comments/{comment_id}",
            patch(pull_requests::update_line_comment).delete(pull_requests::delete_line_comment),
        )
        .route(
            "/{repo_id}/pulls/{pr_id}/ai-review",
            post(pull_requests::ai_review_pull_request),
        )
}

pub fn ssh_key_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/ssh-keys",
            get(ssh_keys::list_ssh_keys).post(ssh_keys::create_ssh_key),
        )
        .route("/ssh-keys/{key_id}", delete(ssh_keys::delete_ssh_key))
}

pub fn smart_http_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{workspace_slug}/{repo_slug}/info/refs",
            get(smart_http::info_refs),
        )
        .route(
            "/{workspace_slug}/{repo_slug}/git-upload-pack",
            post(smart_http::upload_pack),
        )
        .route(
            "/{workspace_slug}/{repo_slug}/git-receive-pack",
            post(smart_http::receive_pack),
        )
        .layer(DefaultBodyLimit::max(MAX_GIT_PUSH_BYTES))
}
