pub mod cmdb;
pub mod deployment_policy;
pub mod itil;
pub mod ops;
pub mod portal;

use axum::{
    routing::{delete, get, patch, post, put},
    Router,
};

use crate::common::state::AppState;

/// Workspace-scoped routes mounted under `/api/v1/workspaces`.
pub fn workspace_routes() -> Router<AppState> {
    Router::new()
        // Customer Organizations
        .route(
            "/{workspace_id}/customer-orgs",
            get(portal::list_customer_orgs).post(portal::create_customer_org),
        )
        .route(
            "/{workspace_id}/customer-orgs/{org_id}",
            patch(portal::update_customer_org).delete(portal::delete_customer_org),
        )
        .route(
            "/{workspace_id}/customer-orgs/{org_id}/notification-preferences",
            get(crate::domain::issues::evidence::get_notification_preferences)
                .put(crate::domain::issues::evidence::save_notification_preferences),
        )
        // Assets / CMDB
        .route(
            "/{workspace_id}/asset-schemas",
            get(cmdb::list_asset_schemas).post(cmdb::create_asset_schema),
        )
        .route(
            "/{workspace_id}/asset-schemas/{schema_id}",
            delete(cmdb::delete_asset_schema),
        )
        .route(
            "/{workspace_id}/assets",
            get(cmdb::list_assets).post(cmdb::create_asset),
        )
        .route(
            "/{workspace_id}/assets/{asset_id}",
            patch(cmdb::update_asset).delete(cmdb::delete_asset),
        )
        .route(
            "/{workspace_id}/asset-relations",
            get(cmdb::list_asset_relations).post(cmdb::create_asset_relation),
        )
        .route(
            "/{workspace_id}/asset-relations/{relation_id}",
            delete(cmdb::delete_asset_relation),
        )
}

/// Project-scoped Service Desk & ITIL routes mounted under `/api/v1/projects`.
pub fn project_routes() -> Router<AppState> {
    Router::new()
        // Tier 1: Portal config, Request Types, Customer status labels
        .route(
            "/{project_id}/portal",
            get(portal::get_portal_config).put(portal::save_portal_config),
        )
        .route(
            "/{project_id}/statuses/{status_id}/customer-label",
            put(portal::update_status_customer_label),
        )
        .route(
            "/{project_id}/request-types",
            get(portal::list_request_types).post(portal::create_request_type),
        )
        .route(
            "/{project_id}/request-types/{rt_id}",
            patch(portal::update_request_type).delete(portal::delete_request_type),
        )
        // Tier 2: Business-hours SLA engine, Queues, Canned Responses, CSAT, KB analytics
        .route(
            "/{project_id}/sla-calendars",
            get(ops::list_sla_calendars).post(ops::create_sla_calendar),
        )
        .route(
            "/{project_id}/sla-calendars/{cal_id}",
            delete(ops::delete_sla_calendar),
        )
        .route(
            "/{project_id}/sla-rules",
            get(ops::list_sla_rules).post(ops::create_sla_rule),
        )
        .route(
            "/{project_id}/sla-rules/{rule_id}",
            delete(ops::delete_sla_rule),
        )
        .route(
            "/{project_id}/sla-engine/evaluate",
            get(ops::evaluate_project_slas),
        )
        .route(
            "/{project_id}/issues/{issue_id}/sla-pause",
            post(ops::toggle_issue_sla_pause),
        )
        .route(
            "/{project_id}/queues",
            get(ops::list_queues).post(ops::create_queue),
        )
        .route("/{project_id}/queues/{queue_id}", delete(ops::delete_queue))
        .route("/{project_id}/queue-issues", get(ops::list_queue_issues))
        .route(
            "/{project_id}/canned-responses",
            get(ops::list_canned_responses).post(ops::create_canned_response),
        )
        .route(
            "/{project_id}/canned-responses/{resp_id}",
            delete(ops::delete_canned_response),
        )
        .route(
            "/{project_id}/issues/{issue_id}/csat",
            post(ops::create_csat_for_issue),
        )
        .route("/{project_id}/csat/summary", get(ops::get_csat_summary))
        .route("/{project_id}/kb/analytics", get(ops::get_kb_analytics))
        // Tier 3: Approvals, Change Management, Alerts/On-Call/Statuspage, Problems, Issue Assets
        .route("/{project_id}/approvals", get(itil::list_project_approvals))
        .route(
            "/{project_id}/issues/{issue_id}/approvals",
            get(itil::list_issue_approvals).post(itil::create_issue_approval),
        )
        .route(
            "/{project_id}/approvals/{approval_id}/decide",
            post(itil::decide_approval),
        )
        .route("/{project_id}/changes", get(itil::list_changes))
        .route(
            "/{project_id}/issues/{issue_id}/change",
            put(itil::upsert_change_request),
        )
        .route(
            "/{project_id}/issues/{issue_id}/deployment-gate",
            get(itil::check_deployment_gate),
        )
        .route(
            "/{project_id}/change-freezes",
            get(itil::list_freeze_windows).post(itil::create_freeze_window),
        )
        .route(
            "/{project_id}/change-freezes/{win_id}",
            delete(itil::delete_freeze_window),
        )
        .route(
            "/{project_id}/deployment-environments",
            get(deployment_policy::list_deployment_environments)
                .post(deployment_policy::upsert_deployment_environment),
        )
        .route(
            "/{project_id}/deployment-environments/{env_id}",
            delete(deployment_policy::delete_deployment_environment),
        )
        .route(
            "/{project_id}/deployment-jobs",
            get(deployment_policy::list_project_deployment_jobs),
        )
        .route(
            "/{project_id}/deployment-decisions",
            get(deployment_policy::list_deployment_decisions),
        )
        .route(
            "/{project_id}/alert-integrations",
            get(itil::list_alert_integrations).post(itil::create_alert_integration),
        )
        .route(
            "/{project_id}/alert-integrations/{integration_id}",
            delete(itil::delete_alert_integration),
        )
        .route("/{project_id}/alerts", get(itil::list_alerts))
        .route(
            "/{project_id}/alerts/{alert_id}/ack",
            post(itil::acknowledge_alert),
        )
        .route(
            "/{project_id}/alerts/{alert_id}/resolve",
            post(itil::resolve_alert),
        )
        .route(
            "/{project_id}/oncall-schedules",
            get(itil::list_oncall_schedules).post(itil::create_oncall_schedule),
        )
        .route(
            "/{project_id}/oncall-schedules/{sched_id}",
            delete(itil::delete_oncall_schedule),
        )
        .route(
            "/{project_id}/issues/{issue_id}/incident-updates",
            get(itil::list_incident_updates).post(itil::create_incident_update),
        )
        .route(
            "/{project_id}/statuspage/components",
            get(itil::list_statuspage_components).post(itil::create_statuspage_component),
        )
        .route(
            "/{project_id}/statuspage/components/{comp_id}",
            patch(itil::update_statuspage_component).delete(itil::delete_statuspage_component),
        )
        .route("/{project_id}/problems", get(itil::list_problems))
        .route(
            "/{project_id}/issues/{issue_id}/problem",
            put(itil::upsert_problem_record),
        )
        .route(
            "/{project_id}/problems/{problem_issue_id}/incidents",
            post(itil::link_incident_to_problem),
        )
        .route(
            "/{project_id}/problems/{problem_issue_id}/resolve-all",
            post(itil::resolve_problem_and_incidents),
        )
        .route(
            "/{project_id}/issues/{issue_id}/assets",
            get(cmdb::list_issue_assets).post(cmdb::link_issue_asset),
        )
        .route(
            "/{project_id}/issues/{issue_id}/assets/{asset_id}",
            delete(cmdb::unlink_issue_asset),
        )
}

/// Public Customer Portal routes mounted under `/api/v1/portal`.
pub fn public_portal_routes() -> Router<AppState> {
    Router::new()
        .route("/{slug}", get(portal::get_public_portal))
        .route("/{slug}/auth/register", post(portal::portal_register))
        .route("/{slug}/auth/login", post(portal::portal_login))
        .route("/{slug}/auth/logout", post(portal::portal_logout))
        .route("/{slug}/me", get(portal::portal_me))
        .route(
            "/{slug}/requests",
            get(portal::portal_list_requests).post(portal::portal_create_request),
        )
        .route(
            "/{slug}/requests/{issue_id}",
            get(portal::portal_get_request).patch(portal::portal_update_request),
        )
        .route(
            "/{slug}/requests/{issue_id}/comments",
            post(portal::portal_add_comment),
        )
        .route(
            "/{slug}/requests/{issue_id}/comments/{comment_id}",
            patch(portal::portal_update_comment),
        )
        .route(
            "/{slug}/requests/{issue_id}/reopen",
            post(portal::portal_reopen_request),
        )
        .route(
            "/{slug}/requests/{issue_id}/confirm-fix",
            post(portal::portal_confirm_fix),
        )
        .route(
            "/{slug}/requests/{issue_id}/attachments",
            post(portal::portal_upload_attachment).layer(axum::extract::DefaultBodyLimit::max(
                crate::domain::issues::attachments::MAX_BYTES + 65536,
            )),
        )
        .route(
            "/{slug}/requests/{issue_id}/attachments/{attachment_id}",
            get(portal::portal_download_attachment).delete(portal::portal_delete_attachment),
        )
        .route("/{slug}/kb/suggest", get(ops::portal_kb_suggest))
        .route("/{slug}/kb/deflect", post(ops::portal_kb_deflect))
        .route(
            "/{slug}/virtual-agent/ask",
            post(ops::portal_virtual_agent_ask),
        )
}

/// Public CSAT survey routes mounted under `/api/v1/public/csat`.
pub fn public_csat_routes() -> Router<AppState> {
    Router::new().route(
        "/{token}",
        get(ops::get_public_csat).post(ops::submit_public_csat),
    )
}

/// Public Statuspage routes mounted under `/api/v1/public/status`.
pub fn public_status_routes() -> Router<AppState> {
    Router::new().route("/{slug}", get(itil::get_public_statuspage))
}

/// Public Alert ingestion routes mounted under `/api/v1/public/alerts`.
pub fn public_alert_routes() -> Router<AppState> {
    Router::new().route("/{token}", post(itil::ingest_public_alert))
}
