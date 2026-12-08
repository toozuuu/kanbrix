use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, StatusCode},
    routing::{delete, get, post},
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    common::{
        auth::{
            generate_prefixed_token, hash_token, verify_workspace_membership, AuthenticatedUser,
            WorkspaceRole,
        },
        error::AppError,
        state::AppState,
    },
    domain::git::engine,
};

pub const RUNNER_TOKEN_PREFIX: &str = "kbx_run_";

#[derive(Debug, sqlx::FromRow)]
struct RepoRow {
    id: Uuid,
    workspace_id: Uuid,
    default_branch: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CiRunnerResponse {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub token_prefix: String,
    pub labels: Vec<String>,
    pub status: String,
    pub last_heartbeat_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct CreateRunnerResponse {
    pub runner: CiRunnerResponse,
    pub token: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateRunnerRequest {
    pub name: String,
    pub labels: Option<Vec<String>>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CiWorkflowRunResponse {
    pub id: Uuid,
    pub repository_id: Uuid,
    pub run_number: i32,
    pub workflow_name: String,
    pub workflow_path: String,
    pub event: String,
    pub git_ref: String,
    pub commit_sha: String,
    pub status: String,
    pub triggered_by: Option<Uuid>,
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CiJobResponse {
    pub id: Uuid,
    pub run_id: Uuid,
    pub name: String,
    pub required_labels: Vec<String>,
    pub runner_id: Option<Uuid>,
    pub status: String,
    pub logs: String,
    pub exit_code: Option<i32>,
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct CiRunDetailResponse {
    pub run: CiWorkflowRunResponse,
    pub jobs: Vec<CiJobResponse>,
}

#[derive(Debug, Deserialize)]
pub struct DispatchRunRequest {
    pub workflow_name: Option<String>,
    pub workflow_path: Option<String>,
    pub git_ref: Option<String>,
    pub job_names: Option<Vec<String>>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CiCommitStatusResponse {
    pub id: Uuid,
    pub repository_id: Uuid,
    pub commit_sha: String,
    pub context: String,
    pub state: String,
    pub description: String,
    pub target_url: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertCommitStatusRequest {
    pub context: String,
    pub state: String,
    pub description: Option<String>,
    pub target_url: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CiSecretSummary {
    pub id: Uuid,
    pub repository_id: Uuid,
    pub name: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertSecretRequest {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Deserialize)]
pub struct RunnerCompleteJobRequest {
    pub status: String,
    pub logs: Option<String>,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Serialize)]
pub struct AiFailureTriageResponse {
    pub run_id: Uuid,
    pub summary: String,
    pub suggestions: Vec<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct RunnerAuthRow {
    id: Uuid,
    workspace_id: Uuid,
    labels: Vec<String>,
}

async fn load_repo_access(
    pool: &sqlx::PgPool,
    repo_id: Uuid,
    user_id: Uuid,
) -> Result<(RepoRow, WorkspaceRole), AppError> {
    let repo = sqlx::query_as::<_, RepoRow>(
        "SELECT id, workspace_id, default_branch FROM repositories WHERE id = $1",
    )
    .bind(repo_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Repository not found".into()))?;
    let role = verify_workspace_membership(pool, repo.workspace_id, user_id).await?;
    Ok((repo, role))
}

async fn authenticate_runner(
    pool: &sqlx::PgPool,
    headers: &HeaderMap,
) -> Result<RunnerAuthRow, AppError> {
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split_once(' '))
        .filter(|(scheme, tok)| {
            scheme.eq_ignore_ascii_case("Bearer") && tok.starts_with(RUNNER_TOKEN_PREFIX)
        })
        .map(|(_, tok)| tok.trim())
        .ok_or_else(|| AppError::Unauthorized("Missing or invalid runner token".into()))?;

    let token_hash = hash_token(raw);
    sqlx::query_as::<_, RunnerAuthRow>(
        "SELECT id, workspace_id, labels FROM ci_runners WHERE token_hash = $1",
    )
    .bind(&token_hash)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::Unauthorized("Unknown runner token".into()))
}

pub fn workspace_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{workspace_id}/runners",
            get(list_runners).post(create_runner),
        )
        .route(
            "/{workspace_id}/runners/{runner_id}",
            delete(delete_runner),
        )
}

pub fn repository_routes() -> Router<AppState> {
    Router::new()
        .route("/{repo_id}/runs", get(list_runs).post(dispatch_run))
        .route("/{repo_id}/runs/{run_id}", get(get_run_detail))
        .route("/{repo_id}/runs/{run_id}/cancel", post(cancel_run))
        .route("/{repo_id}/runs/{run_id}/ai-triage", post(ai_triage_run))
        .route(
            "/{repo_id}/statuses/{sha}",
            get(list_commit_statuses).post(upsert_commit_status),
        )
        .route(
            "/{repo_id}/secrets",
            get(list_secrets).post(upsert_secret),
        )
        .route("/{repo_id}/secrets/{secret_id}", delete(delete_secret))
}

pub fn runner_protocol_routes() -> Router<AppState> {
    Router::new()
        .route("/heartbeat", post(runner_heartbeat))
        .route("/poll", post(runner_poll_job))
        .route("/jobs/{job_id}/complete", post(runner_complete_job))
}

pub async fn list_runners(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<CiRunnerResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    let rows = sqlx::query_as::<_, CiRunnerResponse>(
        r#"
        SELECT id, workspace_id, name, token_prefix, labels, status, last_heartbeat_at, created_at
        FROM ci_runners
        WHERE workspace_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_runner(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<CreateRunnerRequest>,
) -> Result<(StatusCode, Json<CreateRunnerResponse>), AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can register CI runners".into(),
        ));
    }
    let name = payload.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Runner name must be 1 to 120 characters".into(),
        ));
    }
    let labels: Vec<String> = payload
        .labels
        .unwrap_or_else(|| vec!["linux".into(), "docker".into()])
        .into_iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.len() <= 40)
        .collect();
    let final_labels = if labels.is_empty() {
        vec!["linux".to_string()]
    } else {
        labels
    };

    let (token, token_hash) = generate_prefixed_token(RUNNER_TOKEN_PREFIX, 28);
    let token_prefix: String = token.chars().take(16).collect();

    let runner = sqlx::query_as::<_, CiRunnerResponse>(
        r#"
        INSERT INTO ci_runners (workspace_id, name, token_hash, token_prefix, labels, created_by)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, workspace_id, name, token_prefix, labels, status, last_heartbeat_at, created_at
        "#,
    )
    .bind(workspace_id)
    .bind(name)
    .bind(&token_hash)
    .bind(&token_prefix)
    .bind(&final_labels)
    .bind(auth_user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(CreateRunnerResponse { runner, token })))
}

pub async fn delete_runner(
    auth_user: AuthenticatedUser,
    Path((workspace_id, runner_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can delete CI runners".into(),
        ));
    }
    let res = sqlx::query("DELETE FROM ci_runners WHERE id = $1 AND workspace_id = $2")
        .bind(runner_id)
        .bind(workspace_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Runner not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_runs(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<CiWorkflowRunResponse>>, AppError> {
    let (_repo, _) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    let runs = sqlx::query_as::<_, CiWorkflowRunResponse>(
        r#"
        SELECT id, repository_id, run_number, workflow_name, workflow_path, event, git_ref,
               commit_sha, status, triggered_by, started_at, completed_at, created_at
        FROM ci_workflow_runs
        WHERE repository_id = $1
        ORDER BY run_number DESC
        LIMIT 50
        "#,
    )
    .bind(repo_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(runs))
}

pub async fn dispatch_run(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<DispatchRunRequest>,
) -> Result<(StatusCode, Json<CiRunDetailResponse>), AppError> {
    let (repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to trigger CI workflow runs".into(),
        ));
    }

    let git_ref = payload
        .git_ref
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&repo.default_branch)
        .to_string();
    engine::validate_git_ref(&git_ref)?;

    let disk_path = engine::repo_disk_path(repo.workspace_id, repo.id);
    let commit_sha = engine::resolve_ref_oid(&disk_path, &git_ref)
        .await
        .unwrap_or_default();

    let workflow_name = payload
        .workflow_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("CI Pipeline")
        .to_string();
    let workflow_path = payload
        .workflow_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(".kanbrix/workflows/ci.yml")
        .to_string();

    let next_num: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(run_number), 0) + 1 FROM ci_workflow_runs WHERE repository_id = $1",
    )
    .bind(repo_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let run = sqlx::query_as::<_, CiWorkflowRunResponse>(
        r#"
        INSERT INTO ci_workflow_runs (
            repository_id, run_number, workflow_name, workflow_path,
            event, git_ref, commit_sha, status, triggered_by
        )
        VALUES ($1, $2, $3, $4, 'workflow_dispatch', $5, $6, 'queued', $7)
        RETURNING id, repository_id, run_number, workflow_name, workflow_path, event, git_ref,
                  commit_sha, status, triggered_by, started_at, completed_at, created_at
        "#,
    )
    .bind(repo_id)
    .bind(next_num)
    .bind(&workflow_name)
    .bind(&workflow_path)
    .bind(&git_ref)
    .bind(&commit_sha)
    .bind(auth_user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let job_names = payload
        .job_names
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| vec!["build-and-test".into()]);

    let mut jobs = Vec::new();
    for jname in job_names.into_iter().take(12) {
        let trimmed = jname.trim();
        if trimmed.is_empty() {
            continue;
        }
        let job = sqlx::query_as::<_, CiJobResponse>(
            r#"
            INSERT INTO ci_jobs (run_id, name, status)
            VALUES ($1, $2, 'queued')
            RETURNING id, run_id, name, required_labels, runner_id, status,
                      logs, exit_code, started_at, completed_at, created_at
            "#,
        )
        .bind(run.id)
        .bind(trimmed)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        jobs.push(job);
    }

    if !commit_sha.is_empty() {
        let _ = sqlx::query(
            r#"
            INSERT INTO ci_commit_statuses (repository_id, commit_sha, context, state, description)
            VALUES ($1, $2, $3, 'pending', 'Workflow queued')
            ON CONFLICT (repository_id, commit_sha, context) DO UPDATE SET
                state = 'pending', description = 'Workflow queued', updated_at = NOW()
            "#,
        )
        .bind(repo_id)
        .bind(&commit_sha)
        .bind(&workflow_name)
        .execute(&state.pool)
        .await;
    }

    Ok((StatusCode::CREATED, Json(CiRunDetailResponse { run, jobs })))
}

pub async fn get_run_detail(
    auth_user: AuthenticatedUser,
    Path((repo_id, run_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<CiRunDetailResponse>, AppError> {
    let (_repo, _) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    let run = sqlx::query_as::<_, CiWorkflowRunResponse>(
        r#"
        SELECT id, repository_id, run_number, workflow_name, workflow_path, event, git_ref,
               commit_sha, status, triggered_by, started_at, completed_at, created_at
        FROM ci_workflow_runs
        WHERE id = $1 AND repository_id = $2
        "#,
    )
    .bind(run_id)
    .bind(repo_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Workflow run not found".into()))?;

    let jobs = sqlx::query_as::<_, CiJobResponse>(
        r#"
        SELECT id, run_id, name, required_labels, runner_id, status,
               logs, exit_code, started_at, completed_at, created_at
        FROM ci_jobs
        WHERE run_id = $1
        ORDER BY created_at ASC
        "#,
    )
    .bind(run_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(CiRunDetailResponse { run, jobs }))
}

pub async fn cancel_run(
    auth_user: AuthenticatedUser,
    Path((repo_id, run_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<CiWorkflowRunResponse>, AppError> {
    let (_repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to cancel workflow runs".into(),
        ));
    }

    let run = sqlx::query_as::<_, CiWorkflowRunResponse>(
        r#"
        UPDATE ci_workflow_runs
        SET status = 'cancelled', completed_at = NOW()
        WHERE id = $1 AND repository_id = $2 AND status IN ('queued', 'in_progress')
        RETURNING id, repository_id, run_number, workflow_name, workflow_path, event, git_ref,
                  commit_sha, status, triggered_by, started_at, completed_at, created_at
        "#,
    )
    .bind(run_id)
    .bind(repo_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Active workflow run not found".into()))?;

    let _ = sqlx::query(
        r#"
        UPDATE ci_jobs
        SET status = 'cancelled', completed_at = NOW()
        WHERE run_id = $1 AND status IN ('queued', 'in_progress')
        "#,
    )
    .bind(run_id)
    .execute(&state.pool)
    .await;

    Ok(Json(run))
}

pub async fn ai_triage_run(
    auth_user: AuthenticatedUser,
    Path((repo_id, run_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<AiFailureTriageResponse>, AppError> {
    let (_repo, _) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    let jobs = sqlx::query_as::<_, CiJobResponse>(
        r#"
        SELECT id, run_id, name, required_labels, runner_id, status,
               logs, exit_code, started_at, completed_at, created_at
        FROM ci_jobs
        WHERE run_id = $1
        ORDER BY created_at ASC
        "#,
    )
    .bind(run_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut suggestions = Vec::new();
    let mut combined_logs = String::new();
    for job in &jobs {
        if !job.logs.is_empty() {
            combined_logs.push_str(&job.logs);
            combined_logs.push('\n');
        }
    }

    let lower = combined_logs.to_ascii_lowercase();
    if lower.contains("cargo") && (lower.contains("error[e") || lower.contains("clippy")) {
        suggestions.push(
            "Rust compiler or Clippy error detected — inspect the first `error[E...]` line and run `cargo clippy --locked -- -D warnings` locally.".into(),
        );
    }
    if lower.contains("ts2") || lower.contains("tsc") || lower.contains("biome") {
        suggestions.push(
            "TypeScript or Biome lint error detected — run `npm run lint` in `apps/web` to verify types and lint rules.".into(),
        );
    }
    if lower.contains("out of memory") || lower.contains("oom") || lower.contains("exit code 137") {
        suggestions.push(
            "Container hit memory limit (OOM / exit 137) — increase runner container memory cap or split parallel build jobs.".into(),
        );
    }
    if lower.contains("connection refused") || lower.contains("timeout") {
        suggestions.push(
            "Network or service dependency timeout detected — verify service healthchecks (Postgres/Redis) before running test steps.".into(),
        );
    }
    if suggestions.is_empty() {
        suggestions.push(
            "Inspect the failing step logs above, verify required CI secrets are configured, and re-run once fixed.".into(),
        );
    }

    let failed_count = jobs.iter().filter(|j| j.status == "failure").count();
    let summary = if failed_count == 0 {
        format!(
            "Checked {} job(s) in this run — no failed jobs detected.",
            jobs.len()
        )
    } else {
        format!(
            "Diagnosed {failed_count} failed job(s) across {} total job(s).",
            jobs.len()
        )
    };

    Ok(Json(AiFailureTriageResponse {
        run_id,
        summary,
        suggestions,
    }))
}

pub async fn list_commit_statuses(
    auth_user: AuthenticatedUser,
    Path((repo_id, sha)): Path<(Uuid, String)>,
    State(state): State<AppState>,
) -> Result<Json<Vec<CiCommitStatusResponse>>, AppError> {
    let (_repo, _) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    engine::validate_oid(&sha)?;
    let rows = sqlx::query_as::<_, CiCommitStatusResponse>(
        r#"
        SELECT id, repository_id, commit_sha, context, state, description,
               target_url, created_at, updated_at
        FROM ci_commit_statuses
        WHERE repository_id = $1 AND commit_sha = $2
        ORDER BY context ASC
        "#,
    )
    .bind(repo_id)
    .bind(&sha)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn upsert_commit_status(
    auth_user: AuthenticatedUser,
    Path((repo_id, sha)): Path<(Uuid, String)>,
    State(state): State<AppState>,
    Json(payload): Json<UpsertCommitStatusRequest>,
) -> Result<Json<CiCommitStatusResponse>, AppError> {
    let (_repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to report commit statuses".into(),
        ));
    }
    engine::validate_oid(&sha)?;
    let context = payload.context.trim();
    if context.is_empty() || context.len() > 120 {
        return Err(AppError::ValidationError(
            "Status context must be 1 to 120 characters".into(),
        ));
    }
    if !matches!(
        payload.state.as_str(),
        "pending" | "success" | "failure" | "error"
    ) {
        return Err(AppError::ValidationError(
            "State must be 'pending', 'success', 'failure', or 'error'".into(),
        ));
    }

    let row = sqlx::query_as::<_, CiCommitStatusResponse>(
        r#"
        INSERT INTO ci_commit_statuses (
            repository_id, commit_sha, context, state, description, target_url
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (repository_id, commit_sha, context) DO UPDATE SET
            state = EXCLUDED.state,
            description = EXCLUDED.description,
            target_url = EXCLUDED.target_url,
            updated_at = NOW()
        RETURNING id, repository_id, commit_sha, context, state, description,
                  target_url, created_at, updated_at
        "#,
    )
    .bind(repo_id)
    .bind(&sha)
    .bind(context)
    .bind(&payload.state)
    .bind(payload.description.unwrap_or_default().trim())
    .bind(payload.target_url.as_deref().map(str::trim))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(row))
}

pub async fn list_secrets(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<CiSecretSummary>>, AppError> {
    let (_repo, _) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    let rows = sqlx::query_as::<_, CiSecretSummary>(
        r#"
        SELECT id, repository_id, name, created_at, updated_at
        FROM ci_secrets
        WHERE repository_id = $1
        ORDER BY name ASC
        "#,
    )
    .bind(repo_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn upsert_secret(
    auth_user: AuthenticatedUser,
    Path(repo_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<UpsertSecretRequest>,
) -> Result<Json<CiSecretSummary>, AppError> {
    let (_repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can manage CI secrets".into(),
        ));
    }
    let name = payload.name.trim().to_ascii_uppercase();
    if name.is_empty()
        || name.len() > 120
        || !name
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
    {
        return Err(AppError::ValidationError(
            "Secret name must be 1 to 120 uppercase letters, digits, or underscores".into(),
        ));
    }
    if payload.value.is_empty() || payload.value.len() > 32_768 {
        return Err(AppError::ValidationError(
            "Secret value must be 1 to 32768 characters".into(),
        ));
    }

    let row = sqlx::query_as::<_, CiSecretSummary>(
        r#"
        INSERT INTO ci_secrets (repository_id, name, encrypted_value, created_by)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (repository_id, name) DO UPDATE SET
            encrypted_value = EXCLUDED.encrypted_value,
            updated_at = NOW()
        RETURNING id, repository_id, name, created_at, updated_at
        "#,
    )
    .bind(repo_id)
    .bind(&name)
    .bind(&payload.value)
    .bind(auth_user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(row))
}

pub async fn delete_secret(
    auth_user: AuthenticatedUser,
    Path((repo_id, secret_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let (_repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace admins and owners can delete CI secrets".into(),
        ));
    }
    let res = sqlx::query("DELETE FROM ci_secrets WHERE id = $1 AND repository_id = $2")
        .bind(secret_id)
        .bind(repo_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("CI secret not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn runner_heartbeat(
    headers: HeaderMap,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let runner = authenticate_runner(&state.pool, &headers).await?;
    sqlx::query(
        "UPDATE ci_runners SET status = 'online', last_heartbeat_at = NOW() WHERE id = $1",
    )
    .bind(runner.id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn runner_poll_job(
    headers: HeaderMap,
    State(state): State<AppState>,
) -> Result<Json<Option<CiJobResponse>>, AppError> {
    let runner = authenticate_runner(&state.pool, &headers).await?;
    let _ = sqlx::query(
        "UPDATE ci_runners SET status = 'online', last_heartbeat_at = NOW() WHERE id = $1",
    )
    .bind(runner.id)
    .execute(&state.pool)
    .await;

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;
    let job_id: Option<Uuid> = sqlx::query_scalar(
        r#"
        SELECT j.id
        FROM ci_jobs j
        JOIN ci_workflow_runs r ON r.id = j.run_id
        JOIN repositories repo ON repo.id = r.repository_id
        WHERE j.status = 'queued'
          AND repo.workspace_id = $1
          AND j.required_labels <@ $2
        ORDER BY j.created_at ASC
        FOR UPDATE OF j SKIP LOCKED
        LIMIT 1
        "#,
    )
    .bind(runner.workspace_id)
    .bind(&runner.labels)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some(job_id) = job_id else {
        tx.commit().await.map_err(AppError::DatabaseError)?;
        return Ok(Json(None));
    };

    let claimed = sqlx::query_as::<_, CiJobResponse>(
        r#"
        UPDATE ci_jobs
        SET status = 'in_progress', runner_id = $1, started_at = NOW()
        WHERE id = $2
        RETURNING id, run_id, name, required_labels, runner_id, status,
                  logs, exit_code, started_at, completed_at, created_at
        "#,
    )
    .bind(runner.id)
    .bind(job_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let _ = sqlx::query(
        r#"
        UPDATE ci_workflow_runs
        SET status = 'in_progress', started_at = COALESCE(started_at, NOW())
        WHERE id = $1 AND status = 'queued'
        "#,
    )
    .bind(claimed.run_id)
    .execute(&mut *tx)
    .await;

    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok(Json(Some(claimed)))
}

pub async fn runner_complete_job(
    headers: HeaderMap,
    Path(job_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<RunnerCompleteJobRequest>,
) -> Result<Json<CiJobResponse>, AppError> {
    let runner = authenticate_runner(&state.pool, &headers).await?;
    if !matches!(payload.status.as_str(), "success" | "failure" | "cancelled") {
        return Err(AppError::ValidationError(
            "Job status must be 'success', 'failure', or 'cancelled'".into(),
        ));
    }

    let job = sqlx::query_as::<_, CiJobResponse>(
        r#"
        UPDATE ci_jobs
        SET status = $1, logs = COALESCE($2, logs), exit_code = $3, completed_at = NOW()
        WHERE id = $4 AND runner_id = $5
        RETURNING id, run_id, name, required_labels, runner_id, status,
                  logs, exit_code, started_at, completed_at, created_at
        "#,
    )
    .bind(&payload.status)
    .bind(payload.logs.as_deref())
    .bind(payload.exit_code)
    .bind(job_id)
    .bind(runner.id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Assigned job not found".into()))?;

    // Recompute parent run status once all jobs finish.
    let statuses: Vec<String> = sqlx::query_scalar("SELECT status FROM ci_jobs WHERE run_id = $1")
        .bind(job.run_id)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    let all_done = statuses
        .iter()
        .all(|s| matches!(s.as_str(), "success" | "failure" | "cancelled"));
    if all_done {
        let final_status = if statuses.iter().any(|s| s == "failure") {
            "failure"
        } else if statuses.iter().any(|s| s == "cancelled") {
            "cancelled"
        } else {
            "success"
        };
        let run_meta: Option<(Uuid, String, String)> = sqlx::query_as(
            r#"
            UPDATE ci_workflow_runs
            SET status = $1, completed_at = NOW()
            WHERE id = $2
            RETURNING repository_id, commit_sha, workflow_name
            "#,
        )
        .bind(final_status)
        .bind(job.run_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

        if let Some((repo_id, commit_sha, wf_name)) = run_meta {
            if !commit_sha.is_empty() {
                let commit_state = if final_status == "success" {
                    "success"
                } else {
                    "failure"
                };
                let _ = sqlx::query(
                    r#"
                    INSERT INTO ci_commit_statuses (
                        repository_id, commit_sha, context, state, description
                    )
                    VALUES ($1, $2, $3, $4, $5)
                    ON CONFLICT (repository_id, commit_sha, context) DO UPDATE SET
                        state = EXCLUDED.state,
                        description = EXCLUDED.description,
                        updated_at = NOW()
                    "#,
                )
                .bind(repo_id)
                .bind(&commit_sha)
                .bind(&wf_name)
                .bind(commit_state)
                .bind(format!("Workflow finished: {final_status}"))
                .execute(&state.pool)
                .await;
            }
        }
    }

    Ok(Json(job))
}
