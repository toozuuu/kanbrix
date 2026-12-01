use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use crate::domain::notifications::mentions::{notify_new_mentions, MentionTarget};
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

#[derive(Debug, Serialize, FromRow)]
pub struct DocVersion {
    pub id: Uuid,
    pub doc_id: Uuid,
    pub project_id: Uuid,
    pub version_number: i32,
    pub title: String,
    pub content: String,
    pub created_by: Option<Uuid>,
    pub created_by_name: Option<String>,
    pub created_at: DateTime<Utc>,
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

#[derive(Debug, Deserialize)]
pub struct MoveDocRequest {
    pub target_project_id: Uuid,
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

async fn record_version(
    conn: &mut sqlx::PgConnection,
    doc_id: Uuid,
    project_id: Uuid,
    title: &str,
    content: &str,
    user_id: Uuid,
) -> Result<(), AppError> {
    let next_version: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(version_number), 0) + 1 FROM project_doc_versions WHERE doc_id = $1",
    )
    .bind(doc_id)
    .fetch_one(&mut *conn)
    .await?;

    sqlx::query(
        "INSERT INTO project_doc_versions (doc_id, project_id, version_number, title, content, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(doc_id)
    .bind(project_id)
    .bind(next_version)
    .bind(title)
    .bind(content)
    .bind(user_id)
    .execute(&mut *conn)
    .await?;

    Ok(())
}

async fn fetch_doc(
    conn: &mut sqlx::PgConnection,
    project_id: Uuid,
    doc_id: Uuid,
    for_update: bool,
) -> Result<DocPage, AppError> {
    let mut query = sqlx::QueryBuilder::<sqlx::Postgres>::new(
        "SELECT d.id, d.project_id, d.parent_id, d.title, d.content, d.position,
                d.created_by, uc.name AS created_by_name,
                d.updated_by, uu.name AS updated_by_name,
                d.created_at, d.updated_at
         FROM project_docs d
         LEFT JOIN users uc ON uc.id = d.created_by
         LEFT JOIN users uu ON uu.id = d.updated_by
         WHERE d.project_id = $1 AND d.id = $2",
    );
    if for_update {
        query.push(" FOR UPDATE OF d");
    }
    query
        .build_query_as::<DocPage>()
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
            return Err(AppError::BadRequest(
                "Parent page not found in project".into(),
            ));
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

    record_version(&mut tx, id, project_id, title, &payload.content, user.id).await?;

    notify_new_mentions(
        &mut tx,
        user.id,
        project_id,
        MentionTarget::Doc { id, title },
        "",
        &payload.content,
    )
    .await?;
    let doc = fetch_doc(&mut tx, project_id, id, false).await?;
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

    let existing = fetch_doc(&mut tx, project_id, doc_id, true).await?;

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

    let content = payload.content.as_deref().unwrap_or(&existing.content);
    let parent_id = match payload.parent_id {
        Some(Some(pid)) => {
            if pid == doc_id {
                return Err(AppError::BadRequest(
                    "A page cannot be its own parent".into(),
                ));
            }
            let parent_exists = sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM project_docs WHERE id = $1 AND project_id = $2)",
            )
            .bind(pid)
            .bind(project_id)
            .fetch_one(&mut *tx)
            .await?;
            if !parent_exists {
                return Err(AppError::BadRequest(
                    "Parent page not found in project".into(),
                ));
            }
            let creates_cycle = sqlx::query_scalar::<_, bool>(
                r#"
                WITH RECURSIVE ancestors AS (
                    SELECT id, parent_id FROM project_docs WHERE id = $1 AND project_id = $2
                    UNION ALL
                    SELECT d.id, d.parent_id FROM project_docs d
                    JOIN ancestors a ON d.id = a.parent_id
                    WHERE d.project_id = $2
                )
                SELECT EXISTS(SELECT 1 FROM ancestors WHERE id = $3)
                "#,
            )
            .bind(pid)
            .bind(project_id)
            .bind(doc_id)
            .fetch_one(&mut *tx)
            .await?;
            if creates_cycle {
                return Err(AppError::BadRequest(
                    "A page cannot be moved under one of its descendants".into(),
                ));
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
    .bind(content)
    .bind(parent_id)
    .bind(user.id)
    .bind(project_id)
    .bind(doc_id)
    .execute(&mut *tx)
    .await?;

    record_version(&mut tx, doc_id, project_id, &title, content, user.id).await?;

    notify_new_mentions(
        &mut tx,
        user.id,
        project_id,
        MentionTarget::Doc {
            id: doc_id,
            title: &title,
        },
        &existing.content,
        content,
    )
    .await?;
    let updated = fetch_doc(&mut tx, project_id, doc_id, false).await?;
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
    let existing = fetch_doc(&mut tx, project_id, doc_id, false).await?;

    let is_project_admin = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2 AND role = 'Admin')",
    )
    .bind(project_id)
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await?;

    let can_delete = matches!(role.as_str(), "Owner" | "Admin")
        || is_project_admin
        || (role != "Viewer" && existing.created_by == Some(user.id));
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

pub async fn list_versions(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, doc_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<DocVersion>>, AppError> {
    let mut conn = state.pool.acquire().await?;
    project_role(&mut conn, project_id, user.id).await?;
    fetch_doc(&mut conn, project_id, doc_id, false).await?;

    let versions = sqlx::query_as::<_, DocVersion>(
        "SELECT v.id, v.doc_id, v.project_id, v.version_number, v.title, v.content,
                v.created_by, u.name AS created_by_name, v.created_at
         FROM project_doc_versions v
         LEFT JOIN users u ON u.id = v.created_by
         WHERE v.project_id = $1 AND v.doc_id = $2
         ORDER BY v.version_number DESC",
    )
    .bind(project_id)
    .bind(doc_id)
    .fetch_all(&mut *conn)
    .await?;

    Ok(Json(versions))
}

pub async fn restore_version(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, doc_id, version_id)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<Json<DocPage>, AppError> {
    let mut tx = state.pool.begin().await?;
    let role = project_role(&mut tx, project_id, user.id).await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden(
            "Viewers cannot restore documentation versions".into(),
        ));
    }

    fetch_doc(&mut tx, project_id, doc_id, true).await?;

    let version = sqlx::query_as::<_, DocVersion>(
        "SELECT v.id, v.doc_id, v.project_id, v.version_number, v.title, v.content,
                v.created_by, u.name AS created_by_name, v.created_at
         FROM project_doc_versions v
         LEFT JOIN users u ON u.id = v.created_by
         WHERE v.project_id = $1 AND v.doc_id = $2 AND v.id = $3",
    )
    .bind(project_id)
    .bind(doc_id)
    .bind(version_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Document version not found".into()))?;

    sqlx::query(
        "UPDATE project_docs
         SET title = $1, content = $2, updated_by = $3, updated_at = NOW()
         WHERE project_id = $4 AND id = $5",
    )
    .bind(&version.title)
    .bind(&version.content)
    .bind(user.id)
    .bind(project_id)
    .bind(doc_id)
    .execute(&mut *tx)
    .await?;

    record_version(
        &mut tx,
        doc_id,
        project_id,
        &version.title,
        &version.content,
        user.id,
    )
    .await?;

    let updated = fetch_doc(&mut tx, project_id, doc_id, false).await?;
    tx.commit().await?;
    Ok(Json(updated))
}

pub async fn move_doc(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, doc_id)): Path<(Uuid, Uuid)>,
    Json(payload): Json<MoveDocRequest>,
) -> Result<Json<DocPage>, AppError> {
    if payload.target_project_id == project_id {
        return Err(AppError::BadRequest(
            "Document is already in the selected project".into(),
        ));
    }

    let mut tx = state.pool.begin().await?;
    let (workspace_id, role): (Uuid, String) = sqlx::query_as(
        "SELECT p.workspace_id, m.role
         FROM projects p
         JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = $2
         WHERE p.id = $1",
    )
    .bind(project_id)
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Project unavailable".into()))?;

    if role == "Viewer" {
        return Err(AppError::Forbidden(
            "Viewers cannot move project documentation".into(),
        ));
    }

    let target_exists = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(
            SELECT 1 FROM projects
            WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL
        )",
    )
    .bind(payload.target_project_id)
    .bind(workspace_id)
    .fetch_one(&mut *tx)
    .await?;
    if !target_exists {
        return Err(AppError::NotFound(
            "Target project not found in this workspace".into(),
        ));
    }

    fetch_doc(&mut tx, project_id, doc_id, true).await?;

    // Detach child pages in the source project so no cross-project parent links remain.
    sqlx::query(
        "UPDATE project_docs SET parent_id = NULL, updated_at = NOW()
         WHERE project_id = $1 AND parent_id = $2",
    )
    .bind(project_id)
    .bind(doc_id)
    .execute(&mut *tx)
    .await?;

    let next_pos: f64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(position), 0)::float8 + 1000.0 FROM project_docs WHERE project_id = $1",
    )
    .bind(payload.target_project_id)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE project_docs
         SET project_id = $1, parent_id = NULL, position = $2, updated_by = $3, updated_at = NOW()
         WHERE id = $4 AND project_id = $5",
    )
    .bind(payload.target_project_id)
    .bind(next_pos)
    .bind(user.id)
    .bind(doc_id)
    .bind(project_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query("UPDATE project_doc_versions SET project_id = $1 WHERE doc_id = $2")
        .bind(payload.target_project_id)
        .bind(doc_id)
        .execute(&mut *tx)
        .await?;

    let moved = fetch_doc(&mut tx, payload.target_project_id, doc_id, false).await?;
    tx.commit().await?;
    Ok(Json(moved))
}
