use super::support::{cleanup, fixture, json_request, test_pool, test_router};
use axum::http::{Method, StatusCode};
use serde_json::{json, Value};
use uuid::Uuid;

async fn project_id_for_issue(pool: &sqlx::PgPool, issue_id: Uuid) -> Uuid {
    sqlx::query_scalar::<_, Uuid>("SELECT project_id FROM issues WHERE id = $1")
        .bind(issue_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn project_detail_and_extended_endpoints_return_ok() {
    let pool = test_pool().await;
    let owner = fixture(&pool, "Owner").await;
    let project_id = project_id_for_issue(&pool, owner.issue_id).await;
    let app = test_router(pool.clone());

    // Guards against SQLx runtime column-type mismatches (e.g. workflow_revision BIGINT -> i64).
    let project = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(project["id"], json!(project_id));
    assert!(project["statuses"].is_array());

    let sla_policies = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/sla"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(sla_policies.is_array());

    let sla_summary = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/sla/summary"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(sla_summary["items"].is_array());

    let recurring = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/recurring"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(recurring.is_array());

    let inbound = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/inbound-email"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(inbound["inbound_email_enabled"], json!(false));

    let members = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/members"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(members.is_array());

    let status = json_request(
        &app,
        &owner.token,
        Method::GET,
        "/api/v1/system/status",
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(status["database"]["status"], json!("connected"));

    // Phase 1 Forge+ checks: Milestones & Organization Teams
    let milestone = json_request(
        &app,
        &owner.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/milestones"),
        json!({ "title": "Q1 Delivery", "description": "Core milestones" }),
        StatusCode::CREATED,
    )
    .await;
    let milestone_id = milestone["id"].as_str().unwrap();
    assert_eq!(milestone["state"], json!("open"));

    let closed_milestone = json_request(
        &app,
        &owner.token,
        Method::PATCH,
        &format!("/api/v1/projects/{project_id}/milestones/{milestone_id}"),
        json!({ "state": "closed" }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(closed_milestone["state"], json!("closed"));

    let milestones = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/milestones"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(milestones.as_array().unwrap().len(), 1);

    let team = json_request(
        &app,
        &owner.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/teams", owner.workspace_id),
        json!({ "name": "Platform Core", "permission": "admin" }),
        StatusCode::CREATED,
    )
    .await;
    let team_id = team["id"].as_str().unwrap();
    assert_eq!(team["slug"], json!("platform-core"));

    json_request(
        &app,
        &owner.token,
        Method::POST,
        &format!(
            "/api/v1/workspaces/{}/teams/{team_id}/members",
            owner.workspace_id
        ),
        json!({ "user_id": owner.user_id }),
        StatusCode::CREATED,
    )
    .await;

    let team_members = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!(
            "/api/v1/workspaces/{}/teams/{team_id}/members",
            owner.workspace_id
        ),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(team_members.as_array().unwrap().len(), 1);

    cleanup(&pool, &[owner]).await;
}
