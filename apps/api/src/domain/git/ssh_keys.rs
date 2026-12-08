use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use base64::Engine as _;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

const ALLOWED_KEY_TYPES: &[&str] = &[
    "ssh-ed25519",
    "ssh-rsa",
    "ecdsa-sha2-nistp256",
    "ecdsa-sha2-nistp384",
    "ecdsa-sha2-nistp521",
    "sk-ssh-ed25519@openssh.com",
    "sk-ecdsa-sha2-nistp256@openssh.com",
];

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SshKeyResponse {
    pub id: Uuid,
    pub title: String,
    pub key_type: String,
    pub fingerprint: String,
    pub last_used_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSshKeyRequest {
    pub title: String,
    pub public_key: String,
}

pub fn parse_and_fingerprint_ssh_key(raw: &str) -> Result<(String, String, String), AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 16_384
        || trimmed.contains('\n')
        || trimmed.contains('\r')
    {
        return Err(AppError::ValidationError(
            "Provide a single-line OpenSSH public key".into(),
        ));
    }

    let mut parts = trimmed.split_whitespace();
    let key_type = parts
        .next()
        .ok_or_else(|| AppError::ValidationError("SSH key type is missing".into()))?;
    let key_b64 = parts
        .next()
        .ok_or_else(|| AppError::ValidationError("SSH key data is missing".into()))?;

    if !ALLOWED_KEY_TYPES.contains(&key_type) {
        return Err(AppError::ValidationError(format!(
            "Unsupported SSH key type '{key_type}'. Supported: ssh-ed25519, ssh-rsa, ecdsa-sha2-*"
        )));
    }

    let decoded = STANDARD.decode(key_b64).map_err(|_| {
        AppError::ValidationError("Invalid base64 encoding in SSH public key".into())
    })?;
    if decoded.len() < 16 {
        return Err(AppError::ValidationError(
            "SSH public key data appears truncated".into(),
        ));
    }

    let digest = Sha256::digest(&decoded);
    let fingerprint = format!("SHA256:{}", STANDARD_NO_PAD.encode(digest));
    let normalized = format!("{key_type} {key_b64}");
    Ok((key_type.to_string(), normalized, fingerprint))
}

pub async fn list_ssh_keys(
    auth_user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<SshKeyResponse>>, AppError> {
    let keys = sqlx::query_as::<_, SshKeyResponse>(
        r#"
        SELECT id, title, key_type, fingerprint, last_used_at, created_at
        FROM user_ssh_keys
        WHERE user_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(auth_user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(keys))
}

pub async fn create_ssh_key(
    auth_user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(payload): Json<CreateSshKeyRequest>,
) -> Result<(StatusCode, Json<SshKeyResponse>), AppError> {
    let title = payload.title.trim();
    if title.is_empty() || title.len() > 120 {
        return Err(AppError::ValidationError(
            "SSH key title must be 1 to 120 characters".into(),
        ));
    }

    let (key_type, normalized_key, fingerprint) =
        parse_and_fingerprint_ssh_key(&payload.public_key)?;

    let created = sqlx::query_as::<_, SshKeyResponse>(
        r#"
        INSERT INTO user_ssh_keys (user_id, title, key_type, public_key, fingerprint)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, title, key_type, fingerprint, last_used_at, created_at
        "#,
    )
    .bind(auth_user.id)
    .bind(title)
    .bind(&key_type)
    .bind(&normalized_key)
    .bind(&fingerprint)
    .fetch_one(&state.pool)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(ref db_err) = err {
            if db_err.code().as_deref() == Some("23505") {
                return AppError::Conflict("This SSH public key is already registered".into());
            }
        }
        AppError::DatabaseError(err)
    })?;

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn delete_ssh_key(
    auth_user: AuthenticatedUser,
    Path(key_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let result = sqlx::query(
        r#"
        DELETE FROM user_ssh_keys
        WHERE id = $1 AND user_id = $2
        "#,
    )
    .bind(key_id)
    .bind(auth_user.id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if result.rows_affected() == 0 {
        return Err(AppError::NotFound("SSH key not found".into()));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::parse_and_fingerprint_ssh_key;

    #[test]
    fn fingerprints_valid_ed25519_key() {
        let sample = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl dev@kanbrix";
        let (key_type, normalized, fp) = parse_and_fingerprint_ssh_key(sample).unwrap();
        assert_eq!(key_type, "ssh-ed25519");
        assert!(!normalized.contains("dev@kanbrix"));
        assert!(fp.starts_with("SHA256:"));
        assert!(parse_and_fingerprint_ssh_key("invalid-type AAAAB3Nza").is_err());
    }
}
