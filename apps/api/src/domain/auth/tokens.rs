use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

use crate::common::{
    auth::{generate_personal_access_token, AuthenticatedUser},
    error::AppError,
    state::AppState,
};

#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct CreatePersonalAccessTokenRequest {
    #[validate(length(
        min = 1,
        max = 100,
        message = "Name must be between 1 and 100 characters"
    ))]
    pub name: String,
    /// Days until expiry. Omit for 90 days. Use 0 for no expiry.
    #[serde(default)]
    pub expires_in_days: Option<i64>,
    #[serde(default)]
    pub scopes: Option<Vec<String>>,
}

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct PersonalAccessTokenSummary {
    pub id: Uuid,
    pub name: String,
    pub token_prefix: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub expires_at: Option<DateTime<Utc>>,
    pub scopes: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CreatePersonalAccessTokenResponse {
    pub id: Uuid,
    pub name: String,
    pub token: String,
    pub token_prefix: String,
    pub created_at: DateTime<Utc>,
    pub expires_at: Option<DateTime<Utc>>,
    pub scopes: Vec<String>,
}

fn normalize_scopes(scopes: Option<Vec<String>>) -> Result<Vec<String>, AppError> {
    let mut normalized = scopes
        .unwrap_or_else(|| vec!["read".into(), "write".into()])
        .into_iter()
        .map(|scope| scope.trim().to_ascii_lowercase())
        .filter(|scope| !scope.is_empty())
        .collect::<Vec<_>>();
    normalized.sort();
    normalized.dedup();
    if normalized.is_empty() {
        normalized = vec!["read".into(), "write".into()];
    }
    for scope in &normalized {
        if scope != "read" && scope != "write" {
            return Err(AppError::ValidationError(
                "Scopes must be read and/or write".into(),
            ));
        }
    }
    Ok(normalized)
}

#[utoipa::path(
    get,
    path = "/api/v1/auth/tokens",
    responses((status = 200, body = Vec<PersonalAccessTokenSummary>)),
    tag = "auth"
)]
pub async fn list_tokens(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<PersonalAccessTokenSummary>>, AppError> {
    let rows = sqlx::query_as::<_, PersonalAccessTokenSummary>(
        r#"
        SELECT id, name, token_prefix, created_at, last_used_at, expires_at, scopes
        FROM personal_access_tokens
        WHERE user_id = $1 AND revoked_at IS NULL
        ORDER BY created_at DESC
        "#,
    )
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/tokens",
    request_body = CreatePersonalAccessTokenRequest,
    responses((status = 201, body = CreatePersonalAccessTokenResponse)),
    tag = "auth"
)]
pub async fn create_token(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(payload): Json<CreatePersonalAccessTokenRequest>,
) -> Result<(StatusCode, Json<CreatePersonalAccessTokenResponse>), AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    let name = payload.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::ValidationError(
            "Name must be between 1 and 100 characters".into(),
        ));
    }

    let scopes = normalize_scopes(payload.scopes)?;
    let expires_at = match payload.expires_in_days {
        Some(0) => None,
        Some(days) if days > 0 && days <= 3650 => Some(Utc::now() + Duration::days(days)),
        Some(_) => {
            return Err(AppError::ValidationError(
                "expires_in_days must be 0 (never) or 1-3650".into(),
            ))
        }
        None => Some(Utc::now() + Duration::days(90)),
    };

    let (token, hash, prefix) = generate_personal_access_token();
    let row = sqlx::query_as::<_, CreatedTokenRow>(
        r#"
        INSERT INTO personal_access_tokens (user_id, name, token_hash, token_prefix, expires_at, scopes)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, name, token_prefix, created_at, expires_at, scopes
        "#,
    )
    .bind(user.id)
    .bind(&name)
    .bind(&hash)
    .bind(&prefix)
    .bind(expires_at)
    .bind(&scopes)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((
        StatusCode::CREATED,
        Json(CreatePersonalAccessTokenResponse {
            id: row.id,
            name: row.name,
            token,
            token_prefix: row.token_prefix,
            created_at: row.created_at,
            expires_at: row.expires_at,
            scopes: row.scopes,
        }),
    ))
}

#[utoipa::path(
    delete,
    path = "/api/v1/auth/tokens/{token_id}",
    params(("token_id" = Uuid, Path, description = "Personal access token id")),
    responses((status = 204, description = "Token revoked")),
    tag = "auth"
)]
pub async fn revoke_token(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(token_id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let result = sqlx::query(
        r#"
        UPDATE personal_access_tokens
        SET revoked_at = NOW()
        WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
        "#,
    )
    .bind(token_id)
    .bind(user.id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("Personal access token not found".into()));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[derive(sqlx::FromRow)]
struct CreatedTokenRow {
    id: Uuid,
    name: String,
    token_prefix: String,
    created_at: DateTime<Utc>,
    expires_at: Option<DateTime<Utc>>,
    scopes: Vec<String>,
}
