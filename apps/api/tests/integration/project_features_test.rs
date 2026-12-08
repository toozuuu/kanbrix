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

    cleanup(&pool, &[owner]).await;
}
