use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
#[derive(Deserialize)]
pub struct Filter {
    sprint_id: Option<Uuid>,
}
#[derive(Serialize, sqlx::FromRow, utoipa::ToSchema)]
pub struct ReportDay {
    day: String,
    backlog: i64,
    todo: i64,
    active: i64,
    review: i64,
    done: i64,
    lead_days: Option<f64>,
    cycle_days: Option<f64>,
}
#[utoipa::path(get,path="/api/v1/projects/{project}/report",params(("project"=Uuid,Path,description="Project ID"),("sprint_id"=Option<Uuid>,Query,description="Sprint filter")),responses((status=200,body=[ReportDay])))]
pub async fn report(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(project): Path<Uuid>,
    Query(q): Query<Filter>,
) -> Result<Json<Vec<ReportDay>>, AppError> {
    let permitted:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM projects p JOIN workspace_members m ON m.workspace_id=p.workspace_id WHERE p.id=$1 AND m.user_id=$2 AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM sprints WHERE id=$3 AND project_id=p.id)))").bind(project).bind(user.id).bind(q.sprint_id).fetch_one(&s.pool).await?;
    if !permitted {
        return Err(AppError::NotFound("Project or sprint unavailable".into()));
    }
    Ok(Json(
        sqlx::query_as(include_str!("report.sql"))
            .bind(project)
            .bind(q.sprint_id)
            .fetch_all(&s.pool)
            .await?,
    ))
}

#[derive(Serialize, sqlx::FromRow, utoipa::ToSchema)]
pub struct SprintVelocity {
    pub sprint_id: Uuid,
    pub sprint_name: String,
    pub status: String,
    pub committed_points: i64,
    pub completed_points: i64,
    pub total_issues: i64,
    pub completed_issues: i64,
}

pub async fn velocity(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(project): Path<Uuid>,
) -> Result<Json<Vec<SprintVelocity>>, AppError> {
    let permitted: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM projects p JOIN workspace_members m ON m.workspace_id=p.workspace_id WHERE p.id=$1 AND m.user_id=$2)",
    )
    .bind(project)
    .bind(user.id)
    .fetch_one(&s.pool)
    .await?;
    if !permitted {
        return Err(AppError::NotFound("Project unavailable".into()));
    }
    let rows = sqlx::query_as::<_, SprintVelocity>(
        r#"
        SELECT sp.id AS sprint_id,
               sp.name AS sprint_name,
               sp.status,
               COALESCE(SUM(COALESCE(i.story_points, 0)), 0)::bigint AS committed_points,
               COALESCE(SUM(COALESCE(i.story_points, 0)) FILTER (
                   WHERE workflow_category_bucket(sp.project_id, st.category) = 'Done'
               ), 0)::bigint AS completed_points,
               COUNT(i.id)::bigint AS total_issues,
               COUNT(i.id) FILTER (
                   WHERE workflow_category_bucket(sp.project_id, st.category) = 'Done'
               )::bigint AS completed_issues
        FROM sprints sp
        LEFT JOIN issues i ON i.sprint_id = sp.id AND i.archived_at IS NULL
        LEFT JOIN issue_statuses st ON st.id = i.status_id
        WHERE sp.project_id = $1
        GROUP BY sp.id
        ORDER BY COALESCE(sp.start_date, sp.created_at) ASC, sp.created_at ASC
        LIMIT 20
        "#,
    )
    .bind(project)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}
