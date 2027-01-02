use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

#[derive(Debug, Serialize)]
pub struct PushConfigResponse {
    pub enabled: bool,
    pub vapid_public_key: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct PushSubscriptionItem {
    pub id: Uuid,
    pub endpoint: String,
    pub user_agent: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct RegisterPushSubscriptionRequest {
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub user_agent: Option<String>,
}

pub async fn get_config(_user: AuthenticatedUser) -> Json<PushConfigResponse> {
    let key = std::env::var("VAPID_PUBLIC_KEY")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    Json(PushConfigResponse {
        enabled: key.is_some(),
        vapid_public_key: key,
    })
}

pub async fn list_subscriptions(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<PushSubscriptionItem>>, AppError> {
    let items = sqlx::query_as::<_, PushSubscriptionItem>(
        "SELECT id, endpoint, user_agent, created_at
         FROM push_subscriptions
         WHERE user_id = $1
         ORDER BY created_at DESC",
    )
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(items))
}

pub async fn register_subscription(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(payload): Json<RegisterPushSubscriptionRequest>,
) -> Result<(StatusCode, Json<PushSubscriptionItem>), AppError> {
    let endpoint = payload.endpoint.trim();
    if !(endpoint.starts_with("https://") || endpoint.starts_with("http://localhost"))
        || endpoint.len() > 512
    {
        return Err(AppError::ValidationError(
            "Push endpoint must be a valid HTTPS URL (max 512 chars)".into(),
        ));
    }
    if payload.p256dh.trim().is_empty() || payload.auth.trim().is_empty() {
        return Err(AppError::ValidationError(
            "Push encryption keys (p256dh and auth) are required".into(),
        ));
    }

    let item = sqlx::query_as::<_, PushSubscriptionItem>(
        r#"
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (user_id, endpoint)
        DO UPDATE SET p256dh = EXCLUDED.p256dh,
                      auth = EXCLUDED.auth,
                      user_agent = EXCLUDED.user_agent
        RETURNING id, endpoint, user_agent, created_at
        "#,
    )
    .bind(user.id)
    .bind(endpoint)
    .bind(payload.p256dh.trim())
    .bind(payload.auth.trim())
    .bind(
        payload
            .user_agent
            .as_deref()
            .map(|s| s.chars().take(200).collect::<String>()),
    )
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(item)))
}

pub async fn delete_subscription(
    user: AuthenticatedUser,
    Path(sub_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let res = sqlx::query("DELETE FROM push_subscriptions WHERE id = $1 AND user_id = $2")
        .bind(sub_id)
        .bind(user.id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Push subscription not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}
