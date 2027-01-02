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

const TRIGGERS: [&str; 3] = ["issue.created", "issue.status_changed", "schedule"];
const ACTIONS: [&str; 6] = [
    "webhook",
    "set_status",
    "assign_user",
    "add_label",
    "post_comment",
    "notify_user",
];

#[derive(Serialize, FromRow, ToSchema)]
pub struct AutomationRule {
    id: Uuid,
    name: String,
    enabled: bool,
    trigger: String,
    action_type: String,
    action_config: Value,
    conditions: Value,
    #[serde(default)]
    steps: Value,
    created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationStep {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub next_step_id: Option<String>,
    #[serde(default)]
    pub on_false_step_id: Option<String>,
    #[serde(default)]
    pub config: Value,
}

fn validate_steps(raw: Option<&Value>) -> Result<Value, AppError> {
    let Some(val) = raw else {
        return Ok(json!([]));
    };
    if val.is_null() {
        return Ok(json!([]));
    }
    let steps: Vec<AutomationStep> = serde_json::from_value(val.clone()).map_err(|_| {
        bad("steps must be a list of { id, kind, next_step_id?, on_false_step_id?, config }")
    })?;
    if steps.is_empty() {
        return Ok(json!([]));
    }
    if steps.len() > 25 {
        return Err(bad("At most 25 workflow steps are allowed"));
    }
    let mut index_by_id = std::collections::HashMap::new();
    for (idx, step) in steps.iter().enumerate() {
        let id = step.id.trim();
        if id.is_empty()
            || id.len() > 64
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return Err(bad(
                "Each step id must be 1-64 alphanumeric/underscore/dash characters",
            ));
        }
        if index_by_id.insert(id.to_string(), idx).is_some() {
            return Err(bad("Duplicate step id in workflow graph"));
        }
        if !matches!(
            step.kind.as_str(),
            "condition" | "delay" | "approval" | "action"
        ) {
            return Err(bad(
                "Step kind must be condition, delay, approval, or action",
            ));
        }
        if step.kind == "delay" {
            let mins = step
                .config
                .get("minutes")
                .and_then(Value::as_i64)
                .unwrap_or(-1);
            if !(0..=43_200).contains(&mins) {
                return Err(bad(
                    "Delay step requires config.minutes between 0 and 43200",
                ));
            }
        }
        if step.kind == "action" {
            let act = step
                .config
                .get("action_type")
                .and_then(Value::as_str)
                .unwrap_or("");
            if !ACTIONS.contains(&act) {
                return Err(bad("Action step requires a valid config.action_type"));
            }
        }
    }
    for step in &steps {
        for target in [&step.next_step_id, &step.on_false_step_id]
            .into_iter()
            .flatten()
        {
            if !index_by_id.contains_key(target.as_str()) {
                return Err(bad(&format!(
                    "Step '{}' references unknown target '{}'",
                    step.id, target
                )));
            }
        }
    }
    // 3-color DFS cycle detection + reachability check from steps[0]
    let mut state = vec![0u8; steps.len()]; // 0=unvisited, 1=visiting, 2=done
    fn dfs(
        u: usize,
        steps: &[AutomationStep],
        idx_map: &std::collections::HashMap<String, usize>,
        state: &mut [u8],
    ) -> Result<(), AppError> {
        state[u] = 1;
        for target in [&steps[u].next_step_id, &steps[u].on_false_step_id]
            .into_iter()
            .flatten()
        {
            let v = idx_map[target.as_str()];
            if state[v] == 1 {
                return Err(bad("Workflow graph contains a cycle"));
            }
            if state[v] == 0 {
                dfs(v, steps, idx_map, state)?;
            }
        }
        state[u] = 2;
        Ok(())
    }
    dfs(0, &steps, &index_by_id, &mut state)?;
    if state.contains(&0) {
        return Err(bad("Workflow graph contains unreachable steps"));
    }
    serde_json::to_value(&steps).map_err(|_| bad("Invalid workflow steps"))
}

fn redact_value(v: &Value) -> Value {
    match v {
        Value::String(s) => {
            let lower = s.to_ascii_lowercase();
            if s.contains('@')
                || ["sk-", "ghp_", "kbx_", "bearer ", "token=", "password"]
                    .iter()
                    .any(|pat| lower.contains(pat))
            {
                Value::String("[redacted]".into())
            } else {
                Value::String(s.clone())
            }
        }
        Value::Array(arr) => Value::Array(arr.iter().map(redact_value).collect()),
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, val) in map {
                let kl = k.to_ascii_lowercase();
                if kl.contains("secret")
                    || kl.contains("token")
                    || kl.contains("password")
                    || kl.contains("email")
                {
                    out.insert(k.clone(), Value::String("[redacted]".into()));
                } else {
                    out.insert(k.clone(), redact_value(val));
                }
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

fn timezone_offset_minutes(tz: Option<&str>) -> i64 {
    match tz.map(str::trim).unwrap_or("UTC") {
        "UTC" | "Etc/UTC" | "GMT" => 0,
        "America/New_York" | "US/Eastern" => -300,
        "America/Chicago" | "US/Central" => -360,
        "America/Denver" | "US/Mountain" => -420,
        "America/Los_Angeles" | "US/Pacific" => -480,
        "Europe/London" => 0,
        "Europe/Berlin" | "Europe/Paris" | "CET" => 60,
        "Asia/Kolkata" | "IST" => 330,
        "Asia/Tokyo" | "JST" => 540,
        "Australia/Sydney" => 600,
        other => {
            // Accept explicit UTC±HH or UTC±HH:MM
            if let Some(rest) = other.strip_prefix("UTC") {
                let sign = if rest.starts_with('-') { -1 } else { 1 };
                let clean = rest.trim_start_matches(['+', '-']);
                let parts: Vec<&str> = clean.split(':').collect();
                let h = parts
                    .first()
                    .and_then(|v| v.parse::<i64>().ok())
                    .unwrap_or(0);
                let m = parts
                    .get(1)
                    .and_then(|v| v.parse::<i64>().ok())
                    .unwrap_or(0);
                return sign * (h * 60 + m);
            }
            0
        }
    }
}

fn is_business_hours(
    at: DateTime<Utc>,
    tz: Option<&str>,
    start_hour: u32,
    end_hour: u32,
    holidays: &[String],
) -> bool {
    use chrono::{Datelike, Timelike};
    let offset = chrono::Duration::minutes(timezone_offset_minutes(tz));
    let local = at + offset;
    let day_str = local.format("%Y-%m-%d").to_string();
    if holidays.iter().any(|h| h == &day_str) {
        return false;
    }
    let wd = local.weekday();
    if matches!(wd, chrono::Weekday::Sat | chrono::Weekday::Sun) {
        return false;
    }
    let hr = local.hour();
    hr >= start_hour && hr < end_hour
}

#[derive(Serialize, FromRow, ToSchema)]
pub struct AutomationExecution {
    pub sample: Option<Value>,
    pub id: i64,
    pub rule_id: Option<Uuid>,
    pub rule_name: String,
    pub issue_id: Option<Uuid>,
    pub trigger: String,
    pub action_type: String,
    pub status: String,
    pub message: Option<String>,
    pub created_at: DateTime<Utc>,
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
        "set_status" => {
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
        "assign_user" => {
            let user_id_str = short_str(config, "user_id")?
                .ok_or_else(|| bad("Choose a workspace member to assign"))?;
            let user_id = Uuid::parse_str(&user_id_str)
                .map_err(|_| bad("Invalid user_id for assign_user"))?;
            let is_member: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2)",
            )
            .bind(ws)
            .bind(user_id)
            .fetch_one(&s.pool)
            .await?;
            if !is_member {
                return Err(bad("Selected user is not a member of this workspace"));
            }
            out.insert("user_id".into(), json!(user_id.to_string()));
        }
        "add_label" => {
            let label = short_str(config, "label")?.ok_or_else(|| bad("Enter a label name"))?;
            out.insert("label".into(), json!(label));
        }
        "post_comment" => {
            let body = config
                .get("body")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.chars().count() <= 2000)
                .ok_or_else(|| bad("Comment body must be 1-2000 characters"))?;
            out.insert("body".into(), json!(body));
        }
        "notify_user" => {
            let user_id_str = short_str(config, "user_id")?
                .ok_or_else(|| bad("Choose a workspace member to notify"))?;
            let user_id = Uuid::parse_str(&user_id_str)
                .map_err(|_| bad("Invalid user_id for notify_user"))?;
            let message = config
                .get("message")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.chars().count() <= 500)
                .unwrap_or("Automation rule triggered on an issue");
            out.insert("user_id".into(), json!(user_id.to_string()));
            out.insert("message".into(), json!(message));
        }
        _ => return Err(bad("Unknown action")),
    }
    Ok((name.to_owned(), Value::Object(out)))
}

fn normalize_conditions(raw: Option<&Value>) -> Result<Value, AppError> {
    let mut out = Map::new();
    let Some(Value::Object(map)) = raw else {
        return Ok(Value::Object(out));
    };
    if let Some(value) = map.get("delay_minutes") {
        let delay = value
            .as_str()
            .and_then(|v| v.parse::<i32>().ok())
            .filter(|v| (0..=43200).contains(v))
            .ok_or_else(|| bad("Delay must be 0 to 43200 minutes"))?;
        if delay > 0 {
            out.insert("delay_minutes".into(), json!(delay.to_string()));
        }
    }
    if let Some(value) = map.get("match") {
        if !matches!(value.as_str(), Some("all" | "any")) {
            return Err(bad("Use all or any for matching"));
        }
        out.insert("match".into(), value.clone());
    }
    for key in ["priority", "type", "label"] {
        if let Some(val) = map
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if val.chars().count() > 64 {
                return Err(bad("Condition values must be at most 64 characters"));
            }
            out.insert(key.into(), json!(val));
        }
    }
    if let Some(assignee) = map
        .get("assignee_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let parsed = Uuid::parse_str(assignee).map_err(|_| bad("Invalid assignee_id condition"))?;
        out.insert("assignee_id".into(), json!(parsed.to_string()));
    }
    Ok(Value::Object(out))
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
            "SELECT id, name, enabled, trigger, action_type, action_config, conditions, steps, created_at \
             FROM workspace_automation_rules WHERE workspace_id = $1 ORDER BY created_at, id",
        )
        .bind(ws)
        .fetch_all(&s.pool)
        .await?,
    ))
}

pub async fn list_executions(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<AutomationExecution>>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(
        sqlx::query_as::<_, AutomationExecution>(
            "SELECT id, rule_id, rule_name, issue_id, trigger, action_type, status, message, sample, created_at \
             FROM automation_executions WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100",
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
    #[serde(default)]
    conditions: Value,
    #[serde(default)]
    steps: Value,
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
    let conditions = normalize_conditions(Some(&r.conditions))?;
    let steps = validate_steps(Some(&r.steps))?;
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
    let mut tx = s.pool.begin().await?;
    let saved=sqlx::query_as::<_,AutomationRule>(
            "INSERT INTO workspace_automation_rules(workspace_id, name, enabled, trigger, action_type, action_config, conditions, steps) \
             VALUES($1,$2,$3,$4,$5,$6,$7,$8) \
             RETURNING id, name, enabled, trigger, action_type, action_config, conditions, steps, created_at",
        )
        .bind(ws)
        .bind(name)
        .bind(r.enabled)
        .bind(r.trigger)
        .bind(r.action_type)
        .bind(config)
        .bind(conditions)
        .bind(steps)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO automation_versions(rule_id,actor_id,definition) VALUES ($1,$2,$3)")
        .bind(saved.id)
        .bind(u.id)
        .bind(json!(&saved))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(saved))
}

#[derive(Deserialize, ToSchema)]
pub struct UpdateRule {
    name: Option<String>,
    enabled: Option<bool>,
    trigger: Option<String>,
    action_type: Option<String>,
    action_config: Option<Value>,
    conditions: Option<Value>,
    steps: Option<Value>,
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
    let mut tx = s.pool.begin().await?;
    let current: AutomationRule = sqlx::query_as::<_, AutomationRule>(
        "SELECT id, name, enabled, trigger, action_type, action_config, conditions, steps, created_at \
         FROM workspace_automation_rules WHERE workspace_id = $1 AND id = $2 FOR UPDATE",
    )
    .bind(ws)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Automation rule not found".into()))?;
    sqlx::query("INSERT INTO automation_versions(rule_id,definition) SELECT $1,$2 WHERE NOT EXISTS (SELECT 1 FROM automation_versions WHERE rule_id=$1)")
        .bind(id).bind(json!(&current)).execute(&mut *tx).await?;
    let trigger = r.trigger.unwrap_or(current.trigger);
    let action = r.action_type.unwrap_or(current.action_type);
    let config = r.action_config.unwrap_or(current.action_config);
    let conditions = match r.conditions {
        Some(c) => normalize_conditions(Some(&c))?,
        None => current.conditions,
    };
    let steps = match r.steps {
        Some(st) => validate_steps(Some(&st))?,
        None => current.steps,
    };
    let (name, config) = validate(
        &s,
        ws,
        r.name.as_deref().unwrap_or(&current.name),
        &trigger,
        &action,
        &config,
    )
    .await?;
    let saved=sqlx::query_as::<_,AutomationRule>(
            "UPDATE workspace_automation_rules SET name=$3, enabled=$4, trigger=$5, action_type=$6, action_config=$7, conditions=$8, steps=$9 \
             WHERE workspace_id=$1 AND id=$2 \
             RETURNING id, name, enabled, trigger, action_type, action_config, conditions, steps, created_at",
        )
        .bind(ws)
        .bind(id)
        .bind(name)
        .bind(r.enabled.unwrap_or(current.enabled))
        .bind(trigger)
        .bind(action)
        .bind(config)
        .bind(conditions)
        .bind(steps)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO automation_versions(rule_id,actor_id,definition) VALUES ($1,$2,$3)")
        .bind(saved.id)
        .bind(u.id)
        .bind(json!(&saved))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(saved))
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
            match process_one(&pool, &client, None).await {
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

type QueuedEvent = (
    i64,
    Uuid,
    Uuid,
    String,
    Option<Uuid>,
    Option<Uuid>,
    i32,
    Option<Uuid>,
    Option<i64>,
);

fn delay_minutes(conditions: &Value) -> i32 {
    conditions["delay_minutes"]
        .as_str()
        .and_then(|s| s.parse().ok())
        .unwrap_or_default()
}

#[derive(Deserialize)]
pub struct Sample {
    trigger: String,
    at: DateTime<Utc>,
    priority: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    labels: Option<Vec<String>>,
    assignee_id: Option<Uuid>,
    from_status: Option<String>,
    resolved: Option<bool>,
    #[serde(default)]
    timezone: Option<String>,
    #[serde(default)]
    business_hours_start: Option<u32>,
    #[serde(default)]
    business_hours_end: Option<u32>,
    #[serde(default)]
    holidays: Option<Vec<String>>,
}
fn matches_conditions(
    c: &Value,
    priority: Option<&str>,
    kind: Option<&str>,
    assignee: Option<Uuid>,
    labels: &[String],
) -> bool {
    let mut checks = Vec::new();
    if let Some(v) = c["priority"].as_str() {
        checks.push(priority.is_some_and(|p| p.eq_ignore_ascii_case(v)));
    }
    if let Some(v) = c["type"].as_str() {
        checks.push(kind.is_some_and(|p| p.eq_ignore_ascii_case(v)));
    }
    if let Some(v) = c["label"].as_str() {
        checks.push(labels.iter().any(|l| l.eq_ignore_ascii_case(v)));
    }
    if let Some(v) = c["assignee_id"].as_str() {
        checks.push(assignee.is_some_and(|a| a.to_string() == v));
    }
    if c["match"] == "any" && !checks.is_empty() {
        checks.into_iter().any(|v| v)
    } else {
        checks.into_iter().all(|v| v)
    }
}

pub async fn versions(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<Value>>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(sqlx::query_scalar("SELECT to_jsonb(v) FROM automation_versions v JOIN workspace_automation_rules r ON r.id=v.rule_id WHERE r.workspace_id=$1 AND r.id=$2 ORDER BY v.id DESC LIMIT 100").bind(ws).bind(id).fetch_all(&s.pool).await?))
}

#[derive(Deserialize)]
pub struct Preview {
    definition: CreateRule,
    sample: Sample,
}
async fn evaluate_simulation(
    s: &AppState,
    ws: Uuid,
    r: &CreateRule,
    sample: &Sample,
) -> Result<Value, AppError> {
    let (_, config) =
        validate(s, ws, &r.name, &r.trigger, &r.action_type, &r.action_config).await?;
    let c = normalize_conditions(Some(&r.conditions))?;
    let validated_steps = validate_steps(Some(&r.steps))?;
    let steps: Vec<AutomationStep> = serde_json::from_value(validated_steps).unwrap_or_default();
    let delay = delay_minutes(&c);
    let mut at = sample
        .at
        .checked_add_signed(chrono::Duration::minutes(i64::from(delay)))
        .ok_or_else(|| bad("Invalid sample time"))?;
    let bh_start = sample.business_hours_start.unwrap_or(9).min(23);
    let bh_end = sample
        .business_hours_end
        .unwrap_or(17)
        .min(24)
        .max(bh_start);
    let holidays = sample.holidays.as_deref().unwrap_or(&[]);
    let in_hours = is_business_hours(at, sample.timezone.as_deref(), bh_start, bh_end, holidays);
    let missing: Vec<_> = [
        ("priority", sample.priority.is_none()),
        ("type", sample.kind.is_none()),
        ("label", sample.labels.is_none()),
        ("assignee_id", sample.assignee_id.is_none()),
    ]
    .into_iter()
    .filter_map(|(key, absent)| (absent && c.get(key).is_some()).then_some(key))
    .collect();
    let decision = if sample.trigger != r.trigger {
        "trigger mismatch"
    } else if !matches_conditions(
        &c,
        sample.priority.as_deref(),
        sample.kind.as_deref(),
        sample.assignee_id,
        sample.labels.as_deref().unwrap_or_default(),
    ) {
        if missing.is_empty() {
            "conditions not met"
        } else {
            "missing evidence"
        }
    } else if config["from_status"].as_str().is_some_and(|v| {
        !sample
            .from_status
            .as_deref()
            .is_some_and(|f| f.eq_ignore_ascii_case(v))
    }) {
        "source status mismatch"
    } else if delay > 0 && sample.resolved == Some(true) {
        "resolved before timer"
    } else if delay > 0 {
        "schedule and recheck"
    } else {
        "would run"
    };

    // Walk multi-step graph deterministically (zero side effects)
    let mut step_trace = Vec::new();
    if matches!(decision, "would run" | "schedule and recheck") && !steps.is_empty() {
        let idx_map: std::collections::HashMap<&str, usize> = steps
            .iter()
            .enumerate()
            .map(|(i, st)| (st.id.as_str(), i))
            .collect();
        let mut cursor = Some(0usize);
        let mut visited = 0usize;
        while let Some(idx) = cursor {
            if visited >= 25 {
                break;
            }
            visited += 1;
            let st = &steps[idx];
            match st.kind.as_str() {
                "condition" => {
                    let ok = if st
                        .config
                        .get("business_hours_only")
                        .and_then(Value::as_bool)
                        == Some(true)
                    {
                        is_business_hours(
                            at,
                            sample.timezone.as_deref(),
                            bh_start,
                            bh_end,
                            holidays,
                        )
                    } else {
                        matches_conditions(
                            &st.config,
                            sample.priority.as_deref(),
                            sample.kind.as_deref(),
                            sample.assignee_id,
                            sample.labels.as_deref().unwrap_or_default(),
                        )
                    };
                    step_trace.push(json!({
                        "step_id": st.id,
                        "kind": "condition",
                        "outcome": if ok { "matched" } else { "false_branch" },
                        "at": at
                    }));
                    let next_ref = if ok {
                        &st.next_step_id
                    } else {
                        &st.on_false_step_id
                    };
                    cursor = next_ref.as_deref().and_then(|id| idx_map.get(id).copied());
                }
                "delay" => {
                    let mins = st
                        .config
                        .get("minutes")
                        .and_then(Value::as_i64)
                        .unwrap_or(0);
                    at += chrono::Duration::minutes(mins);
                    let still_open = sample.resolved != Some(true);
                    step_trace.push(json!({
                        "step_id": st.id,
                        "kind": "delay",
                        "minutes": mins,
                        "outcome": if still_open { "resumed" } else { "skipped_resolved" },
                        "at": at
                    }));
                    cursor = if still_open {
                        st.next_step_id
                            .as_deref()
                            .and_then(|id| idx_map.get(id).copied())
                    } else {
                        None
                    };
                }
                "approval" => {
                    step_trace.push(json!({
                        "step_id": st.id,
                        "kind": "approval",
                        "outcome": "awaits_human_approval",
                        "at": at
                    }));
                    cursor = st
                        .next_step_id
                        .as_deref()
                        .and_then(|id| idx_map.get(id).copied());
                }
                "action" => {
                    let act = st
                        .config
                        .get("action_type")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown");
                    step_trace.push(json!({
                        "step_id": st.id,
                        "kind": "action",
                        "action_type": act,
                        "outcome": "would_execute",
                        "at": at
                    }));
                    cursor = st
                        .next_step_id
                        .as_deref()
                        .and_then(|id| idx_map.get(id).copied());
                }
                _ => break,
            }
        }
    }

    Ok(json!({
        "decision": decision,
        "action": r.action_type,
        "due": at,
        "within_business_hours": in_hours,
        "timezone": sample.timezone.as_deref().unwrap_or("UTC"),
        "missing": missing,
        "enabled": r.enabled,
        "step_trace": step_trace,
    }))
}

pub async fn preview(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(request): Json<Preview>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(
        evaluate_simulation(&s, ws, &request.definition, &request.sample).await?,
    ))
}

#[derive(Deserialize)]
pub struct CompareRequest {
    active: CreateRule,
    draft: CreateRule,
    samples: Vec<Sample>,
}

pub async fn compare(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<CompareRequest>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    if req.samples.is_empty() || req.samples.len() > 50 {
        return Err(bad("Provide between 1 and 50 samples to compare"));
    }
    let mut rows = Vec::with_capacity(req.samples.len());
    let mut changed_count = 0usize;
    let mut csv = String::from(
        "index,trigger,at,active_decision,draft_decision,changed,within_business_hours\n",
    );
    for (idx, sample) in req.samples.iter().enumerate() {
        let active_res = evaluate_simulation(&s, ws, &req.active, sample).await?;
        let draft_res = evaluate_simulation(&s, ws, &req.draft, sample).await?;
        let changed = active_res["decision"] != draft_res["decision"]
            || active_res["step_trace"] != draft_res["step_trace"];
        if changed {
            changed_count += 1;
        }
        csv.push_str(&format!(
            "{},{},{},{},{},{},{}\n",
            idx + 1,
            sample.trigger.replace(',', "_"),
            sample.at.to_rfc3339(),
            active_res["decision"].as_str().unwrap_or(""),
            draft_res["decision"].as_str().unwrap_or(""),
            changed,
            draft_res["within_business_hours"]
                .as_bool()
                .unwrap_or(false)
        ));
        rows.push(json!({
            "index": idx + 1,
            "active": redact_value(&active_res),
            "draft": redact_value(&draft_res),
            "changed": changed,
        }));
    }
    Ok(Json(json!({
        "total": rows.len(),
        "changed_count": changed_count,
        "comparisons": rows,
        "csv_export": csv,
    })))
}

pub async fn templates(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(vec![json!({
        "id": "urgent-support-escalation",
        "name": "Urgent Support Escalation",
        "description": "Checks urgent bugs, waits 15 minutes if unresolved, branches on business hours, requests manager approval, and escalates with label and comment.",
        "definition": {
            "name": "Urgent Support Escalation",
            "enabled": false,
            "trigger": "issue.created",
            "action_type": "add_label",
            "action_config": { "label": "escalated" },
            "conditions": { "priority": "urgent", "match": "all" },
            "steps": [
                {
                    "id": "wait_ack",
                    "kind": "delay",
                    "next_step_id": "check_hours",
                    "config": { "minutes": 15 }
                },
                {
                    "id": "check_hours",
                    "kind": "condition",
                    "next_step_id": "tag_escalated",
                    "on_false_step_id": "manager_approval",
                    "config": { "business_hours_only": true }
                },
                {
                    "id": "manager_approval",
                    "kind": "approval",
                    "next_step_id": "tag_escalated",
                    "config": { "reason": "Off-hours urgent escalation" }
                },
                {
                    "id": "tag_escalated",
                    "kind": "action",
                    "config": { "action_type": "add_label", "label": "escalated" }
                }
            ]
        }
    })]))
}

pub async fn list_step_executions(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    admin(&s, ws, u.id).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(se) FROM automation_step_executions se \
         WHERE workspace_id=$1 ORDER BY id DESC LIMIT 100",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

struct ActionContext<'a> {
    ws: Uuid,
    project_id: Uuid,
    issue_id: Uuid,
    issue_title: &'a str,
    trigger: &'a str,
    from_status: Option<Uuid>,
    to_status: Option<Uuid>,
    rule_id: Uuid,
    rule_name: &'a str,
    sample: &'a Value,
}

async fn execute_single_action(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ctx: &ActionContext<'_>,
    action: &str,
    config: &Value,
    pending_webhooks: &mut Vec<(Uuid, String, String, Value)>,
) -> Result<(String, String), AppError> {
    let cfg_str = |k: &str| config.get(k).and_then(Value::as_str).map(str::to_owned);
    let result = match action {
        "webhook" => {
            let Some(name) = cfg_str("destination") else {
                return Ok(("skipped".into(), "Missing webhook destination".into()));
            };
            let payload = json!({
                "event": ctx.trigger,
                "automation": {"id": ctx.rule_id, "name": ctx.rule_name},
                "workspace_id": ctx.ws,
                "project_id": ctx.project_id,
                "issue_id": ctx.issue_id,
                "status_id": ctx.to_status,
                "from_status_id": ctx.from_status,
            });
            pending_webhooks.push((ctx.rule_id, ctx.rule_name.to_owned(), name.clone(), payload));
            return Ok(("succeeded".into(), format!("Queued webhook '{name}'")));
        }
        "set_status" => {
            let Some(target) = cfg_str("status") else {
                return Ok(("skipped".into(), "Missing target status".into()));
            };
            if let Some(expected_from) = cfg_str("from_status") {
                let actual: Option<String> = match ctx.from_status {
                    Some(id) => {
                        sqlx::query_scalar("SELECT name FROM issue_statuses WHERE id = $1")
                            .bind(id)
                            .fetch_optional(&mut **tx)
                            .await?
                    }
                    None => None,
                };
                if actual.as_deref() != Some(expected_from.as_str()) {
                    return Ok(("skipped".into(), "Source status did not match".into()));
                }
            }
            let mut sp = tx.begin().await?;
            let moved = sqlx::query(
                "UPDATE issues i SET status_id = s.id, updated_at = now(), \
                    position = COALESCE((SELECT max(position) FROM issues \
                        WHERE project_id = i.project_id AND status_id = s.id), 0) + 1000 \
                 FROM issue_statuses s \
                 WHERE i.id = $1 AND s.project_id = i.project_id AND s.name = $2 \
                   AND i.status_id <> s.id AND i.archived_at IS NULL",
            )
            .bind(ctx.issue_id)
            .bind(&target)
            .execute(&mut *sp)
            .await;
            match moved {
                Ok(_) => {
                    sp.commit().await?;
                    ("succeeded".into(), format!("Moved to {target}"))
                }
                Err(e) => {
                    tracing::warn!("Automation rule {}: set_status failed: {e}", ctx.rule_id);
                    sp.rollback().await?;
                    ("failed".into(), e.to_string())
                }
            }
        }
        "assign_user" => {
            let Some(uid) = cfg_str("user_id").and_then(|s| Uuid::parse_str(&s).ok()) else {
                return Ok(("failed".into(), "Invalid user_id".into()));
            };
            let res = sqlx::query(
                "UPDATE issues SET assignee_id = $1, updated_at = now() \
                 WHERE id = $2 AND archived_at IS NULL \
                   AND EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id=$3 AND user_id=$1)",
            )
            .bind(uid)
            .bind(ctx.issue_id)
            .bind(ctx.ws)
            .execute(&mut **tx)
            .await;
            match res {
                Ok(r) if r.rows_affected() == 0 => {
                    ("failed".into(), "No eligible workspace member".into())
                }
                Ok(_) => ("succeeded".into(), format!("Assigned user {uid}")),
                Err(e) => ("failed".into(), e.to_string()),
            }
        }
        "add_label" => {
            let Some(label_name) = cfg_str("label") else {
                return Ok(("failed".into(), "Missing label name".into()));
            };
            let res = sqlx::query(
                "INSERT INTO issue_labels (issue_id, label_id) \
                 SELECT $1, id FROM labels WHERE workspace_id = $2 AND lower(name) = lower($3) \
                 ON CONFLICT DO NOTHING",
            )
            .bind(ctx.issue_id)
            .bind(ctx.ws)
            .bind(&label_name)
            .execute(&mut **tx)
            .await;
            match res {
                Ok(_) => ("succeeded".into(), format!("Added label {label_name}")),
                Err(e) => ("failed".into(), e.to_string()),
            }
        }
        "post_comment" => {
            let Some(body) = cfg_str("body") else {
                return Ok(("failed".into(), "Missing comment body".into()));
            };
            let res = sqlx::query(
                "INSERT INTO comments (issue_id, author_id, body)
                 SELECT $1, m.user_id, $3 FROM workspace_members m
                 WHERE m.workspace_id=$4 AND m.role IN ('Admin', 'Owner')
                 AND m.user_id=(SELECT actor_id FROM automation_versions WHERE rule_id=$2 ORDER BY id DESC LIMIT 1)",
            )
            .bind(ctx.issue_id)
            .bind(ctx.rule_id)
            .bind(format!("[Automation] {body}"))
            .bind(ctx.ws)
            .execute(&mut **tx)
            .await;
            match res {
                Ok(r) if r.rows_affected() == 0 => {
                    ("failed".into(), "No eligible workspace member".into())
                }
                Ok(_) => ("succeeded".into(), "Posted automated comment".into()),
                Err(e) => ("failed".into(), e.to_string()),
            }
        }
        "notify_user" => {
            let Some(uid) = cfg_str("user_id").and_then(|s| Uuid::parse_str(&s).ok()) else {
                return Ok(("failed".into(), "Invalid user_id".into()));
            };
            let message = cfg_str("message").unwrap_or_else(|| {
                format!(
                    "Automation '{}' triggered on {}",
                    ctx.rule_name, ctx.issue_title
                )
            });
            let res = sqlx::query(
                "INSERT INTO notifications (recipient_id, type, payload)
                 SELECT m.user_id, 'automation', jsonb_build_object(
                    'workspace_id',m.workspace_id,'project_id',p.id,'issue_id',i.id,
                    'title',$5::text,'message',$6::text)
                 FROM workspace_members m JOIN projects p ON p.workspace_id=m.workspace_id
                 JOIN issues i ON i.project_id=p.id
                 WHERE m.user_id=$1 AND m.workspace_id=$2 AND p.id=$3 AND i.id=$4
                 AND (NOT p.is_private OR m.role IN ('Admin','Owner') OR EXISTS(
                     SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=m.user_id))
                 AND (i.security_level<>'admins' OR m.role IN ('Admin','Owner'))
                 AND (i.security_level<>'members' OR m.role<>'Viewer')",
            )
            .bind(uid)
            .bind(ctx.ws)
            .bind(ctx.project_id)
            .bind(ctx.issue_id)
            .bind(ctx.rule_name)
            .bind(&message)
            .execute(&mut **tx)
            .await;
            match res {
                Ok(r) if r.rows_affected() == 0 => {
                    ("failed".into(), "No eligible workspace member".into())
                }
                Ok(_) => ("succeeded".into(), format!("Notified user {uid}")),
                Err(e) => ("failed".into(), e.to_string()),
            }
        }
        _ => ("skipped".into(), format!("Unknown action '{action}'")),
    };

    let _ = sqlx::query(
        "INSERT INTO automation_executions (workspace_id, rule_id, rule_name, issue_id, trigger, action_type, status, message, sample) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
    )
    .bind(ctx.ws)
    .bind(ctx.rule_id)
    .bind(ctx.rule_name)
    .bind(ctx.issue_id)
    .bind(ctx.trigger)
    .bind(action)
    .bind(&result.0)
    .bind(&result.1)
    .bind(ctx.sample)
    .execute(&mut **tx)
    .await;

    Ok(result)
}

#[allow(clippy::too_many_arguments)]
async fn execute_dag_from(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ctx: &ActionContext<'_>,
    steps: &[AutomationStep],
    start_step_id: Option<&str>,
    issue_priority: &str,
    issue_type: &str,
    issue_assignee: Option<Uuid>,
    issue_labels: &[String],
    depth: i32,
    is_deferred: bool,
    pending_webhooks: &mut Vec<(Uuid, String, String, Value)>,
) -> Result<(), AppError> {
    if steps.is_empty() {
        return Ok(());
    }
    let idx_map: std::collections::HashMap<&str, usize> = steps
        .iter()
        .enumerate()
        .map(|(i, st)| (st.id.as_str(), i))
        .collect();
    let mut cursor = match start_step_id {
        Some(sid) => idx_map.get(sid).copied(),
        None => Some(0usize),
    };
    let redacted_sample = redact_value(ctx.sample);
    let mut visited = 0usize;
    while let Some(idx) = cursor {
        if visited >= 25 {
            break;
        }
        visited += 1;
        let st = &steps[idx];
        match st.kind.as_str() {
            "condition" => {
                let ok = if st
                    .config
                    .get("business_hours_only")
                    .and_then(Value::as_bool)
                    == Some(true)
                {
                    let tz = st.config.get("timezone").and_then(Value::as_str);
                    let start_h = st
                        .config
                        .get("business_hours_start")
                        .and_then(Value::as_u64)
                        .unwrap_or(9) as u32;
                    let end_h = st
                        .config
                        .get("business_hours_end")
                        .and_then(Value::as_u64)
                        .unwrap_or(17) as u32;
                    is_business_hours(Utc::now(), tz, start_h, end_h, &[])
                } else {
                    matches_conditions(
                        &st.config,
                        Some(issue_priority),
                        Some(issue_type),
                        issue_assignee,
                        issue_labels,
                    )
                };
                sqlx::query(
                    "INSERT INTO automation_step_executions \
                        (workspace_id, rule_id, issue_id, step_id, step_kind, status, redacted_input, message) \
                     VALUES ($1,$2,$3,$4,'condition','succeeded',$5,$6)",
                )
                .bind(ctx.ws)
                .bind(ctx.rule_id)
                .bind(ctx.issue_id)
                .bind(&st.id)
                .bind(&redacted_sample)
                .bind(if ok { "Condition matched" } else { "Took false branch" })
                .execute(&mut **tx)
                .await?;
                let next_ref = if ok {
                    &st.next_step_id
                } else {
                    &st.on_false_step_id
                };
                cursor = next_ref.as_deref().and_then(|id| idx_map.get(id).copied());
            }
            "delay" => {
                let mins = st
                    .config
                    .get("minutes")
                    .and_then(Value::as_i64)
                    .unwrap_or(0) as i32;
                if mins > 0 && !is_deferred {
                    sqlx::query(
                        "INSERT INTO automation_events(workspace_id,issue_id,trigger,from_status_id,to_status_id,depth,available_at,deferred_rule,deferred_version) \
                         VALUES($1,$2,$3,$4,$5,$6,now()+make_interval(mins=>$7),$8,(SELECT max(id) FROM automation_versions WHERE rule_id=$8))",
                    )
                    .bind(ctx.ws)
                    .bind(ctx.issue_id)
                    .bind(ctx.trigger)
                    .bind(ctx.from_status)
                    .bind(ctx.to_status)
                    .bind(depth)
                    .bind(mins)
                    .bind(ctx.rule_id)
                    .execute(&mut **tx)
                    .await?;
                    sqlx::query(
                        "INSERT INTO automation_step_executions \
                            (workspace_id, rule_id, issue_id, step_id, step_kind, status, redacted_input, message) \
                         VALUES ($1,$2,$3,$4,'delay','pending',$5,$6)",
                    )
                    .bind(ctx.ws)
                    .bind(ctx.rule_id)
                    .bind(ctx.issue_id)
                    .bind(&st.id)
                    .bind(&redacted_sample)
                    .bind(format!("Deferred for {mins} minute(s)"))
                    .execute(&mut **tx)
                    .await?;
                    break;
                } else {
                    sqlx::query(
                        "INSERT INTO automation_step_executions \
                            (workspace_id, rule_id, issue_id, step_id, step_kind, status, redacted_input, message) \
                         VALUES ($1,$2,$3,$4,'delay','succeeded',$5,'Delay elapsed')",
                    )
                    .bind(ctx.ws)
                    .bind(ctx.rule_id)
                    .bind(ctx.issue_id)
                    .bind(&st.id)
                    .bind(&redacted_sample)
                    .execute(&mut **tx)
                    .await?;
                    cursor = st
                        .next_step_id
                        .as_deref()
                        .and_then(|id| idx_map.get(id).copied());
                }
            }
            "approval" => {
                let reason = st
                    .config
                    .get("reason")
                    .and_then(Value::as_str)
                    .unwrap_or("Awaiting administrator approval");
                sqlx::query(
                    "INSERT INTO automation_step_executions \
                        (workspace_id, rule_id, issue_id, step_id, step_kind, status, redacted_input, message) \
                     VALUES ($1,$2,$3,$4,'approval','waiting_approval',$5,$6)",
                )
                .bind(ctx.ws)
                .bind(ctx.rule_id)
                .bind(ctx.issue_id)
                .bind(&st.id)
                .bind(&redacted_sample)
                .bind(reason)
                .execute(&mut **tx)
                .await?;
                break;
            }
            "action" => {
                let act = st
                    .config
                    .get("action_type")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let (exec_st, exec_msg) =
                    execute_single_action(tx, ctx, act, &st.config, pending_webhooks).await?;
                sqlx::query(
                    "INSERT INTO automation_step_executions \
                        (workspace_id, rule_id, issue_id, step_id, step_kind, status, redacted_input, message) \
                     VALUES ($1,$2,$3,$4,'action',$5,$6,$7)",
                )
                .bind(ctx.ws)
                .bind(ctx.rule_id)
                .bind(ctx.issue_id)
                .bind(&st.id)
                .bind(&exec_st)
                .bind(&redacted_sample)
                .bind(&exec_msg)
                .execute(&mut **tx)
                .await?;
                cursor = st
                    .next_step_id
                    .as_deref()
                    .and_then(|id| idx_map.get(id).copied());
            }
            _ => break,
        }
    }
    Ok(())
}

pub async fn retry_step_execution(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, step_exec_id)): Path<(Uuid, i64)>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let mut tx = s.pool.begin().await?;
    let row: Option<(Uuid, Option<Uuid>, String, String, Value)> = sqlx::query_as(
        "SELECT rule_id, issue_id, step_id, step_kind, redacted_input \
         FROM automation_step_executions \
         WHERE id=$1 AND workspace_id=$2 AND status='failed' FOR UPDATE",
    )
    .bind(step_exec_id)
    .bind(ws)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((rule_id, issue_id_opt, step_id, _kind, sample)) = row else {
        return Err(AppError::Conflict(
            "Only failed step executions can be retried".into(),
        ));
    };

    let (mut next_status, mut next_msg) = (
        "succeeded".to_string(),
        "Retried by administrator".to_string(),
    );
    let mut pending_webhooks = Vec::new();
    if let Some(issue_id) = issue_id_opt {
        let rule_row: Option<(String, String, Value)> = sqlx::query_as(
            "SELECT name, trigger, steps FROM workspace_automation_rules WHERE id=$1 AND workspace_id=$2",
        )
        .bind(rule_id)
        .bind(ws)
        .fetch_optional(&mut *tx)
        .await?;
        let issue_row: Option<(Uuid, String)> = sqlx::query_as(
            "SELECT project_id, title FROM issues WHERE id=$1 AND archived_at IS NULL",
        )
        .bind(issue_id)
        .fetch_optional(&mut *tx)
        .await?;
        if let (Some((rule_name, trigger, steps_val)), Some((project_id, issue_title))) =
            (rule_row, issue_row)
        {
            let steps: Vec<AutomationStep> = serde_json::from_value(steps_val).unwrap_or_default();
            if let Some(st) = steps.iter().find(|x| x.id == step_id && x.kind == "action") {
                let act = st
                    .config
                    .get("action_type")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let ctx = ActionContext {
                    ws,
                    project_id,
                    issue_id,
                    issue_title: &issue_title,
                    trigger: &trigger,
                    from_status: None,
                    to_status: None,
                    rule_id,
                    rule_name: &rule_name,
                    sample: &sample,
                };
                let (st_res, msg_res) =
                    execute_single_action(&mut tx, &ctx, act, &st.config, &mut pending_webhooks)
                        .await?;
                next_status = st_res;
                next_msg = msg_res;
            }
        }
    }

    let updated: Value = sqlx::query_scalar(
        "UPDATE automation_step_executions \
         SET status=$2, attempts=attempts+1, message=$3, updated_at=now() \
         WHERE id=$1 RETURNING to_jsonb(automation_step_executions)",
    )
    .bind(step_exec_id)
    .bind(&next_status)
    .bind(&next_msg)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(updated))
}

#[derive(Deserialize)]
pub struct StepApprovalDecision {
    pub approved: bool,
    pub note: Option<String>,
}

pub async fn approve_step_execution(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, step_exec_id)): Path<(Uuid, i64)>,
    Json(req): Json<StepApprovalDecision>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let next_status = if req.approved { "succeeded" } else { "skipped" };
    let msg = req
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if req.approved {
            "Approved by administrator"
        } else {
            "Declined by administrator"
        });
    let mut tx = s.pool.begin().await?;
    let locked: Option<(Uuid, Option<Uuid>, String, Value)> = sqlx::query_as(
        "SELECT rule_id, issue_id, step_id, redacted_input \
         FROM automation_step_executions \
         WHERE id=$1 AND workspace_id=$2 AND status='waiting_approval' FOR UPDATE",
    )
    .bind(step_exec_id)
    .bind(ws)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((rule_id, issue_id_opt, step_id, sample)) = locked else {
        return Err(AppError::Conflict(
            "Step execution is not waiting for approval".into(),
        ));
    };
    let updated: Value = sqlx::query_scalar(
        "UPDATE automation_step_executions \
         SET status=$2, approved_by=$3, approved_at=now(), message=$4, updated_at=now() \
         WHERE id=$1 RETURNING to_jsonb(automation_step_executions)",
    )
    .bind(step_exec_id)
    .bind(next_status)
    .bind(u.id)
    .bind(msg)
    .fetch_one(&mut *tx)
    .await?;

    // If approved, resume downstream DAG steps starting from next_step_id
    let mut pending_webhooks = Vec::new();
    if req.approved {
        if let Some(issue_id) = issue_id_opt {
            let rule_row: Option<(String, String, Value)> = sqlx::query_as(
                "SELECT name, trigger, steps FROM workspace_automation_rules WHERE id=$1 AND workspace_id=$2",
            )
            .bind(rule_id)
            .bind(ws)
            .fetch_optional(&mut *tx)
            .await?;
            let issue_row: Option<(Uuid, String, String, Option<Uuid>, String)> = sqlx::query_as(
                "SELECT project_id, priority, type, assignee_id, title \
                 FROM issues WHERE id=$1 AND archived_at IS NULL",
            )
            .bind(issue_id)
            .fetch_optional(&mut *tx)
            .await?;
            if let (
                Some((rule_name, trigger, steps_val)),
                Some((project_id, issue_priority, issue_type, issue_assignee, issue_title)),
            ) = (rule_row, issue_row)
            {
                let steps: Vec<AutomationStep> =
                    serde_json::from_value(steps_val).unwrap_or_default();
                if let Some(next_id) = steps
                    .iter()
                    .find(|x| x.id == step_id)
                    .and_then(|x| x.next_step_id.as_deref())
                {
                    let issue_labels: Vec<String> = sqlx::query_scalar(
                        "SELECT l.name FROM issue_labels il JOIN labels l ON l.id = il.label_id WHERE il.issue_id = $1",
                    )
                    .bind(issue_id)
                    .fetch_all(&mut *tx)
                    .await?;
                    let ctx = ActionContext {
                        ws,
                        project_id,
                        issue_id,
                        issue_title: &issue_title,
                        trigger: &trigger,
                        from_status: None,
                        to_status: None,
                        rule_id,
                        rule_name: &rule_name,
                        sample: &sample,
                    };
                    execute_dag_from(
                        &mut tx,
                        &ctx,
                        &steps,
                        Some(next_id),
                        &issue_priority,
                        &issue_type,
                        issue_assignee,
                        &issue_labels,
                        1,
                        true,
                        &mut pending_webhooks,
                    )
                    .await?;
                }
            }
        }
    }
    tx.commit().await?;
    Ok(Json(updated))
}

/// Handles one queued event. Returns false when the queue is empty.
pub async fn process_one(
    pool: &sqlx::PgPool,
    client: &reqwest::Client,
    workspace: Option<Uuid>,
) -> Result<bool, AppError> {
    let mut tx = pool.begin().await?;
    let queued: Option<QueuedEvent> = sqlx::query_as(
        "DELETE FROM automation_events WHERE id = (\
            SELECT id FROM automation_events WHERE available_at<=now() AND ($1::uuid IS NULL OR workspace_id=$1) ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED) \
         RETURNING id, workspace_id, issue_id, trigger, from_status_id, to_status_id, depth,deferred_rule,deferred_version",
    ).bind(workspace)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((_, ws, issue_id, trigger, from_status, to_status, depth, deferred, version)) = queued
    else {
        return Ok(false);
    };
    if depth >= MAX_DEPTH {
        tx.commit().await?;
        return Ok(true);
    }
    if let Some(rule) = deferred {
        let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM issues i JOIN issue_statuses st ON st.id=i.status_id WHERE i.id=$1 AND i.archived_at IS NULL AND lower(st.category)<>'done' AND (SELECT max(id) FROM automation_versions WHERE rule_id=$2) IS NOT DISTINCT FROM $3::bigint FOR UPDATE OF i)").bind(issue_id).bind(rule).bind(version).fetch_one(&mut *tx).await?;
        if !valid {
            tx.commit().await?;
            return Ok(true);
        }
    }
    let issue: Option<(Uuid, String, String, Option<Uuid>, String)> = sqlx::query_as(
        "SELECT project_id, priority, type, assignee_id, title \
         FROM issues WHERE id = $1 AND archived_at IS NULL",
    )
    .bind(issue_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((project_id, issue_priority, issue_type, issue_assignee, issue_title)) = issue else {
        tx.commit().await?;
        return Ok(true);
    };
    let issue_labels: Vec<String> = sqlx::query_scalar(
        "SELECT l.name FROM issue_labels il JOIN labels l ON l.id = il.label_id WHERE il.issue_id = $1",
    )
    .bind(issue_id)
    .fetch_all(&mut *tx)
    .await?;
    let (resolved,previous):(bool,Option<String>)=sqlx::query_as("SELECT lower(st.category)='done',old.name FROM issues i JOIN issue_statuses st ON st.id=i.status_id LEFT JOIN issue_statuses old ON old.id=$2 AND old.project_id=i.project_id WHERE i.id=$1").bind(issue_id).bind(from_status).fetch_one(&mut *tx).await?;
    let sample = json!({"priority":issue_priority,"type":issue_type,"assignee_id":issue_assignee,"labels":issue_labels,"resolved":resolved,"from_status":previous});
    type RuleRow = (Uuid, String, String, Value, Value, Value);
    let rules: Vec<RuleRow> = sqlx::query_as(
        "SELECT id, name, action_type, action_config, conditions, steps FROM workspace_automation_rules \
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
    let mut pending_webhooks: Vec<(Uuid, String, String, Value)> = Vec::new();
    for (rule_id, rule_name, action, config, conditions, steps_val) in rules {
        if deferred.is_some_and(|id| id != rule_id)
            || !matches_conditions(
                &conditions,
                Some(&issue_priority),
                Some(&issue_type),
                issue_assignee,
                &issue_labels,
            )
        {
            continue;
        }
        let ctx = ActionContext {
            ws,
            project_id,
            issue_id,
            issue_title: &issue_title,
            trigger: &trigger,
            from_status,
            to_status,
            rule_id,
            rule_name: &rule_name,
            sample: &sample,
        };
        let steps: Vec<AutomationStep> = serde_json::from_value(steps_val).unwrap_or_default();
        if !steps.is_empty() {
            execute_dag_from(
                &mut tx,
                &ctx,
                &steps,
                None,
                &issue_priority,
                &issue_type,
                issue_assignee,
                &issue_labels,
                depth,
                deferred.is_some(),
                &mut pending_webhooks,
            )
            .await?;
            continue;
        }
        let delay = delay_minutes(&conditions);
        if delay > 0 && deferred.is_none() {
            sqlx::query("INSERT INTO automation_events(workspace_id,issue_id,trigger,from_status_id,to_status_id,depth,available_at,deferred_rule,deferred_version)
                VALUES($1,$2,$3,$4,$5,$6,now()+make_interval(mins=>$7),$8,(SELECT max(id) FROM automation_versions WHERE rule_id=$8))")
                .bind(ws).bind(issue_id).bind(&trigger).bind(from_status).bind(to_status).bind(depth).bind(delay).bind(rule_id).execute(&mut *tx).await?;
            continue;
        }
        execute_single_action(&mut tx, &ctx, &action, &config, &mut pending_webhooks).await?;
    }
    tx.commit().await?;

    for (rule_id, rule_name, name, payload) in pending_webhooks {
        let Some(dest) = webhooks::resolve(pool, ws, &name).await? else {
            tracing::warn!("Automation rule {rule_id}: destination '{name}' unavailable");
            let _ = sqlx::query(
                "INSERT INTO automation_executions (workspace_id, rule_id, rule_name, issue_id, trigger, action_type, status, message,sample) \
                 VALUES ($1, $2, $3, $4, $5, 'webhook', 'failed', $6,$7)",
            )
            .bind(ws)
            .bind(rule_id)
            .bind(&rule_name)
            .bind(issue_id)
            .bind(&trigger)
            .bind(format!("Destination '{name}' unavailable"))
            .bind(&sample)
            .execute(pool)
            .await;
            continue;
        };
        let headers = [("X-Kanbrix-Automation-Rule", rule_id.to_string())];
        let ok = webhooks::send(client, &dest, &headers, &payload).await;
        if !ok {
            tracing::warn!("Automation rule {rule_id}: webhook delivery failed");
        }
        let _ = sqlx::query(
            "INSERT INTO automation_executions (workspace_id, rule_id, rule_name, issue_id, trigger, action_type, status, message,sample) \
             VALUES ($1, $2, $3, $4, $5, 'webhook', $6, $7,$8)",
        )
        .bind(ws)
        .bind(rule_id)
        .bind(&rule_name)
        .bind(issue_id)
        .bind(&trigger)
        .bind(if ok { "succeeded" } else { "failed" })
        .bind(format!("Destination '{name}'"))
        .bind(&sample)
        .execute(pool)
        .await;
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
