use super::support::{cleanup, fixture, json_request, test_pool, test_router};
use axum::http::{Method, StatusCode};
use serde_json::json;

#[tokio::test]
async fn only_the_owner_can_change_roles_of_existing_workspace_members() {
    let pool = test_pool().await;
    let owner = fixture(&pool, "Owner").await;
    let admin = fixture(&pool, "Owner").await;
    let member = fixture(&pool, "Owner").await;
    let outsider = fixture(&pool, "Owner").await;
    let workspace_id = owner.workspace_id;
    sqlx::query(
        "INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'Admin'), ($1, $3, 'Member')",
    )
    .bind(workspace_id)
    .bind(admin.user_id)
    .bind(member.user_id)
    .execute(&pool)
    .await
    .unwrap();
    let app = test_router(pool.clone());
    let route = |id| format!("/api/v1/workspaces/{workspace_id}/members/{id}");
    let change = |token, id, role, status| {
        let endpoint = route(id);
        let app = &app;
        async move {
            json_request(
                app,
                token,
                Method::PATCH,
                &endpoint,
                json!({ "role": role }),
                status,
            )
            .await;
        }
    };

    change(
        &admin.token,
        member.user_id,
        "Viewer",
        StatusCode::FORBIDDEN,
    )
    .await;
    change(
        &outsider.token,
        member.user_id,
        "Viewer",
        StatusCode::FORBIDDEN,
    )
    .await;
    change(
        &owner.token,
        outsider.user_id,
        "Admin",
        StatusCode::NOT_FOUND,
    )
    .await;
    change(&owner.token, owner.user_id, "Viewer", StatusCode::FORBIDDEN).await;
    change(
        &owner.token,
        member.user_id,
        "Owner",
        StatusCode::BAD_REQUEST,
    )
    .await;
    change(
        &owner.token,
        member.user_id,
        "Viewer",
        StatusCode::NO_CONTENT,
    )
    .await;

    let workspace = json_request(
        &app,
        &member.token,
        Method::GET,
        &format!("/api/v1/workspaces/{workspace_id}"),
        json!(null),
        StatusCode::OK,
    )
    .await;
    assert_eq!(workspace["role"], "Viewer");
    cleanup(&pool, &[owner, admin, member, outsider]).await;
}

#[tokio::test]
async fn owner_can_transfer_workspace_ownership_to_an_existing_member() {
    let pool = test_pool().await;
    let owner = fixture(&pool, "Owner").await;
    let member = fixture(&pool, "Owner").await;
    let outsider = fixture(&pool, "Owner").await;
    let workspace_id = owner.workspace_id;
    sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'Member')")
        .bind(workspace_id)
        .bind(member.user_id)
        .execute(&pool)
        .await
        .unwrap();

    let app = test_router(pool.clone());
    let transfer = format!("/api/v1/workspaces/{workspace_id}/transfer-ownership");

    json_request(
        &app,
        &member.token,
        Method::POST,
        &transfer,
        json!({ "user_id": owner.user_id }),
        StatusCode::FORBIDDEN,
    )
    .await;
    json_request(
        &app,
        &owner.token,
        Method::POST,
        &transfer,
        json!({ "user_id": outsider.user_id }),
        StatusCode::NOT_FOUND,
    )
    .await;
    json_request(
        &app,
        &owner.token,
        Method::POST,
        &transfer,
        json!({ "user_id": owner.user_id }),
        StatusCode::BAD_REQUEST,
    )
    .await;
    json_request(
        &app,
        &owner.token,
        Method::POST,
        &transfer,
        json!({ "user_id": member.user_id }),
        StatusCode::NO_CONTENT,
    )
    .await;

    let for_new_owner = json_request(
        &app,
        &member.token,
        Method::GET,
        &format!("/api/v1/workspaces/{workspace_id}"),
        json!(null),
        StatusCode::OK,
    )
    .await;
    assert_eq!(for_new_owner["role"], "Owner");
    assert_eq!(for_new_owner["owner_id"], json!(member.user_id.to_string()));

    let for_previous_owner = json_request(
        &app,
        &owner.token,
        Method::GET,
        &format!("/api/v1/workspaces/{workspace_id}"),
        json!(null),
        StatusCode::OK,
    )
    .await;
    assert_eq!(for_previous_owner["role"], "Admin");
    assert_eq!(
        for_previous_owner["owner_id"],
        json!(member.user_id.to_string())
    );

    cleanup(&pool, &[owner, member, outsider]).await;
}
