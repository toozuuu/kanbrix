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
    domain::{
        git::engine,
        service_desk::deployment_policy::{
            evaluate_deployment_policy, normalize_environment_slug, record_gate_decision,
            DeploymentPolicyInput,
        },
    },
};

pub const RUNNER_TOKEN_PREFIX: &str = "kbx_run_";

#[derive(Debug, sqlx::FromRow)]
struct RepoRow {
    id: Uuid,
    workspace_id: Uuid,
    project_id: Option<Uuid>,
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
    pub job_kind: String,
    pub project_id: Option<Uuid>,
    pub target_environment: Option<String>,
    pub change_request_issue_id: Option<Uuid>,
    pub commit_sha: Option<String>,
    pub artifact_version_id: Option<Uuid>,
    pub gate_status: String,
    pub blocked_reason: Option<String>,
    pub blocked_next_action: Option<String>,
    pub last_gate_evaluated_at: Option<DateTime<Utc>>,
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
pub struct DispatchJobSpec {
    pub name: String,
    pub job_kind: Option<String>,
    pub target_environment: Option<String>,
    pub change_request_issue_id: Option<Uuid>,
    pub commit_sha: Option<String>,
    pub artifact_version_id: Option<Uuid>,
    pub required_labels: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
pub struct DispatchRunRequest {
    pub workflow_name: Option<String>,
    pub workflow_path: Option<String>,
    pub git_ref: Option<String>,
    pub commit_sha: Option<String>,
    pub job_names: Option<Vec<String>>,
    pub jobs: Option<Vec<DispatchJobSpec>>,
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
        "SELECT id, workspace_id, project_id, default_branch FROM repositories WHERE id = $1",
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
        .route("/{workspace_id}/runners/{runner_id}", delete(delete_runner))
}

pub mod automatic;
pub fn repository_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/{repo_id}/automatic-ci",
            get(automatic::get).put(automatic::save),
        )
        .route(
            "/{repo_id}/automatic-ci/events",
            get(automatic::list_events),
        )
        .route(
            "/{repo_id}/automatic-ci/events/{event_id}/retry",
            post(automatic::retry_event),
        )
        .route("/{repo_id}/runs/{run_id}/retry", post(automatic::retry))
        .route("/{repo_id}/runs", get(list_runs).post(dispatch_run))
        .route("/{repo_id}/runs/{run_id}", get(get_run_detail))
        .route("/{repo_id}/runs/{run_id}/cancel", post(cancel_run))
        .route(
            "/{repo_id}/runs/{run_id}/reevaluate",
            post(reevaluate_run_gates),
        )
        .route("/{repo_id}/runs/{run_id}/ai-triage", post(ai_triage_run))
        .route(
            "/{repo_id}/statuses/{sha}",
            get(list_commit_statuses).post(upsert_commit_status),
        )
        .route("/{repo_id}/secrets", get(list_secrets).post(upsert_secret))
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

    Ok((
        StatusCode::CREATED,
        Json(CreateRunnerResponse { runner, token }),
    ))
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
    let resolved_sha = engine::resolve_ref_oid(&disk_path, &git_ref)
        .await
        .unwrap_or_default();
    let commit_sha = payload
        .commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or(resolved_sha);
    if !commit_sha.is_empty() {
        engine::validate_oid(&commit_sha)?;
    }

    let workflow_name = payload
        .workflow_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("CI Pipeline")
        .to_string();
    if workflow_name.eq_ignore_ascii_case("ci/automatic")
        || workflow_name.eq_ignore_ascii_case("qa/requirements")
    {
        return Err(AppError::ValidationError("Reserved workflow name".into()));
    }
    let workflow_path = payload
        .workflow_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(".kanbrix/workflows/ci.yml")
        .to_string();

    let specs: Vec<DispatchJobSpec> = if let Some(list) = payload.jobs.filter(|v| !v.is_empty()) {
        list
    } else {
        payload
            .job_names
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| vec!["build-and-test".into()])
            .into_iter()
            .map(|name| DispatchJobSpec {
                name,
                job_kind: None,
                target_environment: None,
                change_request_issue_id: None,
                commit_sha: None,
                artifact_version_id: None,
                required_labels: None,
            })
            .collect()
    };

    for spec in &specs {
        if spec
            .required_labels
            .as_ref()
            .is_some_and(|labels| labels.iter().any(|label| label.trim() == "isolated-ci"))
        {
            return Err(AppError::ValidationError(
                "The isolated-ci runner pool is reserved for automatic builds".into(),
            ));
        }
        if let Some(cr_issue_id) = spec.change_request_issue_id {
            let issue_ws: Option<(Uuid, Uuid)> = sqlx::query_as(
                "SELECT p.workspace_id, i.project_id
                 FROM issues i
                 JOIN projects p ON p.id = i.project_id
                 WHERE i.id = $1 AND i.archived_at IS NULL",
            )
            .bind(cr_issue_id)
            .fetch_optional(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?;
            let Some((ws_id, _)) = issue_ws else {
                return Err(AppError::NotFound(
                    "Linked change request issue not found".into(),
                ));
            };
            if ws_id != repo.workspace_id {
                return Err(AppError::Forbidden(
                    "Cannot link a change request from a different workspace".into(),
                ));
            }
        }
        if let Some(ref s_sha) = spec.commit_sha {
            let trimmed = s_sha.trim();
            if !trimmed.is_empty() {
                engine::validate_oid(trimmed)?;
            }
        }
    }

    let mut tx = state.pool.begin().await?;
    sqlx::query("SELECT id FROM repositories WHERE id=$1 FOR UPDATE")
        .bind(repo_id)
        .execute(&mut *tx)
        .await?;
    let next_num: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(run_number), 0) + 1 FROM ci_workflow_runs WHERE repository_id = $1",
    )
    .bind(repo_id)
    .fetch_one(&mut *tx)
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
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await?;
    let mut conn = state
        .pool
        .acquire()
        .await
        .map_err(AppError::DatabaseError)?;
    let correlation_id = format!("dispatch-{}", run.id);
    let mut jobs = Vec::new();
    let mut has_standard_job = false;

    for spec in specs.into_iter().take(12) {
        let trimmed = spec.name.trim();
        if trimmed.is_empty() {
            continue;
        }
        let job_kind = match spec
            .job_kind
            .as_deref()
            .map(|s| s.trim().to_ascii_lowercase())
            .as_deref()
        {
            Some("deployment") => "deployment".to_string(),
            _ => "standard".to_string(),
        };
        if job_kind != "deployment" {
            has_standard_job = true;
        }
        let target_env = spec
            .target_environment
            .as_deref()
            .map(normalize_environment_slug)
            .filter(|s| !s.is_empty());
        let job_sha = spec
            .commit_sha
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                if commit_sha.is_empty() {
                    None
                } else {
                    Some(commit_sha.clone())
                }
            });
        let req_labels: Vec<String> = spec
            .required_labels
            .unwrap_or_else(|| vec!["linux".into()])
            .into_iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty() && s.len() <= 40)
            .collect();
        let final_labels = if req_labels.is_empty() {
            vec!["linux".to_string()]
        } else {
            req_labels
        };

        let eval = evaluate_deployment_policy(
            &mut conn,
            &DeploymentPolicyInput {
                workspace_id: repo.workspace_id,
                project_id: repo.project_id,
                repository_id: Some(repo.id),
                job_kind: job_kind.clone(),
                target_environment: target_env.clone(),
                change_request_issue_id: spec.change_request_issue_id,
                commit_sha: job_sha.clone(),
                artifact_version_id: spec.artifact_version_id,
                self_workflow_context: Some(workflow_name.clone()),
            },
            Utc::now(),
        )
        .await?;

        let (gate_status, blocked_reason, blocked_next_action, eval_hash) = if !eval.gate_required {
            ("not_required", None, None, None)
        } else if eval.allowed {
            ("allowed", None, None, Some(eval.decision_hash.clone()))
        } else {
            (
                "blocked",
                Some(eval.reasons.join("; ")),
                eval.next_action.clone(),
                Some(eval.decision_hash.clone()),
            )
        };

        let job = sqlx::query_as::<_, CiJobResponse>(
            r#"
            INSERT INTO ci_jobs (
                run_id, name, required_labels, status, job_kind, project_id,
                target_environment, change_request_issue_id, commit_sha, artifact_version_id,
                gate_status, blocked_reason, blocked_next_action,
                last_gate_evaluated_at, last_gate_decision_hash
            )
            VALUES ($1, $2, $3, 'queued', $4, $5, $6, $7, $8, $9, $10, $11, $12,
                    CASE WHEN $10 = 'not_required' THEN NULL ELSE NOW() END, $13)
            RETURNING id, run_id, name, required_labels, runner_id, status,
                      logs, exit_code, job_kind, project_id, target_environment,
                      change_request_issue_id, commit_sha, artifact_version_id,
                      gate_status, blocked_reason, blocked_next_action,
                      last_gate_evaluated_at, started_at, completed_at, created_at
            "#,
        )
        .bind(run.id)
        .bind(trimmed)
        .bind(&final_labels)
        .bind(&job_kind)
        .bind(repo.project_id)
        .bind(&target_env)
        .bind(spec.change_request_issue_id)
        .bind(&job_sha)
        .bind(spec.artifact_version_id)
        .bind(gate_status)
        .bind(&blocked_reason)
        .bind(&blocked_next_action)
        .bind(&eval_hash)
        .fetch_one(&mut *conn)
        .await
        .map_err(AppError::DatabaseError)?;

        if eval.gate_required {
            if let Some(pid) = repo.project_id {
                let _ = record_gate_decision(
                    &mut conn,
                    repo.workspace_id,
                    pid,
                    Some(job.id),
                    spec.change_request_issue_id,
                    eval.environment_slug.as_deref(),
                    eval.effective_commit_sha.as_deref(),
                    gate_status,
                    &eval.reasons,
                    eval.next_action.as_deref(),
                    Some(auth_user.id),
                    None,
                    &correlation_id,
                )
                .await;
            }
        }

        jobs.push(job);
    }

    if !commit_sha.is_empty() && has_standard_job {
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
               logs, exit_code, job_kind, project_id, target_environment,
               change_request_issue_id, commit_sha, artifact_version_id,
               gate_status, blocked_reason, blocked_next_action,
               last_gate_evaluated_at, started_at, completed_at, created_at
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

pub async fn reevaluate_run_gates(
    auth_user: AuthenticatedUser,
    Path((repo_id, run_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<CiRunDetailResponse>, AppError> {
    let (repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden(
            "You do not have permission to re-evaluate workflow gates".into(),
        ));
    }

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

    #[derive(sqlx::FromRow)]
    struct QueuedJobMeta {
        id: Uuid,
        job_kind: String,
        project_id: Option<Uuid>,
        target_environment: Option<String>,
        change_request_issue_id: Option<Uuid>,
        commit_sha: Option<String>,
        artifact_version_id: Option<Uuid>,
        last_gate_decision_hash: Option<String>,
    }

    let queued = sqlx::query_as::<_, QueuedJobMeta>(
        r#"
        SELECT id, job_kind, project_id, target_environment, change_request_issue_id,
               commit_sha, artifact_version_id, last_gate_decision_hash
        FROM ci_jobs
        WHERE run_id = $1 AND status = 'queued'
        ORDER BY created_at ASC
        "#,
    )
    .bind(run_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut conn = state
        .pool
        .acquire()
        .await
        .map_err(AppError::DatabaseError)?;
    let correlation_id = format!("reeval-{}", Uuid::new_v4());
    let now = Utc::now();

    for q in queued {
        let eval = evaluate_deployment_policy(
            &mut conn,
            &DeploymentPolicyInput {
                workspace_id: repo.workspace_id,
                project_id: q.project_id.or(repo.project_id),
                repository_id: Some(repo.id),
                job_kind: q.job_kind,
                target_environment: q.target_environment,
                change_request_issue_id: q.change_request_issue_id,
                commit_sha: q.commit_sha.or_else(|| {
                    if run.commit_sha.is_empty() {
                        None
                    } else {
                        Some(run.commit_sha.clone())
                    }
                }),
                artifact_version_id: q.artifact_version_id,
                self_workflow_context: Some(run.workflow_name.clone()),
            },
            now,
        )
        .await?;

        if !eval.gate_required {
            continue;
        }
        let gate_status = if eval.allowed { "allowed" } else { "blocked" };
        let blocked_reason = if eval.allowed {
            None
        } else {
            Some(eval.reasons.join("; "))
        };
        sqlx::query(
            r#"
            UPDATE ci_jobs
            SET gate_status = $1,
                blocked_reason = $2,
                blocked_next_action = $3,
                last_gate_evaluated_at = NOW(),
                last_gate_decision_hash = $4
            WHERE id = $5
            "#,
        )
        .bind(gate_status)
        .bind(&blocked_reason)
        .bind(&eval.next_action)
        .bind(&eval.decision_hash)
        .bind(q.id)
        .execute(&mut *conn)
        .await
        .map_err(AppError::DatabaseError)?;

        if q.last_gate_decision_hash.as_deref() != Some(eval.decision_hash.as_str()) {
            if let Some(pid) = q.project_id.or(repo.project_id) {
                let _ = record_gate_decision(
                    &mut conn,
                    repo.workspace_id,
                    pid,
                    Some(q.id),
                    q.change_request_issue_id,
                    eval.environment_slug.as_deref(),
                    eval.effective_commit_sha.as_deref(),
                    gate_status,
                    &eval.reasons,
                    eval.next_action.as_deref(),
                    Some(auth_user.id),
                    None,
                    &correlation_id,
                )
                .await;
            }
        }
    }

    let jobs = sqlx::query_as::<_, CiJobResponse>(
        r#"
        SELECT id, run_id, name, required_labels, runner_id, status,
               logs, exit_code, job_kind, project_id, target_environment,
               change_request_issue_id, commit_sha, artifact_version_id,
               gate_status, blocked_reason, blocked_next_action,
               last_gate_evaluated_at, started_at, completed_at, created_at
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
    let (repo, role) = load_repo_access(&state.pool, repo_id, auth_user.id).await?;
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

    type CancelledGatedJob = (
        Uuid,
        Option<Uuid>,
        Option<Uuid>,
        Option<String>,
        Option<String>,
    );
    let cancelled_gated: Vec<CancelledGatedJob> =
        sqlx::query_as(
            r#"
            UPDATE ci_jobs
            SET status = 'cancelled',
                gate_status = CASE WHEN gate_status = 'not_required' THEN 'not_required' ELSE 'cancelled' END,
                completed_at = NOW()
            WHERE run_id = $1 AND status IN ('queued', 'in_progress')
            RETURNING id, project_id, change_request_issue_id, target_environment, commit_sha
            "#,
        )
        .bind(run_id)
        .fetch_all(&state.pool)
        .await
        .unwrap_or_default();

    if let Ok(mut conn) = state.pool.acquire().await {
        let corr = format!("cancel-{run_id}");
        for (jid, pid, cr_id, env, sha) in cancelled_gated {
            if cr_id.is_some() || env.is_some() {
                if let Some(project_id) = pid.or(repo.project_id) {
                    let _ = record_gate_decision(
                        &mut conn,
                        repo.workspace_id,
                        project_id,
                        Some(jid),
                        cr_id,
                        env.as_deref(),
                        sha.as_deref(),
                        "cancelled",
                        &["Workflow run cancelled by user".into()],
                        None,
                        Some(auth_user.id),
                        None,
                        &corr,
                    )
                    .await;
                }
            }
        }
    }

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
               logs, exit_code, job_kind, project_id, target_environment,
               change_request_issue_id, commit_sha, artifact_version_id,
               gate_status, blocked_reason, blocked_next_action,
               last_gate_evaluated_at, started_at, completed_at, created_at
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
    if context.eq_ignore_ascii_case("ci/automatic")
        || context.eq_ignore_ascii_case("qa/requirements")
    {
        return Err(AppError::ValidationError("Reserved status context".into()));
    }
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
    sqlx::query("UPDATE ci_runners SET status = 'online', last_heartbeat_at = NOW() WHERE id = $1")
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

    #[derive(sqlx::FromRow)]
    struct CandidateJob {
        id: Uuid,
        repository_id: Uuid,
        repo_project_id: Option<Uuid>,
        workflow_name: String,
        run_commit_sha: String,
        job_kind: String,
        project_id: Option<Uuid>,
        target_environment: Option<String>,
        change_request_issue_id: Option<Uuid>,
        commit_sha: Option<String>,
        artifact_version_id: Option<Uuid>,
        last_gate_decision_hash: Option<String>,
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;
    let candidates = sqlx::query_as::<_, CandidateJob>(
        r#"
        SELECT j.id, r.repository_id, repo.project_id AS repo_project_id,
               r.workflow_name, r.commit_sha AS run_commit_sha,
               j.job_kind, j.project_id, j.target_environment,
               j.change_request_issue_id, j.commit_sha, j.artifact_version_id,
               j.last_gate_decision_hash
        FROM ci_jobs j
        JOIN ci_workflow_runs r ON r.id = j.run_id
        JOIN repositories repo ON repo.id = r.repository_id
        LEFT JOIN ci_auto_workflows aw ON aw.repository_id = r.repository_id
        WHERE j.status = 'queued'
          AND repo.workspace_id = $1
          AND j.required_labels <@ $2
          AND (r.auto_key IS NOT NULL) = ('isolated-ci' = ANY($2))
          AND (r.auto_key IS NULL OR (
              NOT EXISTS (
                  SELECT 1 FROM ci_workflow_runs prior WHERE prior.repository_id=r.repository_id
                  AND prior.git_ref=r.git_ref AND prior.auto_key IS NOT NULL AND prior.run_number<r.run_number
                  AND prior.status IN ('queued','in_progress')
              )
              AND (
                  SELECT count(*) FROM ci_workflow_runs active
                  WHERE active.repository_id = r.repository_id
                    AND active.auto_key IS NOT NULL
                    AND active.status = 'in_progress'
              ) < COALESCE(aw.max_concurrent_runs, 1)
          ))
        ORDER BY j.created_at ASC
        FOR UPDATE OF j SKIP LOCKED
        LIMIT 50
        "#,
    )
    .bind(runner.workspace_id)
    .bind(&runner.labels)
    .fetch_all(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let now = Utc::now();
    let correlation_id = format!("poll-{}", Uuid::new_v4());

    for cand in candidates {
        let effective_project_id = cand.project_id.or(cand.repo_project_id);
        let effective_sha = cand.commit_sha.clone().or_else(|| {
            if cand.run_commit_sha.is_empty() {
                None
            } else {
                Some(cand.run_commit_sha.clone())
            }
        });

        let eval = evaluate_deployment_policy(
            &mut tx,
            &DeploymentPolicyInput {
                workspace_id: runner.workspace_id,
                project_id: effective_project_id,
                repository_id: Some(cand.repository_id),
                job_kind: cand.job_kind.clone(),
                target_environment: cand.target_environment.clone(),
                change_request_issue_id: cand.change_request_issue_id,
                commit_sha: effective_sha,
                artifact_version_id: cand.artifact_version_id,
                self_workflow_context: Some(cand.workflow_name.clone()),
            },
            now,
        )
        .await?;

        if !eval.allowed {
            let reason_text = eval.reasons.join("; ");
            sqlx::query(
                r#"
                UPDATE ci_jobs
                SET gate_status = 'blocked',
                    blocked_reason = $1,
                    blocked_next_action = $2,
                    last_gate_evaluated_at = NOW(),
                    last_gate_decision_hash = $3
                WHERE id = $4
                "#,
            )
            .bind(&reason_text)
            .bind(&eval.next_action)
            .bind(&eval.decision_hash)
            .bind(cand.id)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;

            if cand.last_gate_decision_hash.as_deref() != Some(eval.decision_hash.as_str()) {
                if let Some(pid) = effective_project_id {
                    let _ = record_gate_decision(
                        &mut tx,
                        runner.workspace_id,
                        pid,
                        Some(cand.id),
                        cand.change_request_issue_id,
                        eval.environment_slug.as_deref(),
                        eval.effective_commit_sha.as_deref(),
                        "blocked",
                        &eval.reasons,
                        eval.next_action.as_deref(),
                        None,
                        Some(runner.id),
                        &correlation_id,
                    )
                    .await;
                }
            }
            continue;
        }

        let gate_status = if eval.gate_required {
            "allowed"
        } else {
            "not_required"
        };
        let claimed = sqlx::query_as::<_, CiJobResponse>(
            r#"
            UPDATE ci_jobs
            SET status = 'in_progress',
                runner_id = $1,
                started_at = NOW(),
                gate_status = $2,
                blocked_reason = NULL,
                blocked_next_action = NULL,
                last_gate_evaluated_at = CASE WHEN $2 = 'not_required' THEN last_gate_evaluated_at ELSE NOW() END,
                last_gate_decision_hash = CASE WHEN $2 = 'not_required' THEN last_gate_decision_hash ELSE $3 END
            WHERE id = $4
            RETURNING id, run_id, name, required_labels, runner_id, status,
                      logs, exit_code, job_kind, project_id, target_environment,
                      change_request_issue_id, commit_sha, artifact_version_id,
                      gate_status, blocked_reason, blocked_next_action,
                      last_gate_evaluated_at, started_at, completed_at, created_at
            "#,
        )
        .bind(runner.id)
        .bind(gate_status)
        .bind(&eval.decision_hash)
        .bind(cand.id)
        .fetch_one(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;

        if eval.gate_required {
            if let Some(pid) = effective_project_id {
                let _ = record_gate_decision(
                    &mut tx,
                    runner.workspace_id,
                    pid,
                    Some(claimed.id),
                    cand.change_request_issue_id,
                    eval.environment_slug.as_deref(),
                    eval.effective_commit_sha.as_deref(),
                    "claimed",
                    &[],
                    None,
                    None,
                    Some(runner.id),
                    &correlation_id,
                )
                .await;
            }
        }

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
        return Ok(Json(Some(claimed)));
    }

    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok(Json(None))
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
        WHERE id = $4 AND runner_id = $5 AND status='in_progress'
        RETURNING id, run_id, name, required_labels, runner_id, status,
                  logs, exit_code, job_kind, project_id, target_environment,
                  change_request_issue_id, commit_sha, artifact_version_id,
                  gate_status, blocked_reason, blocked_next_action,
                  last_gate_evaluated_at, started_at, completed_at, created_at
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
