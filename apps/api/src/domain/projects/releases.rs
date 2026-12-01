use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::common::{
    auth::{AuthenticatedUser, WorkspaceRole},
    error::AppError,
    state::AppState,
};

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
pub struct ReleaseResponse {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub status: String,
    pub start_date: Option<DateTime<Utc>>,
    pub release_date: Option<DateTime<Utc>>,
    pub released_at: Option<DateTime<Utc>>,
    pub total_issues: i64,
    pub completed_issues: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateReleaseRequest {
    pub name: String,
    pub description: Option<String>,
    pub start_date: Option<DateTime<Utc>>,
    pub release_date: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateReleaseRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub start_date: Option<DateTime<Utc>>,
    pub release_date: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ReleaseNotesResponse {
    pub release_id: Uuid,
    pub release_name: String,
    pub markdown: String,
    pub issue_count: usize,
}

async fn project_access(
    pool: &sqlx::PgPool,
    project_id: Uuid,
    user_id: Uuid,
) -> Result<(Uuid, WorkspaceRole), AppError> {
    let row: Option<(Uuid, String)> = sqlx::query_as(
        r#"
        SELECT p.workspace_id, wm.role
        FROM projects p
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id
        WHERE p.id = $1 AND wm.user_id = $2
        "#,
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let (workspace_id, role_str) =
        row.ok_or_else(|| AppError::NotFound("Project not found or access denied".into()))?;
    let role = WorkspaceRole::parse(&role_str)
        .ok_or_else(|| AppError::Internal("Unknown workspace role".into()))?;
    Ok((workspace_id, role))
}

pub async fn list_releases(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<ReleaseResponse>>, AppError> {
    project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ReleaseResponse>(
        r#"
        SELECT r.id, r.project_id, r.name, r.description, r.status,
               r.start_date, r.release_date, r.released_at,
               COUNT(i.id) AS total_issues,
               COUNT(i.id) FILTER (
                   WHERE workflow_category_bucket(r.project_id, s.category) = 'Done'
               ) AS completed_issues,
               r.created_at, r.updated_at
        FROM project_releases r
        LEFT JOIN issues i ON i.release_id = r.id AND i.archived_at IS NULL
        LEFT JOIN issue_statuses s ON s.id = i.status_id
        WHERE r.project_id = $1
        GROUP BY r.id
        ORDER BY
            CASE r.status WHEN 'unreleased' THEN 0 WHEN 'released' THEN 1 ELSE 2 END,
            r.release_date ASC NULLS LAST,
            r.created_at DESC
        "#,
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_release(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(req): Json<CreateReleaseRequest>,
) -> Result<(StatusCode, Json<ReleaseResponse>), AppError> {
    let (_, role) = project_access(&state.pool, project_id, user.id).await?;
    if role == WorkspaceRole::Viewer {
        return Err(AppError::Forbidden(
            "Viewers cannot create releases".into(),
        ));
    }
    let name = req.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Release name must be between 1 and 120 characters".into(),
        ));
    }
    let description = req
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let row = sqlx::query_as::<_, ReleaseResponse>(
        r#"
        INSERT INTO project_releases (project_id, name, description, start_date, release_date, created_by)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, project_id, name, description, status, start_date, release_date, released_at,
                  0::bigint AS total_issues, 0::bigint AS completed_issues, created_at, updated_at
        "#,
    )
    .bind(project_id)
    .bind(name)
    .bind(description)
    .bind(req.start_date)
    .bind(req.release_date)
    .bind(user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(ref db) if db.is_unique_violation() => {
            AppError::Conflict("A release with this name already exists".into())
        }
        other => AppError::DatabaseError(other),
    })?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_release(
    user: AuthenticatedUser,
    Path((project_id, release_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
    Json(req): Json<UpdateReleaseRequest>,
) -> Result<Json<ReleaseResponse>, AppError> {
    let (_, role) = project_access(&state.pool, project_id, user.id).await?;
    if role == WorkspaceRole::Viewer {
        return Err(AppError::Forbidden(
            "Viewers cannot update releases".into(),
        ));
    }

    if let Some(ref status) = req.status {
        if !matches!(status.as_str(), "unreleased" | "released" | "archived") {
            return Err(AppError::ValidationError(
                "Status must be unreleased, released, or archived".into(),
            ));
        }
    }
    if let Some(ref name) = req.name {
        let trimmed = name.trim();
        if trimmed.is_empty() || trimmed.len() > 120 {
            return Err(AppError::ValidationError(
                "Release name must be between 1 and 120 characters".into(),
            ));
        }
    }

    let released_at_update = req.status.as_deref() == Some("released");
    let updated: Option<Uuid> = sqlx::query_scalar(
        r#"
        UPDATE project_releases
        SET name = COALESCE($3, name),
            description = COALESCE($4, description),
            status = COALESCE($5, status),
            start_date = COALESCE($6, start_date),
            release_date = COALESCE($7, release_date),
            released_at = CASE
                WHEN $8 THEN COALESCE(released_at, NOW())
                WHEN $5 = 'unreleased' THEN NULL
                ELSE released_at
            END,
            updated_at = NOW()
        WHERE id = $1 AND project_id = $2
        RETURNING id
        "#,
    )
    .bind(release_id)
    .bind(project_id)
    .bind(req.name.as_deref().map(str::trim))
    .bind(req.description.as_deref().map(str::trim))
    .bind(req.status.as_deref())
    .bind(req.start_date)
    .bind(req.release_date)
    .bind(released_at_update)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(ref db) if db.is_unique_violation() => {
            AppError::Conflict("A release with this name already exists".into())
        }
        other => AppError::DatabaseError(other),
    })?;

    if updated.is_none() {
        return Err(AppError::NotFound("Release not found".into()));
    }

    let row = sqlx::query_as::<_, ReleaseResponse>(
        r#"
        SELECT r.id, r.project_id, r.name, r.description, r.status,
               r.start_date, r.release_date, r.released_at,
               COUNT(i.id) AS total_issues,
               COUNT(i.id) FILTER (
                   WHERE workflow_category_bucket(r.project_id, s.category) = 'Done'
               ) AS completed_issues,
               r.created_at, r.updated_at
        FROM project_releases r
        LEFT JOIN issues i ON i.release_id = r.id AND i.archived_at IS NULL
        LEFT JOIN issue_statuses s ON s.id = i.status_id
        WHERE r.id = $1 AND r.project_id = $2
        GROUP BY r.id
        "#,
    )
    .bind(release_id)
    .bind(project_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(row))
}

pub async fn delete_release(
    user: AuthenticatedUser,
    Path((project_id, release_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let (_, role) = project_access(&state.pool, project_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can delete releases".into(),
        ));
    }
    let deleted = sqlx::query("DELETE FROM project_releases WHERE id = $1 AND project_id = $2")
        .bind(release_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound("Release not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn release_notes(
    user: AuthenticatedUser,
    Path((project_id, release_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<ReleaseNotesResponse>, AppError> {
    project_access(&state.pool, project_id, user.id).await?;
    let release: Option<(String, Option<String>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT name, description, release_date FROM project_releases WHERE id = $1 AND project_id = $2",
    )
    .bind(release_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let (release_name, description, release_date) =
        release.ok_or_else(|| AppError::NotFound("Release not found".into()))?;

    let items: Vec<(String, String, String)> = sqlx::query_as(
        r#"
        SELECT p.project_key || '-' || i.issue_number AS identifier, i.type, i.title
        FROM issues i
        JOIN projects p ON p.id = i.project_id
        WHERE i.release_id = $1 AND i.project_id = $2 AND i.archived_at IS NULL
        ORDER BY i.type, i.issue_number
        "#,
    )
    .bind(release_id)
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut md = format!("# {release_name}\n\n");
    if let Some(date) = release_date {
        md.push_str(&format!("_Target date: {}_\n\n", date.format("%Y-%m-%d")));
    }
    if let Some(desc) = description.filter(|d| !d.trim().is_empty()) {
        md.push_str(&format!("{desc}\n\n"));
    }

    let groups = [
        ("Features & Stories", &["Story", "Epic"][..]),
        ("Bug Fixes", &["Bug"][..]),
        ("Tasks & Other", &["Task"][..]),
    ];
    for (heading, types) in groups {
        let matching: Vec<_> = items
            .iter()
            .filter(|(_, t, _)| types.iter().any(|ty| ty.eq_ignore_ascii_case(t)))
            .collect();
        if !matching.is_empty() {
            md.push_str(&format!("## {heading}\n\n"));
            for (ident, _, title) in matching {
                md.push_str(&format!("- **{ident}**: {title}\n"));
            }
            md.push('\n');
        }
    }

    Ok(Json(ReleaseNotesResponse {
        release_id,
        release_name,
        markdown: md.trim_end().to_string(),
        issue_count: items.len(),
    }))
}
