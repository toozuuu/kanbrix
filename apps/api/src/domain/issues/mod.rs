pub mod attachments;
mod automation;
pub mod bulk;
pub mod deadlines;
mod delivery;
pub mod dto;
pub mod evidence;
pub mod exchange;
pub mod handlers;
pub mod interactions;
pub mod jql;
pub mod key_history;
pub mod live;
mod proposals;
pub mod relations;
pub mod report;
mod tracking;

use crate::common::state::AppState;
use axum::{
    routing::{delete, get, post},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{issue_id}",
            get(handlers::get_issue)
                .patch(handlers::update_issue)
                .delete(handlers::delete_issue),
        )
        .route(
            "/{issue_id}/attachments",
            get(attachments::list).post(attachments::upload).layer(
                axum::extract::DefaultBodyLimit::max(attachments::MAX_BYTES + 65536),
            ),
        )
        .route(
            "/{issue_id}/attachments/{id}",
            get(attachments::download).delete(attachments::remove),
        )
        .route("/{issue_id}/reorder", post(handlers::reorder_issue))
        .route("/{issue_id}/relations", get(relations::get_relations))
        .route("/{issue_id}/automation", get(automation::list_executions))
        .route("/{issue_id}/delivery", get(delivery::timeline))
        .route("/{issue_id}/delivery/events", post(delivery::record_event))
        .route(
            "/{issue_id}/customer-notifications",
            get(evidence::list_customer_notifications).post(evidence::send_customer_notification),
        )
        .route(
            "/{issue_id}/customer-notifications/{notif_id}/retry",
            post(evidence::retry_customer_notification),
        )
        .route(
            "/{issue_id}/resolution-policy",
            get(evidence::policy).put(evidence::set_policy),
        )
        .route(
            "/{issue_id}/exchange",
            get(exchange::list).post(exchange::act),
        )
        .route(
            "/{issue_id}/proposals",
            get(proposals::list).post(proposals::draft),
        )
        .route("/{issue_id}/proposals/{proposal_id}", post(proposals::act))
        .route(
            "/{issue_id}/installations",
            get(evidence::reports).post(evidence::report),
        )
        .route(
            "/{issue_id}/matches",
            get(evidence::matches).post(evidence::decide),
        )
        .route(
            "/{issue_id}/cases",
            get(evidence::cases).post(evidence::create_case),
        )
        .route("/{issue_id}/cases/import", post(evidence::import_report))
        .route(
            "/{issue_id}/cases/{case_id}/results",
            post(evidence::record_result),
        )
        .route("/{issue_id}/time", get(tracking::read))
        .route("/{issue_id}/time/entries", get(tracking::list_entries))
        .route("/{issue_id}/time/manual", post(tracking::log_manual))
        .route(
            "/{issue_id}/time/entries/{entry_id}",
            delete(tracking::delete_entry),
        )
        .route(
            "/{issue_id}/time/estimate",
            axum::routing::put(tracking::set_estimate),
        )
        .route("/{issue_id}/time/start", post(tracking::start))
        .route("/{issue_id}/time/stop", post(tracking::stop))
        .route("/{issue_id}/links", post(relations::add_link))
        .route(
            "/{issue_id}/links/{link_id}",
            delete(relations::remove_link),
        )
        .route(
            "/{issue_id}/subtasks/{subtask_id}",
            delete(relations::remove_subtask),
        )
        .route(
            "/{issue_id}/interactions",
            get(interactions::get_interactions),
        )
        .route(
            "/{issue_id}/watch",
            post(interactions::watch).delete(interactions::unwatch),
        )
        .route(
            "/{issue_id}/vote",
            post(interactions::vote).delete(interactions::unvote),
        )
        .route("/{issue_id}/clone", post(interactions::clone_issue))
        .route("/{issue_id}/move", post(interactions::move_issue))
}

pub fn project_routes() -> Router<AppState> {
    Router::new()
        .route("/{project_id}/issues/query", get(jql::query_project_issues))
        .route("/{project_id}/deadlines", get(deadlines::list))
        .route("/{project_id}/report", get(report::report))
        .route("/{project_id}/reports/velocity", get(report::velocity))
        .route(
            "/{project_id}/reports/created-vs-resolved",
            get(report::created_vs_resolved),
        )
        .route("/{project_id}/live", get(live::board))
        .route("/{project_id}/issue-counts", get(handlers::issue_counts))
        .route(
            "/{project_id}/issues/bulk",
            axum::routing::patch(bulk::bulk_update_issues),
        )
        .route(
            "/{project_id}/issues",
            get(handlers::list_project_issues).post(handlers::create_issue),
        )
}
