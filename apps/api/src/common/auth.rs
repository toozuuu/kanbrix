use crate::common::error::AppError;
use crate::common::state::AppState;
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{extract::FromRequestParts, http::request::Parts};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use chrono::Utc;
use rand::RngCore;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::config::AppConfig;

pub const SESSION_COOKIE_NAME: &str = "kanbrix_session";
/// Pre-rename session cookie. Still accepted on read and cleared on logout so
/// existing sessions survive the rusttrack -> kanbrix rename.
pub const LEGACY_SESSION_COOKIE_NAME: &str = "rusttrack_session";
pub const PERSONAL_ACCESS_TOKEN_PREFIX: &str = "kbx_pat_";
pub const OAUTH_ACCESS_TOKEN_PREFIX: &str = "kbx_oat_";
pub const OAUTH_REFRESH_TOKEN_PREFIX: &str = "kbx_ort_";

/// Returns the session cookie value, preferring the current cookie name and
/// falling back to the legacy one.
pub fn session_cookie_value(jar: &CookieJar) -> Option<String> {
    jar.get(SESSION_COOKIE_NAME)
        .or_else(|| jar.get(LEGACY_SESSION_COOKIE_NAME))
        .map(|c| c.value().to_string())
}

/// Returns every session cookie value presented (current and legacy).
pub fn session_cookie_values(jar: &CookieJar) -> Vec<String> {
    [SESSION_COOKIE_NAME, LEGACY_SESSION_COOKIE_NAME]
        .into_iter()
        .filter_map(|name| jar.get(name).map(|c| c.value().to_string()))
        .collect()
}

pub fn configure_session_cookie(cookie: &mut Cookie<'_>, config: &AppConfig) {
    cookie.set_path("/");
    cookie.set_http_only(true);
    cookie.set_same_site(match config.cookie_same_site.as_str() {
        "strict" => SameSite::Strict,
        "none" => SameSite::None,
        _ => SameSite::Lax,
    });
    if config.cookie_secure || config.cookie_same_site == "none" {
        cookie.set_secure(true);
    }
    if let Some(domain) = config.cookie_domain.as_deref() {
        cookie.set_domain(domain.to_owned());
    }
}

#[derive(Debug, Clone)]
pub struct AuthenticatedUser {
    pub id: Uuid,
    pub name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkspaceRole {
    Owner,
    Admin,
    Member,
    Viewer,
}

impl WorkspaceRole {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "Owner" => Some(Self::Owner),
            "Admin" => Some(Self::Admin),
            "Member" => Some(Self::Member),
            "Viewer" => Some(Self::Viewer),
            _ => None,
        }
    }

    pub fn to_str(&self) -> &'static str {
        match self {
            Self::Owner => "Owner",
            Self::Admin => "Admin",
            Self::Member => "Member",
            Self::Viewer => "Viewer",
        }
    }

    pub fn can_manage_workspace(&self) -> bool {
        matches!(self, Self::Owner | Self::Admin)
    }

    pub fn can_edit_project(&self) -> bool {
        matches!(self, Self::Owner | Self::Admin | Self::Member)
    }
}

pub async fn password_work<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
    let slot = SLOTS.try_acquire().map_err(|_| AppError::AuthBusy)?;
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        work()
    })
    .await
    .map_err(|_| AppError::Internal("Password worker failed".into()))?
}

pub fn hash_password(password: &str) -> Result<String, AppError> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|e| AppError::PasswordHashError(e.to_string()))
}

pub fn verify_password(password: &str, hash: &str) -> Result<bool, AppError> {
    let parsed_hash =
        PasswordHash::new(hash).map_err(|e| AppError::PasswordHashError(e.to_string()))?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed_hash)
        .is_ok())
}

pub fn generate_session_token() -> (String, String) {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let hash = hash_token(&token);
    (token, hash)
}

pub fn generate_personal_access_token() -> (String, String, String) {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    let token = format!("{PERSONAL_ACCESS_TOKEN_PREFIX}{}", hex::encode(bytes));
    let prefix: String = token.chars().take(12).collect();
    let hash = hash_token(&token);
    (token, hash, prefix)
}

pub fn generate_prefixed_token(prefix: &str, byte_len: usize) -> (String, String) {
    let mut bytes = vec![0u8; byte_len];
    rand::thread_rng().fill_bytes(&mut bytes);
    let token = format!("{prefix}{}", hex::encode(bytes));
    let hash = hash_token(&token);
    (token, hash)
}

pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    hex::encode(hasher.finalize())
}

impl FromRequestParts<AppState> for AuthenticatedUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let jar = CookieJar::from_request_parts(parts, state)
            .await
            .map_err(|_| AppError::Unauthorized("Invalid cookie header".into()))?;

        let token = session_cookie_value(&jar)
            .or_else(|| {
                // Also support Bearer token for CLI/API clients
                parts
                    .headers
                    .get("Authorization")
                    .and_then(|h| h.to_str().ok())
                    .and_then(|h| {
                        let (scheme, token) = h.split_once(' ')?;
                        (scheme.eq_ignore_ascii_case("Bearer") && !token.is_empty())
                            .then_some(token)
                    })
                    .map(|t| t.to_string())
            })
            .ok_or_else(|| AppError::Unauthorized("Missing session authentication".into()))?;

        let token_hash = hash_token(&token);

        if token.starts_with(PERSONAL_ACCESS_TOKEN_PREFIX) {
            let row = sqlx::query_as::<_, PatUserRow>(
                r#"
                SELECT pat.id AS pat_id, pat.scopes, u.id, u.name, u.avatar_url
                FROM personal_access_tokens pat
                JOIN users u ON pat.user_id = u.id
                WHERE pat.token_hash = $1
                  AND pat.revoked_at IS NULL
                  AND (pat.expires_at IS NULL OR pat.expires_at > NOW())
                "#,
            )
            .bind(&token_hash)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| {
                AppError::Unauthorized(
                    "Personal access token is invalid, expired, or revoked".into(),
                )
            })?;

            let is_safe_method = matches!(
                parts.method,
                axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
            );
            let required_scope = if is_safe_method { "read" } else { "write" };
            let has_scope = row
                .scopes
                .iter()
                .any(|s| s == required_scope || (is_safe_method && s == "write"));
            if !has_scope {
                return Err(AppError::Forbidden(format!(
                    "Personal access token lacks required '{required_scope}' scope"
                )));
            }

            let pool = state.pool.clone();
            let pat_id = row.pat_id;
            tokio::spawn(async move {
                let _ = sqlx::query(
                    "UPDATE personal_access_tokens SET last_used_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
                )
                .bind(pat_id)
                .execute(&pool)
                .await;
            });

            return Ok(AuthenticatedUser {
                id: row.id,
                name: row.name,
                avatar_url: row.avatar_url,
            });
        }

        if token.starts_with(OAUTH_ACCESS_TOKEN_PREFIX) {
            let row = sqlx::query_as::<_, OAuthAccessTokenUserRow>(
                r#"
                SELECT t.id AS token_id, t.scopes, u.id, u.name, u.avatar_url
                FROM oauth_access_tokens t
                JOIN users u ON t.user_id = u.id
                WHERE t.token_hash = $1
                  AND t.revoked_at IS NULL
                  AND t.expires_at > NOW()
                "#,
            )
            .bind(&token_hash)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| {
                AppError::Unauthorized("OAuth access token is invalid, expired, or revoked".into())
            })?;

            let is_safe_method = matches!(
                parts.method,
                axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
            );
            let required_scope = if is_safe_method {
                "kanbrix.read"
            } else {
                "kanbrix.write"
            };
            let has_scope = row
                .scopes
                .iter()
                .any(|s| s == required_scope || (is_safe_method && s == "kanbrix.write"));
            if !has_scope {
                return Err(AppError::Forbidden(format!(
                    "OAuth access token lacks required '{required_scope}' scope"
                )));
            }

            let pool = state.pool.clone();
            let oauth_token_id = row.token_id;
            tokio::spawn(async move {
                let _ = sqlx::query(
                    "UPDATE oauth_access_tokens SET last_used_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
                )
                .bind(oauth_token_id)
                .execute(&pool)
                .await;
            });

            return Ok(AuthenticatedUser {
                id: row.id,
                name: row.name,
                avatar_url: row.avatar_url,
            });
        }

        let user = sqlx::query_as!(
            UserRow,
            r#"
            SELECT u.id, u.name, u.avatar_url
            FROM sessions s
            JOIN users u ON s.user_id = u.id
            WHERE s.token_hash = $1
              AND s.revoked_at IS NULL
              AND s.expires_at > $2
            "#,
            token_hash,
            Utc::now()
        )
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
        .ok_or_else(|| AppError::Unauthorized("Session expired or invalid".into()))?;

        Ok(AuthenticatedUser {
            id: user.id,
            name: user.name,
            avatar_url: user.avatar_url,
        })
    }
}

struct UserRow {
    id: Uuid,
    name: String,
    avatar_url: Option<String>,
}

#[derive(sqlx::FromRow)]
struct PatUserRow {
    pat_id: Uuid,
    scopes: Vec<String>,
    id: Uuid,
    name: String,
    avatar_url: Option<String>,
}

#[derive(sqlx::FromRow)]
struct OAuthAccessTokenUserRow {
    token_id: Uuid,
    scopes: Vec<String>,
    id: Uuid,
    name: String,
    avatar_url: Option<String>,
}

pub async fn verify_workspace_membership(
    pool: &sqlx::PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<WorkspaceRole, AppError> {
    let row = sqlx::query!(
        r#"
        SELECT role FROM workspace_members
        WHERE workspace_id = $1 AND user_id = $2
        "#,
        workspace_id,
        user_id
    )
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::Forbidden("You do not have access to this workspace".into()))?;

    WorkspaceRole::parse(&row.role)
        .ok_or_else(|| AppError::Internal("Unknown workspace role in database".into()))
}
