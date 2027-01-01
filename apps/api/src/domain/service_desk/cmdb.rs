use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};

use super::portal::{require_admin_role, require_editor_role, require_project_access};

// ---------------------------------------------------------------------------
// Assets / CMDB (Object Schemas, Assets, Dependency Relations & Issue Links)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct AssetSchema {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub icon: String,
    pub description: Option<String>,
    pub attributes_schema: Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateAssetSchemaRequest {
    pub name: String,
    pub icon: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub attributes_schema: Option<Value>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct AssetItem {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub schema_id: Uuid,
    pub schema_name: String,
    pub asset_key: String,
    pub name: String,
    pub status: String,
    pub owner_user_id: Option<Uuid>,
    pub owner_name: Option<String>,
    pub attributes: Value,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertAssetRequest {
    pub schema_id: Uuid,
    pub asset_key: Option<String>,
    pub name: String,
    pub status: Option<String>,
    pub owner_user_id: Option<Uuid>,
    #[serde(default)]
    pub attributes: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub struct ListAssetsQuery {
    pub schema_id: Option<Uuid>,
    pub q: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct AssetRelation {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub source_asset_id: Uuid,
    pub source_key: String,
    pub source_name: String,
    pub target_asset_id: Uuid,
    pub target_key: String,
    pub target_name: String,
    pub relation_type: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateAssetRelationRequest {
    pub source_asset_id: Uuid,
    pub target_asset_id: Uuid,
    pub relation_type: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct LinkedIssueAsset {
    pub asset_id: Uuid,
    pub asset_key: String,
    pub name: String,
    pub schema_name: String,
    pub status: String,
    pub impact_type: String,
    pub linked_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct LinkIssueAssetRequest {
    pub asset_id: Uuid,
    pub impact_type: Option<String>,
}

pub async fn list_asset_schemas(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
) -> Result<Json<Vec<AssetSchema>>, AppError> {
    let _ = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    let rows = sqlx::query_as::<_, AssetSchema>(
        "SELECT id, workspace_id, name, icon, description, attributes_schema, created_at, updated_at
         FROM asset_schemas
         WHERE workspace_id = $1
         ORDER BY name ASC",
    )
    .bind(ws_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_asset_schema(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
    Json(req): Json<CreateAssetSchemaRequest>,
) -> Result<(StatusCode, Json<AssetSchema>), AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_admin_role(role.to_str())?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError("Schema name is required".into()));
    }
    let icon = req
        .icon
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("server");
    let attrs = req.attributes_schema.unwrap_or_else(|| json!([]));

    let row = sqlx::query_as::<_, AssetSchema>(
        "INSERT INTO asset_schemas (workspace_id, name, icon, description, attributes_schema)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, workspace_id, name, icon, description, attributes_schema, created_at, updated_at",
    )
    .bind(ws_id)
    .bind(name)
    .bind(icon)
    .bind(req.description.as_deref().map(str::trim))
    .bind(&attrs)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_asset_schema(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws_id, schema_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_admin_role(role.to_str())?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("SELECT id FROM asset_schemas WHERE id=$1 AND workspace_id=$2 FOR UPDATE")
        .bind(schema_id)
        .bind(ws_id)
        .execute(&mut *tx)
        .await?;
    if sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT FROM assets WHERE schema_id=$1)")
        .bind(schema_id)
        .fetch_one(&mut *tx)
        .await?
    {
        return Err(AppError::Conflict(
            "Move or delete the assets before removing this schema".into(),
        ));
    }
    let res = sqlx::query("DELETE FROM asset_schemas WHERE id = $1 AND workspace_id = $2")
        .bind(schema_id)
        .bind(ws_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Asset schema not found".into()));
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_assets(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
    Query(query): Query<ListAssetsQuery>,
) -> Result<Json<Vec<AssetItem>>, AppError> {
    let _ = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    let pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{s}%"));

    let rows = sqlx::query_as::<_, AssetItem>(
        "SELECT a.id, a.workspace_id, a.schema_id, s.name AS schema_name,
                a.asset_key, a.name, a.status, a.owner_user_id, u.name AS owner_name,
                a.attributes, a.created_at, a.updated_at
         FROM assets a
         JOIN asset_schemas s ON s.id = a.schema_id
         LEFT JOIN users u ON u.id = a.owner_user_id
         WHERE a.workspace_id = $1
           AND ($2::uuid IS NULL OR a.schema_id = $2)
           AND ($3::text IS NULL OR a.name ILIKE $3 OR a.asset_key ILIKE $3)
         ORDER BY a.updated_at DESC
         LIMIT 250",
    )
    .bind(ws_id)
    .bind(query.schema_id)
    .bind(&pattern)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_asset(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
    Json(req): Json<UpsertAssetRequest>,
) -> Result<(StatusCode, Json<AssetItem>), AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_editor_role(role.to_str())?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError("Asset name is required".into()));
    }
    let status = req
        .status
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            matches!(
                s.as_str(),
                "active" | "maintenance" | "degraded" | "retired"
            )
        })
        .unwrap_or_else(|| "active".into());
    let attrs = req.attributes.unwrap_or_else(|| json!({}));

    let mut tx = state.pool.begin().await?;
    let explicit = req
        .asset_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let id = loop {
        let key = if let Some(k) = explicit {
            k.to_ascii_uppercase()
        } else {
            let number:i64=sqlx::query_scalar("UPDATE workspaces SET asset_counter=asset_counter+1 WHERE id=$1 RETURNING asset_counter")
            .bind(ws_id).fetch_one(&mut *tx).await?;
            format!("AST-{number}")
        };
        let inserted: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO assets (workspace_id, schema_id, asset_key, name, status, owner_user_id, attributes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (workspace_id,asset_key) DO NOTHING
         RETURNING id",
    )
    .bind(ws_id)
    .bind(req.schema_id)
    .bind(&key)
    .bind(name)
    .bind(&status)
    .bind(req.owner_user_id)
    .bind(&attrs).fetch_optional(&mut *tx).await?;
        if let Some(id) = inserted {
            break id;
        }
        if explicit.is_some() {
            return Err(AppError::Conflict("Asset key already exists".into()));
        }
    };
    tx.commit().await?;
    let item = sqlx::query_as::<_, AssetItem>(
        "SELECT a.id, a.workspace_id, a.schema_id, s.name AS schema_name,
                a.asset_key, a.name, a.status, a.owner_user_id, u.name AS owner_name,
                a.attributes, a.created_at, a.updated_at
         FROM assets a
         JOIN asset_schemas s ON s.id = a.schema_id
         LEFT JOIN users u ON u.id = a.owner_user_id
         WHERE a.id = $1",
    )
    .bind(id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(item)))
}

pub async fn update_asset(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws_id, asset_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpsertAssetRequest>,
) -> Result<Json<AssetItem>, AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_editor_role(role.to_str())?;
    let status = req
        .status
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            matches!(
                s.as_str(),
                "active" | "maintenance" | "degraded" | "retired"
            )
        })
        .unwrap_or_else(|| "active".into());
    let attrs = req.attributes.unwrap_or_else(|| json!({}));

    let res = sqlx::query(
        "UPDATE assets
         SET schema_id = $1, name = $2, status = $3, owner_user_id = $4, attributes = $5, updated_at = NOW()
         WHERE id = $6 AND workspace_id = $7",
    )
    .bind(req.schema_id)
    .bind(req.name.trim())
    .bind(&status)
    .bind(req.owner_user_id)
    .bind(&attrs)
    .bind(asset_id)
    .bind(ws_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Asset not found".into()));
    }

    let item = sqlx::query_as::<_, AssetItem>(
        "SELECT a.id, a.workspace_id, a.schema_id, s.name AS schema_name,
                a.asset_key, a.name, a.status, a.owner_user_id, u.name AS owner_name,
                a.attributes, a.created_at, a.updated_at
         FROM assets a
         JOIN asset_schemas s ON s.id = a.schema_id
         LEFT JOIN users u ON u.id = a.owner_user_id
         WHERE a.id = $1",
    )
    .bind(asset_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(item))
}

pub async fn delete_asset(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws_id, asset_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_editor_role(role.to_str())?;
    let res = sqlx::query("DELETE FROM assets WHERE id = $1 AND workspace_id = $2")
        .bind(asset_id)
        .bind(ws_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Asset not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_asset_relations(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
) -> Result<Json<Vec<AssetRelation>>, AppError> {
    let _ = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    let rows = sqlx::query_as::<_, AssetRelation>(
        "SELECT r.id, r.workspace_id, r.source_asset_id,
                s.asset_key AS source_key, s.name AS source_name,
                r.target_asset_id, t.asset_key AS target_key, t.name AS target_name,
                r.relation_type, r.created_at
         FROM asset_relations r
         JOIN assets s ON s.id = r.source_asset_id
         JOIN assets t ON t.id = r.target_asset_id
         WHERE r.workspace_id = $1
         ORDER BY r.created_at DESC",
    )
    .bind(ws_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_asset_relation(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
    Json(req): Json<CreateAssetRelationRequest>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_editor_role(role.to_str())?;
    if req.source_asset_id == req.target_asset_id {
        return Err(AppError::ValidationError(
            "An asset cannot depend on itself".into(),
        ));
    }
    let rtype = req
        .relation_type
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "depends_on".into());

    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO asset_relations (workspace_id, source_asset_id, target_asset_id, relation_type)
         VALUES ($1, $2, $3, $4)
         RETURNING id",
    )
    .bind(ws_id)
    .bind(req.source_asset_id)
    .bind(req.target_asset_id)
    .bind(&rtype)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((
        StatusCode::CREATED,
        Json(json!({ "id": id, "relation_type": rtype })),
    ))
}

pub async fn delete_asset_relation(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws_id, rel_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_editor_role(role.to_str())?;
    let res = sqlx::query("DELETE FROM asset_relations WHERE id = $1 AND workspace_id = $2")
        .bind(rel_id)
        .bind(ws_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Asset relation not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_issue_assets(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<LinkedIssueAsset>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, LinkedIssueAsset>(
        "SELECT ia.asset_id, a.asset_key, a.name, s.name AS schema_name,
                a.status, ia.impact_type, ia.linked_at
         FROM issue_assets ia
         JOIN assets a ON a.id = ia.asset_id
         JOIN asset_schemas s ON s.id = a.schema_id
         WHERE ia.issue_id = $1
         ORDER BY ia.linked_at DESC",
    )
    .bind(issue_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn link_issue_asset(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<LinkIssueAssetRequest>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let impact = req
        .impact_type
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "affected" | "root_cause" | "changed"))
        .unwrap_or_else(|| "affected".into());

    sqlx::query(
        "INSERT INTO issue_assets (issue_id, asset_id, impact_type)
         VALUES ($1, $2, $3)
         ON CONFLICT (issue_id, asset_id) DO UPDATE SET impact_type = EXCLUDED.impact_type",
    )
    .bind(issue_id)
    .bind(req.asset_id)
    .bind(&impact)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(StatusCode::CREATED)
}

pub async fn unlink_issue_asset(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id, asset_id)): Path<(Uuid, Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    sqlx::query("DELETE FROM issue_assets WHERE issue_id = $1 AND asset_id = $2")
        .bind(issue_id)
        .bind(asset_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    Ok(StatusCode::NO_CONTENT)
}
