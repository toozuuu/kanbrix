use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{FromRow, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

#[derive(Debug, Serialize)]
pub struct SprintScopeItem {
    pub issue_id: Uuid,
    pub identifier: String,
    pub title: String,
    pub status_name: String,
    pub status_category: String,
    pub story_points: i32,
    pub scope_status: String, // "committed" | "added" | "removed"
    pub completed: bool,
}

#[derive(Debug, Serialize)]
pub struct SprintScopeReport {
    pub sprint_id: Uuid,
    pub sprint_name: String,
    pub sprint_status: String,
    pub start_date: Option<DateTime<Utc>>,
    pub end_date: Option<DateTime<Utc>>,
    pub committed_count: usize,
    pub committed_points: i64,
    pub added_count: usize,
    pub added_points: i64,
    pub removed_count: usize,
    pub removed_points: i64,
    pub completed_count: usize,
    pub completed_points: i64,
    pub incomplete_count: usize,
    pub incomplete_points: i64,
    pub completion_percent: i64,
    pub scope_creep_percent: i64,
    pub items: Vec<SprintScopeItem>,
}

/// Snapshot all issues currently assigned to `sprint_id` as `committed` when the sprint starts.
pub async fn record_sprint_commitment(
    pool: &PgPool,
    sprint_id: Uuid,
    actor_id: Uuid,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        INSERT INTO sprint_scope_events (sprint_id, issue_id, event_type, story_points, actor_id)
        SELECT $1, i.id, 'committed', i.story_points, $2
        FROM issues i
        WHERE i.sprint_id = $1
          AND i.archived_at IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM sprint_scope_events e
              WHERE e.sprint_id = $1 AND e.issue_id = i.id AND e.event_type = 'committed'
          )
        "#,
    )
    .bind(sprint_id)
    .bind(actor_id)
    .execute(pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(())
}

/// Record mid-sprint `added` or `removed` events whenever an issue's sprint changes on an active sprint.
pub async fn record_sprint_change(
    tx: &mut Transaction<'_, Postgres>,
    issue_id: Uuid,
    old_sprint_id: Option<Uuid>,
    new_sprint_id: Option<Uuid>,
    story_points: Option<i32>,
    actor_id: Uuid,
) -> Result<(), AppError> {
    if old_sprint_id == new_sprint_id {
        return Ok(());
    }
    if let Some(prev) = old_sprint_id {
        let is_active: bool =
            sqlx::query_scalar("SELECT status = 'active' FROM sprints WHERE id = $1")
                .bind(prev)
                .fetch_optional(&mut **tx)
                .await
                .map_err(AppError::DatabaseError)?
                .unwrap_or(false);
        if is_active {
            sqlx::query(
                "INSERT INTO sprint_scope_events (sprint_id, issue_id, event_type, story_points, actor_id)
                 VALUES ($1, $2, 'removed', $3, $4)",
            )
            .bind(prev)
            .bind(issue_id)
            .bind(story_points)
            .bind(actor_id)
            .execute(&mut **tx)
            .await
            .map_err(AppError::DatabaseError)?;
        }
    }
    if let Some(next) = new_sprint_id {
        let is_active: bool =
            sqlx::query_scalar("SELECT status = 'active' FROM sprints WHERE id = $1")
                .bind(next)
                .fetch_optional(&mut **tx)
                .await
                .map_err(AppError::DatabaseError)?
                .unwrap_or(false);
        if is_active {
            sqlx::query(
                "INSERT INTO sprint_scope_events (sprint_id, issue_id, event_type, story_points, actor_id)
                 VALUES ($1, $2, 'added', $3, $4)",
            )
            .bind(next)
            .bind(issue_id)
            .bind(story_points)
            .bind(actor_id)
            .execute(&mut **tx)
            .await
            .map_err(AppError::DatabaseError)?;
        }
    }
    Ok(())
}

#[derive(FromRow)]
struct SprintMetaRow {
    id: Uuid,
    name: String,
    status: String,
    start_date: Option<DateTime<Utc>>,
    end_date: Option<DateTime<Utc>>,
}

#[derive(FromRow)]
struct CurrentIssueRow {
    id: Uuid,
    project_key: String,
    issue_number: i32,
    title: String,
    status_name: String,
    status_category: String,
    story_points: Option<i32>,
    in_sprint: bool,
    was_committed: bool,
    was_added: bool,
    was_removed: bool,
}

pub async fn get_scope_report(
    auth_user: AuthenticatedUser,
    Path(sprint_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<SprintScopeReport>, AppError> {
    let sprint: SprintMetaRow = sqlx::query_as(
        r#"
        SELECT s.id, s.name, s.status, s.start_date, s.end_date
        FROM sprints s
        JOIN projects p ON p.id = s.project_id
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id
        WHERE s.id = $1
          AND wm.user_id = $2
          AND (
              NOT p.is_private
              OR wm.role IN ('Owner', 'Admin')
              OR EXISTS (
                  SELECT 1 FROM project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = $2
              )
          )
        "#,
    )
    .bind(sprint_id)
    .bind(auth_user.id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Sprint not found or access denied".into()))?;

    let rows: Vec<CurrentIssueRow> = sqlx::query_as(
        r#"
        WITH involved AS (
            SELECT id AS issue_id FROM issues WHERE sprint_id = $1 AND archived_at IS NULL
            UNION
            SELECT issue_id FROM sprint_scope_events WHERE sprint_id = $1
        )
        SELECT i.id,
               p.project_key,
               i.issue_number,
               i.title,
               st.name AS status_name,
               st.category AS status_category,
               i.story_points,
               (i.sprint_id = $1) AS in_sprint,
               EXISTS(
                   SELECT 1 FROM sprint_scope_events e
                   WHERE e.sprint_id = $1 AND e.issue_id = i.id AND e.event_type = 'committed'
               ) AS was_committed,
               EXISTS(
                   SELECT 1 FROM sprint_scope_events e
                   WHERE e.sprint_id = $1 AND e.issue_id = i.id AND e.event_type = 'added'
               ) AS was_added,
               EXISTS(
                   SELECT 1 FROM sprint_scope_events e
                   WHERE e.sprint_id = $1 AND e.issue_id = i.id AND e.event_type = 'removed'
               ) AS was_removed
        FROM involved inv
        JOIN issues i ON i.id = inv.issue_id AND i.archived_at IS NULL
        JOIN projects p ON p.id = i.project_id
        JOIN issue_statuses st ON st.id = i.status_id
        ORDER BY i.issue_number ASC
        "#,
    )
    .bind(sprint_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut committed_count = 0usize;
    let mut committed_points = 0i64;
    let mut added_count = 0usize;
    let mut added_points = 0i64;
    let mut removed_count = 0usize;
    let mut removed_points = 0i64;
    let mut completed_count = 0usize;
    let mut completed_points = 0i64;
    let mut incomplete_count = 0usize;
    let mut incomplete_points = 0i64;
    let mut items = Vec::with_capacity(rows.len());

    for r in rows {
        let pts = i64::from(r.story_points.unwrap_or(0).max(0));
        let completed = r.status_category.eq_ignore_ascii_case("Done");
        let scope_status = if !r.in_sprint && r.was_removed {
            removed_count += 1;
            removed_points += pts;
            if r.was_committed {
                committed_count += 1;
                committed_points += pts;
            }
            "removed"
        } else if r.was_added && !r.was_committed {
            added_count += 1;
            added_points += pts;
            if completed {
                completed_count += 1;
                completed_points += pts;
            } else {
                incomplete_count += 1;
                incomplete_points += pts;
            }
            "added"
        } else {
            committed_count += 1;
            committed_points += pts;
            if completed {
                completed_count += 1;
                completed_points += pts;
            } else {
                incomplete_count += 1;
                incomplete_points += pts;
            }
            "committed"
        };

        items.push(SprintScopeItem {
            issue_id: r.id,
            identifier: format!("{}-{}", r.project_key, r.issue_number),
            title: r.title,
            status_name: r.status_name,
            status_category: r.status_category,
            story_points: r.story_points.unwrap_or(0),
            scope_status: scope_status.to_string(),
            completed,
        });
    }

    let total_active = completed_count + incomplete_count;
    let completion_percent = if total_active == 0 {
        0
    } else {
        ((completed_count as i64) * 100) / (total_active as i64)
    };
    let scope_creep_percent = if committed_count == 0 {
        0
    } else {
        ((added_count as i64) * 100) / (committed_count as i64)
    };

    Ok(Json(SprintScopeReport {
        sprint_id: sprint.id,
        sprint_name: sprint.name,
        sprint_status: sprint.status,
        start_date: sprint.start_date,
        end_date: sprint.end_date,
        committed_count,
        committed_points,
        added_count,
        added_points,
        removed_count,
        removed_points,
        completed_count,
        completed_points,
        incomplete_count,
        incomplete_points,
        completion_percent,
        scope_creep_percent,
        items,
    }))
}
