use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::FromRow;
use uuid::Uuid;

use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};

#[derive(Debug, Serialize, FromRow)]
pub struct WorkspaceBackupRecord {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub created_by: Option<Uuid>,
    pub item_count: i32,
    pub size_bytes: i64,
    pub sha256: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct WorkspaceBackupManifest {
    pub format_version: u32,
    pub workspace_id: Uuid,
    pub workspace_name: String,
    pub exported_at: DateTime<Utc>,
    pub sha256: String,
    pub counts: BackupCounts,
    pub data: serde_json::Value,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct BackupCounts {
    pub projects: usize,
    pub issues: usize,
    pub sprints: usize,
    pub docs: usize,
    pub assets: usize,
}

#[derive(Debug, Deserialize)]
pub struct VerifyBackupRequest {
    pub sha256: String,
    pub data: serde_json::Value,
}

#[derive(Debug, Serialize)]
pub struct VerifyBackupResponse {
    pub valid: bool,
    pub expected_sha256: String,
    pub computed_sha256: String,
}

async fn require_workspace_admin(
    state: &AppState,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<(), AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, user_id).await?;
    if !matches!(role.to_str(), "Owner" | "Admin") {
        return Err(AppError::Forbidden(
            "Workspace Owner or Admin role required for backups".into(),
        ));
    }
    Ok(())
}

pub async fn list_backups(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkspaceBackupRecord>>, AppError> {
    require_workspace_admin(&state, workspace_id, user.id).await?;
    let rows = sqlx::query_as::<_, WorkspaceBackupRecord>(
        "SELECT id, workspace_id, created_by, item_count, size_bytes, sha256, status, created_at
         FROM workspace_backups
         WHERE workspace_id = $1
         ORDER BY created_at DESC
         LIMIT 50",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn export_backup(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<WorkspaceBackupManifest>, AppError> {
    require_workspace_admin(&state, workspace_id, user.id).await?;

    let workspace_name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
        .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;

    let projects: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT json_build_object('id', id, 'key', project_key, 'name', name, 'description', description, 'is_private', is_private, 'created_at', created_at)
         FROM projects WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at ASC",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let issues: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT json_build_object('id', i.id, 'project_id', i.project_id, 'issue_number', i.issue_number, 'title', i.title, 'description', i.description, 'type', i.type, 'priority', i.priority, 'status_id', i.status_id, 'story_points', i.story_points, 'due_date', i.due_date, 'created_at', i.created_at)
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         WHERE p.workspace_id = $1 AND p.archived_at IS NULL AND i.archived_at IS NULL
         ORDER BY i.created_at ASC",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let sprints: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT json_build_object('id', s.id, 'project_id', s.project_id, 'name', s.name, 'goal', s.goal, 'status', s.status, 'start_date', s.start_date, 'end_date', s.end_date)
         FROM sprints s
         JOIN projects p ON p.id = s.project_id
         WHERE p.workspace_id = $1 AND p.archived_at IS NULL
         ORDER BY s.created_at ASC",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let docs: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT json_build_object('id', d.id, 'project_id', d.project_id, 'title', d.title, 'content', d.content, 'updated_at', d.updated_at)
         FROM project_docs d
         JOIN projects p ON p.id = d.project_id
         WHERE p.workspace_id = $1 AND p.archived_at IS NULL
         ORDER BY d.updated_at ASC",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let assets: Vec<serde_json::Value> = sqlx::query_scalar(
        "SELECT json_build_object('id', id, 'asset_key', asset_key, 'name', name, 'status', status, 'attributes', attributes)
         FROM assets
         WHERE workspace_id = $1
         ORDER BY created_at ASC",
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let counts = BackupCounts {
        projects: projects.len(),
        issues: issues.len(),
        sprints: sprints.len(),
        docs: docs.len(),
        assets: assets.len(),
    };
    let item_count =
        (counts.projects + counts.issues + counts.sprints + counts.docs + counts.assets) as i32;

    let data = serde_json::json!({
        "projects": projects,
        "issues": issues,
        "sprints": sprints,
        "docs": docs,
        "assets": assets,
    });
    let canonical_bytes =
        serde_json::to_vec(&data).map_err(|e| AppError::Internal(e.to_string()))?;
    let sha256 = hex::encode(Sha256::digest(&canonical_bytes));
    let size_bytes = canonical_bytes.len() as i64;

    sqlx::query(
        "INSERT INTO workspace_backups (workspace_id, created_by, item_count, size_bytes, sha256, status)
         VALUES ($1, $2, $3, $4, $5, 'completed')",
    )
    .bind(workspace_id)
    .bind(user.id)
    .bind(item_count)
    .bind(size_bytes)
    .bind(&sha256)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(WorkspaceBackupManifest {
        format_version: 1,
        workspace_id,
        workspace_name,
        exported_at: Utc::now(),
        sha256,
        counts,
        data,
    }))
}

pub async fn verify_backup(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<VerifyBackupRequest>,
) -> Result<Json<VerifyBackupResponse>, AppError> {
    require_workspace_admin(&state, workspace_id, user.id).await?;
    let canonical_bytes =
        serde_json::to_vec(&payload.data).map_err(|e| AppError::BadRequest(e.to_string()))?;
    let computed = hex::encode(Sha256::digest(&canonical_bytes));
    let expected = payload.sha256.trim().to_ascii_lowercase();
    Ok(Json(VerifyBackupResponse {
        valid: computed == expected,
        expected_sha256: expected,
        computed_sha256: computed,
    }))
}
