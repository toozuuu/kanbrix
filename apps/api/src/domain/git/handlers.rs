use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    common::{
        auth::{verify_workspace_membership, AuthenticatedUser},
        error::AppError,
        state::AppState,
    },
    domain::git::engine::{
        self, GitBlobResponse, GitBranch, GitCommitDetail, GitCommitSummary, GitTag, GitTreeEntry,
    },
};

#[derive(Debug, sqlx::FromRow)]
struct RepoRow {
    id: Uuid,
    workspace_id: Uuid,
    workspace_slug: String,
    project_id: Uuid,
    name: String,
    slug: String,
    description: String,
    default_branch: String,
    visibility: String,
    mirror_url: Option<String>,
    is_archived: bool,
    size_bytes: i64,
    created_by: Option<Uuid>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct RepositoryResponse {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub workspace_slug: String,
    pub project_id: Uuid,
    pub name: String,
    pub slug: String,
    pub description: String,
    pub default_branch: String,
    pub visibility: String,
    pub mirror_url: Option<String>,
    pub is_archived: bool,
    pub size_bytes: i64,
    pub clone_path: String,
    pub created_by: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl From<RepoRow> for RepositoryResponse {
    fn from(r: RepoRow) -> Self {
        let clone_path = format!("/git/{}/{}.git", r.workspace_slug, r.slug);
        Self {
            id: r.id,
            workspace_id: r.workspace_id,
            workspace_slug: r.workspace_slug,
            project_id: r.project_id,
            name: r.name,
            slug: r.slug,
            description: r.description,
            default_branch: r.default_branch,
            visibility: r.visibility,
            mirror_url: r.mirror_url,
            is_archived: r.is_archived,
            size_bytes: r.size_bytes,
            clone_path,
            created_by: r.created_by,
            created_at: r.created_at,
            updated_at: r.updated_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct CreateRepositoryRequest {
    pub name: String,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub default_branch: Option<String>,
    pub visibility: Option<String>,
    pub init_readme: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateRepositoryRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    pub default_branch: Option<String>,
    pub visibility: Option<String>,
    pub is_archived: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct TreeQuery {
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    pub path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct BlobQuery {
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct CommitsQuery {
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
    pub path: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct ArchiveQuery {
    #[serde(rename = "ref")]
    pub git_ref: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct BranchProtectionRuleResponse {
    pub id: Uuid,
    pub repository_id: Uuid,
    pub branch_pattern: String,
    pub require_pr: bool,
    pub required_approvals: i32,
    pub require_status_checks: bool,
    pub block_force_push: bool,
    pub block_deletion: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertBranchProtectionRequest {
    pub branch_pattern: String,
    pub require_pr: Option<bool>,
    pub required_approvals: Option<i32>,
    pub require_status_checks: Option<bool>,
    pub block_force_push: Option<bool>,
    pub block_deletion: Option<bool>,
}

async fn load_repo_for_user(
    pool: &sqlx::PgPool,
    repo_id: Uuid,
    user_id: Uuid,
) -> Result<(RepoRow, crate::common::auth::WorkspaceRole), AppError> {
    let repo = sqlx::query_as::<_, RepoRow>(
        r#"
        SELECT r.id, r.workspace_id, w.slug AS workspace_slug, r.project_id, r.name, r.slug,
               r.description, r.default_branch, r.visibility, r.mirror_url, r.is_archived,
               r.size_bytes, r.created_by, r.created_at, r.updated_at
        FROM repositories r
        JOIN workspaces w ON w.id = r.workspace_id
        WHERE r.id = $1
        "#,
    )
    .bind(repo_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Repository not found".into()))?;

    let role = verify_workspace_membership(pool, repo.workspace_id, user_id).await?;
    Ok((repo, role))
}

fn validate_visibility(raw: &str) -> Result<&str, AppError> {
    match raw {
        "private" | "workspace" | "public" => Ok(raw),
        _ => Err(AppError::ValidationError(
            "Visibility must be 'private', 'workspace', or 'public'".into(),
        )),
    }
}

fn slugify_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut prev_dash = false;
    for ch in name.trim().chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_lowercase() || lower.is_ascii_digit() || lower == '_' || lower == '.' {
            out.push(lower);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    out.trim_matches(|c| c == '-' || c == '.').to_string()
}

pub async fn list_project_repositories(
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<RepositoryResponse>>, AppError> {
    let workspace_id: Uuid = sqlx::query_scalar("SELECT workspace_id FROM projects WHERE id = $1")
        .bind(project_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
        .ok_or_else(|| AppError::NotFound("Project not found".into()))?;

    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let rows = sqlx::query_as::<_, RepoRow>(
        r#"
        SELECT r.id, r.workspace_id, w.slug AS workspace_slug, r.project_id, r.name, r.slug,
               r.description, r.default_branch, r.visibility, r.mirror_url, r.is_archived,
               r.size_bytes, r.created_by, r.created_at, r.updated_at
        FROM repositories r
        JOIN workspaces w ON w.id = r.workspace_id
        WHERE r.project_id = $1
        ORDER BY r.updated_at DESC, r.name ASC
        "#,
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows.into_iter().map(Into::into).collect()))
}

pub async fn create_project_repository(
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<CreateRepositoryRequest>,
) -> Result<(StatusCode, Json<RepositoryResponse>), AppError> {
    let project_row: Option<(Uuid, String)> = sqlx::query_as(
        r#"
        SELECT p.workspace_id, w.slug
        FROM projects p
        JOIN workspaces w ON w.id = p.workspace_id
        WHERE p.id = $1
        "#,
    )
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let (workspace_id, _workspace_slug) =
        project_row.ok_or_else(|| AppError::NotFound("Project not found".into()))?;

    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to create repositories in this project".into(),
        ));
    }

    let name = payload.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Repository name must be 1 to 120 characters".into(),
        ));
    }

    let raw_slug = payload
        .slug
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| slugify_name(name));
    let slug = engine::normalize_slug(&raw_slug)?;

    let description = payload.description.unwrap_or_default().trim().to_string();
    if description.len() > 2000 {
        return Err(AppError::ValidationError(
            "Description must be 2000 characters or fewer".into(),
        ));
    }

    let default_branch = payload
        .default_branch
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("main")
        .to_string();
    engine::validate_git_ref(&default_branch)?;

    let visibility = validate_visibility(payload.visibility.as_deref().unwrap_or("workspace"))?;

    let repo_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO repositories (
            workspace_id, project_id, name, slug, description,
            default_branch, visibility, created_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id
        "#,
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(name)
    .bind(&slug)
    .bind(&description)
    .bind(&default_branch)
    .bind(visibility)
    .bind(auth_user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(|err| {
        if let sqlx::Error::Database(ref db_err) = err {
            if db_err.code().as_deref() == Some("23505") {
                return AppError::Conflict(
                    "A repository with this slug already exists in the workspace".into(),
                );
            }
        }
        AppError::DatabaseError(err)
    })?;

    let disk_path = engine::repo_disk_path(workspace_id, repo_id);
    let author_email: String = sqlx::query_scalar("SELECT email FROM users WHERE id = $1")
        .bind(auth_user.id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
        .unwrap_or_else(|| "noreply@kanbrix.local".into());

    let init_readme = if payload.init_readme.unwrap_or(true) {
        Some((
            name,
            description.as_str(),
            auth_user.name.as_str(),
            author_email.as_str(),
        ))
    } else {
        None
    };

    if let Err(err) = engine::init_bare_repo(&disk_path, &default_branch, init_readme).await {
        let _ = sqlx::query("DELETE FROM repositories WHERE id = $1")
            .bind(repo_id)
            .execute(&state.pool)
            .await;
        engine::delete_bare_repo(&disk_path).await;
        return Err(err);
    }

    let size_bytes = engine::compute_dir_size_bytes(disk_path).await;
    let _ = sqlx::query("UPDATE repositories SET size_bytes = $1 WHERE id = $2")
        .bind(size_bytes)
        .bind(repo_id)
        .execute(&state.pool)
        .await;

    let (row, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    Ok((StatusCode::CREATED, Json(row.into())))
}

pub async fn get_repository(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<RepositoryResponse>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    Ok(Json(repo.into()))
}

pub async fn update_repository(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<UpdateRepositoryRequest>,
) -> Result<Json<RepositoryResponse>, AppError> {
    let (repo, role) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to update this repository".into(),
        ));
    }

    let name = match payload.name {
        Some(ref v) => {
            let trimmed = v.trim();
            if trimmed.is_empty() || trimmed.len() > 120 {
                return Err(AppError::ValidationError(
                    "Repository name must be 1 to 120 characters".into(),
                ));
            }
            trimmed.to_string()
        }
        None => repo.name,
    };

    let description = match payload.description {
        Some(ref v) => {
            let trimmed = v.trim();
            if trimmed.len() > 2000 {
                return Err(AppError::ValidationError(
                    "Description must be 2000 characters or fewer".into(),
                ));
            }
            trimmed.to_string()
        }
        None => repo.description,
    };

    let default_branch = match payload.default_branch {
        Some(ref v) => {
            let trimmed = v.trim();
            engine::validate_git_ref(trimmed)?;
            trimmed.to_string()
        }
        None => repo.default_branch,
    };

    let visibility = match payload.visibility {
        Some(ref v) => validate_visibility(v)?.to_string(),
        None => repo.visibility,
    };

    let is_archived = payload.is_archived.unwrap_or(repo.is_archived);

    sqlx::query(
        r#"
        UPDATE repositories
        SET name = $1, description = $2, default_branch = $3,
            visibility = $4, is_archived = $5, updated_at = NOW()
        WHERE id = $6
        "#,
    )
    .bind(&name)
    .bind(&description)
    .bind(&default_branch)
    .bind(&visibility)
    .bind(is_archived)
    .bind(repo_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let (updated, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    Ok(Json(updated.into()))
}

pub async fn delete_repository(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let (repo, role) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can delete repositories".into(),
        ));
    }

    sqlx::query("DELETE FROM repositories WHERE id = $1")
        .bind(repo_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    engine::delete_bare_repo(&disk_path).await;

    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_branches(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<GitBranch>>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let branches = engine::list_branches(&disk_path, &repo.default_branch).await?;
    Ok(Json(branches))
}

pub async fn list_tags(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<GitTag>>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let tags = engine::list_tags(&disk_path).await?;
    Ok(Json(tags))
}

pub async fn get_tree(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    Query(query): Query<TreeQuery>,
    State(state): State<AppState>,
) -> Result<Json<Vec<GitTreeEntry>>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let git_ref = query
        .git_ref
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&repo.default_branch);
    let path = query.path.as_deref().unwrap_or("");
    let entries = engine::list_tree(&disk_path, git_ref, path).await?;
    Ok(Json(entries))
}

pub async fn get_blob(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    Query(query): Query<BlobQuery>,
    State(state): State<AppState>,
) -> Result<Json<GitBlobResponse>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let git_ref = query
        .git_ref
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&repo.default_branch);
    let blob = engine::read_blob(&disk_path, git_ref, &query.path).await?;
    Ok(Json(blob))
}

pub async fn list_commits(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    Query(query): Query<CommitsQuery>,
    State(state): State<AppState>,
) -> Result<Json<Vec<GitCommitSummary>>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let git_ref = query
        .git_ref
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&repo.default_branch);
    let path = query.path.as_deref().unwrap_or("");
    let limit = query.limit.unwrap_or(30);
    let commits = engine::list_commits(&disk_path, git_ref, path, limit).await?;
    Ok(Json(commits))
}

pub async fn get_commit_detail(
    auth_user: AuthenticatedUser,
    Path((repo_id, oid)): Path<(Uuid, String)>,
    State(state): State<AppState>,
) -> Result<Json<GitCommitDetail>, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let detail = engine::read_commit_detail(&disk_path, &oid).await?;
    Ok(Json(detail))
}

pub async fn download_archive(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    Query(query): Query<ArchiveQuery>,
    State(state): State<AppState>,
) -> Result<Response, AppError> {
    let (repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let git_ref = query
        .git_ref
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&repo.default_branch);
    let safe_ref_label = git_ref.replace('/', "-");
    let prefix = format!("{}-{safe_ref_label}", repo.slug);
    let archive = engine::archive_tar_gz(&disk_path, git_ref, &prefix).await?;

    let mut response = (StatusCode::OK, archive).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/gzip"),
    );
    if let Ok(disposition) =
        HeaderValue::from_str(&format!("attachment; filename=\"{prefix}.tar.gz\""))
    {
        headers.insert(header::CONTENT_DISPOSITION, disposition);
    }
    Ok(response)
}

pub async fn list_branch_protection(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<BranchProtectionRuleResponse>>, AppError> {
    let (_repo, _) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    let rules = sqlx::query_as::<_, BranchProtectionRuleResponse>(
        r#"
        SELECT id, repository_id, branch_pattern, require_pr, required_approvals,
               require_status_checks, block_force_push, block_deletion, created_at, updated_at
        FROM branch_protection_rules
        WHERE repository_id = $1
        ORDER BY created_at ASC
        "#,
    )
    .bind(repo_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rules))
}

pub async fn upsert_branch_protection(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<UpsertBranchProtectionRequest>,
) -> Result<Json<BranchProtectionRuleResponse>, AppError> {
    let (_repo, role) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can configure branch protection".into(),
        ));
    }

    let pattern = payload.branch_pattern.trim();
    if pattern.is_empty() || pattern.len() > 120 || pattern.chars().any(char::is_whitespace) {
        return Err(AppError::ValidationError(
            "Branch pattern must be 1 to 120 non-whitespace characters (e.g. main or release/*)"
                .into(),
        ));
    }

    let approvals = payload.required_approvals.unwrap_or(1).clamp(0, 20);
    let rule = sqlx::query_as::<_, BranchProtectionRuleResponse>(
        r#"
        INSERT INTO branch_protection_rules (
            repository_id, branch_pattern, require_pr, required_approvals,
            require_status_checks, block_force_push, block_deletion
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (repository_id, branch_pattern) DO UPDATE SET
            require_pr = EXCLUDED.require_pr,
            required_approvals = EXCLUDED.required_approvals,
            require_status_checks = EXCLUDED.require_status_checks,
            block_force_push = EXCLUDED.block_force_push,
            block_deletion = EXCLUDED.block_deletion,
            updated_at = NOW()
        RETURNING id, repository_id, branch_pattern, require_pr, required_approvals,
                  require_status_checks, block_force_push, block_deletion, created_at, updated_at
        "#,
    )
    .bind(repo_id)
    .bind(pattern)
    .bind(payload.require_pr.unwrap_or(false))
    .bind(approvals)
    .bind(payload.require_status_checks.unwrap_or(false))
    .bind(payload.block_force_push.unwrap_or(true))
    .bind(payload.block_deletion.unwrap_or(true))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rule))
}

pub async fn delete_branch_protection(
    auth_user: AuthenticatedUser,
    Path((repo_id, rule_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let (_repo, role) = load_repo_for_user(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can delete branch protection rules".into(),
        ));
    }

    let res = sqlx::query(
        r#"
        DELETE FROM branch_protection_rules
        WHERE id = $1 AND repository_id = $2
        "#,
    )
    .bind(rule_id)
    .bind(repo_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "Branch protection rule not found".into(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}
