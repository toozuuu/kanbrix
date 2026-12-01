//! Basic workspace automation rules: `issue.created` / `issue.status_changed`
//! triggers with `webhook` and `set_status` actions.
//!
//! Issue changes are queued into `automation_events` by a database trigger (only
//! when an enabled rule could match) and evaluated asynchronously by [`run`].
use super::{
    integrations::{admin, destinations},
    webhooks,
};
use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sqlx::{Acquire, FromRow};
use std::time::Duration;
use utoipa::ToSchema;
use uuid::Uuid;

const MAX_RULES: i64 = 50;
/// Automation-triggered status moves may cascade this many times before being dropped.
const MAX_DEPTH: i32 = 3;

const TRIGGERS: [&str; 2] = ["issue.created", "issue.status_changed"];
const ACTIONS: [&str; 2] = ["webhook", "set_status"];

#[derive(Serialize, FromRow, ToSchema)]
pub struct AutomationRule {
    id: Uuid,
    name: String,
    enabled: bool,
    trigger: String,
    action_type: String,
    action_config: Value,
    created_at: DateTime<Utc>,
}

fn bad(m: &str) -> AppError {
    AppError::BadRequest(m.into())
}

fn short_str(cfg: &Value, key: &str) -> Result<Option<String>, AppError> {
    match cfg.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let s = s.trim();
            if s.is_empty() {
                Ok(None)
            } else if s.chars().count() > 64 {
                Err(bad("Names must be at most 64 characters"))
            } else {
                Ok(Some(s.to_owned()))
            }
        }
        Some(_) => Err(bad("Invalid action configuration")),
    }
}

/// Validates the rule shape and returns the normalized `action_config`.
async fn validate(
    s: &AppState,
    ws: Uuid,
    name: &str,
    trigger: &str,
    action: &str,
    config: &Value,
) -> Result<(String, Value), AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
        return Err(bad("Name must be 1-100 characters"));
    }
    if !TRIGGERS.contains(&trigger) {
        return Err(bad("Unknown trigger"));
    }
    if !ACTIONS.contains(&action) {
        return Err(bad("Unknown action"));
    }
    let mut out = Map::new();
    match action {
        "webhook" => {
            let dest = short_str(config, "destination")?
                .ok_or_else(|| bad("Choose a webhook destination"))?;
            let in_db: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM workspace_webhook_destinations WHERE workspace_id=$1 AND name=$2)",
            )
            .bind(ws)
            .bind(&dest)
            .fetch_one(&s.pool)
            .await?;
            let in_env = destinations()
                .ok()
                .is_some_and(|d| d.get(&ws).is_some_and(|m| m.contains_key(&dest)));
            if !in_db && !in_env {
                return Err(bad("Unknown webhook destination"));
            }
            out.insert("destination".into(), json!(dest));
        }
        _ => {
            let status =
                short_str(config, "status")?.ok_or_else(|| bad("Enter a target status name"))?;
            out.insert("status".into(), json!(status));
            if let Some(from) = short_str(config, "from_status")? {
                if trigger != "issue.status_changed" {
                    return Err(bad("A from-status only applies to status change triggers"));
                }
                out.insert("from_status".into(), json!(from));
            }
        }
    }
    Ok((name.to_owned(), Value::Object(out)))
}

#[utoipa::path(
    get,
    operation_id = "list_automation_rules",
    path = "/api/v1/workspaces/{workspace_id}/automations",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    responses((status = 200, body = Vec<AutomationRule>)),
    tag = "workspaces"
)]
pub async fn list(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<AutomationRule>>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(
        sqlx::query_as::<_, AutomationRule>(
            "SELECT id, name, enabled, trigger, action_type, action_config, created_at \
             FROM workspace_automation_rules WHERE workspace_id = $1 ORDER BY created_at, id",
        )
        .bind(ws)
        .fetch_all(&s.pool)
        .await?,
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct CreateRule {
    name: String,
    #[serde(default = "enabled_default")]
    enabled: bool,
    trigger: String,
    action_type: String,
    #[serde(default)]
    action_config: Value,
}
fn enabled_default() -> bool {
    true
}

#[utoipa::path(
    post,
    operation_id = "create_automation_rule",
    path = "/api/v1/workspaces/{workspace_id}/automations",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    request_body = CreateRule,
    responses((status = 200, body = AutomationRule)),
    tag = "workspaces"
)]
pub async fn create(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(r): Json<CreateRule>,
) -> Result<Json<AutomationRule>, AppError> {
    admin(&s, ws, u.id).await?;
    let (name, config) = validate(
        &s,
        ws,
        &r.name,
        &r.trigger,
        &r.action_type,
        &r.action_config,
    )
    .await?;
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM workspace_automation_rules WHERE workspace_id = $1",
    )
    .bind(ws)
    .fetch_one(&s.pool)
    .await?;
    if count >= MAX_RULES {
        return Err(AppError::BadRequest(format!(
            "At most {MAX_RULES} automation rules are allowed"
        )));
    }
    Ok(Json(
        sqlx::query_as::<_, AutomationRule>(
            "INSERT INTO workspace_automation_rules(workspace_id, name, enabled, trigger, action_type, action_config) \
             VALUES($1,$2,$3,$4,$5,$6) \
             RETURNING id, name, enabled, trigger, action_type, action_config, created_at",
        )
        .bind(ws)
        .bind(name)
        .bind(r.enabled)
        .bind(r.trigger)
        .bind(r.action_type)
        .bind(config)
        .fetch_one(&s.pool)
        .await?,
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct UpdateRule {
    name: Option<String>,
    enabled: Option<bool>,
    trigger: Option<String>,
    action_type: Option<String>,
    action_config: Option<Value>,
}

#[utoipa::path(
    patch,
    operation_id = "update_automation_rule",
    path = "/api/v1/workspaces/{workspace_id}/automations/{id}",
    params(
        ("workspace_id" = Uuid, Path, description = "workspace id"),
        ("id" = Uuid, Path, description = "automation rule id")
    ),
    request_body = UpdateRule,
    responses((status = 200, body = AutomationRule)),
    tag = "workspaces"
)]
pub async fn update(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, id)): Path<(Uuid, Uuid)>,
    Json(r): Json<UpdateRule>,
) -> Result<Json<AutomationRule>, AppError> {
    admin(&s, ws, u.id).await?;
    let current: AutomationRule = sqlx::query_as::<_, AutomationRule>(
        "SELECT id, name, enabled, trigger, action_type, action_config, created_at \
         FROM workspace_automation_rules WHERE workspace_id = $1 AND id = $2",
    )
    .bind(ws)
    .bind(id)
    .fetch_optional(&s.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Automation rule not found".into()))?;
    let trigger = r.trigger.unwrap_or(current.trigger);
    let action = r.action_type.unwrap_or(current.action_type);
    let config = r.action_config.unwrap_or(current.action_config);
    let (name, config) = validate(
        &s,
        ws,
        r.name.as_deref().unwrap_or(&current.name),
        &trigger,
        &action,
        &config,
    )
    .await?;
    Ok(Json(
        sqlx::query_as::<_, AutomationRule>(
            "UPDATE workspace_automation_rules SET name=$3, enabled=$4, trigger=$5, action_type=$6, action_config=$7 \
             WHERE workspace_id=$1 AND id=$2 \
             RETURNING id, name, enabled, trigger, action_type, action_config, created_at",
        )
        .bind(ws)
        .bind(id)
        .bind(name)
        .bind(r.enabled.unwrap_or(current.enabled))
        .bind(trigger)
        .bind(action)
        .bind(config)
        .fetch_one(&s.pool)
        .await?,
    ))
}

#[utoipa::path(
    delete,
    operation_id = "delete_automation_rule",
    path = "/api/v1/workspaces/{workspace_id}/automations/{id}",
    params(
        ("workspace_id" = Uuid, Path, description = "workspace id"),
        ("id" = Uuid, Path, description = "automation rule id")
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
    let n =
        sqlx::query("DELETE FROM workspace_automation_rules WHERE workspace_id = $1 AND id = $2")
            .bind(ws)
            .bind(id)
            .execute(&s.pool)
            .await?;
    if n.rows_affected() == 0 {
        return Err(AppError::NotFound("Automation rule not found".into()));
    }
    Ok(Json(true))
}

/// Background worker evaluating queued automation events.
pub async fn run(pool: sqlx::PgPool) {
    let client = match reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            tracing::error!("Automation client initialization failed: {e}");
            return;
        }
    };
    let mut tick = tokio::time::interval(Duration::from_secs(2));
    loop {
        tick.tick().await;
        for _ in 0..20 {
            match process_one(&pool, &client).await {
                Ok(true) => {}
                Ok(false) => break,
                Err(e) => {
                    tracing::warn!("Automation worker failed: {e}");
                    break;
                }
            }
        }
    }
}

type QueuedEvent = (i64, Uuid, Uuid, String, Option<Uuid>, Option<Uuid>, i32);

/// Handles one queued event. Returns false when the queue is empty.
async fn process_one(pool: &sqlx::PgPool, client: &reqwest::Client) -> Result<bool, AppError> {
    let mut tx = pool.begin().await?;
    let queued: Option<QueuedEvent> = sqlx::query_as(
        "DELETE FROM automation_events WHERE id = (\
            SELECT id FROM automation_events ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) \
         RETURNING id, workspace_id, issue_id, trigger, from_status_id, to_status_id, depth",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some((_, ws, issue_id, trigger, from_status, to_status, depth)) = queued else {
        return Ok(false);
    };
    if depth >= MAX_DEPTH {
        tx.commit().await?;
        return Ok(true);
    }
    let issue: Option<(Uuid,)> =
        sqlx::query_as("SELECT project_id FROM issues WHERE id = $1 AND archived_at IS NULL")
            .bind(issue_id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some((project_id,)) = issue else {
        tx.commit().await?;
        return Ok(true);
    };
    let rules: Vec<(Uuid, String, String, Value)> = sqlx::query_as(
        "SELECT id, name, action_type, action_config FROM workspace_automation_rules \
         WHERE workspace_id = $1 AND enabled AND trigger = $2 ORDER BY created_at, id",
    )
    .bind(ws)
    .bind(&trigger)
    .fetch_all(&mut *tx)
    .await?;
    // Status moves made below re-enter the queue with depth + 1 (see queue_automation_event).
    sqlx::query("SELECT set_config('kanbrix.automation_depth', $1, true)")
        .bind((depth + 1).to_string())
        .execute(&mut *tx)
        .await?;
    // Collect outbound webhooks and deliver them only after committing the DB transaction
    // so slow HTTP/DNS I/O never holds a connection or deadlocks the pool.
    let mut pending_webhooks: Vec<(Uuid, String, Value)> = Vec::new();
    for (rule_id, rule_name, action, config) in rules {
        let cfg_str = |k: &str| config.get(k).and_then(Value::as_str).map(str::to_owned);
        match action.as_str() {
            "webhook" => {
                let Some(name) = cfg_str("destination") else {
                    continue;
                };
                let payload = json!({
                    "event": trigger,
                    "automation": {"id": rule_id, "name": rule_name},
                    "workspace_id": ws,
                    "project_id": project_id,
                    "issue_id": issue_id,
                    "status_id": to_status,
                    "from_status_id": from_status,
                });
                pending_webhooks.push((rule_id, name, payload));
            }
            "set_status" => {
                let Some(target) = cfg_str("status") else {
                    continue;
                };
                if let Some(expected_from) = cfg_str("from_status") {
                    let actual: Option<String> = match from_status {
                        Some(id) => {
                            sqlx::query_scalar("SELECT name FROM issue_statuses WHERE id = $1")
                                .bind(id)
                                .fetch_optional(&mut *tx)
                                .await?
                        }
                        None => None,
                    };
                    if actual.as_deref() != Some(expected_from.as_str()) {
                        continue;
                    }
                }
                // Savepoint so a rejected move (e.g. workflow transition rules) doesn't abort the batch.
                let mut sp = tx.begin().await?;
                let moved = sqlx::query(
                    "UPDATE issues i SET status_id = s.id, updated_at = now(), \
                        position = COALESCE((SELECT max(position) FROM issues \
                            WHERE project_id = i.project_id AND status_id = s.id), 0) + 1000 \
                     FROM issue_statuses s \
                     WHERE i.id = $1 AND s.project_id = i.project_id AND s.name = $2 \
                       AND i.status_id <> s.id AND i.archived_at IS NULL",
                )
                .bind(issue_id)
                .bind(&target)
                .execute(&mut *sp)
                .await;
                match moved {
                    Ok(_) => sp.commit().await?,
                    Err(e) => {
                        tracing::warn!("Automation rule {rule_id}: set_status failed: {e}");
                        sp.rollback().await?;
                    }
                }
            }
            _ => {}
        }
    }
    tx.commit().await?;

    for (rule_id, name, payload) in pending_webhooks {
        let Some(dest) = webhooks::resolve(pool, ws, &name).await? else {
            tracing::warn!("Automation rule {rule_id}: destination '{name}' unavailable");
            continue;
        };
        let headers = [("X-Kanbrix-Automation-Rule", rule_id.to_string())];
        if !webhooks::send(client, &dest, &headers, &payload).await {
            tracing::warn!("Automation rule {rule_id}: webhook delivery failed");
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_str_trims_and_limits() {
        let cfg = json!({"a": "  hi ", "b": "", "c": "x".repeat(65), "d": 3});
        assert_eq!(short_str(&cfg, "a").unwrap().as_deref(), Some("hi"));
        assert_eq!(short_str(&cfg, "b").unwrap(), None);
        assert_eq!(short_str(&cfg, "missing").unwrap(), None);
        assert!(short_str(&cfg, "c").is_err());
        assert!(short_str(&cfg, "d").is_err());
    }
}
