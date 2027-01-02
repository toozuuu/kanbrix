pub mod boards;
pub mod components;
pub mod docs;
pub mod dto;
pub mod handlers;
pub mod inbound_email;
pub mod intake;
pub mod milestones;
pub mod recurring;
pub mod releases;
pub mod roadmap;
pub mod sla;
pub mod templates;
pub mod validators;
mod whiteboard;
pub mod workflow;

use crate::common::state::AppState;
use axum::{routing::get, Router};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{project_id}/whiteboard",
            get(whiteboard::list).post(whiteboard::save),
        )
        .route(
            "/{project_id}/whiteboard/snapshots",
            get(whiteboard::list_snapshots).post(whiteboard::create_snapshot),
        )
        .route(
            "/{project_id}/whiteboard/snapshots/{snap_id}/restore",
            axum::routing::post(whiteboard::restore_snapshot),
        )
        .route(
            "/{project_id}/whiteboard/presence",
            get(whiteboard::presence).post(whiteboard::heartbeat_presence),
        )
        .route(
            "/{project_id}/whiteboard/{note}/convert",
            axum::routing::post(whiteboard::convert),
        )
        .route("/{project_id}/offline-sync", get(whiteboard::offline_sync))
        .route(
            "/{project_id}/qa/test-plans",
            get(crate::domain::issues::evidence::list_test_plans)
                .post(crate::domain::issues::evidence::save_test_plan),
        )
        .route(
            "/{project_id}/qa/retest-queue",
            get(crate::domain::issues::evidence::retest_queue),
        )
        .route("/{project_id}/docs", get(docs::list).post(docs::create))
        .route(
            "/{project_id}/docs/{doc_id}",
            axum::routing::patch(docs::update).delete(docs::remove),
        )
        .route(
            "/{project_id}/docs/{doc_id}/move",
            axum::routing::post(docs::move_doc),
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
            "/{project_id}/docs/{doc_id}/share",
            axum::routing::patch(docs::update_share),
        )
        .route(
            "/{project_id}/docs/{doc_id}/comments",
            get(docs::list_comments).post(docs::create_comment),
        )
        .route(
            "/{project_id}/docs/{doc_id}/comments/{comment_id}",
            axum::routing::patch(docs::update_comment).delete(docs::delete_comment),
        )
        .route(
            "/{project_id}/workflow",
            get(workflow::read).put(workflow::publish),
        )
        .route(
            "/{project_id}/transition-rules",
            get(validators::list_transition_rules).post(validators::create_transition_rule),
        )
        .route(
            "/{project_id}/transition-rules/{rule_id}",
            axum::routing::delete(validators::delete_transition_rule),
        )
        .route(
            "/{project_id}/filter-subscriptions",
            get(validators::list_filter_subscriptions).post(validators::create_filter_subscription),
        )
        .route(
            "/{project_id}/filter-subscriptions/{sub_id}",
            axum::routing::delete(validators::delete_filter_subscription),
        )
        .route(
            "/{project_id}/filters",
            get(handlers::list_filters).post(handlers::create_filter),
        )
        .route(
            "/{project_id}/filters/{filter_id}",
            axum::routing::patch(handlers::update_filter).delete(handlers::delete_filter),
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
            "/{project_id}/releases",
            get(releases::list_releases).post(releases::create_release),
        )
        .route(
            "/{project_id}/releases/{release_id}",
            axum::routing::patch(releases::update_release).delete(releases::delete_release),
        )
        .route(
            "/{project_id}/releases/{release_id}/notes",
            get(releases::release_notes),
        )
        .route(
            "/{project_id}/releases/{release_id}/assets",
            get(releases::list_assets)
                .post(releases::upload_asset)
                .layer(axum::extract::DefaultBodyLimit::max(
                    releases::MAX_ASSET_BYTES + 65536,
                )),
        )
        .route(
            "/{project_id}/releases/{release_id}/assets/{asset_id}",
            get(releases::download_asset).delete(releases::delete_asset),
        )
        .route(
            "/{project_id}/milestones",
            get(milestones::list_milestones).post(milestones::create_milestone),
        )
        .route(
            "/{project_id}/milestones/{milestone_id}",
            axum::routing::patch(milestones::update_milestone).delete(milestones::delete_milestone),
        )
        .route(
            "/{project_id}/roadmap",
            get(roadmap::get_settings).patch(roadmap::update_settings),
        )
        .route(
            "/{project_id}/members",
            get(handlers::list_project_members).post(handlers::upsert_project_member),
        )
        .route(
            "/{project_id}/members/{user_id}",
            axum::routing::delete(handlers::remove_project_member),
        )
        .route(
            "/{project_id}/sla",
            get(sla::list_policies).put(sla::save_policies),
        )
        .route("/{project_id}/sla/summary", get(sla::summary))
        .route(
            "/{project_id}/recurring",
            get(recurring::list_rules).post(recurring::create_rule),
        )
        .route(
            "/{project_id}/recurring/{rule_id}",
            axum::routing::patch(recurring::update_rule).delete(recurring::delete_rule),
        )
        .route(
            "/{project_id}/recurring/{rule_id}/run",
            axum::routing::post(recurring::run_now),
        )
        .route(
            "/{project_id}/inbound-email",
            get(inbound_email::get_settings).patch(inbound_email::update_settings),
        )
        .route(
            "/{project_id}/templates",
            get(templates::list_templates).post(templates::create_template),
        )
        .route(
            "/{project_id}/templates/{template_id}",
            axum::routing::patch(templates::update_template).delete(templates::delete_template),
        )
        .route(
            "/{project_id}/components",
            get(components::list_components).post(components::create_component),
        )
        .route(
            "/{project_id}/components/{component_id}",
            axum::routing::patch(components::update_component).delete(components::delete_component),
        )
        .route(
            "/{project_id}/forms",
            get(intake::list_forms).post(intake::create_form),
        )
        .route(
            "/{project_id}/forms/{form_id}",
            axum::routing::patch(intake::update_form).delete(intake::delete_form),
        )
        .route(
            "/{project_id}",
            get(handlers::get_project)
                .patch(handlers::update_project)
                .delete(handlers::delete_project),
        )
}

pub fn public_form_routes() -> Router<AppState> {
    Router::new()
        .route("/{slug}", get(intake::get_public_form))
        .route(
            "/{slug}/submit",
            axum::routing::post(intake::submit_public_form),
        )
}

pub fn public_doc_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{token}",
            get(docs::get_public_doc).patch(docs::update_public_doc),
        )
        .route(
            "/{token}/comments",
            axum::routing::post(docs::create_public_comment),
        )
}

pub fn public_roadmap_routes() -> Router<AppState> {
    Router::new()
        .route("/{slug}", get(roadmap::get_public_roadmap))
        .route(
            "/{slug}/issues/{issue_id}/vote",
            axum::routing::post(roadmap::toggle_public_vote),
        )
}

pub fn public_inbound_email_routes() -> Router<AppState> {
    Router::new().route(
        "/{token}",
        axum::routing::post(inbound_email::receive_inbound_email),
    )
}

pub fn workspace_routes() -> Router<AppState> {
    Router::new().route(
        "/{workspace_id}/projects",
        get(handlers::list_workspace_projects).post(handlers::create_project),
    )
}
