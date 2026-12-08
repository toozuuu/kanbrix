use axum::{
    body::{Body, Bytes},
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, put},
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
    storage,
};

const MAX_PACKAGE_BYTES: usize = 100 * 1024 * 1024; // 100 MiB

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RegistryPackageResponse {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub project_id: Option<Uuid>,
    pub ecosystem: String,
    pub name: String,
    pub description: String,
    pub visibility: String,
    pub version_count: i64,
    pub total_downloads: i64,
    pub latest_version: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct RegistryPackageVersionResponse {
    pub id: Uuid,
    pub package_id: Uuid,
    pub version: String,
    pub filename: String,
    pub content_type: String,
    pub digest_sha256: String,
    pub size_bytes: i64,
    pub metadata: serde_json::Value,
    pub download_count: i64,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct ListPackagesQuery {
    pub ecosystem: Option<String>,
    pub project_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct CreatePackageQuery {
    pub ecosystem: Option<String>,
    pub name: String,
    pub version: String,
    pub project_id: Option<Uuid>,
    pub description: Option<String>,
}

fn validate_ecosystem(raw: &str) -> Result<&str, AppError> {
    match raw {
        "oci" | "npm" | "cargo" | "pypi" | "generic" => Ok(raw),
        _ => Err(AppError::ValidationError(
            "Ecosystem must be 'oci', 'npm', 'cargo', 'pypi', or 'generic'".into(),
        )),
    }
}

fn validate_package_name(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || trimmed.len() > 200 || trimmed.contains("..") {
        return Err(AppError::ValidationError(
            "Package name must be 1 to 200 valid characters".into(),
        ));
    }
    if !trimmed.bytes().all(|b| {
        b.is_ascii_lowercase()
            || b.is_ascii_digit()
            || matches!(b, b'-' | b'_' | b'.' | b'@' | b'/')
    }) {
        return Err(AppError::ValidationError(
            "Package name contains disallowed characters".into(),
        ));
    }
    Ok(trimmed)
}

fn validate_version(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 120
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(AppError::ValidationError(
            "Package version must be 1 to 120 non-whitespace characters".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn map_storage_err(err: impl std::fmt::Display) -> AppError {
    AppError::Internal(format!("Package storage error: {err}"))
}

pub fn workspace_routes() -> Router<AppState> {
    Router::new()
        .route("/{workspace_id}/packages", get(list_packages))
        .route(
            "/{workspace_id}/packages/upload",
            axum::routing::post(upload_package_multipart)
                .layer(DefaultBodyLimit::max(MAX_PACKAGE_BYTES + 1024 * 1024)),
        )
        .route(
            "/{workspace_id}/packages/{package_id}/versions",
            get(list_package_versions),
        )
        .route(
            "/{workspace_id}/packages/{package_id}",
            delete(delete_package),
        )
        .route(
            "/{workspace_id}/packages/{package_id}/versions/{version_id}",
            delete(delete_package_version),
        )
        .route(
            "/{workspace_id}/packages/{package_id}/versions/{version_id}/download",
            get(download_package_version),
        )
}

pub fn protocol_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{workspace_slug}/generic/{name}/{version}/{filename}",
            put(put_generic_package)
                .get(get_generic_package)
                .layer(DefaultBodyLimit::max(MAX_PACKAGE_BYTES)),
        )
        .route(
            "/{workspace_slug}/npm/{name}",
            get(get_npm_package_metadata),
        )
        .route(
            "/{workspace_slug}/cargo/config.json",
            get(get_cargo_sparse_config),
        )
        .route(
            "/{workspace_slug}/cargo/index/{crate_name}",
            get(get_cargo_sparse_index),
        )
}

pub fn oci_v2_routes() -> Router<AppState> {
    Router::new()
        .route("/v2", get(oci_v2_ping))
        .route("/v2/", get(oci_v2_ping))
        .route(
            "/v2/{workspace_slug}/{name}/manifests/{reference}",
            put(oci_put_manifest)
                .get(oci_get_manifest)
                .layer(DefaultBodyLimit::max(MAX_PACKAGE_BYTES)),
        )
}

pub async fn list_packages(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    Query(query): Query<ListPackagesQuery>,
    State(state): State<AppState>,
) -> Result<Json<Vec<RegistryPackageResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let rows = sqlx::query_as::<_, RegistryPackageResponse>(
        r#"
        SELECT p.id, p.workspace_id, p.project_id, p.ecosystem, p.name, p.description,
               p.visibility,
               COUNT(v.id)::BIGINT AS version_count,
               COALESCE(SUM(v.download_count), 0)::BIGINT AS total_downloads,
               (SELECT v2.version FROM registry_package_versions v2
                WHERE v2.package_id = p.id ORDER BY v2.created_at DESC LIMIT 1) AS latest_version,
               p.created_at, p.updated_at
        FROM registry_packages p
        LEFT JOIN registry_package_versions v ON v.package_id = p.id
        WHERE p.workspace_id = $1
          AND ($2::TEXT IS NULL OR p.ecosystem = $2)
          AND ($3::UUID IS NULL OR p.project_id = $3)
        GROUP BY p.id
        ORDER BY p.updated_at DESC, p.name ASC
        "#,
    )
    .bind(workspace_id)
    .bind(query.ecosystem.as_deref())
    .bind(query.project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows))
}

pub async fn list_package_versions(
    auth_user: AuthenticatedUser,
    Path((workspace_id, package_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<Vec<RegistryPackageVersionResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    let rows = sqlx::query_as::<_, RegistryPackageVersionResponse>(
        r#"
        SELECT v.id, v.package_id, v.version, v.filename, v.content_type, v.digest_sha256,
               v.size_bytes, v.metadata, v.download_count, v.created_at
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE v.package_id = $1 AND p.workspace_id = $2
        ORDER BY v.created_at DESC
        "#,
    )
    .bind(package_id)
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn upload_package_multipart(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    Query(query): Query<CreatePackageQuery>,
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<(StatusCode, Json<RegistryPackageVersionResponse>), AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to publish packages".into(),
        ));
    }
    let ecosystem = validate_ecosystem(query.ecosystem.as_deref().unwrap_or("generic"))?;
    let name = validate_package_name(&query.name)?;
    let version = validate_version(&query.version)?;

    let field = multipart
        .next_field()
        .await
        .map_err(|_| AppError::BadRequest("Expected multipart file upload".into()))?
        .ok_or_else(|| AppError::BadRequest("File field is required".into()))?;

    let filename = field
        .file_name()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 255 && !s.contains('/') && !s.contains('\\'))
        .unwrap_or_else(|| format!("{name}-{version}.bin"));
    let content_type = field
        .content_type()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("application/octet-stream")
        .to_string();

    let mut buf = Vec::new();
    let mut field = field;
    while let Some(chunk) = field
        .chunk()
        .await
        .map_err(|_| AppError::BadRequest("Failed reading package upload".into()))?
    {
        if buf.len().saturating_add(chunk.len()) > MAX_PACKAGE_BYTES {
            return Err(AppError::BadRequest("Package exceeds 100 MiB limit".into()));
        }
        buf.extend_from_slice(&chunk);
    }
    if buf.is_empty() {
        return Err(AppError::BadRequest("Package file cannot be empty".into()));
    }

    let version_row = persist_package_blob(
        &state.pool,
        workspace_id,
        query.project_id,
        ecosystem,
        &name,
        query.description.as_deref().unwrap_or(""),
        &version,
        &filename,
        &content_type,
        buf,
        auth_user.id,
    )
    .await?;

    Ok((StatusCode::CREATED, Json(version_row)))
}

#[allow(clippy::too_many_arguments)]
async fn persist_package_blob(
    pool: &sqlx::PgPool,
    workspace_id: Uuid,
    project_id: Option<Uuid>,
    ecosystem: &str,
    name: &str,
    description: &str,
    version: &str,
    filename: &str,
    content_type: &str,
    data: Vec<u8>,
    uploaded_by: Uuid,
) -> Result<RegistryPackageVersionResponse, AppError> {
    let digest = format!("sha256:{}", hex::encode(Sha256::digest(&data)));
    let size_bytes = data.len() as i64;
    let blob_id = Uuid::new_v4();
    let storage_key = format!("registry/{workspace_id}/{ecosystem}/{blob_id}");

    let store = storage::from_env().map_err(map_storage_err)?;
    store
        .put(&storage_key, Bytes::from(data))
        .await
        .map_err(map_storage_err)?;

    let package_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO registry_packages (workspace_id, project_id, ecosystem, name, description)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (workspace_id, ecosystem, name) DO UPDATE SET
            description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE registry_packages.description END,
            updated_at = NOW()
        RETURNING id
        "#,
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(ecosystem)
    .bind(name)
    .bind(description.trim())
    .fetch_one(pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let inserted = sqlx::query_as::<_, RegistryPackageVersionResponse>(
        r#"
        INSERT INTO registry_package_versions (
            id, package_id, version, filename, content_type,
            digest_sha256, size_bytes, storage_key, uploaded_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (package_id, version, filename) DO UPDATE SET
            content_type = EXCLUDED.content_type,
            digest_sha256 = EXCLUDED.digest_sha256,
            size_bytes = EXCLUDED.size_bytes,
            storage_key = EXCLUDED.storage_key
        RETURNING id, package_id, version, filename, content_type, digest_sha256,
                  size_bytes, metadata, download_count, created_at
        "#,
    )
    .bind(blob_id)
    .bind(package_id)
    .bind(version)
    .bind(filename)
    .bind(content_type)
    .bind(&digest)
    .bind(size_bytes)
    .bind(&storage_key)
    .bind(uploaded_by)
    .fetch_one(pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(inserted)
}

pub async fn download_package_version(
    auth_user: AuthenticatedUser,
    Path((workspace_id, package_id, version_id)): Path<(Uuid, Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let row: Option<(String, String, String)> = sqlx::query_as(
        r#"
        SELECT v.storage_key, v.filename, v.content_type
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE v.id = $1 AND v.package_id = $2 AND p.workspace_id = $3
        "#,
    )
    .bind(version_id)
    .bind(package_id)
    .bind(workspace_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let (storage_key, filename, content_type) =
        row.ok_or_else(|| AppError::NotFound("Package version not found".into()))?;

    let store = storage::from_env().map_err(map_storage_err)?;
    let obj = store
        .get_stream(&storage_key)
        .await
        .map_err(map_storage_err)?;

    let _ = sqlx::query(
        "UPDATE registry_package_versions SET download_count = download_count + 1 WHERE id = $1",
    )
    .bind(version_id)
    .execute(&state.pool)
    .await;

    let mut resp = Response::new(Body::from_stream(obj.stream));
    let headers = resp.headers_mut();
    if let Ok(ct) = HeaderValue::from_str(&content_type) {
        headers.insert(header::CONTENT_TYPE, ct);
    }
    if let Ok(disp) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, disp);
    }
    Ok(resp)
}

pub async fn delete_package(
    auth_user: AuthenticatedUser,
    Path((workspace_id, package_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can delete packages".into(),
        ));
    }

    let keys: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT v.storage_key
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE p.id = $1 AND p.workspace_id = $2
        "#,
    )
    .bind(package_id)
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let res = sqlx::query("DELETE FROM registry_packages WHERE id = $1 AND workspace_id = $2")
        .bind(package_id)
        .bind(workspace_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Package not found".into()));
    }

    if let Ok(store) = storage::from_env() {
        for key in keys {
            let _ = store.delete(&key).await;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn delete_package_version(
    auth_user: AuthenticatedUser,
    Path((workspace_id, package_id, version_id)): Path<(Uuid, Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can delete package versions".into(),
        ));
    }

    let key: Option<String> = sqlx::query_scalar(
        r#"
        DELETE FROM registry_package_versions v
        USING registry_packages p
        WHERE v.package_id = p.id
          AND v.id = $1
          AND p.id = $2
          AND p.workspace_id = $3
        RETURNING v.storage_key
        "#,
    )
    .bind(version_id)
    .bind(package_id)
    .bind(workspace_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some(storage_key) = key else {
        return Err(AppError::NotFound("Package version not found".into()));
    };
    if let Ok(store) = storage::from_env() {
        let _ = store.delete(&storage_key).await;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn put_generic_package(
    auth_user: AuthenticatedUser,
    Path((workspace_slug, name, version, filename)): Path<(String, String, String, String)>,
    State(state): State<AppState>,
    body: Bytes,
) -> Result<(StatusCode, Json<RegistryPackageVersionResponse>), AppError> {
    let workspace_id: Uuid =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE LOWER(slug) = LOWER($1)")
            .bind(&workspace_slug)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden("Insufficient permissions".into()));
    }
    let clean_name = validate_package_name(&name)?;
    let clean_version = validate_version(&version)?;
    if filename.trim().is_empty() || filename.contains('/') || filename.contains("..") {
        return Err(AppError::BadRequest("Invalid filename".into()));
    }
    if body.is_empty() {
        return Err(AppError::BadRequest("Package body cannot be empty".into()));
    }

    let row = persist_package_blob(
        &state.pool,
        workspace_id,
        None,
        "generic",
        &clean_name,
        "",
        &clean_version,
        filename.trim(),
        "application/octet-stream",
        body.to_vec(),
        auth_user.id,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn get_generic_package(
    auth_user: AuthenticatedUser,
    Path((workspace_slug, name, version, filename)): Path<(String, String, String, String)>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let workspace_id: Uuid =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE LOWER(slug) = LOWER($1)")
            .bind(&workspace_slug)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let row: Option<(Uuid, String, String)> = sqlx::query_as(
        r#"
        SELECT v.id, v.storage_key, v.content_type
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE p.workspace_id = $1 AND p.ecosystem = 'generic'
          AND p.name = LOWER($2) AND v.version = $3 AND v.filename = $4
        "#,
    )
    .bind(workspace_id)
    .bind(&name)
    .bind(&version)
    .bind(&filename)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let (ver_id, storage_key, content_type) =
        row.ok_or_else(|| AppError::NotFound("Package file not found".into()))?;
    let store = storage::from_env().map_err(map_storage_err)?;
    let obj = store
        .get_stream(&storage_key)
        .await
        .map_err(map_storage_err)?;

    let _ = sqlx::query(
        "UPDATE registry_package_versions SET download_count = download_count + 1 WHERE id = $1",
    )
    .bind(ver_id)
    .execute(&state.pool)
    .await;

    let mut resp = Response::new(Body::from_stream(obj.stream));
    if let Ok(ct) = HeaderValue::from_str(&content_type) {
        resp.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    Ok(resp)
}

pub async fn get_npm_package_metadata(
    auth_user: AuthenticatedUser,
    Path((workspace_slug, name)): Path<(String, String)>,
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, AppError> {
    let workspace_id: Uuid =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE LOWER(slug) = LOWER($1)")
            .bind(&workspace_slug)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let versions: Vec<(String, String, String)> = sqlx::query_as(
        r#"
        SELECT v.version, v.digest_sha256, v.filename
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE p.workspace_id = $1 AND p.ecosystem = 'npm' AND p.name = LOWER($2)
        ORDER BY v.created_at ASC
        "#,
    )
    .bind(workspace_id)
    .bind(&name)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut versions_map = serde_json::Map::new();
    let mut latest = String::new();
    for (ver, digest, _filename) in versions {
        latest = ver.clone();
        versions_map.insert(
            ver.clone(),
            json!({
                "name": name,
                "version": ver,
                "dist": { "integrity": digest }
            }),
        );
    }

    Ok(Json(json!({
        "name": name,
        "dist-tags": { "latest": latest },
        "versions": versions_map
    })))
}

pub async fn get_cargo_sparse_config(
    Path(workspace_slug): Path<String>,
) -> Json<serde_json::Value> {
    Json(json!({
        "dl": format!("/api/v1/packages/{workspace_slug}/generic/{{crate}}/{{version}}/{{crate}}-{{version}}.crate"),
        "api": format!("/api/v1/packages/{workspace_slug}/cargo")
    }))
}

pub async fn get_cargo_sparse_index(
    auth_user: AuthenticatedUser,
    Path((workspace_slug, crate_name)): Path<(String, String)>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let workspace_id: Uuid =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE LOWER(slug) = LOWER($1)")
            .bind(&workspace_slug)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let versions: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT v.version, v.digest_sha256
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE p.workspace_id = $1 AND p.ecosystem = 'cargo' AND p.name = LOWER($2)
        ORDER BY v.created_at ASC
        "#,
    )
    .bind(workspace_id)
    .bind(&crate_name)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut lines = String::new();
    for (ver, digest) in versions {
        let cksum = digest.strip_prefix("sha256:").unwrap_or(&digest);
        lines.push_str(
            &json!({
                "name": crate_name,
                "vers": ver,
                "deps": [],
                "cksum": cksum,
                "features": {},
                "yanked": false
            })
            .to_string(),
        );
        lines.push('\n');
    }

    let mut resp = (StatusCode::OK, lines).into_response();
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    Ok(resp)
}

pub async fn oci_v2_ping() -> Response {
    let mut resp = (StatusCode::OK, Json(json!({}))).into_response();
    resp.headers_mut().insert(
        "Docker-Distribution-Api-Version",
        HeaderValue::from_static("registry/2.0"),
    );
    resp
}

pub async fn oci_put_manifest(
    auth_user: AuthenticatedUser,
    Path((workspace_slug, name, reference)): Path<(String, String, String)>,
    State(state): State<AppState>,
    body: Bytes,
) -> Result<Response, AppError> {
    let workspace_id: Uuid =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE LOWER(slug) = LOWER($1)")
            .bind(&workspace_slug)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden("Insufficient permissions".into()));
    }
    let clean_name = validate_package_name(&name)?;
    let clean_ref = validate_version(&reference)?;

    let saved = persist_package_blob(
        &state.pool,
        workspace_id,
        None,
        "oci",
        &clean_name,
        "",
        &clean_ref,
        "manifest.json",
        "application/vnd.oci.image.manifest.v1+json",
        body.to_vec(),
        auth_user.id,
    )
    .await?;

    let mut resp = StatusCode::CREATED.into_response();
    let headers = resp.headers_mut();
    headers.insert(
        "Docker-Distribution-Api-Version",
        HeaderValue::from_static("registry/2.0"),
    );
    if let Ok(d) = HeaderValue::from_str(&saved.digest_sha256) {
        headers.insert("Docker-Content-Digest", d);
    }
    Ok(resp)
}

pub async fn oci_get_manifest(
    auth_user: AuthenticatedUser,
    Path((workspace_slug, name, reference)): Path<(String, String, String)>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let workspace_id: Uuid =
        sqlx::query_scalar("SELECT id FROM workspaces WHERE LOWER(slug) = LOWER($1)")
            .bind(&workspace_slug)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let row: Option<(String, String, String)> = sqlx::query_as(
        r#"
        SELECT v.storage_key, v.content_type, v.digest_sha256
        FROM registry_package_versions v
        JOIN registry_packages p ON p.id = v.package_id
        WHERE p.workspace_id = $1 AND p.ecosystem = 'oci'
          AND p.name = LOWER($2)
          AND (v.version = $3 OR v.digest_sha256 = $3)
        LIMIT 1
        "#,
    )
    .bind(workspace_id)
    .bind(&name)
    .bind(&reference)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let (storage_key, content_type, digest) =
        row.ok_or_else(|| AppError::NotFound("OCI manifest not found".into()))?;
    let store = storage::from_env().map_err(map_storage_err)?;
    let obj = store
        .get_stream(&storage_key)
        .await
        .map_err(map_storage_err)?;

    let mut resp = Response::new(Body::from_stream(obj.stream));
    let headers = resp.headers_mut();
    headers.insert(
        "Docker-Distribution-Api-Version",
        HeaderValue::from_static("registry/2.0"),
    );
    if let Ok(ct) = HeaderValue::from_str(&content_type) {
        headers.insert(header::CONTENT_TYPE, ct);
    }
    if let Ok(d) = HeaderValue::from_str(&digest) {
        headers.insert("Docker-Content-Digest", d);
    }
    Ok(resp)
}
