use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};
use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub struct PortfolioProjectSummary {
    pub project_id: Uuid,
    pub project_key: String,
    pub name: String,
    pub is_private: bool,
    pub total_issues: i64,
    pub todo_issues: i64,
    pub in_progress_issues: i64,
    pub done_issues: i64,
    pub overdue_issues: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub struct PortfolioWorkloadItem {
    pub user_id: Option<Uuid>,
    pub name: String,
    pub open_issues: i64,
    pub overdue_issues: i64,
}

#[derive(Debug, Serialize, FromRow)]
pub struct PortfolioReleaseItem {
    pub id: Uuid,
    pub project_id: Uuid,
    pub project_key: String,
    pub project_name: String,
    pub name: String,
    pub status: String,
    pub release_date: Option<DateTime<Utc>>,
    pub issue_count: i64,
}

#[derive(Debug, Serialize)]
pub struct WorkspacePortfolioResponse {
    pub total_projects: usize,
    pub total_open: i64,
    pub total_in_progress: i64,
    pub total_done: i64,
    pub total_overdue: i64,
    pub projects: Vec<PortfolioProjectSummary>,
    pub workload: Vec<PortfolioWorkloadItem>,
    pub upcoming_releases: Vec<PortfolioReleaseItem>,
}

pub async fn get_portfolio(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<WorkspacePortfolioResponse>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, user.id).await?;

    let projects = sqlx::query_as::<_, PortfolioProjectSummary>(
        "SELECT p.id AS project_id, p.project_key, p.name, p.is_private,
                COUNT(i.id)::bigint AS total_issues,
                COUNT(i.id) FILTER (WHERE s.category IN ('Backlog', 'Todo'))::bigint AS todo_issues,
                COUNT(i.id) FILTER (WHERE s.category IN ('InProgress', 'InReview'))::bigint AS in_progress_issues,
                COUNT(i.id) FILTER (WHERE s.category = 'Done')::bigint AS done_issues,
                COUNT(i.id) FILTER (
                    WHERE s.category <> 'Done' AND i.due_date IS NOT NULL AND i.due_date < NOW()
                )::bigint AS overdue_issues
         FROM projects p
         JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
         LEFT JOIN issues i ON i.project_id = p.id AND i.archived_at IS NULL
         LEFT JOIN issue_statuses s ON s.id = i.status_id
         WHERE p.workspace_id = $1
           AND p.archived_at IS NULL
           AND (
               NOT p.is_private
               OR wm.role IN ('Owner', 'Admin')
               OR EXISTS (
                   SELECT 1 FROM project_members pm
                   WHERE pm.project_id = p.id AND pm.user_id = $2
               )
           )
         GROUP BY p.id
         ORDER BY p.created_at ASC",
    )
    .bind(workspace_id)
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let workload = sqlx::query_as::<_, PortfolioWorkloadItem>(
        "SELECT i.assignee_id AS user_id,
                COALESCE(u.name, 'Unassigned') AS name,
                COUNT(i.id)::bigint AS open_issues,
                COUNT(i.id) FILTER (WHERE i.due_date IS NOT NULL AND i.due_date < NOW())::bigint AS overdue_issues
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
         JOIN issue_statuses s ON s.id = i.status_id
         LEFT JOIN users u ON u.id = i.assignee_id
         WHERE p.workspace_id = $1
           AND p.archived_at IS NULL
           AND i.archived_at IS NULL
           AND s.category <> 'Done'
           AND (
               NOT p.is_private
               OR wm.role IN ('Owner', 'Admin')
               OR EXISTS (
                   SELECT 1 FROM project_members pm
                   WHERE pm.project_id = p.id AND pm.user_id = $2
               )
           )
         GROUP BY i.assignee_id, u.name
         ORDER BY open_issues DESC
         LIMIT 25",
    )
    .bind(workspace_id)
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let upcoming_releases = sqlx::query_as::<_, PortfolioReleaseItem>(
        "SELECT r.id, r.project_id, p.project_key, p.name AS project_name, r.name, r.status,
                r.release_date,
                COUNT(i.id)::bigint AS issue_count
         FROM project_releases r
         JOIN projects p ON p.id = r.project_id
         JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
         LEFT JOIN issues i ON i.release_id = r.id AND i.archived_at IS NULL
         WHERE p.workspace_id = $1
           AND p.archived_at IS NULL
           AND r.status <> 'archived'
           AND (
               NOT p.is_private
               OR wm.role IN ('Owner', 'Admin')
               OR EXISTS (
                   SELECT 1 FROM project_members pm
                   WHERE pm.project_id = p.id AND pm.user_id = $2
               )
           )
         GROUP BY r.id, p.project_key, p.name
         ORDER BY r.release_date ASC NULLS LAST, r.created_at DESC
         LIMIT 12",
    )
    .bind(workspace_id)
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let total_in_progress: i64 = projects.iter().map(|p| p.in_progress_issues).sum();
    let total_done: i64 = projects.iter().map(|p| p.done_issues).sum();
    let total_open: i64 = projects
        .iter()
        .map(|p| p.todo_issues + p.in_progress_issues)
        .sum();
    let total_overdue: i64 = projects.iter().map(|p| p.overdue_issues).sum();

    Ok(Json(WorkspacePortfolioResponse {
        total_projects: projects.len(),
        total_open,
        total_in_progress,
        total_done,
        total_overdue,
        projects,
        workload,
        upcoming_releases,
    }))
}

#[derive(Debug, Serialize, FromRow)]
pub struct CrossProjectBoardIssue {
    pub id: Uuid,
    pub project_id: Uuid,
    pub project_key: String,
    pub project_name: String,
    pub identifier: String,
    pub title: String,
    pub r#type: String,
    pub priority: String,
    pub status_id: Uuid,
    pub status_name: String,
    pub status_category: String,
    pub assignee_name: Option<String>,
    pub story_points: Option<i32>,
    pub due_date: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

pub async fn get_cross_project_board(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<CrossProjectBoardIssue>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, user.id).await?;

    let rows = sqlx::query_as::<_, CrossProjectBoardIssue>(
        r#"
        SELECT i.id,
               p.id AS project_id,
               p.project_key,
               p.name AS project_name,
               (p.project_key || '-' || i.issue_number::text) AS identifier,
               i.title,
               i.type,
               i.priority,
               i.status_id,
               s.name AS status_name,
               s.category AS status_category,
               u.name AS assignee_name,
               i.story_points,
               i.due_date,
               i.updated_at
        FROM issues i
        JOIN projects p ON p.id = i.project_id
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
        JOIN issue_statuses s ON s.id = i.status_id
        LEFT JOIN users u ON u.id = i.assignee_id
        WHERE p.workspace_id = $1
          AND p.archived_at IS NULL
          AND i.archived_at IS NULL
          AND (
              NOT p.is_private
              OR wm.role IN ('Owner', 'Admin')
              OR EXISTS (
                  SELECT 1 FROM project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = $2
              )
          )
          AND (
              i.security_level = 'workspace'
              OR (i.security_level = 'members' AND wm.role <> 'Viewer')
              OR (i.security_level = 'admins' AND wm.role IN ('Owner', 'Admin'))
          )
        ORDER BY i.updated_at DESC
        LIMIT 300
        "#,
    )
    .bind(workspace_id)
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows))
}
