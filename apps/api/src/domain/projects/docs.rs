use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Serialize, FromRow)]
pub struct DocPage {
    pub id: Uuid,
    pub project_id: Uuid,
    pub parent_id: Option<Uuid>,
    pub title: String,
    pub content: String,
    pub position: f64,
    pub created_by: Option<Uuid>,
    pub created_by_name: Option<String>,
    pub updated_by: Option<Uuid>,
    pub updated_by_name: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateDocRequest {
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub parent_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateDocRequest {
    pub title: Option<String>,
    pub content: Option<String>,
    #[serde(default)]
    pub parent_id: Option<Option<Uuid>>,
}

async fn project_role(
    conn: &mut sqlx::PgConnection,
    project_id: Uuid,
    user_id: Uuid,
) -> Result<String, AppError> {
    sqlx::query_scalar::<_, String>(
        "SELECT m.role
         FROM projects p
         JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = $2
         WHERE p.id = $1",
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(|| AppError::NotFound("Project unavailable".into()))
}

async fn fetch_doc(conn: &mut sqlx::PgConnection, project_id: Uuid, doc_id: Uuid) -> Result<DocPage, AppError> {
    sqlx::query_as::<_, DocPage>(
        "SELECT d.id, d.project_id, d.parent_id, d.title, d.content, d.position,
                d.created_by, uc.name AS created_by_name,
                d.updated_by, uu.name AS updated_by_name,
                d.created_at, d.updated_at
         FROM project_docs d
         LEFT JOIN users uc ON uc.id = d.created_by
         LEFT JOIN users uu ON uu.id = d.updated_by
         WHERE d.project_id = $1 AND d.id = $2",
    )
    .bind(project_id)
    .bind(doc_id)
    .fetch_optional(conn)
    .await?
    .ok_or_else(|| AppError::NotFound("Document not found".into()))
}

pub async fn list(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<DocPage>>, AppError> {
    let mut conn = state.pool.acquire().await?;
    project_role(&mut conn, project_id, user.id).await?;
    let docs = sqlx::query_as::<_, DocPage>(
        "SELECT d.id, d.project_id, d.parent_id, d.title, d.content, d.position,
                d.created_by, uc.name AS created_by_name,
                d.updated_by, uu.name AS updated_by_name,
                d.created_at, d.updated_at
         FROM project_docs d
         LEFT JOIN users uc ON uc.id = d.created_by
         LEFT JOIN users uu ON uu.id = d.updated_by
         WHERE d.project_id = $1
         ORDER BY d.position ASC, d.created_at ASC",
    )
    .bind(project_id)
    .fetch_all(&mut *conn)
    .await?;
    Ok(Json(docs))
}

pub async fn create(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(payload): Json<CreateDocRequest>,
) -> Result<(StatusCode, Json<DocPage>), AppError> {
    let title = payload.title.trim();
    if title.is_empty() || title.len() > 255 {
        return Err(AppError::BadRequest(
            "Title must be between 1 and 255 characters".into(),
        ));
    }

    let mut tx = state.pool.begin().await?;
    let role = project_role(&mut tx, project_id, user.id).await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden(
            "Viewers cannot create project documentation".into(),
        ));
    }

    if let Some(parent_id) = payload.parent_id {
        let parent_exists = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM project_docs WHERE id = $1 AND project_id = $2)",
        )
        .bind(parent_id)
        .bind(project_id)
        .fetch_one(&mut *tx)
        .await?;
        if !parent_exists {
            return Err(AppError::BadRequest("Parent page not found in project".into()));
        }
    }

    let next_pos: f64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(position), 0)::float8 + 1000.0 FROM project_docs WHERE project_id = $1",
    )
    .bind(project_id)
    .fetch_one(&mut *tx)
    .await?;

    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO project_docs (project_id, parent_id, title, content, position, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $6)
         RETURNING id",
    )
    .bind(project_id)
    .bind(payload.parent_id)
    .bind(title)
    .bind(&payload.content)
    .bind(next_pos)
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await?;

    let doc = fetch_doc(&mut tx, project_id, id).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(doc)))
}

pub async fn update(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, doc_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<UpdateDocRequest>,
) -> Result<Json<DocPage>, AppError> {
    let mut tx = state.pool.begin().await?;
    let role = project_role(&mut tx, project_id, user.id).await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden(
            "Viewers cannot edit project documentation".into(),
        ));
    }

    let existing = fetch_doc(&mut tx, project_id, doc_id).await?;

    let title = match payload.title {
        Some(t) => {
            let trimmed = t.trim().to_string();
            if trimmed.is_empty() || trimmed.len() > 255 {
                return Err(AppError::BadRequest(
                    "Title must be between 1 and 255 characters".into(),
                ));
            }
            trimmed
        }
        None => existing.title,
    };

    let content = payload.content.unwrap_or(existing.content);
    let parent_id = match payload.parent_id {
        Some(Some(pid)) => {
            if pid == doc_id {
                return Err(AppError::BadRequest("A page cannot be its own parent".into()));
            }
            let parent_exists = sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM project_docs WHERE id = $1 AND project_id = $2)",
            )
            .bind(pid)
            .bind(project_id)
            .fetch_one(&mut *tx)
            .await?;
            if !parent_exists {
                return Err(AppError::BadRequest("Parent page not found in project".into()));
            }
            Some(pid)
        }
        Some(None) => None,
        None => existing.parent_id,
    };

    sqlx::query(
        "UPDATE project_docs
         SET title = $1, content = $2, parent_id = $3, updated_by = $4, updated_at = NOW()
         WHERE project_id = $5 AND id = $6",
    )
    .bind(&title)
    .bind(&content)
    .bind(parent_id)
    .bind(user.id)
    .bind(project_id)
    .bind(doc_id)
    .execute(&mut *tx)
    .await?;

    let updated = fetch_doc(&mut tx, project_id, doc_id).await?;
    tx.commit().await?;
    Ok(Json(updated))
}

pub async fn remove(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, doc_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let mut tx = state.pool.begin().await?;
    let role = project_role(&mut tx, project_id, user.id).await?;
    let existing = fetch_doc(&mut tx, project_id, doc_id).await?;

    let can_delete = matches!(role.as_str(), "Owner" | "Admin") || existing.created_by == Some(user.id);
    if !can_delete {
        return Err(AppError::Forbidden(
            "Only workspace owners, admins, or the page author can delete this page".into(),
        ));
    }

    sqlx::query("DELETE FROM project_docs WHERE project_id = $1 AND id = $2")
        .bind(project_id)
        .bind(doc_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
