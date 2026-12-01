use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::common::{
    auth::{hash_token, session_cookie_value, AuthenticatedUser},
    error::AppError,
    state::AppState,
};
use axum_extra::extract::cookie::CookieJar;

type SessionRow = (
    Uuid,
    DateTime<Utc>,
    DateTime<Utc>,
    Option<String>,
    Option<String>,
    String,
);

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct SessionSummary {
    pub id: Uuid,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub user_agent: Option<String>,
    pub ip_address: Option<String>,
    pub current: bool,
}

#[utoipa::path(
    get,
    path = "/api/v1/auth/sessions",
    responses((status = 200, body = Vec<SessionSummary>)),
    tag = "auth"
)]
pub async fn list_sessions(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<SessionSummary>>, AppError> {
    let current_hash = session_cookie_value(&jar).map(|value| hash_token(&value));

    let rows: Vec<SessionRow> = sqlx::query_as(
        r#"
            SELECT id, created_at, expires_at, user_agent, ip_address, token_hash
            FROM sessions
            WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
            ORDER BY created_at DESC
            "#,
    )
    .bind(user.id)
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(
        rows.into_iter()
            .map(
                |(id, created_at, expires_at, user_agent, ip_address, token_hash)| SessionSummary {
                    id,
                    created_at,
                    expires_at,
                    user_agent,
                    ip_address,
                    current: current_hash.as_ref() == Some(&token_hash),
                },
            )
            .collect(),
    ))
}

#[utoipa::path(
    delete,
    path = "/api/v1/auth/sessions/{session_id}",
    params(("session_id" = Uuid, Path, description = "Session id")),
    responses((status = 204, description = "Session revoked")),
    tag = "auth"
)]
pub async fn revoke_session(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(session_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let result = sqlx::query(
        r#"
        UPDATE sessions
        SET revoked_at = NOW()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
        "#,
    )
    .bind(session_id)
    .bind(user.id)
    .execute(&state.pool)
    .await?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("Session not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/auth/sessions",
    responses((status = 204, description = "Other sessions revoked")),
    tag = "auth"
)]
pub async fn revoke_other_sessions(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<StatusCode, AppError> {
    let current_hash = session_cookie_value(&jar).map(|value| hash_token(&value));

    if let Some(hash) = current_hash {
        sqlx::query(
            r#"
            UPDATE sessions
            SET revoked_at = NOW()
            WHERE user_id = $1 AND revoked_at IS NULL AND token_hash <> $2
            "#,
        )
        .bind(user.id)
        .bind(hash)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query(
            "UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
        )
        .bind(user.id)
        .execute(&state.pool)
        .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}
