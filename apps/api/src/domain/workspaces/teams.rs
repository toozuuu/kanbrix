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
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
pub struct TeamResponse {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub permission: String,
    pub member_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow, ToSchema)]
pub struct TeamMemberResponse {
    pub user_id: Uuid,
    pub name: String,
    pub email: String,
    pub avatar_url: Option<String>,
    pub added_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateTeamRequest {
    pub name: String,
    pub description: Option<String>,
    pub permission: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateTeamRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub permission: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AddTeamMemberRequest {
    pub user_id: Uuid,
}

fn slugify_team(name: &str) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in name.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "team".to_string()
    } else {
        trimmed.chars().take(100).collect()
    }
}

fn normalize_permission(raw: Option<&str>) -> Result<&'static str, AppError> {
    match raw.unwrap_or("write").trim().to_ascii_lowercase().as_str() {
        "read" => Ok("read"),
        "write" => Ok("write"),
        "admin" => Ok("admin"),
        _ => Err(AppError::ValidationError(
            "Team permission must be read, write, or admin".into(),
        )),
    }
}

pub async fn list_teams(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<TeamResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    let rows = sqlx::query_as::<_, TeamResponse>(
        r#"
        SELECT t.id, t.workspace_id, t.name, t.slug, t.description, t.permission,
               COUNT(m.user_id) AS member_count, t.created_at, t.updated_at
        FROM workspace_teams t
        LEFT JOIN workspace_team_members m ON m.team_id = t.id
        WHERE t.workspace_id = $1
        GROUP BY t.id
        ORDER BY t.name ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_team(
    user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(req): Json<CreateTeamRequest>,
) -> Result<(StatusCode, Json<TeamResponse>), AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can create teams".into(),
        ));
    }
    let name = req.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Team name must be between 1 and 120 characters".into(),
        ));
    }
    let permission = normalize_permission(req.permission.as_deref())?;
    let slug = slugify_team(name);
    let description = req
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let row = sqlx::query_as::<_, TeamResponse>(
        r#"
        INSERT INTO workspace_teams (workspace_id, name, slug, description, permission)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, workspace_id, name, slug, description, permission,
                  0::bigint AS member_count, created_at, updated_at
        "#,
    )
    .bind(workspace_id)
    .bind(name)
    .bind(&slug)
    .bind(description)
    .bind(permission)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(ref db) if db.is_unique_violation() => {
            AppError::Conflict("A team with this name already exists in this workspace".into())
        }
        other => AppError::DatabaseError(other),
    })?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_team(
    user: AuthenticatedUser,
    Path((workspace_id, team_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
    Json(req): Json<UpdateTeamRequest>,
) -> Result<Json<TeamResponse>, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can update teams".into(),
        ));
    }
    let trimmed_name = req.name.as_deref().map(str::trim);
    if let Some(name) = trimmed_name {
        if name.is_empty() || name.len() > 120 {
            return Err(AppError::ValidationError(
                "Team name must be between 1 and 120 characters".into(),
            ));
        }
    }
    let permission = match req.permission.as_deref() {
        Some(p) => Some(normalize_permission(Some(p))?),
        None => None,
    };
    let next_slug = trimmed_name.map(slugify_team);

    let updated: Option<Uuid> = sqlx::query_scalar(
        r#"
        UPDATE workspace_teams
        SET name = COALESCE($1, name),
            slug = COALESCE($2, slug),
            description = COALESCE($3, description),
            permission = COALESCE($4, permission),
            updated_at = NOW()
        WHERE id = $5 AND workspace_id = $6
        RETURNING id
        "#,
    )
    .bind(trimmed_name)
    .bind(next_slug.as_deref())
    .bind(req.description.as_deref().map(str::trim))
    .bind(permission)
    .bind(team_id)
    .bind(workspace_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| match e {
        sqlx::Error::Database(ref db) if db.is_unique_violation() => {
            AppError::Conflict("A team with this name already exists in this workspace".into())
        }
        other => AppError::DatabaseError(other),
    })?;

    if updated.is_none() {
        return Err(AppError::NotFound("Team not found".into()));
    }

    let row = sqlx::query_as::<_, TeamResponse>(
        r#"
        SELECT t.id, t.workspace_id, t.name, t.slug, t.description, t.permission,
               COUNT(m.user_id) AS member_count, t.created_at, t.updated_at
        FROM workspace_teams t
        LEFT JOIN workspace_team_members m ON m.team_id = t.id
        WHERE t.id = $1 AND t.workspace_id = $2
        GROUP BY t.id
        "#,
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(row))
}

pub async fn delete_team(
    user: AuthenticatedUser,
    Path((workspace_id, team_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can delete teams".into(),
        ));
    }
    let deleted = sqlx::query("DELETE FROM workspace_teams WHERE id = $1 AND workspace_id = $2")
        .bind(team_id)
        .bind(workspace_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound("Team not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_team_members(
    user: AuthenticatedUser,
    Path((workspace_id, team_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<Vec<TeamMemberResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM workspace_teams WHERE id = $1 AND workspace_id = $2)",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if !exists {
        return Err(AppError::NotFound("Team not found".into()));
    }
    let rows = sqlx::query_as::<_, TeamMemberResponse>(
        r#"
        SELECT u.id AS user_id, u.name, u.email, u.avatar_url, tm.added_at
        FROM workspace_team_members tm
        JOIN users u ON u.id = tm.user_id
        WHERE tm.team_id = $1
        ORDER BY u.name ASC
        "#,
    )
    .bind(team_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn add_team_member(
    user: AuthenticatedUser,
    Path((workspace_id, team_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
    Json(req): Json<AddTeamMemberRequest>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can manage team members".into(),
        ));
    }
    let team_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM workspace_teams WHERE id = $1 AND workspace_id = $2)",
    )
    .bind(team_id)
    .bind(workspace_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if !team_exists {
        return Err(AppError::NotFound("Team not found".into()));
    }
    let in_workspace: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2)",
    )
    .bind(workspace_id)
    .bind(req.user_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if !in_workspace {
        return Err(AppError::BadRequest(
            "User must be a member of this workspace first".into(),
        ));
    }
    sqlx::query(
        "INSERT INTO workspace_team_members (team_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    )
    .bind(team_id)
    .bind(req.user_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(StatusCode::CREATED)
}

pub async fn remove_team_member(
    user: AuthenticatedUser,
    Path((workspace_id, team_id, member_id)): Path<(Uuid, Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can manage team members".into(),
        ));
    }
    sqlx::query(
        r#"
        DELETE FROM workspace_team_members tm
        USING workspace_teams t
        WHERE tm.team_id = t.id
          AND t.id = $1
          AND t.workspace_id = $2
          AND tm.user_id = $3
        "#,
    )
    .bind(team_id)
    .bind(workspace_id)
    .bind(member_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(StatusCode::NO_CONTENT)
}
