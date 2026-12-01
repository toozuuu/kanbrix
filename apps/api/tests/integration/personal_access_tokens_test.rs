use super::support::{cleanup, fixture, json_request, test_pool, test_router};
use axum::{
    body::Body,
    http::{header, Method, Request, StatusCode},
};
use serde_json::json;
use tower::ServiceExt;

#[tokio::test]
async fn personal_access_token_create_use_and_revoke() {
    let pool = test_pool().await;
    let account = fixture(&pool, "Member").await;
    let app = test_router(pool.clone());

    let created = json_request(
        &app,
        &account.token,
        Method::POST,
        "/api/v1/auth/tokens",
        json!({ "name": " Cursor MCP " }),
        StatusCode::CREATED,
    )
    .await;

    let token = created["token"].as_str().expect("raw token once");
    assert!(token.starts_with("kbx_pat_"));
    assert_eq!(created["name"], "Cursor MCP");
    assert_eq!(
        created["token_prefix"],
        token.chars().take(12).collect::<String>()
    );

    let listed_response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/auth/tokens")
                .header(header::AUTHORIZATION, format!("Bearer {}", account.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(listed_response.status(), StatusCode::OK);
    let listed_body = axum::body::to_bytes(listed_response.into_body(), 64 * 1024)
        .await
        .unwrap();
    let listed: serde_json::Value = serde_json::from_slice(&listed_body).unwrap();
    assert!(listed
        .as_array()
        .unwrap()
        .iter()
        .any(|row| row["id"] == created["id"] && row["name"] == "Cursor MCP"));

    let me = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/auth/me")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(me.status(), StatusCode::OK);

    let token_id = created["id"].as_str().unwrap();
    let revoked = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::DELETE)
                .uri(format!("/api/v1/auth/tokens/{token_id}"))
                .header(header::AUTHORIZATION, format!("Bearer {}", account.token))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(revoked.status(), StatusCode::NO_CONTENT);

    let denied = app
        .oneshot(
            Request::builder()
                .uri("/api/v1/auth/me")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);

    cleanup(&pool, &[account]).await;
}
