use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

#[derive(Serialize, FromRow)]
pub struct TicketTime {
    original_estimate_minutes: Option<i32>,
    logged_seconds: i64,
    started_at: Option<DateTime<Utc>>,
    server_time: DateTime<Utc>,
}

async fn require_access(
    pool: &PgPool,
    issue_id: Uuid,
    user_id: Uuid,
    write: bool,
) -> Result<(), AppError> {
    let (workspace, role): (Uuid, String) = sqlx::query_as(
        "SELECT project.workspace_id, member.role
         FROM issues issue
         JOIN projects project ON project.id = issue.project_id
         JOIN workspace_members member ON member.workspace_id = project.workspace_id
         WHERE issue.id = $1
           AND issue.archived_at IS NULL
           AND project.archived_at IS NULL
           AND member.user_id = $2
           AND (
               NOT project.is_private
               OR member.role IN ('Owner', 'Admin')
               OR EXISTS (
                   SELECT 1 FROM project_members pm
                   WHERE pm.project_id = project.id AND pm.user_id = $2
               )
           )",
    )
    .bind(issue_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Issue not found or access denied".into()))?;

    if write {
        if role == "Viewer" {
            return Err(AppError::Forbidden(
                "Edit access required to track time".into(),
            ));
        }
        crate::domain::workspaces::configuration::permit(pool, workspace, &role, "edit_issues")
            .await?;
    }
    Ok(())
}

async fn current(
    pool: &PgPool,
    issue_id: Uuid,
    user_id: Uuid,
) -> Result<Json<TicketTime>, AppError> {
    Ok(Json(
        sqlx::query_as(
            "SELECT (SELECT original_minutes FROM issue_time_estimates WHERE issue_id = $1) AS original_estimate_minutes,
                    COALESCE(FLOOR(SUM(EXTRACT(EPOCH FROM (stopped_at - started_at)))), 0)::bigint AS logged_seconds,
                    MAX(started_at) FILTER (WHERE user_id = $2 AND stopped_at IS NULL) AS started_at,
                    clock_timestamp() AS server_time
             FROM issue_time_entries WHERE issue_id = $1",
        )
        .bind(issue_id)
        .bind(user_id)
        .fetch_one(pool)
        .await?,
    ))
}

pub async fn read(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue_id): Path<Uuid>,
) -> Result<Json<TicketTime>, AppError> {
    require_access(&state.pool, issue_id, user.id, false).await?;
    current(&state.pool, issue_id, user.id).await
}

pub async fn set_estimate(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue_id): Path<Uuid>,
    Json(minutes): Json<Option<i32>>,
) -> Result<Json<TicketTime>, AppError> {
    require_access(&state.pool, issue_id, user.id, true).await?;
    if let Some(minutes) = minutes {
        if minutes < 0 {
            return Err(AppError::BadRequest(
                "Estimate must be zero or more minutes".into(),
            ));
        }
        sqlx::query(
            "INSERT INTO issue_time_estimates (issue_id, original_minutes) VALUES ($1, $2)
             ON CONFLICT (issue_id) DO UPDATE SET original_minutes = EXCLUDED.original_minutes",
        )
        .bind(issue_id)
        .bind(minutes)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query("DELETE FROM issue_time_estimates WHERE issue_id = $1")
            .bind(issue_id)
            .execute(&state.pool)
            .await?;
    }
    current(&state.pool, issue_id, user.id).await
}

/// Locks the issue and its project against archiving for the rest of the transaction.
/// The project is locked first: an import holds the project and then updates the issue,
/// so the opposite order would deadlock with it.
async fn lock_for_timer(
    tx: &mut Transaction<'_, Postgres>,
    issue_id: Uuid,
) -> Result<(), AppError> {
    let unavailable = || AppError::NotFound("Issue is unavailable".into());
    // Which project to lock; nothing is locked by this read.
    let project: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id = $1")
        .bind(issue_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(unavailable)?;
    sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM projects WHERE id = $1 AND archived_at IS NULL FOR SHARE",
    )
    .bind(project)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(unavailable)?;
    sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL
         FOR SHARE",
    )
    .bind(issue_id)
    .bind(project)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(unavailable)?;
    Ok(())
}

pub async fn start(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue_id): Path<Uuid>,
) -> Result<Json<TicketTime>, AppError> {
    require_access(&state.pool, issue_id, user.id, true).await?;
    let mut tx = state.pool.begin().await?;
    lock_for_timer(&mut tx, issue_id).await?;

    // Close timers on tickets the user can no longer access before reserving a new one.
    sqlx::query(
        "UPDATE issue_time_entries entry SET stopped_at = GREATEST(started_at, clock_timestamp())
         WHERE entry.user_id = $1 AND entry.stopped_at IS NULL AND NOT EXISTS (
           SELECT 1 FROM issues issue
           JOIN projects project ON project.id = issue.project_id
           JOIN workspace_members member ON member.workspace_id = project.workspace_id
           WHERE issue.id = entry.issue_id AND issue.archived_at IS NULL AND project.archived_at IS NULL
             AND member.user_id = $1 AND member.role <> 'Viewer'
         )",
    )
    .bind(user.id)
    .execute(&mut *tx)
    .await?;

    let inserted = sqlx::query(
        "INSERT INTO issue_time_entries (issue_id, user_id) VALUES ($1, $2)
         ON CONFLICT (user_id) WHERE stopped_at IS NULL DO NOTHING",
    )
    .bind(issue_id)
    .bind(user.id)
    .execute(&mut *tx)
    .await?;
    if inserted.rows_affected() == 0 {
        let running = sqlx::query_scalar::<_, Uuid>(
            "SELECT issue_id FROM issue_time_entries WHERE user_id = $1 AND stopped_at IS NULL",
        )
        .bind(user.id)
        .fetch_optional(&mut *tx)
        .await?;
        if running != Some(issue_id) {
            return Err(AppError::Conflict(
                "Another ticket has a running timer. Stop it before starting a new one.".into(),
            ));
        }
    }
    tx.commit().await?;
    current(&state.pool, issue_id, user.id).await
}

pub async fn stop(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue_id): Path<Uuid>,
) -> Result<Json<TicketTime>, AppError> {
    require_access(&state.pool, issue_id, user.id, false).await?;
    sqlx::query(
        "UPDATE issue_time_entries SET stopped_at = GREATEST(started_at, clock_timestamp())
         WHERE issue_id = $1 AND user_id = $2 AND stopped_at IS NULL",
    )
    .bind(issue_id)
    .bind(user.id)
    .execute(&state.pool)
    .await?;
    current(&state.pool, issue_id, user.id).await
}

#[derive(Debug, Serialize, FromRow)]
pub struct WorklogEntry {
    pub id: i64,
    pub issue_id: Uuid,
    pub user_id: Option<Uuid>,
    pub user_name: String,
    pub started_at: DateTime<Utc>,
    pub stopped_at: Option<DateTime<Utc>>,
    pub duration_seconds: i64,
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ManualWorklogRequest {
    pub minutes: i32,
    pub note: Option<String>,
    pub started_at: Option<DateTime<Utc>>,
}

pub async fn list_entries(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue_id): Path<Uuid>,
) -> Result<Json<Vec<WorklogEntry>>, AppError> {
    require_access(&state.pool, issue_id, user.id, false).await?;
    let rows = sqlx::query_as::<_, WorklogEntry>(
        r#"
        SELECT e.id,
               e.issue_id,
               e.user_id,
               COALESCE(u.name, 'Unknown') AS user_name,
               e.started_at,
               e.stopped_at,
               COALESCE(FLOOR(EXTRACT(EPOCH FROM (COALESCE(e.stopped_at, clock_timestamp()) - e.started_at))), 0)::bigint AS duration_seconds,
               e.note
        FROM issue_time_entries e
        LEFT JOIN users u ON u.id = e.user_id
        WHERE e.issue_id = $1
        ORDER BY e.started_at DESC
        LIMIT 100
        "#,
    )
    .bind(issue_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn log_manual(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue_id): Path<Uuid>,
    Json(payload): Json<ManualWorklogRequest>,
) -> Result<(StatusCode, Json<TicketTime>), AppError> {
    require_access(&state.pool, issue_id, user.id, true).await?;
    if payload.minutes <= 0 || payload.minutes > 24 * 60 * 14 {
        return Err(AppError::ValidationError(
            "Minutes must be between 1 and 20160".into(),
        ));
    }
    let end_at = payload
        .started_at
        .map(|s| s + Duration::minutes(i64::from(payload.minutes)))
        .unwrap_or_else(Utc::now);
    let start_at = payload
        .started_at
        .unwrap_or_else(|| end_at - Duration::minutes(i64::from(payload.minutes)));
    let note = payload
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(500).collect::<String>());

    sqlx::query(
        "INSERT INTO issue_time_entries (issue_id, user_id, started_at, stopped_at, note)
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(issue_id)
    .bind(user.id)
    .bind(start_at)
    .bind(end_at)
    .bind(note)
    .execute(&state.pool)
    .await?;

    Ok((
        StatusCode::CREATED,
        current(&state.pool, issue_id, user.id).await?,
    ))
}

pub async fn delete_entry(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((issue_id, entry_id)): Path<(Uuid, i64)>,
) -> Result<StatusCode, AppError> {
    require_access(&state.pool, issue_id, user.id, true).await?;
    let res = sqlx::query(
        "DELETE FROM issue_time_entries
         WHERE id = $1 AND issue_id = $2
           AND (user_id = $3 OR EXISTS (
                SELECT 1 FROM issues i
                JOIN projects p ON p.id = i.project_id
                JOIN workspace_members wm ON wm.workspace_id = p.workspace_id
                WHERE i.id = $2 AND wm.user_id = $3 AND wm.role IN ('Owner', 'Admin')
           ))",
    )
    .bind(entry_id)
    .bind(issue_id)
    .bind(user.id)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Worklog entry not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}
