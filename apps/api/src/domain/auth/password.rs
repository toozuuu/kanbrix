use axum::{extract::State, http::StatusCode, Json};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use validator::Validate;

use crate::{
    common::{
        auth::{generate_session_token, hash_password, hash_token, password_work},
        error::AppError,
        state::AppState,
    },
    domain::workspaces::email::send_workspace_email,
};

#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct PasswordResetRequest {
    #[validate(email(message = "Valid email is required"))]
    pub email: String,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct PasswordResetConfirmRequest {
    #[validate(length(min = 32, max = 128))]
    pub token: String,
    #[validate(length(min = 8, max = 128, message = "Password must be 8-128 characters"))]
    pub password: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct PasswordResetResponse {
    pub ok: bool,
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/password-reset",
    request_body = PasswordResetRequest,
    responses((status = 200, body = PasswordResetResponse)),
    tag = "auth"
)]
pub async fn request_reset(
    State(state): State<AppState>,
    Json(payload): Json<PasswordResetRequest>,
) -> Result<Json<PasswordResetResponse>, AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    let email = payload.email.trim().to_ascii_lowercase();
    if let Some(user) = sqlx::query_as::<_, (uuid::Uuid, String)>(
        "SELECT id, email FROM users WHERE lower(email) = $1",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?
    {
        let (token, token_hash) = generate_session_token();
        let expires_at = Utc::now() + Duration::hours(1);
        sqlx::query(
            "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL",
        )
        .bind(user.0)
        .execute(&state.pool)
        .await?;
        sqlx::query(
            "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
        )
        .bind(user.0)
        .bind(&token_hash)
        .bind(expires_at)
        .execute(&state.pool)
        .await?;

        let reset_url = format!(
            "{}/reset-password?token={}",
            state.config.client_origin.trim_end_matches('/'),
            token
        );
        let body = format!(
            "Reset your Kanbrix password using this link (expires in 1 hour):\n\n{reset_url}\n\nIf you did not request this, you can ignore this email."
        );

        // Only send password reset emails through operator-configured system email settings
        // (or an explicitly designated trusted workspace) so tenant admins cannot intercept tokens.
        if let (Some(provider), Some(from_email)) = (
            state.config.system_email_provider.as_deref(),
            state.config.system_email_from.as_deref(),
        ) {
            match crate::domain::workspaces::email::send_direct_email(
                provider,
                from_email,
                "Kanbrix",
                None,
                state.config.system_email_api_url.as_deref(),
                state.config.system_email_domain.as_deref(),
                state.config.system_email_api_key.as_deref(),
                &user.1,
                "Reset your Kanbrix password",
                &body,
            )
            .await
            {
                Ok(_) => {}
                Err(e) => tracing::warn!("system password reset email failed: {e}"),
            }
        } else if let Some(ws) = state.config.password_reset_workspace_id {
            match send_workspace_email(
                &state.pool,
                ws,
                &user.1,
                "Reset your Kanbrix password",
                &body,
                false,
            )
            .await
            {
                Ok(_) => {}
                Err(e) => tracing::warn!("password reset email failed: {e}"),
            }
        } else if !state.config.app_env.eq_ignore_ascii_case("production") {
            tracing::info!("password reset link for {}: {reset_url}", user.1);
        } else {
            tracing::warn!(
                "password reset requested but SYSTEM_EMAIL_PROVIDER/SYSTEM_EMAIL_FROM or KANBRIX_PASSWORD_RESET_WORKSPACE_ID is not configured"
            );
        }
    }

    // Always succeed to avoid email enumeration.
    Ok(Json(PasswordResetResponse { ok: true }))
}

#[utoipa::path(
    post,
    path = "/api/v1/auth/password-reset/confirm",
    request_body = PasswordResetConfirmRequest,
    responses((status = 204, description = "Password updated")),
    tag = "auth"
)]
pub async fn confirm_reset(
    State(state): State<AppState>,
    Json(payload): Json<PasswordResetConfirmRequest>,
) -> Result<StatusCode, AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    let token_hash = hash_token(payload.token.trim());
    let row: Option<(uuid::Uuid, uuid::Uuid)> = sqlx::query_as(
        r#"
        SELECT id, user_id FROM password_reset_tokens
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
        "#,
    )
    .bind(&token_hash)
    .fetch_optional(&state.pool)
    .await?;

    let Some((reset_id, user_id)) = row else {
        return Err(AppError::BadRequest(
            "Reset link is invalid or has expired".into(),
        ));
    };

    let password = payload.password.clone();
    let password_hash = password_work(move || hash_password(&password)).await?;

    let mut tx = state.pool.begin().await?;
    let consumed = sqlx::query(
        r#"
        UPDATE password_reset_tokens
        SET used_at = NOW()
        WHERE id = $1 AND used_at IS NULL AND expires_at > NOW()
        "#,
    )
    .bind(reset_id)
    .execute(&mut *tx)
    .await?;
    if consumed.rows_affected() != 1 {
        return Err(AppError::BadRequest(
            "Reset link is invalid or has expired".into(),
        ));
    }
    sqlx::query("UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2")
        .bind(&password_hash)
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL")
        .bind(user_id)
        .execute(&mut *tx)
        .await?;
    // Invalidate outstanding PATs on password reset for safety
    sqlx::query(
        "UPDATE personal_access_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}
