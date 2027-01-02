use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Datelike, Duration, Timelike, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use std::collections::HashSet;
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

use super::portal::{
    generate_random_token, require_admin_role, require_editor_role, require_project_access,
};

// ---------------------------------------------------------------------------
// Business-Hours SLA Calendars & Condition-Based SLA Engine
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct SlaCalendar {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub timezone: String,
    pub work_days: Value,
    pub start_hour: i32,
    pub end_hour: i32,
    pub holidays: Value,
    pub is_default: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSlaCalendarRequest {
    pub name: String,
    pub timezone: Option<String>,
    pub work_days: Option<Vec<u32>>,
    pub start_hour: Option<i32>,
    pub end_hour: Option<i32>,
    #[serde(default)]
    pub holidays: Vec<String>,
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Debug, Serialize, FromRow)]
pub struct SlaRule {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub calendar_id: Option<Uuid>,
    pub match_priority: Option<String>,
    pub match_request_type_id: Option<Uuid>,
    pub match_sla_tier: Option<String>,
    pub first_response_minutes: i32,
    pub resolution_minutes: i32,
    pub pause_status_names: Value,
    pub stop_categories: Value,
    pub escalation_percent: i32,
    pub escalation_target_user_id: Option<Uuid>,
    pub enabled: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSlaRuleRequest {
    pub name: String,
    pub calendar_id: Option<Uuid>,
    pub match_priority: Option<String>,
    pub match_request_type_id: Option<Uuid>,
    pub match_sla_tier: Option<String>,
    pub first_response_minutes: i32,
    pub resolution_minutes: i32,
    pub pause_status_names: Option<Vec<String>>,
    pub stop_categories: Option<Vec<String>>,
    pub escalation_percent: Option<i32>,
    pub escalation_target_user_id: Option<Uuid>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

/// Computes elapsed business-hours minutes between `start` and `end`, subtracting
/// weekends, non-working hours, holidays (`YYYY-MM-DD`), and accumulated `paused_seconds`.
pub fn compute_business_minutes(
    start: DateTime<Utc>,
    end: DateTime<Utc>,
    work_days: &[u32],
    start_hour: i32,
    end_hour: i32,
    holidays: &HashSet<String>,
    paused_seconds: i64,
) -> i64 {
    if end <= start {
        return 0;
    }
    let start_h = start_hour.clamp(0, 23) as u32;
    let end_h = end_hour.clamp(start_hour.clamp(0, 23) + 1, 24) as u32;
    let work_set: HashSet<u32> = if work_days.is_empty() {
        [1, 2, 3, 4, 5].into_iter().collect()
    } else {
        work_days.iter().copied().collect()
    };

    let mut total_mins: i64 = 0;
    let mut day = start.date_naive();
    let end_day = end.date_naive();
    let mut guard = 0;

    while day <= end_day && guard < 3660 {
        guard += 1;
        let weekday_num = day.weekday().number_from_monday();
        let date_str = day.format("%Y-%m-%d").to_string();
        if work_set.contains(&weekday_num) && !holidays.contains(&date_str) {
            let day_start_min = i64::from(start_h) * 60;
            let day_end_min = i64::from(end_h) * 60;
            let seg_start = if day == start.date_naive() {
                (i64::from(start.hour()) * 60 + i64::from(start.minute())).max(day_start_min)
            } else {
                day_start_min
            };
            let seg_end = if day == end_day {
                (i64::from(end.hour()) * 60 + i64::from(end.minute())).min(day_end_min)
            } else {
                day_end_min
            };
            if seg_end > seg_start {
                total_mins += seg_end - seg_start;
            }
        }
        day = match day.succ_opt() {
            Some(next) => next,
            None => break,
        };
    }

    (total_mins - (paused_seconds.max(0) / 60)).max(0)
}

pub async fn list_sla_calendars(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<SlaCalendar>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, SlaCalendar>(
        "SELECT id, project_id, name, timezone, work_days, start_hour, end_hour,
                holidays, is_default, created_at, updated_at
         FROM sla_calendars
         WHERE project_id = $1
         ORDER BY is_default DESC, name ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_sla_calendar(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<CreateSlaCalendarRequest>,
) -> Result<(StatusCode, Json<SlaCalendar>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError(
            "Calendar name is required".into(),
        ));
    }
    let start_hour = req.start_hour.unwrap_or(9).clamp(0, 23);
    let end_hour = req.end_hour.unwrap_or(17).clamp(start_hour + 1, 24);
    let work_days = json!(req.work_days.unwrap_or_else(|| vec![1, 2, 3, 4, 5]));
    let holidays = json!(req.holidays);
    let tz = req
        .timezone
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("UTC");

    if !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT FROM pg_timezone_names WHERE name=$1)")
        .bind(tz)
        .fetch_one(&state.pool)
        .await?
    {
        return Err(AppError::ValidationError(
            "Unknown calendar time zone".into(),
        ));
    }
    let row = sqlx::query_as::<_, SlaCalendar>(
        "INSERT INTO sla_calendars
            (project_id, name, timezone, work_days, start_hour, end_hour, holidays, is_default)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, project_id, name, timezone, work_days, start_hour, end_hour,
                   holidays, is_default, created_at, updated_at",
    )
    .bind(project_id)
    .bind(name)
    .bind(tz)
    .bind(&work_days)
    .bind(start_hour)
    .bind(end_hour)
    .bind(&holidays)
    .bind(req.is_default)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_sla_calendar(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, cal_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM sla_calendars WHERE id = $1 AND project_id = $2")
        .bind(cal_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("SLA calendar not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_sla_rules(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<SlaRule>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, SlaRule>(
        "SELECT id, project_id, name, calendar_id, match_priority, match_request_type_id,
                match_sla_tier, first_response_minutes, resolution_minutes, pause_status_names,
                stop_categories, escalation_percent, escalation_target_user_id, enabled,
                created_at, updated_at
         FROM sla_rules
         WHERE project_id = $1
         ORDER BY created_at ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_sla_rule(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<CreateSlaRuleRequest>,
) -> Result<(StatusCode, Json<SlaRule>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let name = req.name.trim();
    if name.is_empty() || req.first_response_minutes <= 0 || req.resolution_minutes <= 0 {
        return Err(AppError::ValidationError(
            "Rule name and positive response/resolution minutes are required".into(),
        ));
    }
    let pause_statuses = json!(req
        .pause_status_names
        .unwrap_or_else(|| vec!["Waiting for Customer".into(), "On Hold".into()]));
    let stop_cats = json!(req.stop_categories.unwrap_or_else(|| vec!["Done".into()]));
    let esc_pct = req.escalation_percent.unwrap_or(75).clamp(10, 100);

    let row = sqlx::query_as::<_, SlaRule>(
        "INSERT INTO sla_rules
            (project_id, name, calendar_id, match_priority, match_request_type_id, match_sla_tier,
             first_response_minutes, resolution_minutes, pause_status_names, stop_categories,
             escalation_percent, escalation_target_user_id, enabled)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING id, project_id, name, calendar_id, match_priority, match_request_type_id,
                   match_sla_tier, first_response_minutes, resolution_minutes, pause_status_names,
                   stop_categories, escalation_percent, escalation_target_user_id, enabled,
                   created_at, updated_at",
    )
    .bind(project_id)
    .bind(name)
    .bind(req.calendar_id)
    .bind(
        req.match_priority
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(req.match_request_type_id)
    .bind(
        req.match_sla_tier
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty()),
    )
    .bind(req.first_response_minutes)
    .bind(req.resolution_minutes)
    .bind(&pause_statuses)
    .bind(&stop_cats)
    .bind(esc_pct)
    .bind(req.escalation_target_user_id)
    .bind(req.enabled)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_sla_rule(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, rule_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM sla_rules WHERE id = $1 AND project_id = $2")
        .bind(rule_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("SLA rule not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, FromRow)]
struct SlaEvalIssueRow {
    id: Uuid,
    identifier: String,
    title: String,
    priority: String,
    status_name: String,
    first_response_at: Option<DateTime<Utc>>,
    rule_name: String,
    paused: bool,
    elapsed_seconds: i64,
    response_seconds: i64,
    first_response_minutes: i32,
    resolution_minutes: i32,
    escalation_percent: i32,
}

#[derive(Debug, Serialize)]
pub struct EvaluatedSlaItem {
    pub issue_id: Uuid,
    pub identifier: String,
    pub title: String,
    pub priority: String,
    pub status_name: String,
    pub rule_name: String,
    pub paused: bool,
    pub first_response_met: bool,
    pub elapsed_minutes: i64,
    pub target_minutes: i32,
    pub remaining_minutes: i64,
    pub state: String,
}

#[derive(Debug, Serialize)]
pub struct EvaluatedSlaResponse {
    pub total_tracked: usize,
    pub on_track: usize,
    pub at_risk: usize,
    pub paused: usize,
    pub breached: usize,
    pub compliance_percent: f64,
    pub items: Vec<EvaluatedSlaItem>,
}

pub async fn evaluate_project_slas(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<EvaluatedSlaResponse>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let issues = sqlx::query_as::<_, SlaEvalIssueRow>(include_str!("evaluate_slas.sql"))
        .bind(project_id)
        .fetch_all(&state.pool)
        .await?;

    let mut items = Vec::new();
    let mut on_track = 0usize;
    let mut at_risk = 0usize;
    let mut paused_cnt = 0usize;
    let mut breached = 0usize;

    for issue in issues {
        let elapsed = issue.elapsed_seconds / 60;
        let target = i64::from(issue.resolution_minutes);
        let remaining = target - elapsed;
        let missed_response = issue.response_seconds > i64::from(issue.first_response_minutes) * 60;
        let is_paused = issue.paused;
        let esc_threshold = (target * i64::from(issue.escalation_percent)) / 100;
        let state_label = if missed_response || issue.elapsed_seconds > target * 60 {
            breached += 1;
            "breached"
        } else if is_paused {
            paused_cnt += 1;
            "paused"
        } else if elapsed >= esc_threshold {
            at_risk += 1;
            "at_risk"
        } else {
            on_track += 1;
            "on_track"
        };

        items.push(EvaluatedSlaItem {
            issue_id: issue.id,
            identifier: issue.identifier,
            title: issue.title,
            priority: issue.priority,
            status_name: issue.status_name,
            rule_name: issue.rule_name,
            paused: is_paused,
            first_response_met: issue.first_response_at.is_some() && !missed_response,
            elapsed_minutes: elapsed,
            target_minutes: issue.resolution_minutes,
            remaining_minutes: remaining,
            state: state_label.into(),
        });
    }

    let total_tracked = items.len();
    let compliance_percent = if total_tracked == 0 {
        100.0
    } else {
        (((total_tracked - breached) as f64) / (total_tracked as f64) * 1000.0).round() / 10.0
    };

    Ok(Json(EvaluatedSlaResponse {
        total_tracked,
        on_track,
        at_risk,
        paused: paused_cnt,
        breached,
        compliance_percent,
        items,
    }))
}

#[derive(Debug, Deserialize)]
pub struct ToggleSlaPauseRequest {
    pub paused: bool,
}

pub async fn toggle_issue_sla_pause(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<ToggleSlaPauseRequest>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    if req.paused {
        sqlx::query(
            "UPDATE issues SET sla_paused_at = COALESCE(sla_paused_at, NOW()), updated_at = NOW()
             WHERE id = $1 AND project_id = $2",
        )
        .bind(issue_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    } else {
        sqlx::query(
            "UPDATE issues
             SET sla_paused_seconds = sla_paused_seconds + COALESCE(EXTRACT(EPOCH FROM (NOW() - sla_paused_at))::bigint, 0),
                 sla_paused_at = NULL,
                 updated_at = NOW()
             WHERE id = $1 AND project_id = $2 AND sla_paused_at IS NOT NULL",
        )
        .bind(issue_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    }
    Ok(Json(json!({ "issue_id": issue_id, "paused": req.paused })))
}

// ---------------------------------------------------------------------------
// Service Desk Queues & Smart Routing (Round-Robin / Least-Loaded)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct ServiceQueue {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub filter_json: Value,
    pub sort_by: String,
    pub auto_assign_mode: String,
    pub assignee_pool: Value,
    pub last_assigned_index: i32,
    pub position: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertServiceQueueRequest {
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub filter_json: Option<Value>,
    pub sort_by: Option<String>,
    pub auto_assign_mode: Option<String>,
    #[serde(default)]
    pub assignee_pool: Option<Vec<Uuid>>,
    pub position: Option<i32>,
}

/// Picks an agent automatically when a new service request arrives, using either
/// `round_robin` or `least_loaded` strategy from the first configured project queue.
pub async fn pick_auto_assignee(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    project_id: Uuid,
) -> Result<Option<Uuid>, AppError> {
    let queue: Option<(Uuid, String, Value, i32)> = sqlx::query_as(
        "SELECT id, auto_assign_mode, assignee_pool, last_assigned_index
         FROM service_queues
         WHERE project_id = $1 AND auto_assign_mode IN ('round_robin', 'least_loaded') AND jsonb_array_length(assignee_pool)>0
         ORDER BY position ASC, created_at ASC
         LIMIT 1
         FOR UPDATE",
    )
    .bind(project_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((queue_id, mode, pool_json, last_idx)) = queue else {
        return Ok(None);
    };
    let pool: Vec<Uuid> = pool_json
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .filter_map(|s| Uuid::parse_str(s).ok())
                .collect()
        })
        .unwrap_or_default();
    if pool.is_empty() {
        return Ok(None);
    }

    if mode == "round_robin" {
        let next_idx = ((last_idx.max(0) as usize) % pool.len()) as i32;
        let chosen = pool[next_idx as usize];
        let bumped = ((next_idx as usize + 1) % pool.len()) as i32;
        sqlx::query(
            "UPDATE service_queues SET last_assigned_index = $1, updated_at = NOW() WHERE id = $2",
        )
        .bind(bumped)
        .bind(queue_id)
        .execute(&mut **tx)
        .await
        .map_err(AppError::DatabaseError)?;
        return Ok(Some(chosen));
    }

    // least_loaded: pick pool agent with fewest open issues in this project
    let mut best_user = pool[0];
    let mut best_count = i64::MAX;
    for candidate in pool {
        let cnt: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)
             FROM issues i
             JOIN issue_statuses s ON s.id = i.status_id
             WHERE i.project_id = $1
               AND i.assignee_id = $2
               AND i.archived_at IS NULL
               AND s.category <> 'Done'",
        )
        .bind(project_id)
        .bind(candidate)
        .fetch_one(&mut **tx)
        .await
        .map_err(AppError::DatabaseError)?;
        if cnt < best_count {
            best_count = cnt;
            best_user = candidate;
        }
    }
    Ok(Some(best_user))
}

pub async fn list_queues(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ServiceQueue>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ServiceQueue>(
        "SELECT id, project_id, name, description, filter_json, sort_by, auto_assign_mode,
                assignee_pool, last_assigned_index, position, created_at, updated_at
         FROM service_queues
         WHERE project_id = $1
         ORDER BY position ASC, name ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_queue(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<UpsertServiceQueueRequest>,
) -> Result<(StatusCode, Json<ServiceQueue>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError("Queue name is required".into()));
    }
    let mode = req
        .auto_assign_mode
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "manual" | "round_robin" | "least_loaded"))
        .unwrap_or_else(|| "manual".into());
    let sort_by = req
        .sort_by
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("sla_remaining");
    let filter_json = req.filter_json.unwrap_or_else(|| json!({}));
    let mut pool = req.assignee_pool.unwrap_or_default();
    let mut seen = HashSet::new();
    pool.retain(|id| seen.insert(*id));
    if mode != "manual" {
        let eligible: i64 = sqlx::query_scalar("SELECT count(*) FROM workspace_members m JOIN projects p ON p.workspace_id=m.workspace_id
            WHERE p.id=$1 AND m.user_id=ANY($2) AND m.role <> 'Viewer'
            AND (NOT p.is_private OR m.role IN ('Admin','Owner') OR EXISTS (SELECT FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=m.user_id))")
            .bind(project_id).bind(&pool).fetch_one(&state.pool).await?;
        if pool.is_empty() || eligible != pool.len() as i64 {
            return Err(AppError::ValidationError(
                "Select at least one eligible project agent".into(),
            ));
        }
    }
    let pool_json = json!(pool);

    let row = sqlx::query_as::<_, ServiceQueue>(
        "INSERT INTO service_queues
            (project_id, name, description, filter_json, sort_by, auto_assign_mode, assignee_pool, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, project_id, name, description, filter_json, sort_by, auto_assign_mode,
                   assignee_pool, last_assigned_index, position, created_at, updated_at",
    )
    .bind(project_id)
    .bind(name)
    .bind(req.description.as_deref().map(str::trim))
    .bind(&filter_json)
    .bind(sort_by)
    .bind(&mode)
    .bind(&pool_json)
    .bind(req.position.unwrap_or(0))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_queue(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, queue_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM service_queues WHERE id = $1 AND project_id = $2")
        .bind(queue_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Queue not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Serialize, FromRow)]
pub struct QueueIssueItem {
    pub id: Uuid,
    pub identifier: String,
    pub title: String,
    pub priority: String,
    pub status_name: String,
    pub status_category: String,
    pub assignee_id: Option<Uuid>,
    pub assignee_name: Option<String>,
    pub reporter_email: Option<String>,
    pub customer_org_name: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct BuiltinQueueQuery {
    pub preset: Option<String>,
    pub queue_id: Option<Uuid>,
}

pub async fn list_queue_issues(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Query(query): Query<BuiltinQueueQuery>,
) -> Result<Json<Vec<QueueIssueItem>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;

    let mut only_unassigned = false;
    let mut only_mine = false;
    let mut priority_filter: Option<String> = None;
    let mut status_name_filter: Option<String> = None;

    if let Some(qid) = query.queue_id {
        let filter: Option<Value> = sqlx::query_scalar(
            "SELECT filter_json FROM service_queues WHERE id = $1 AND project_id = $2",
        )
        .bind(qid)
        .bind(project_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        if let Some(obj) = filter.and_then(|v| v.as_object().cloned()) {
            only_unassigned = obj
                .get("unassigned")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            priority_filter = obj
                .get("priority")
                .and_then(Value::as_str)
                .map(str::to_owned);
            status_name_filter = obj
                .get("status_name")
                .and_then(Value::as_str)
                .map(str::to_owned);
        }
    } else if let Some(preset) = query.preset.as_deref() {
        match preset {
            "unassigned" => only_unassigned = true,
            "mine" => only_mine = true,
            "urgent" => priority_filter = Some("Urgent".into()),
            "waiting_customer" => status_name_filter = Some("Waiting for Customer".into()),
            _ => {}
        }
    }

    let rows = sqlx::query_as::<_, QueueIssueItem>(
        "SELECT i.id, (p.project_key || '-' || i.issue_number::text) AS identifier,
                i.title, i.priority, s.name AS status_name, s.category AS status_category,
                i.assignee_id, u.name AS assignee_name, i.reporter_email,
                co.name AS customer_org_name, i.created_at, i.updated_at
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         JOIN issue_statuses s ON s.id = i.status_id
         LEFT JOIN users u ON u.id = i.assignee_id
         LEFT JOIN customer_organizations co ON co.id = i.customer_org_id
         WHERE i.project_id = $1
           AND i.archived_at IS NULL
           AND s.category <> 'Done'
           AND ($2 = FALSE OR i.assignee_id IS NULL)
           AND ($3 = FALSE OR i.assignee_id = $4)
           AND ($5::text IS NULL OR LOWER(i.priority) = LOWER($5))
           AND ($6::text IS NULL OR LOWER(s.name) = LOWER($6))
         ORDER BY
           CASE LOWER(i.priority)
             WHEN 'urgent' THEN 0
             WHEN 'high' THEN 1
             WHEN 'medium' THEN 2
             WHEN 'low' THEN 3
             ELSE 4
           END ASC,
           i.created_at ASC
         LIMIT 200",
    )
    .bind(project_id)
    .bind(only_unassigned)
    .bind(only_mine)
    .bind(user.id)
    .bind(&priority_filter)
    .bind(&status_name_filter)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows))
}

// ---------------------------------------------------------------------------
// Canned Responses
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct CannedResponse {
    pub id: Uuid,
    pub project_id: Uuid,
    pub title: String,
    pub shortcut: Option<String>,
    pub body: String,
    pub category: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertCannedResponseRequest {
    pub title: String,
    pub shortcut: Option<String>,
    pub body: String,
    pub category: Option<String>,
}

pub async fn list_canned_responses(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<CannedResponse>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, CannedResponse>(
        "SELECT id, project_id, title, shortcut, body, category, created_at, updated_at
         FROM canned_responses
         WHERE project_id = $1
         ORDER BY category ASC, title ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_canned_response(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<UpsertCannedResponseRequest>,
) -> Result<(StatusCode, Json<CannedResponse>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let title = req.title.trim();
    let body = req.body.trim();
    if title.is_empty() || body.is_empty() {
        return Err(AppError::ValidationError(
            "Title and body are required".into(),
        ));
    }
    let category = req
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("General");

    let row = sqlx::query_as::<_, CannedResponse>(
        "INSERT INTO canned_responses (project_id, title, shortcut, body, category, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, project_id, title, shortcut, body, category, created_at, updated_at",
    )
    .bind(project_id)
    .bind(title)
    .bind(
        req.shortcut
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    )
    .bind(body)
    .bind(category)
    .bind(user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_canned_response(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, resp_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let res = sqlx::query("DELETE FROM canned_responses WHERE id = $1 AND project_id = $2")
        .bind(resp_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Canned response not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// CSAT Surveys (1–5 Star Post-Resolution Feedback & Analytics)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct CsatSurvey {
    pub id: Uuid,
    pub issue_id: Uuid,
    pub project_id: Uuid,
    pub token: String,
    pub customer_email: Option<String>,
    pub rating: Option<i32>,
    pub feedback: Option<String>,
    pub submitted_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

pub async fn create_csat_for_issue(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
) -> Result<(StatusCode, Json<CsatSurvey>), AppError> {
    let (workspace_id, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;

    let issue_row: Option<(String, i32, String, Option<String>)> = sqlx::query_as(
        "SELECT p.project_key, i.issue_number, i.title, i.reporter_email
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         WHERE i.id = $1 AND i.project_id = $2 AND i.archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((project_key, issue_num, title, reporter_email)) = issue_row else {
        return Err(AppError::NotFound("Issue not found".into()));
    };

    let token = generate_random_token(20);
    let survey = sqlx::query_as::<_, CsatSurvey>(
        "INSERT INTO csat_surveys (issue_id, project_id, token, customer_email)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (issue_id) DO UPDATE SET customer_email = EXCLUDED.customer_email
         RETURNING id, issue_id, project_id, token, customer_email, rating, feedback, submitted_at, created_at",
    )
    .bind(issue_id)
    .bind(project_id)
    .bind(&token)
    .bind(&reporter_email)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if let Some(email) = reporter_email {
        let pool = state.pool.clone();
        let origin = state.config.client_origin.trim_end_matches('/').to_owned();
        let survey_url = format!("{origin}/csat/{}", survey.token);
        let subject = format!("How did we do on [{project_key}-{issue_num}] {title}?");
        let body = format!(
            "Your request [{project_key}-{issue_num}] has been updated.\n\nPlease take 10 seconds to rate our support (1-5 stars):\n{survey_url}"
        );
        tokio::spawn(async move {
            let _ = crate::domain::workspaces::email::send_workspace_email(
                &pool,
                workspace_id,
                &email,
                &subject,
                &body,
                false,
            )
            .await;
        });
    }

    Ok((StatusCode::CREATED, Json(survey)))
}

#[derive(Debug, Serialize, FromRow)]
pub struct PublicCsatInfo {
    pub token: String,
    pub identifier: String,
    pub title: String,
    pub project_name: String,
    pub rating: Option<i32>,
    pub feedback: Option<String>,
    pub submitted_at: Option<DateTime<Utc>>,
}

pub async fn get_public_csat(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Json<PublicCsatInfo>, AppError> {
    let row = sqlx::query_as::<_, PublicCsatInfo>(
        "SELECT cs.token, (p.project_key || '-' || i.issue_number::text) AS identifier,
                i.title, p.name AS project_name, cs.rating, cs.feedback, cs.submitted_at
         FROM csat_surveys cs
         JOIN issues i ON i.id = cs.issue_id
         JOIN projects p ON p.id = cs.project_id
         WHERE cs.token = $1",
    )
    .bind(token.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Survey not found".into()))?;
    Ok(Json(row))
}

#[derive(Debug, Deserialize)]
pub struct SubmitCsatRequest {
    pub rating: i32,
    pub feedback: Option<String>,
}

pub async fn submit_public_csat(
    State(state): State<AppState>,
    Path(token): Path<String>,
    Json(req): Json<SubmitCsatRequest>,
) -> Result<Json<Value>, AppError> {
    if !(1..=5).contains(&req.rating) {
        return Err(AppError::ValidationError(
            "Rating must be between 1 and 5".into(),
        ));
    }
    let feedback = req
        .feedback
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(2000).collect::<String>());
    let res = sqlx::query(
        "UPDATE csat_surveys
         SET rating = $1, feedback = $2, submitted_at = NOW()
         WHERE token = $3",
    )
    .bind(req.rating)
    .bind(&feedback)
    .bind(token.trim())
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Survey not found".into()));
    }
    Ok(Json(json!({ "ok": true, "rating": req.rating })))
}

#[derive(Debug, Serialize)]
pub struct CsatSummaryResponse {
    pub total_sent: usize,
    pub total_responses: usize,
    pub average_rating: f64,
    pub positive_percent: f64,
    pub distribution: [usize; 5],
    pub recent: Vec<CsatSurvey>,
}

pub async fn get_csat_summary(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<CsatSummaryResponse>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, CsatSurvey>(
        "SELECT id, issue_id, project_id, token, customer_email, rating, feedback, submitted_at, created_at
         FROM csat_surveys
         WHERE project_id = $1
         ORDER BY COALESCE(submitted_at, created_at) DESC
         LIMIT 200",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let total_sent = rows.len();
    let mut dist = [0usize; 5];
    let mut sum = 0i64;
    let mut resp_count = 0usize;
    let mut positive = 0usize;

    for r in &rows {
        if let Some(rating) = r.rating {
            if (1..=5).contains(&rating) {
                dist[(rating - 1) as usize] += 1;
                sum += i64::from(rating);
                resp_count += 1;
                if rating >= 4 {
                    positive += 1;
                }
            }
        }
    }

    let average_rating = if resp_count == 0 {
        0.0
    } else {
        ((sum as f64 / resp_count as f64) * 100.0).round() / 100.0
    };
    let positive_percent = if resp_count == 0 {
        0.0
    } else {
        ((positive as f64 / resp_count as f64) * 1000.0).round() / 10.0
    };

    Ok(Json(CsatSummaryResponse {
        total_sent,
        total_responses: resp_count,
        average_rating,
        positive_percent,
        distribution: dist,
        recent: rows.into_iter().take(25).collect(),
    }))
}

// ---------------------------------------------------------------------------
// Knowledge Base Deflection & Customer Virtual Agent
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct KbSuggestQuery {
    pub q: String,
}

#[derive(Debug, Serialize, FromRow)]
pub struct KbArticleSuggestion {
    pub id: Uuid,
    pub title: String,
    pub excerpt: String,
    pub share_token: Option<String>,
    pub updated_at: DateTime<Utc>,
}

pub async fn portal_kb_suggest(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Query(query): Query<KbSuggestQuery>,
) -> Result<Json<Vec<KbArticleSuggestion>>, AppError> {
    let project_id: Uuid = sqlx::query_scalar(
        "SELECT sp.project_id
         FROM service_portals sp
         JOIN projects p ON p.id = sp.project_id
         WHERE sp.slug = $1 AND sp.enabled = TRUE AND sp.kb_enabled = TRUE AND p.archived_at IS NULL",
    )
    .bind(slug.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Portal knowledge base unavailable".into()))?;

    let q = query.q.trim();
    if q.is_empty() {
        return Ok(Json(Vec::new()));
    }
    let pattern = format!("%{q}%");
    let rows = sqlx::query_as::<_, KbArticleSuggestion>(
        "SELECT id, title,
                LEFT(REGEXP_REPLACE(COALESCE(content, ''), '<[^>]+>', ' ', 'g'), 280) AS excerpt,
                share_token, updated_at
         FROM project_docs
         WHERE project_id = $1
           AND share_enabled = TRUE
           AND (title ILIKE $2 OR content ILIKE $2)
         ORDER BY CASE WHEN title ILIKE $2 THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 5",
    )
    .bind(project_id)
    .bind(&pattern)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows))
}

#[derive(Debug, Deserialize)]
pub struct RecordDeflectionRequest {
    pub query: String,
    pub doc_id: Option<Uuid>,
    pub customer_email: Option<String>,
    pub deflected: bool,
    pub source: Option<String>,
}

pub async fn portal_kb_deflect(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(req): Json<RecordDeflectionRequest>,
) -> Result<StatusCode, AppError> {
    let project_id: Uuid = sqlx::query_scalar(
        "SELECT sp.project_id
         FROM service_portals sp
         WHERE sp.slug = $1 AND sp.enabled = TRUE",
    )
    .bind(slug.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Portal not found".into()))?;

    let src = req
        .source
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("portal_search");
    sqlx::query(
        "INSERT INTO kb_deflections (project_id, query, doc_id, customer_email, deflected, source)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(project_id)
    .bind(req.query.trim().chars().take(500).collect::<String>())
    .bind(req.doc_id)
    .bind(req.customer_email.as_deref().map(str::trim))
    .bind(req.deflected)
    .bind(src)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(StatusCode::CREATED)
}

#[derive(Debug, Deserialize)]
pub struct VirtualAgentAskRequest {
    pub question: String,
    pub customer_email: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct VirtualAgentAskResponse {
    pub answer: String,
    pub articles: Vec<KbArticleSuggestion>,
    pub should_escalate: bool,
}

pub async fn portal_virtual_agent_ask(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(req): Json<VirtualAgentAskRequest>,
) -> Result<Json<VirtualAgentAskResponse>, AppError> {
    let project_id: Uuid = sqlx::query_scalar(
        "SELECT sp.project_id
         FROM service_portals sp
         JOIN projects p ON p.id = sp.project_id
         WHERE sp.slug = $1
           AND sp.enabled = TRUE
           AND sp.virtual_agent_enabled = TRUE
           AND p.archived_at IS NULL",
    )
    .bind(slug.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Virtual agent unavailable".into()))?;

    let question = req.question.trim();
    if question.is_empty() {
        return Err(AppError::ValidationError("Question is required".into()));
    }

    // Match individual keywords (3+ chars) against shared Knowledge Base docs.
    let keywords: Vec<String> = question
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3)
        .take(5)
        .map(|w| format!("%{w}%"))
        .collect();
    let primary = keywords
        .first()
        .cloned()
        .unwrap_or_else(|| format!("%{question}%"));

    let articles = sqlx::query_as::<_, KbArticleSuggestion>(
        "SELECT id, title,
                LEFT(REGEXP_REPLACE(COALESCE(content, ''), '<[^>]+>', ' ', 'g'), 400) AS excerpt,
                share_token, updated_at
         FROM project_docs
         WHERE project_id = $1
           AND share_enabled = TRUE
           AND (title ILIKE $2 OR content ILIKE $2)
         ORDER BY CASE WHEN title ILIKE $2 THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 3",
    )
    .bind(project_id)
    .bind(&primary)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let (answer, should_escalate) = if let Some(top) = articles.first() {
        let snippet = top.excerpt.trim();
        (
            format!(
                "Based on our knowledge base article **{}**:\n\n{}\n\nDid this solve your question, or would you like to submit a support request?",
                top.title, snippet
            ),
            false,
        )
    } else {
        (
            "I couldn't find an exact knowledge base article for that question. You can raise a support request below and our team will help you right away.".into(),
            true,
        )
    };

    let _ = sqlx::query(
        "INSERT INTO kb_deflections (project_id, query, doc_id, customer_email, deflected, source)
         VALUES ($1, $2, $3, $4, $5, 'virtual_agent')",
    )
    .bind(project_id)
    .bind(question.chars().take(500).collect::<String>())
    .bind(articles.first().map(|a| a.id))
    .bind(req.customer_email.as_deref().map(str::trim))
    .bind(!should_escalate)
    .execute(&state.pool)
    .await;

    Ok(Json(VirtualAgentAskResponse {
        answer,
        articles,
        should_escalate,
    }))
}

#[derive(Debug, Serialize)]
pub struct KbAnalyticsResponse {
    pub total_queries: i64,
    pub total_deflected: i64,
    pub deflection_rate_percent: f64,
}

pub async fn get_kb_analytics(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<KbAnalyticsResponse>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let (total, deflected): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COUNT(*) FILTER (WHERE deflected = TRUE)
         FROM kb_deflections
         WHERE project_id = $1 AND created_at >= $2",
    )
    .bind(project_id)
    .bind(Utc::now() - Duration::days(30))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let rate = if total == 0 {
        0.0
    } else {
        ((deflected as f64 / total as f64) * 1000.0).round() / 10.0
    };

    Ok(Json(KbAnalyticsResponse {
        total_queries: total,
        total_deflected: deflected,
        deflection_rate_percent: rate,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn business_hours_skips_nights_weekends_and_holidays() {
        // Friday 2026-01-02 16:00 UTC -> Monday 2026-01-05 10:00 UTC
        // Friday 16:00-17:00 = 60m, Sat/Sun = 0m, Monday 09:00-10:00 = 60m => 120m
        let start = Utc.with_ymd_and_hms(2026, 1, 2, 16, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2026, 1, 5, 10, 0, 0).unwrap();
        let mins =
            compute_business_minutes(start, end, &[1, 2, 3, 4, 5], 9, 17, &HashSet::new(), 0);
        assert_eq!(mins, 120);

        // With Monday as a holiday and 15m paused -> 60 - 15 = 45m
        let mut holidays = HashSet::new();
        holidays.insert("2026-01-05".to_string());
        let mins_holiday =
            compute_business_minutes(start, end, &[1, 2, 3, 4, 5], 9, 17, &holidays, 900);
        assert_eq!(mins_holiday, 45);
    }
}
