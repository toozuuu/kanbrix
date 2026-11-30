use super::support::{cleanup, fixture, test_pool, test_router};
use axum::{
    body::{to_bytes, Body},
    http::{header, Method, Request, StatusCode},
    Router,
};
use serde_json::{json, Value};
use tower::ServiceExt;
use uuid::Uuid;

async fn request(
    app: &Router,
    token: &str,
    method: Method,
    path: &str,
    payload: Value,
    expected: StatusCode,
) -> Value {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(payload.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
    assert_eq!(
        status,
        expected,
        "{path}: {}",
        String::from_utf8_lossy(&body)
    );
    if body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&body).unwrap()
    }
}

#[tokio::test]
async fn new_mentions_notify_only_workspace_recipients_with_content_links() {
    let pool = test_pool().await;
    let author = fixture(&pool, "Owner").await;
    let member = fixture(&pool, "Viewer").await;
    let outsider = fixture(&pool, "Member").await;
    sqlx::query(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'Viewer')",
    )
    .bind(author.workspace_id)
    .bind(member.user_id)
    .execute(&pool)
    .await
    .unwrap();
    let (project_id, status_id): (Uuid, Uuid) =
        sqlx::query_as("SELECT project_id, status_id FROM issues WHERE id = $1")
            .bind(author.issue_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query("UPDATE projects SET issue_counter = 1 WHERE id = $1")
        .bind(project_id)
        .execute(&pool)
        .await
        .unwrap();
    let markup: String = [
        author.user_id,
        member.user_id,
        member.user_id,
        outsider.user_id,
    ]
    .iter()
    .map(|id| format!(r#"<span data-mention-id="{id}">@Member</span>"#))
    .collect();
    let content = format!("<p>{markup}</p>");
    let app = test_router(pool.clone());
    let ticket_path = format!("/api/v1/issues/{}", author.issue_id);
    let docs_path = format!("/api/v1/projects/{project_id}/docs");

    let issue = request(
        &app,
        &author.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/issues"),
        json!({ "title": "New ticket", "status_id": status_id, "description": &content }),
        StatusCode::CREATED,
    )
    .await;
    request(
        &app,
        &author.token,
        Method::PATCH,
        &ticket_path,
        json!({ "description": &content }),
        StatusCode::OK,
    )
    .await;
    request(
        &app,
        &author.token,
        Method::PATCH,
        &ticket_path,
        json!({ "description": format!("<p>Changed text {markup}</p>") }),
        StatusCode::OK,
    )
    .await;
    let comment = request(
        &app,
        &author.token,
        Method::POST,
        &format!("{ticket_path}/comments"),
        json!({ "body": &content }),
        StatusCode::CREATED,
    )
    .await;
    let doc = request(
        &app,
        &author.token,
        Method::POST,
        &docs_path,
        json!({ "title": "New doc", "content": &content }),
        StatusCode::CREATED,
    )
    .await;
    let edited_doc = request(
        &app,
        &author.token,
        Method::POST,
        &docs_path,
        json!({ "title": "Edited doc" }),
        StatusCode::CREATED,
    )
    .await;
    let edited_doc_path = format!("{docs_path}/{}", edited_doc["id"].as_str().unwrap());
    for changed in [&content, &format!("<p>Changed text {markup}</p>")] {
        request(
            &app,
            &author.token,
            Method::PATCH,
            &edited_doc_path,
            json!({ "content": changed }),
            StatusCode::OK,
        )
        .await;
    }

    let notifications = request(
        &app,
        &member.token,
        Method::GET,
        "/api/v1/notifications",
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let received = notifications.as_array().unwrap();
    assert_eq!(received.len(), 5);
    for (kind, key, id) in [
        ("issue.mention", "issue_id", json!(author.issue_id)),
        ("issue.mention", "issue_id", issue["id"].clone()),
        ("comment.mention", "comment_id", comment["id"].clone()),
        ("doc.mention", "doc_id", doc["id"].clone()),
        ("doc.mention", "doc_id", edited_doc["id"].clone()),
    ] {
        let notification = received
            .iter()
            .find(|row| row["type"] == kind && row["payload"][key] == id)
            .unwrap();
        assert_eq!(notification["actor_id"], json!(author.user_id));
        if kind == "doc.mention" {
            assert_eq!(notification["payload"]["project_id"], json!(project_id));
        } else if kind == "comment.mention" {
            assert_eq!(notification["payload"]["issue_id"], json!(author.issue_id));
        }
    }

    let read_path = format!(
        "/api/v1/notifications/{}/read",
        received[0]["id"].as_str().unwrap()
    );
    request(
        &app,
        &member.token,
        Method::POST,
        &read_path,
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let read = request(
        &app,
        &member.token,
        Method::GET,
        "/api/v1/notifications",
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(read
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["id"] == received[0]["id"] && row["read_at"].is_string()));

    for token in [&author.token, &outsider.token] {
        let result = request(
            &app,
            token,
            Method::GET,
            "/api/v1/notifications",
            Value::Null,
            StatusCode::OK,
        )
        .await;
        assert_eq!(result, json!([]));
    }
    cleanup(&pool, &[author, member, outsider]).await;
}
