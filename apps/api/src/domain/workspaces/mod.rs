pub mod ai_bot;
mod apps;
pub mod automations;
pub mod avatar;
pub mod backups;
pub mod configuration;
pub mod dto;
pub mod email;
mod extensions;
pub mod handlers;
pub mod import_numbers;
pub mod import_people;
pub mod integrations;
pub mod jira_adf;
pub mod jira_attachments;
pub mod jira_content;
pub mod jira_sprints;
pub mod my_work;
mod planning;
pub mod portfolio;
pub mod renumber;
pub mod renumber_plan;
pub mod search;
pub mod sync;
pub mod teams;
pub mod webhooks;

use crate::common::state::AppState;
use axum::{
    routing::{get, post},
    Router,
};

pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{workspace_id}/apps",
            get(apps::versions).post(apps::publish),
        )
        .route(
            "/{workspace_id}/apps/{slug}/records",
            get(apps::records).post(apps::submit),
        )
        .route(
            "/{workspace_id}/apps/{slug}/records/{id}",
            post(apps::transition),
        )
        .route(
            "/{workspace_id}/extensions",
            get(extensions::list).post(extensions::action),
        )
        .route(
            "/{workspace_id}/planning",
            get(planning::plan).post(planning::apply),
        )
        .route(
            "/{workspace_id}/planning/snapshots",
            post(planning::record_forecast_snapshots),
        )
        .route(
            "/{workspace_id}/planning/shared-releases",
            get(planning::list_shared_releases).post(planning::create_shared_release),
        )
        .route(
            "/{workspace_id}/planning/scenarios",
            get(planning::list_scenarios).post(planning::save_scenario),
        )
        .route(
            "/{workspace_id}/allocations",
            get(planning::allocations).post(planning::allocate),
        )
        .route(
            "/{workspace_id}/allocations/{id}/approve",
            post(planning::approve),
        )
        .route(
            "/{workspace_id}/work-calendar",
            get(planning::get_work_calendar).put(planning::save_work_calendar),
        )
        .route(
            "/{workspace_id}/exchange-rates",
            get(planning::list_exchange_rates).post(planning::upsert_exchange_rate),
        )
        .route(
            "/{workspace_id}/budgets",
            get(planning::budget_summary).post(planning::upsert_project_budget),
        )
        .route(
            "/",
            get(handlers::list_workspaces).post(handlers::create_workspace),
        )
        .route(
            "/{workspace_id}",
            get(handlers::get_workspace)
                .patch(handlers::update_workspace)
                .delete(handlers::delete_workspace),
        )
        .route(
            "/{workspace_id}/avatar",
            post(avatar::upload).delete(avatar::remove).layer(
                axum::extract::DefaultBodyLimit::max(avatar::MAX_BYTES + 65536),
            ),
        )
        .route("/{workspace_id}/avatar/file", get(avatar::download))
        .route(
            "/{workspace_id}/configuration",
            get(configuration::read).put(configuration::publish),
        )
        .route(
            "/{workspace_id}/configuration/history",
            get(configuration::history),
        )
        .route(
            "/{workspace_id}/configuration/validate",
            post(configuration::validate),
        )
        .route(
            "/{workspace_id}/integrations",
            get(integrations::read).put(integrations::save),
        )
        .route(
            "/{workspace_id}/integrations/credential",
            post(integrations::token),
        )
        .route(
            "/{workspace_id}/integrations/events",
            get(integrations::feed),
        )
        .route(
            "/{workspace_id}/integrations/events/{id}/retry",
            post(integrations::retry),
        )
        .route(
            "/{workspace_id}/webhooks",
            get(webhooks::list).post(webhooks::create),
        )
        .route(
            "/{workspace_id}/webhooks/{id}",
            axum::routing::patch(webhooks::update).delete(webhooks::delete),
        )
        .route(
            "/{workspace_id}/automations",
            get(automations::list).post(automations::create),
        )
        .route(
            "/{workspace_id}/automations/executions",
            get(automations::list_executions),
        )
        .route(
            "/{workspace_id}/automations/templates",
            get(automations::templates),
        )
        .route(
            "/{workspace_id}/automations/step-executions",
            get(automations::list_step_executions),
        )
        .route(
            "/{workspace_id}/automations/step-executions/{step_exec_id}/retry",
            post(automations::retry_step_execution),
        )
        .route(
            "/{workspace_id}/automations/step-executions/{step_exec_id}/approve",
            post(automations::approve_step_execution),
        )
        .route(
            "/{workspace_id}/automations/preview",
            post(automations::preview),
        )
        .route(
            "/{workspace_id}/automations/compare",
            post(automations::compare),
        )
        .route(
            "/{workspace_id}/automations/{id}/versions",
            get(automations::versions),
        )
        .route(
            "/{workspace_id}/automations/{id}",
            axum::routing::patch(automations::update).delete(automations::delete),
        )
        .route(
            "/{workspace_id}/integrations/git-webhook",
            post(sync::git_webhook),
        )
        .route(
            "/{workspace_id}/projects/{project}/git-transitions",
            get(sync::git_settings).put(sync::save_git_settings),
        )
        .route("/{workspace_id}/sync/preview", post(sync::preview))
        .route(
            "/{workspace_id}/sync/import",
            post(sync::import_project)
                .layer(axum::extract::DefaultBodyLimit::max(sync::MAX_IMPORT_BYTES)),
        )
        .route(
            "/{workspace_id}/sync/jira/comments",
            post(jira_content::import_comments),
        )
        .route(
            "/{workspace_id}/sync/jira/attachments",
            post(jira_attachments::import_attachments),
        )
        .route("/{workspace_id}/sync/seed-demo", post(sync::seed_demo))
        .route(
            "/{workspace_id}/projects/{project}/renumber",
            get(renumber::preview).post(renumber::apply),
        )
        .route("/{workspace_id}/backups", get(backups::list_backups))
        .route(
            "/{workspace_id}/backups/export",
            post(backups::export_backup),
        )
        .route(
            "/{workspace_id}/backups/verify",
            post(backups::verify_backup),
        )
        .route(
            "/{workspace_id}/portfolio/board",
            get(portfolio::get_cross_project_board),
        )
        .route(
            "/{workspace_id}/teams",
            get(teams::list_teams).post(teams::create_team),
        )
        .route(
            "/{workspace_id}/teams/{team_id}",
            axum::routing::patch(teams::update_team).delete(teams::delete_team),
        )
        .route(
            "/{workspace_id}/teams/{team_id}/members",
            get(teams::list_team_members).post(teams::add_team_member),
        )
        .route(
            "/{workspace_id}/teams/{team_id}/members/{member_id}",
            axum::routing::delete(teams::remove_team_member),
        )
        .route("/{workspace_id}/email", get(email::read).put(email::save))
        .route("/{workspace_id}/email/test", post(email::send_test))
        .route(
            "/{workspace_id}/ai-bot",
            get(ai_bot::read).put(ai_bot::save),
        )
        .route("/{workspace_id}/ai-bot/status", get(ai_bot::status))
        .route("/{workspace_id}/ai-bot/test", post(ai_bot::test_connection))
        .route(
            "/{workspace_id}/ai-bot/purge",
            post(ai_bot::purge_retained_data),
        )
        .route(
            "/{workspace_id}/ai-bot/issues/{issue_id}/assist",
            post(ai_bot::assist_issue),
        )
        .route(
            "/{workspace_id}/ai-bot/draft-release-notes",
            post(ai_bot::draft_release_notes),
        )
        .route("/{workspace_id}/portfolio", get(portfolio::get_portfolio))
        .route(
            "/{workspace_id}/configuration/preview",
            post(configuration::preview),
        )
        .route(
            "/{workspace_id}/configuration/export",
            get(configuration::export),
        )
        .route("/{workspace_id}/search", get(search::search))
        .route("/{workspace_id}/my-work", get(my_work::list))
        .route("/{workspace_id}/members", get(handlers::list_members))
        .route(
            "/{workspace_id}/members/{user_id}",
            axum::routing::delete(handlers::remove_member).patch(handlers::update_member_role),
        )
        .route(
            "/{workspace_id}/transfer-ownership",
            post(handlers::transfer_ownership),
        )
        .route("/{workspace_id}/invitations", post(handlers::invite_member))
}

pub fn invitation_routes() -> Router<AppState> {
    Router::new()
        .route("/{invitation_id}/accept", post(handlers::accept_invitation))
        .route(
            "/{invitation_id}/decline",
            post(handlers::decline_invitation),
        )
}
