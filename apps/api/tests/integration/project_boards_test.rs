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
async fn project_boards_crud_default_and_last_board_guard() {
    let pool = test_pool().await;
    let owner = fixture(&pool, "Owner").await;
    let member = fixture(&pool, "Member").await;
    sqlx::query(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'Member')",
    )
    .bind(owner.workspace_id)
    .bind(member.user_id)
    .execute(&pool)
    .await
    .unwrap();

    let project_id = project_id_for_issue(&pool, owner.issue_id).await;
    let app = test_router(pool.clone());
    let boards_url = format!("/api/v1/projects/{project_id}/boards");

    let listed = json_request(
        &app,
        &owner.token,
        Method::GET,
        &boards_url,
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["name"], json!("Board"));
    assert_eq!(listed[0]["is_default"], json!(true));
    let default_id = listed[0]["id"].as_str().unwrap().to_string();

    json_request(
        &app,
        &member.token,
        Method::POST,
        &boards_url,
        json!({
            "name": "Bugs",
            "filter_params": { "type": "Bug" }
        }),
        StatusCode::FORBIDDEN,
    )
    .await;

    let created = json_request(
        &app,
        &owner.token,
        Method::POST,
        &boards_url,
        json!({
            "name": "Bugs",
            "description": "High priority bugs",
            "filter_params": { "type": "Bug" }
        }),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(created["name"], json!("Bugs"));
    assert_eq!(created["description"], json!("High priority bugs"));
    assert_eq!(created["filter_params"]["type"], json!("Bug"));
    assert_eq!(created["is_default"], json!(false));
    assert!(
        created["position"].as_f64().unwrap() > listed[0]["position"].as_f64().unwrap(),
        "new board should be positioned after existing boards"
    );
    let bugs_id = created["id"].as_str().unwrap().to_string();

    let promoted = json_request(
        &app,
        &owner.token,
        Method::PATCH,
        &format!("{boards_url}/{bugs_id}"),
        json!({ "is_default": true, "name": "Bug board", "description": null, "position": 500.0 }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(promoted["is_default"], json!(true));
    assert_eq!(promoted["name"], json!("Bug board"));
    assert_eq!(promoted["description"], Value::Null);
    assert_eq!(promoted["position"], json!(500.0));

    let after_default = json_request(
        &app,
        &owner.token,
        Method::GET,
        &boards_url,
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let defaults = after_default
        .as_array()
        .unwrap()
        .iter()
        .filter(|board| board["is_default"] == json!(true))
        .count();
    assert_eq!(defaults, 1);
    assert_eq!(
        after_default
            .as_array()
            .unwrap()
            .iter()
            .find(|board| board["id"] == json!(bugs_id))
            .unwrap()["is_default"],
        json!(true)
    );

    json_request(
        &app,
        &owner.token,
        Method::DELETE,
        &format!("{boards_url}/{default_id}"),
        Value::Null,
        StatusCode::NO_CONTENT,
    )
    .await;

    json_request(
        &app,
        &owner.token,
        Method::DELETE,
        &format!("{boards_url}/{bugs_id}"),
        Value::Null,
        StatusCode::BAD_REQUEST,
    )
    .await;

    let remaining = json_request(
        &app,
        &owner.token,
        Method::GET,
        &boards_url,
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(remaining.as_array().unwrap().len(), 1);
    assert_eq!(remaining[0]["id"], json!(bugs_id));
    assert_eq!(remaining[0]["is_default"], json!(true));

    cleanup(&pool, &[owner, member]).await;
}
