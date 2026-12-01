//! UI-managed outbound webhook destinations (DB-backed, with env fallback).
use super::integrations::{admin, destinations};
use crate::common::{
    auth::AuthenticatedUser,
    error::AppError,
    outbound::{is_public_destination, pin_public_destination},
    state::AppState,
};
use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sqlx::FromRow;
use std::{net::IpAddr, time::Duration};
use utoipa::ToSchema;
use uuid::Uuid;

const MAX_DESTINATIONS: i64 = 20;

/// A destination resolved either from the database (untrusted: pinned to public IPs
/// at send time) or from the operator-controlled environment configuration.
pub(super) struct Resolved {
    pub url: String,
    pub bearer: Option<String>,
    pub trusted: bool,
}

/// Looks up a destination by name: enabled DB destinations first, then env fallback.
pub(super) async fn resolve(
    pool: &sqlx::PgPool,
    ws: Uuid,
    name: &str,
) -> Result<Option<Resolved>, AppError> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT url, bearer_token FROM workspace_webhook_destinations \
         WHERE workspace_id = $1 AND name = $2 AND enabled",
    )
    .bind(ws)
    .bind(name)
    .fetch_optional(pool)
    .await?;
    if let Some((url, bearer)) = row {
        return Ok(Some(Resolved {
            url,
            bearer,
            trusted: false,
        }));
    }
    Ok(destinations()
        .unwrap_or_else(|_| {
            tracing::warn!("Invalid KANBRIX_WEBHOOK_DESTINATIONS configuration");
            Default::default()
        })
        .remove(&ws)
        .and_then(|mut m| m.remove(name))
        .map(|d| Resolved {
            url: d.url,
            bearer: d.bearer,
            trusted: true,
        }))
}

/// POSTs a JSON payload. Returns true on a 2xx response.
pub(super) async fn send(
    shared: &reqwest::Client,
    dest: &Resolved,
    headers: &[(&str, String)],
    payload: &Value,
) -> bool {
    let client = if dest.trusted {
        shared.clone()
    } else {
        let Ok(url) = reqwest::Url::parse(&dest.url) else {
            return false;
        };
        if url.scheme() != "https" {
            return false;
        }
        match pin_public_destination(
            &url,
            reqwest::Client::builder()
                .https_only(true)
                .timeout(Duration::from_secs(5)),
        )
        .await
        {
            Ok(c) => c,
            Err(e) => {
                tracing::warn!("Webhook destination rejected: {e}");
                return false;
            }
        }
    };
    let mut request = client.post(&dest.url).json(payload);
    for (k, v) in headers {
        request = request.header(*k, v);
    }
    if let Some(bearer) = &dest.bearer {
        request = request.bearer_auth(bearer);
    }
    request.send().await.is_ok_and(|r| r.status().is_success())
}

fn validate_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
        return Err(AppError::BadRequest("Name must be 1-64 characters".into()));
    }
    Ok(name.to_owned())
}

fn validate_url(input: &str) -> Result<String, AppError> {
    let input = input.trim();
    let bad = |m: &str| AppError::BadRequest(m.into());
    if input.len() > 2048 {
        return Err(bad("URL is too long"));
    }
    let url = reqwest::Url::parse(input).map_err(|_| bad("Enter a valid HTTPS URL"))?;
    if url.scheme() != "https" {
        return Err(bad("Webhook URLs must use HTTPS"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(bad("URL must not contain credentials"));
    }
    let host = url.host_str().ok_or_else(|| bad("URL host is required"))?;
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".internal") {
        return Err(bad("Destination must be a public host"));
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if !is_public_destination(ip) {
            return Err(bad("Destination must be a public address"));
        }
    }
    Ok(url.to_string())
}

fn validate_token(token: Option<String>) -> Result<Option<String>, AppError> {
    match token.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty()) {
        Some(t) if t.len() > 512 || t.chars().any(|c| c.is_control()) => {
            Err(AppError::BadRequest("Bearer token is invalid".into()))
        }
        other => Ok(other),
    }
}

fn conflict_on_duplicate(e: sqlx::Error) -> AppError {
    if let sqlx::Error::Database(db) = &e {
        if db.is_unique_violation() {
            return AppError::Conflict("A destination with this name already exists".into());
        }
    }
    e.into()
}

#[derive(Serialize, FromRow, ToSchema)]
pub struct WebhookDestination {
    id: Uuid,
    name: String,
    url: String,
    has_token: bool,
    enabled: bool,
    created_at: DateTime<Utc>,
}

#[utoipa::path(
    get,
    operation_id = "list_webhook_destinations",
    path = "/api/v1/workspaces/{workspace_id}/webhooks",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    responses((status = 200, body = Vec<WebhookDestination>)),
    tag = "workspaces"
)]
pub async fn list(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<WebhookDestination>>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(
        sqlx::query_as::<_, WebhookDestination>(
            "SELECT id, name, url, bearer_token IS NOT NULL AS has_token, enabled, created_at \
             FROM workspace_webhook_destinations WHERE workspace_id = $1 ORDER BY created_at, name",
        )
        .bind(ws)
        .fetch_all(&s.pool)
        .await?,
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct CreateDestination {
    name: String,
    url: String,
    #[serde(default)]
    bearer_token: Option<String>,
    #[serde(default = "enabled_default")]
    enabled: bool,
}
fn enabled_default() -> bool {
    true
}

#[utoipa::path(
    post,
    operation_id = "create_webhook_destination",
    path = "/api/v1/workspaces/{workspace_id}/webhooks",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    request_body = CreateDestination,
    responses((status = 200, body = WebhookDestination)),
    tag = "workspaces"
)]
pub async fn create(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(r): Json<CreateDestination>,
) -> Result<Json<WebhookDestination>, AppError> {
    admin(&s, ws, u.id).await?;
    let (name, url, token) = (
        validate_name(&r.name)?,
        validate_url(&r.url)?,
        validate_token(r.bearer_token)?,
    );
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM workspace_webhook_destinations WHERE workspace_id = $1",
    )
    .bind(ws)
    .fetch_one(&s.pool)
    .await?;
    if count >= MAX_DESTINATIONS {
        return Err(AppError::BadRequest(format!(
            "At most {MAX_DESTINATIONS} webhook destinations are allowed"
        )));
    }
    Ok(Json(
        sqlx::query_as::<_, WebhookDestination>(
            "INSERT INTO workspace_webhook_destinations(workspace_id, name, url, bearer_token, enabled) \
             VALUES($1,$2,$3,$4,$5) \
             RETURNING id, name, url, bearer_token IS NOT NULL AS has_token, enabled, created_at",
        )
        .bind(ws)
        .bind(name)
        .bind(url)
        .bind(token)
        .bind(r.enabled)
        .fetch_one(&s.pool)
        .await
        .map_err(conflict_on_duplicate)?,
    ))
}

fn present<'de, D, T>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

#[derive(Deserialize, ToSchema)]
pub struct UpdateDestination {
    name: Option<String>,
    url: Option<String>,
    /// Absent: keep. `null`/empty: clear. String: replace.
    #[serde(default, deserialize_with = "present")]
    bearer_token: Option<Option<String>>,
    enabled: Option<bool>,
}

#[utoipa::path(
    patch,
    operation_id = "update_webhook_destination",
    path = "/api/v1/workspaces/{workspace_id}/webhooks/{id}",
    params(
        ("workspace_id" = Uuid, Path, description = "workspace id"),
        ("id" = Uuid, Path, description = "webhook destination id")
    ),
    request_body = UpdateDestination,
    responses((status = 200, body = WebhookDestination)),
    tag = "workspaces"
)]
pub async fn update(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, id)): Path<(Uuid, Uuid)>,
    Json(r): Json<UpdateDestination>,
) -> Result<Json<WebhookDestination>, AppError> {
    admin(&s, ws, u.id).await?;
    let name = r.name.as_deref().map(validate_name).transpose()?;
    let url = r.url.as_deref().map(validate_url).transpose()?;
    let set_token = r.bearer_token.is_some();
    let token = validate_token(r.bearer_token.flatten())?;
    sqlx::query_as::<_, WebhookDestination>(
        "UPDATE workspace_webhook_destinations SET \
            name = COALESCE($3, name), url = COALESCE($4, url), \
            bearer_token = CASE WHEN $5 THEN $6 ELSE bearer_token END, \
            enabled = COALESCE($7, enabled) \
         WHERE workspace_id = $1 AND id = $2 \
         RETURNING id, name, url, bearer_token IS NOT NULL AS has_token, enabled, created_at",
    )
    .bind(ws)
    .bind(id)
    .bind(name)
    .bind(url)
    .bind(set_token)
    .bind(token)
    .bind(r.enabled)
    .fetch_optional(&s.pool)
    .await
    .map_err(conflict_on_duplicate)?
    .map(Json)
    .ok_or_else(|| AppError::NotFound("Webhook destination not found".into()))
}

#[utoipa::path(
    delete,
    operation_id = "delete_webhook_destination",
    path = "/api/v1/workspaces/{workspace_id}/webhooks/{id}",
    params(
        ("workspace_id" = Uuid, Path, description = "workspace id"),
        ("id" = Uuid, Path, description = "webhook destination id")
    ),
    responses((status = 200, body = bool)),
    tag = "workspaces"
)]
pub async fn delete(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<bool>, AppError> {
    admin(&s, ws, u.id).await?;
    let n = sqlx::query(
        "DELETE FROM workspace_webhook_destinations WHERE workspace_id = $1 AND id = $2",
    )
    .bind(ws)
    .bind(id)
    .execute(&s.pool)
    .await?;
    if n.rows_affected() == 0 {
        return Err(AppError::NotFound("Webhook destination not found".into()));
    }
    Ok(Json(true))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_public_https_urls() {
        assert!(validate_url("https://hooks.example.com/path?x=1").is_ok());
    }

    #[test]
    fn rejects_unsafe_urls() {
        for bad in [
            "http://hooks.example.com",
            "https://localhost/x",
            "https://127.0.0.1/x",
            "https://10.0.0.5/x",
            "https://[::1]/x",
            "https://user:pw@hooks.example.com",
            "not a url",
        ] {
            assert!(validate_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn bearer_token_semantics() {
        assert_eq!(validate_token(Some("  ".into())).unwrap(), None);
        assert_eq!(
            validate_token(Some(" abc ".into())).unwrap().as_deref(),
            Some("abc")
        );
    }
}
