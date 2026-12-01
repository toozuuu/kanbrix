use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};
use axum::{
    body::Body,
    extract::{Multipart, Path, State},
    http::header,
    response::{IntoResponse, Response},
    Json,
};
use uuid::Uuid;

use super::dto::WorkspaceResponse;

pub const MAX_BYTES: usize = 2 * 1024 * 1024;

fn uploads_root() -> std::path::PathBuf {
    std::env::var_os("STORAGE_LOCAL_PATH")
        .unwrap_or_else(|| "uploads".into())
        .into()
}

fn avatar_dir() -> std::path::PathBuf {
    uploads_root().join("workspace-avatars")
}

fn avatar_path(workspace_id: Uuid) -> std::path::PathBuf {
    avatar_dir().join(workspace_id.to_string())
}

fn storage_error(e: std::io::Error) -> AppError {
    tracing::error!("Workspace avatar storage: {e}");
    AppError::Internal("Workspace avatar storage unavailable".into())
}

fn detect_image(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n']) {
        Some("image/png")
    } else if data.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if data.len() >= 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn public_url(workspace_id: Uuid) -> String {
    format!(
        "/api/v1/workspaces/{}/avatar/file?v={}",
        workspace_id,
        Uuid::new_v4()
    )
}

async fn require_admin(
    pool: &sqlx::PgPool,
    workspace_id: Uuid,
    user_id: Uuid,
) -> Result<&'static str, AppError> {
    let role = verify_workspace_membership(pool, workspace_id, user_id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can update the workspace avatar".into(),
        ));
    }
    crate::domain::workspaces::configuration::permit(
        pool,
        workspace_id,
        role.to_str(),
        "manage_settings",
    )
    .await?;
    Ok(role.to_str())
}

async fn workspace_response(
    pool: &sqlx::PgPool,
    workspace_id: Uuid,
    role: &str,
) -> Result<WorkspaceResponse, AppError> {
    let row = sqlx::query!(
        r#"
        SELECT id, name, slug, owner_id, avatar_url, created_at, updated_at
        FROM workspaces
        WHERE id = $1
        "#,
        workspace_id
    )
    .fetch_one(pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(WorkspaceResponse {
        id: row.id,
        name: row.name,
        slug: row.slug,
        owner_id: row.owner_id,
        avatar_url: row.avatar_url,
        role: role.to_string(),
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

#[utoipa::path(
    post,
    operation_id = "upload_workspace_avatar",
    path = "/api/v1/workspaces/{workspace_id}/avatar",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    request_body(content = String, content_type = "multipart/form-data", description = "Image file in the file form field (PNG, JPEG, GIF, or WebP, max 2 MiB)"),
    responses((status = 200, body = WorkspaceResponse))
)]
pub async fn upload(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    mut form: Multipart,
) -> Result<Json<WorkspaceResponse>, AppError> {
    let role = require_admin(&state.pool, workspace_id, user.id).await?;

    let field = form
        .next_field()
        .await
        .map_err(|_| AppError::BadRequest("Invalid multipart upload".into()))?
        .ok_or_else(|| AppError::BadRequest("Select an image".into()))?;
    if field.name() != Some("file") {
        return Err(AppError::BadRequest("Use the file form field".into()));
    }
    let data = field
        .bytes()
        .await
        .map_err(|_| AppError::BadRequest("Upload exceeds 2 MiB or is incomplete".into()))?;
    if data.is_empty() || data.len() > MAX_BYTES {
        return Err(AppError::BadRequest(
            "Select a nonempty image up to 2 MiB".into(),
        ));
    }
    if detect_image(&data).is_none() {
        return Err(AppError::BadRequest(
            "Avatar must be a PNG, JPEG, GIF, or WebP image".into(),
        ));
    }
    if form
        .next_field()
        .await
        .map_err(|_| AppError::BadRequest("Invalid upload".into()))?
        .is_some()
    {
        return Err(AppError::BadRequest("Upload one file per request".into()));
    }

    let dir = avatar_dir();
    let path = avatar_path(workspace_id);
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(storage_error)?;
    let tmp = dir.join(format!("{}.tmp", workspace_id));
    if let Err(e) = tokio::fs::write(&tmp, &data).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(storage_error(e));
    }
    if let Err(e) = tokio::fs::rename(&tmp, &path).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(storage_error(e));
    }

    let url = public_url(workspace_id);
    if let Err(e) =
        sqlx::query("UPDATE workspaces SET avatar_url = $1, updated_at = NOW() WHERE id = $2")
            .bind(&url)
            .bind(workspace_id)
            .execute(&state.pool)
            .await
    {
        let _ = tokio::fs::remove_file(&path).await;
        return Err(e.into());
    }

    Ok(Json(
        workspace_response(&state.pool, workspace_id, role).await?,
    ))
}

#[utoipa::path(
    delete,
    operation_id = "remove_workspace_avatar",
    path = "/api/v1/workspaces/{workspace_id}/avatar",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    responses((status = 200, body = WorkspaceResponse))
)]
pub async fn remove(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<WorkspaceResponse>, AppError> {
    let role = require_admin(&state.pool, workspace_id, user.id).await?;

    sqlx::query("UPDATE workspaces SET avatar_url = NULL, updated_at = NOW() WHERE id = $1")
        .bind(workspace_id)
        .execute(&state.pool)
        .await?;
    match tokio::fs::remove_file(avatar_path(workspace_id)).await {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(storage_error(e)),
    }
    Ok(Json(
        workspace_response(&state.pool, workspace_id, role).await?,
    ))
}

#[utoipa::path(
    get,
    operation_id = "download_workspace_avatar",
    path = "/api/v1/workspaces/{workspace_id}/avatar/file",
    params(("workspace_id" = Uuid, Path, description = "workspace id")),
    responses((status = 200, content_type = "image/*"))
)]
pub async fn download(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, user.id).await?;

    let data = match tokio::fs::read(avatar_path(workspace_id)).await {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::NotFound("Workspace avatar unavailable".into()));
        }
        Err(e) => return Err(storage_error(e)),
    };
    let content_type = detect_image(&data).unwrap_or("application/octet-stream");
    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, "private, max-age=86400"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        Body::from(data),
    )
        .into_response())
}
