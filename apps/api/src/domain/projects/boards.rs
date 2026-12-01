use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::common::{
    auth::{AuthenticatedUser, WorkspaceRole},
    error::AppError,
    state::AppState,
};

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct BoardResponse {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub position: f64,
    pub filter_params: serde_json::Value,
    pub is_default: bool,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateBoardRequest {
    pub name: String,
    pub description: Option<String>,
    pub filter_params: Option<serde_json::Value>,
    pub position: Option<f64>,
    pub is_default: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateBoardRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub filter_params: Option<serde_json::Value>,
    pub position: Option<f64>,
    pub is_default: Option<bool>,
}

async fn project_workspace(
    pool: &sqlx::PgPool,
    project_id: Uuid,
    user_id: Uuid,
) -> Result<(Uuid, WorkspaceRole), AppError> {
    let row = sqlx::query_as::<_, (Uuid, String)>(
        r#"
        SELECT p.workspace_id, wm.role
        FROM projects p
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id
        WHERE p.id = $1 AND wm.user_id = $2 AND p.archived_at IS NULL
        "#,
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Project not found".into()))?;

    let role = WorkspaceRole::parse(&row.1)
        .ok_or_else(|| AppError::Internal("Invalid workspace role".into()))?;
    Ok((row.0, role))
}

fn validate_name(name: &str) -> Result<&str, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 120 {
        return Err(AppError::BadRequest(
            "Board name must be between 1 and 120 characters".into(),
        ));
    }
    Ok(trimmed)
}

fn normalize_filter_params(
    value: Option<serde_json::Value>,
) -> Result<serde_json::Value, AppError> {
    match value {
        None => Ok(serde_json::json!({})),
        Some(serde_json::Value::Object(map)) => {
            let mut out = serde_json::Map::new();
            for (key, val) in map {
                match val {
                    serde_json::Value::String(s) if !s.is_empty() => {
                        out.insert(key, serde_json::Value::String(s));
                    }
                    serde_json::Value::Null | serde_json::Value::String(_) => {}
                    _ => {
                        return Err(AppError::BadRequest(format!(
                            "filter_params.{key} must be a string"
                        )));
                    }
                }
            }
            Ok(serde_json::Value::Object(out))
        }
        Some(_) => Err(AppError::BadRequest(
            "filter_params must be a JSON object".into(),
        )),
    }
}

pub async fn list_boards(
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<BoardResponse>>, AppError> {
    project_workspace(&state.pool, project_id, auth_user.id).await?;

    let boards = sqlx::query_as::<_, BoardResponse>(
        r#"
        SELECT id, project_id, name, description, position, filter_params, is_default, created_at, updated_at
        FROM project_boards
        WHERE project_id = $1
        ORDER BY position ASC, created_at ASC
        "#,
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(boards))
}

pub async fn create_board(
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(req): Json<CreateBoardRequest>,
) -> Result<(StatusCode, Json<BoardResponse>), AppError> {
    let (_, role) = project_workspace(&state.pool, project_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can create boards".into(),
        ));
    }

    let name = validate_name(&req.name)?.to_string();
    let filter_params = normalize_filter_params(req.filter_params)?;
    let make_default = req.is_default.unwrap_or(false);
    let position = req.position.unwrap_or(1000.0);
    let description = req
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;
    sqlx::query("SELECT id FROM projects WHERE id = $1 FOR UPDATE")
        .bind(project_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    if make_default {
        sqlx::query("UPDATE project_boards SET is_default = false WHERE project_id = $1")
            .bind(project_id)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
    }

    let board = sqlx::query_as::<_, BoardResponse>(
        r#"
        INSERT INTO project_boards (project_id, name, description, position, filter_params, is_default, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id, project_id, name, description, position, filter_params, is_default, created_at, updated_at
        "#,
    )
    .bind(project_id)
    .bind(&name)
    .bind(&description)
    .bind(position)
    .bind(&filter_params)
    .bind(make_default)
    .bind(auth_user.id)
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(board)))
}

pub async fn update_board(
    auth_user: AuthenticatedUser,
    Path((project_id, board_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
    Json(req): Json<UpdateBoardRequest>,
) -> Result<Json<BoardResponse>, AppError> {
    let (_, role) = project_workspace(&state.pool, project_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can update boards".into(),
        ));
    }

    let existing = sqlx::query_as::<_, BoardResponse>(
        r#"
        SELECT id, project_id, name, description, position, filter_params, is_default, created_at, updated_at
        FROM project_boards
        WHERE id = $1 AND project_id = $2
        "#,
    )
    .bind(board_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Board not found".into()))?;

    let name = match req.name.as_deref() {
        Some(value) => validate_name(value)?.to_string(),
        None => existing.name.clone(),
    };
    let description = match &req.description {
        Some(value) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        None => existing.description.clone(),
    };
    let filter_params = match req.filter_params {
        Some(value) => normalize_filter_params(Some(value))?,
        None => existing.filter_params.clone(),
    };
    let position = req.position.unwrap_or(existing.position);
    let make_default = req.is_default.unwrap_or(existing.is_default);
    if existing.is_default && req.is_default == Some(false) {
        return Err(AppError::BadRequest(
            "Set another board as default instead of unsetting the current default".into(),
        ));
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;
    sqlx::query("SELECT id FROM projects WHERE id = $1 FOR UPDATE")
        .bind(project_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    if make_default && !existing.is_default {
        sqlx::query("UPDATE project_boards SET is_default = false WHERE project_id = $1")
            .bind(project_id)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
    }

    let board = sqlx::query_as::<_, BoardResponse>(
        r#"
        UPDATE project_boards
        SET name = $3,
            description = $4,
            position = $5,
            filter_params = $6,
            is_default = $7,
            updated_at = NOW()
        WHERE id = $1 AND project_id = $2
        RETURNING id, project_id, name, description, position, filter_params, is_default, created_at, updated_at
        "#,
    )
    .bind(board_id)
    .bind(project_id)
    .bind(&name)
    .bind(&description)
    .bind(position)
    .bind(&filter_params)
    .bind(make_default)
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok(Json(board))
}

pub async fn delete_board(
    auth_user: AuthenticatedUser,
    Path((project_id, board_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let (_, role) = project_workspace(&state.pool, project_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can delete boards".into(),
        ));
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;
    sqlx::query("SELECT id FROM projects WHERE id = $1 FOR UPDATE")
        .bind(project_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;

    let existing = sqlx::query_as::<_, BoardResponse>(
        r#"
        SELECT id, project_id, name, description, position, filter_params, is_default, created_at, updated_at
        FROM project_boards
        WHERE id = $1 AND project_id = $2
        "#,
    )
    .bind(board_id)
    .bind(project_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Board not found".into()))?;

    let board_count =
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM project_boards WHERE project_id = $1")
            .bind(project_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;

    if board_count <= 1 {
        return Err(AppError::BadRequest(
            "A project must keep at least one board".into(),
        ));
    }

    sqlx::query("DELETE FROM project_boards WHERE id = $1 AND project_id = $2")
        .bind(board_id)
        .bind(project_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;

    if existing.is_default {
        sqlx::query(
            r#"
            UPDATE project_boards
            SET is_default = true, updated_at = NOW()
            WHERE id = (
                SELECT id FROM project_boards
                WHERE project_id = $1
                ORDER BY position ASC, created_at ASC
                LIMIT 1
            )
            "#,
        )
        .bind(project_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    }

    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok(StatusCode::NO_CONTENT)
}

/// Inserts the default board for a newly created project inside an open transaction.
pub async fn insert_default_board<'e, E>(
    executor: E,
    project_id: Uuid,
    created_by: Uuid,
) -> Result<(), AppError>
where
    E: sqlx::Executor<'e, Database = sqlx::Postgres>,
{
    sqlx::query(
        r#"
        INSERT INTO project_boards (project_id, name, position, filter_params, is_default, created_by)
        VALUES ($1, 'Board', 1000, '{}'::jsonb, true, $2)
        "#,
    )
    .bind(project_id)
    .bind(created_by)
    .execute(executor)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(())
}
