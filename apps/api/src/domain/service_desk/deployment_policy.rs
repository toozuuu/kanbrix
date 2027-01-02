use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

use super::portal::{require_admin_role, require_project_access};

pub fn normalize_environment_slug(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(64)
        .collect()
}

#[derive(Debug, Serialize, FromRow)]
pub struct DeploymentEnvironment {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub slug: String,
    pub is_protected: bool,
    pub require_change_request: bool,
    pub require_approval: bool,
    pub require_checks: bool,
    pub enforce_freezes: bool,
    pub required_check_contexts: Vec<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertDeploymentEnvironmentRequest {
    pub name: String,
    pub slug: Option<String>,
    pub is_protected: Option<bool>,
    pub require_change_request: Option<bool>,
    pub require_approval: Option<bool>,
    pub require_checks: Option<bool>,
    pub enforce_freezes: Option<bool>,
    pub required_check_contexts: Option<Vec<String>>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct DeploymentGateDecisionRecord {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub project_id: Uuid,
    pub job_id: Option<Uuid>,
    pub issue_id: Option<Uuid>,
    pub environment_slug: Option<String>,
    pub commit_sha: Option<String>,
    pub decision: String,
    pub reasons: Value,
    pub next_action: Option<String>,
    pub actor_id: Option<Uuid>,
    pub runner_id: Option<Uuid>,
    pub correlation_id: String,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct ProjectDeploymentJobItem {
    pub job_id: Uuid,
    pub run_id: Uuid,
    pub repository_id: Uuid,
    pub repository_name: String,
    pub run_number: i32,
    pub workflow_name: String,
    pub job_name: String,
    pub job_kind: String,
    pub target_environment: Option<String>,
    pub change_request_issue_id: Option<Uuid>,
    pub change_identifier: Option<String>,
    pub commit_sha: Option<String>,
    pub artifact_version_id: Option<Uuid>,
    pub status: String,
    pub gate_status: String,
    pub blocked_reason: Option<String>,
    pub blocked_next_action: Option<String>,
    pub runner_id: Option<Uuid>,
    pub last_gate_evaluated_at: Option<DateTime<Utc>>,
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct DeploymentPolicyInput {
    pub workspace_id: Uuid,
    pub project_id: Option<Uuid>,
    pub repository_id: Option<Uuid>,
    pub job_kind: String,
    pub target_environment: Option<String>,
    pub change_request_issue_id: Option<Uuid>,
    pub commit_sha: Option<String>,
    pub artifact_version_id: Option<Uuid>,
    /// Workflow check context belonging to the deployment run itself, ignored when
    /// evaluating prerequisite commit checks so a queued deployment does not self-block.
    pub self_workflow_context: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DeploymentPolicyEvaluation {
    pub gate_required: bool,
    pub allowed: bool,
    pub environment_slug: Option<String>,
    pub is_protected_environment: bool,
    pub change_type: Option<String>,
    pub cab_approved: bool,
    pub effective_commit_sha: Option<String>,
    pub active_freezes: Vec<String>,
    pub reasons: Vec<String>,
    pub next_action: Option<String>,
    pub decision_hash: String,
}

#[derive(Debug, FromRow)]
struct EnvPolicyRow {
    is_protected: bool,
    require_change_request: bool,
    require_approval: bool,
    require_checks: bool,
    enforce_freezes: bool,
    required_check_contexts: Vec<String>,
}

#[derive(Debug, FromRow)]
struct ChangePolicyRow {
    workspace_id: Uuid,
    project_id: Uuid,
    change_type: String,
    cab_approved: bool,
    planned_start: Option<DateTime<Utc>>,
    planned_end: Option<DateTime<Utc>>,
    repository_id: Option<Uuid>,
    commit_sha: Option<String>,
    artifact_version_id: Option<Uuid>,
    target_environment: Option<String>,
    approved_commit_sha: Option<String>,
}

#[derive(Debug, FromRow)]
struct LatestApprovalRow {
    id: Uuid,
    status: String,
    reviewed_commit_sha: Option<String>,
    expires_at: Option<DateTime<Utc>>,
}

fn compute_decision_hash(
    allowed: bool,
    env_slug: Option<&str>,
    commit_sha: Option<&str>,
    reasons: &[String],
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(if allowed { b"1|" } else { b"0|" });
    hasher.update(env_slug.unwrap_or("").as_bytes());
    hasher.update(b"|");
    hasher.update(commit_sha.unwrap_or("").as_bytes());
    hasher.update(b"|");
    for r in reasons {
        hasher.update(r.as_bytes());
        hasher.update(b";");
    }
    hex::encode(hasher.finalize())
}

fn short_sha(sha: &str) -> &str {
    if sha.len() > 8 {
        &sha[..8]
    } else {
        sha
    }
}

/// Shared deployment policy evaluator called by:
/// - Manual deployment gate preview (`GET /api/v1/projects/{project_id}/issues/{issue_id}/deployment-gate`)
/// - Job creation (`POST /api/v1/repositories/{repo_id}/runs`)
/// - Atomic runner pickup (`POST /api/v1/runners/poll`)
/// - Manual/event-driven re-evaluation (`POST /api/v1/repositories/{repo_id}/runs/{run_id}/reevaluate`)
pub async fn evaluate_deployment_policy(
    conn: &mut PgConnection,
    input: &DeploymentPolicyInput,
    now: DateTime<Utc>,
) -> Result<DeploymentPolicyEvaluation, AppError> {
    let is_deployment_job = input.job_kind.eq_ignore_ascii_case("deployment");
    let normalized_env = input
        .target_environment
        .as_deref()
        .map(normalize_environment_slug)
        .filter(|s| !s.is_empty());

    // Look up administrator-configured environment policy.
    let env_row: Option<EnvPolicyRow> = match (input.project_id, normalized_env.as_deref()) {
        (Some(pid), Some(slug)) => sqlx::query_as::<_, EnvPolicyRow>(
            "SELECT is_protected, require_change_request, require_approval,
                    require_checks, enforce_freezes, required_check_contexts
             FROM deployment_environments
             WHERE project_id = $1 AND slug = $2",
        )
        .bind(pid)
        .bind(slug)
        .fetch_optional(&mut *conn)
        .await
        .map_err(AppError::DatabaseError)?,
        _ => None,
    };

    let env_is_protected = env_row.as_ref().is_some_and(|e| e.is_protected);
    let gate_required =
        is_deployment_job || env_is_protected || input.change_request_issue_id.is_some();

    if !gate_required {
        let hash = compute_decision_hash(
            true,
            normalized_env.as_deref(),
            input.commit_sha.as_deref(),
            &[],
        );
        return Ok(DeploymentPolicyEvaluation {
            gate_required: false,
            allowed: true,
            environment_slug: normalized_env,
            is_protected_environment: false,
            change_type: None,
            cab_approved: false,
            effective_commit_sha: input.commit_sha.clone(),
            active_freezes: Vec::new(),
            reasons: Vec::new(),
            next_action: None,
            decision_hash: hash,
        });
    }

    let mut reasons: Vec<String> = Vec::new();
    let mut next_action: Option<String> = None;
    let mut set_next = |action: String| {
        if next_action.is_none() {
            next_action = Some(action);
        }
    };

    // Derive effective policy toggles from admin-configured environment (fail-closed defaults for deployment jobs).
    let require_change_request = env_row
        .as_ref()
        .map(|e| e.require_change_request)
        .unwrap_or(is_deployment_job);
    let require_approval = env_row.as_ref().map(|e| e.require_approval).unwrap_or(true);
    let require_checks = env_row.as_ref().map(|e| e.require_checks).unwrap_or(false);
    let enforce_freezes = env_row.as_ref().map(|e| e.enforce_freezes).unwrap_or(true);
    let required_check_contexts = env_row
        .as_ref()
        .map(|e| e.required_check_contexts.clone())
        .unwrap_or_default();

    if is_deployment_job && normalized_env.is_none() {
        reasons.push("Deployment job is missing a target environment".into());
        set_next("Specify a target environment when dispatching a deployment job.".into());
    }

    if input.project_id.is_none() {
        reasons.push(
            "Repository is not linked to a project; protected deployment policy cannot be verified"
                .into(),
        );
        set_next("Link the repository to a project before deploying.".into());
    }

    // Load and validate Change Request
    let mut change_type: Option<String> = None;
    let mut cab_approved = false;
    let mut effective_commit_sha = input
        .commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let mut effective_repo_id = input.repository_id;
    let mut active_freezes: Vec<String> = Vec::new();

    if let Some(issue_id) = input.change_request_issue_id {
        let cr = sqlx::query_as::<_, ChangePolicyRow>(
            "SELECT p.workspace_id, cr.project_id, cr.change_type, cr.cab_approved,
                    cr.planned_start, cr.planned_end, cr.repository_id, cr.commit_sha,
                    cr.artifact_version_id, cr.target_environment, cr.approved_commit_sha
             FROM change_requests cr
             JOIN issues i ON i.id = cr.issue_id
             JOIN projects p ON p.id = cr.project_id
             WHERE cr.issue_id = $1 AND i.archived_at IS NULL",
        )
        .bind(issue_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(AppError::DatabaseError)?;

        match cr {
            None => {
                reasons.push("Authorized change request was not found or is archived".into());
                set_next("Create or link a valid change request for this deployment.".into());
            }
            Some(cr) => {
                if cr.workspace_id != input.workspace_id {
                    reasons.push(
                        "Linked change request belongs to a different workspace and cannot authorize this deployment".into(),
                    );
                    set_next("Link a change request from the same workspace.".into());
                } else if let Some(pid) = input.project_id {
                    if cr.project_id != pid {
                        reasons.push(
                            "Linked change request belongs to a different project than the deployment target".into(),
                        );
                        set_next("Link a change request from this project.".into());
                    }
                }

                // Contradiction checks between job metadata and change request metadata
                if let (Some(job_env), Some(cr_env)) =
                    (normalized_env.as_deref(), cr.target_environment.as_deref())
                {
                    let cr_env_norm = normalize_environment_slug(cr_env);
                    if !cr_env_norm.is_empty() && cr_env_norm != job_env {
                        reasons.push(format!(
                            "Deployment environment '{job_env}' contradicts change request environment '{cr_env_norm}'"
                        ));
                        set_next(
                            "Align the deployment target environment with the change request."
                                .into(),
                        );
                    }
                }
                if let (Some(job_repo), Some(cr_repo)) = (input.repository_id, cr.repository_id) {
                    if job_repo != cr_repo {
                        reasons.push(
                            "Deployment repository contradicts the repository authorized on the change request".into(),
                        );
                        set_next("Dispatch the deployment from the authorized repository.".into());
                    }
                }
                if effective_repo_id.is_none() {
                    effective_repo_id = cr.repository_id;
                }

                let cr_sha = cr
                    .commit_sha
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned);
                if let (Some(job_sha), Some(change_sha)) =
                    (effective_commit_sha.as_deref(), cr_sha.as_deref())
                {
                    if !job_sha.eq_ignore_ascii_case(change_sha) {
                        reasons.push(format!(
                            "Deployment commit {} does not match change request commit {}",
                            short_sha(job_sha),
                            short_sha(change_sha)
                        ));
                        set_next(
                            "Update the change request to the new commit and obtain fresh approval."
                                .into(),
                        );
                    }
                }
                if effective_commit_sha.is_none() {
                    effective_commit_sha = cr_sha;
                }

                if let (Some(job_art), Some(cr_art)) =
                    (input.artifact_version_id, cr.artifact_version_id)
                {
                    if job_art != cr_art {
                        reasons.push(
                            "Deployment artifact contradicts the artifact authorized on the change request".into(),
                        );
                        set_next(
                            "Deploy the exact artifact version linked to the change request."
                                .into(),
                        );
                    }
                }

                change_type = Some(cr.change_type.clone());

                // Check latest approval gate + expiry + revision binding
                let latest_approval = sqlx::query_as::<_, LatestApprovalRow>(
                    "SELECT id, status, reviewed_commit_sha, expires_at
                     FROM issue_approvals
                     WHERE issue_id = $1 AND project_id = $2
                     ORDER BY created_at DESC
                     LIMIT 1",
                )
                .bind(issue_id)
                .bind(cr.project_id)
                .fetch_optional(&mut *conn)
                .await
                .map_err(AppError::DatabaseError)?;

                let needs_approval = require_approval && cr.change_type != "standard";
                if let Some(app) = latest_approval {
                    let is_expired = app.expires_at.is_some_and(|exp| exp <= now);
                    if is_expired && app.status == "pending" {
                        let _ = sqlx::query(
                            "UPDATE issue_approvals SET status = 'expired', decided_at = NOW() WHERE id = $1 AND status = 'pending'",
                        )
                        .bind(app.id)
                        .execute(&mut *conn)
                        .await;
                    }

                    if is_expired || app.status == "expired" {
                        cab_approved = false;
                        if needs_approval {
                            reasons.push("Change approval has expired".into());
                            set_next("Create a new approval gate for the current revision.".into());
                        }
                    } else if app.status == "declined" {
                        cab_approved = false;
                        if needs_approval {
                            reasons.push("Change approval was declined".into());
                            set_next(
                                "Address reviewer feedback and request a fresh approval.".into(),
                            );
                        }
                    } else if app.status != "approved" {
                        cab_approved = false;
                        if needs_approval {
                            reasons.push("CAB approval is still pending".into());
                            set_next(
                                "Obtain the required approvals on the linked change request."
                                    .into(),
                            );
                        }
                    } else {
                        // Approved — verify revision binding when a commit SHA is present
                        let bound_sha = app
                            .reviewed_commit_sha
                            .as_deref()
                            .or(cr.approved_commit_sha.as_deref())
                            .map(str::trim)
                            .filter(|s| !s.is_empty());

                        if let Some(deploy_sha) = effective_commit_sha.as_deref() {
                            match bound_sha {
                                Some(approved_sha)
                                    if approved_sha.eq_ignore_ascii_case(deploy_sha) =>
                                {
                                    cab_approved = true;
                                }
                                Some(approved_sha) => {
                                    cab_approved = false;
                                    if needs_approval {
                                        reasons.push(format!(
                                            "Approval covers commit {}, not revised commit {}; fresh approval is required",
                                            short_sha(approved_sha),
                                            short_sha(deploy_sha)
                                        ));
                                        set_next(format!(
                                            "Request fresh approval bound to commit {}.",
                                            short_sha(deploy_sha)
                                        ));
                                    }
                                }
                                None => {
                                    // Unbound legacy approval when a concrete commit is being deployed
                                    cab_approved = false;
                                    if needs_approval {
                                        reasons.push(format!(
                                            "Approval is not bound to commit {}; fresh revision-bound approval is required",
                                            short_sha(deploy_sha)
                                        ));
                                        set_next(format!(
                                            "Create an approval bound to commit {}.",
                                            short_sha(deploy_sha)
                                        ));
                                    }
                                }
                            }
                        } else {
                            cab_approved = true;
                        }
                    }
                } else {
                    // No issue_approvals gate exists
                    cab_approved = cr.cab_approved;
                    if needs_approval {
                        if !cr.cab_approved {
                            reasons.push("CAB approval is still pending".into());
                            set_next(
                                "Nominate approvers and obtain approval on the change request."
                                    .into(),
                            );
                        } else if let Some(deploy_sha) = effective_commit_sha.as_deref() {
                            let bound = cr
                                .approved_commit_sha
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty());
                            if bound.is_some_and(|b| !b.eq_ignore_ascii_case(deploy_sha)) {
                                cab_approved = false;
                                reasons.push(format!(
                                    "Approved commit does not match revised commit {}; fresh approval is required",
                                    short_sha(deploy_sha)
                                ));
                                set_next(format!(
                                    "Request fresh approval for commit {}.",
                                    short_sha(deploy_sha)
                                ));
                            }
                        }
                    }
                }

                // Active freeze windows (emergency changes may proceed per documented exception)
                if enforce_freezes {
                    active_freezes = sqlx::query_scalar(
                        "SELECT name FROM change_freeze_windows
                         WHERE project_id = $1 AND window_type = 'freeze'
                           AND starts_at <= $2 AND ends_at >= $2
                         ORDER BY name ASC",
                    )
                    .bind(cr.project_id)
                    .bind(now)
                    .fetch_all(&mut *conn)
                    .await
                    .map_err(AppError::DatabaseError)?;

                    if cr.change_type != "emergency" && !active_freezes.is_empty() {
                        reasons.push(format!(
                            "Blocked by active change freeze: {}",
                            active_freezes.join(", ")
                        ));
                        set_next(
                            "Wait for the active freeze window to end or escalate as an approved emergency change.".into(),
                        );
                    }
                }

                // Maintenance window schedule check
                if let (Some(ps), Some(pe)) = (cr.planned_start, cr.planned_end) {
                    if now < ps || now > pe {
                        reasons
                            .push("Current time is outside the planned maintenance window".into());
                        set_next(
                            "Wait for the planned maintenance window or update the change schedule."
                                .into(),
                        );
                    }
                }
            }
        }
    } else if require_change_request {
        reasons
            .push("Protected environment deployment requires an authorized change request".into());
        set_next("Create and link a change request to this deployment.".into());

        // Still evaluate active freeze windows for visibility even without a change request
        if let Some(pid) = input.project_id {
            if enforce_freezes {
                active_freezes = sqlx::query_scalar(
                    "SELECT name FROM change_freeze_windows
                     WHERE project_id = $1 AND window_type = 'freeze'
                       AND starts_at <= $2 AND ends_at >= $2
                     ORDER BY name ASC",
                )
                .bind(pid)
                .bind(now)
                .fetch_all(&mut *conn)
                .await
                .map_err(AppError::DatabaseError)?;
                if !active_freezes.is_empty() {
                    reasons.push(format!(
                        "Blocked by active change freeze: {}",
                        active_freezes.join(", ")
                    ));
                }
            }
        }
    } else if let Some(pid) = input.project_id {
        if enforce_freezes {
            active_freezes = sqlx::query_scalar(
                "SELECT name FROM change_freeze_windows
                 WHERE project_id = $1 AND window_type = 'freeze'
                   AND starts_at <= $2 AND ends_at >= $2
                 ORDER BY name ASC",
            )
            .bind(pid)
            .bind(now)
            .fetch_all(&mut *conn)
            .await
            .map_err(AppError::DatabaseError)?;
            if !active_freezes.is_empty() {
                reasons.push(format!(
                    "Blocked by active change freeze: {}",
                    active_freezes.join(", ")
                ));
                set_next("Wait for the active freeze window to end.".into());
            }
        }
    }

    // Required commit checks evaluation
    if require_checks {
        match (effective_repo_id, effective_commit_sha.as_deref()) {
            (Some(repo_id), Some(sha)) => {
                let statuses: Vec<(String, String)> = sqlx::query_as(
                    "SELECT context, state FROM ci_commit_statuses
                     WHERE repository_id = $1 AND commit_sha = $2",
                )
                .bind(repo_id)
                .bind(sha)
                .fetch_all(&mut *conn)
                .await
                .map_err(AppError::DatabaseError)?;

                if !required_check_contexts.is_empty() {
                    let mut missing_or_failed = Vec::new();
                    for req_ctx in &required_check_contexts {
                        if req_ctx.eq_ignore_ascii_case("qa/requirements") {
                            // Never trust a manually supplied commit status for this built-in check.
                            let passed:bool=sqlx::query_scalar(
                                "SELECT coalesce(bool_and(coalesce(last_result.outcome='passed',false)),false)
                                 FROM requirement_cases c JOIN issues i ON i.id=c.issue_id
                                 LEFT JOIN LATERAL (
                                     SELECT outcome FROM case_results r WHERE r.case_id=c.id AND r.build=$2
                                     ORDER BY r.created_at DESC,r.id DESC LIMIT 1
                                 ) last_result ON true
                                 WHERE c.issue_id=$1 AND i.project_id=$3 AND i.archived_at IS NULL")
                                .bind(input.change_request_issue_id).bind(sha).bind(input.project_id)
                                .fetch_one(&mut *conn).await?;
                            if !passed {
                                missing_or_failed.push(req_ctx.clone());
                            }
                            continue;
                        }
                        let passed = statuses
                            .iter()
                            .any(|(ctx, st)| ctx.eq_ignore_ascii_case(req_ctx) && st == "success");
                        if !passed {
                            missing_or_failed.push(req_ctx.clone());
                        }
                    }
                    if !missing_or_failed.is_empty() {
                        reasons.push(format!(
                            "Required CI checks not passing on {}: {}",
                            short_sha(sha),
                            missing_or_failed.join(", ")
                        ));
                        set_next(format!(
                            "Ensure required CI checks pass for commit {}.",
                            short_sha(sha)
                        ));
                    }
                } else {
                    let relevant: Vec<&(String, String)> = statuses
                        .iter()
                        .filter(|(ctx, _)| {
                            input
                                .self_workflow_context
                                .as_deref()
                                .is_none_or(|self_ctx| !ctx.eq_ignore_ascii_case(self_ctx))
                        })
                        .collect();
                    let has_success = relevant.iter().any(|(_, st)| st == "success");
                    let has_unhealthy = relevant.iter().any(|(_, st)| st != "success");
                    if !has_success || has_unhealthy {
                        reasons.push(format!(
                            "Passing CI checks are required for commit {} before deployment",
                            short_sha(sha)
                        ));
                        set_next(format!(
                            "Run and pass CI checks on commit {}.",
                            short_sha(sha)
                        ));
                    }
                }
            }
            _ => {
                reasons.push(
                    "Cannot verify required CI checks without a repository and commit SHA".into(),
                );
                set_next("Attach a repository and commit SHA to this deployment.".into());
            }
        }
    }

    let allowed = reasons.is_empty();
    let decision_hash = compute_decision_hash(
        allowed,
        normalized_env.as_deref(),
        effective_commit_sha.as_deref(),
        &reasons,
    );

    Ok(DeploymentPolicyEvaluation {
        gate_required: true,
        allowed,
        environment_slug: normalized_env,
        is_protected_environment: env_is_protected || is_deployment_job,
        change_type,
        cab_approved,
        effective_commit_sha,
        active_freezes,
        reasons,
        next_action: if allowed { None } else { next_action },
        decision_hash,
    })
}

/// Inserts a deduplicated audit record into `deployment_gate_decisions`.
#[allow(clippy::too_many_arguments)]
pub async fn record_gate_decision(
    conn: &mut PgConnection,
    workspace_id: Uuid,
    project_id: Uuid,
    job_id: Option<Uuid>,
    issue_id: Option<Uuid>,
    environment_slug: Option<&str>,
    commit_sha: Option<&str>,
    decision: &str,
    reasons: &[String],
    next_action: Option<&str>,
    actor_id: Option<Uuid>,
    runner_id: Option<Uuid>,
    correlation_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "INSERT INTO deployment_gate_decisions
            (workspace_id, project_id, job_id, issue_id, environment_slug, commit_sha,
             decision, reasons, next_action, actor_id, runner_id, correlation_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
    )
    .bind(workspace_id)
    .bind(project_id)
    .bind(job_id)
    .bind(issue_id)
    .bind(environment_slug)
    .bind(commit_sha)
    .bind(decision)
    .bind(json!(reasons))
    .bind(next_action)
    .bind(actor_id)
    .bind(runner_id)
    .bind(correlation_id)
    .execute(conn)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// HTTP Handlers for Protected Environments & Deployment Gate Visibility
// ---------------------------------------------------------------------------

pub async fn list_deployment_environments(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<DeploymentEnvironment>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, DeploymentEnvironment>(
        "SELECT id, project_id, name, slug, is_protected, require_change_request,
                require_approval, require_checks, enforce_freezes, required_check_contexts,
                created_at, updated_at
         FROM deployment_environments
         WHERE project_id = $1
         ORDER BY is_protected DESC, name ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn upsert_deployment_environment(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<UpsertDeploymentEnvironmentRequest>,
) -> Result<(StatusCode, Json<DeploymentEnvironment>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;

    let name = req.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Environment name must be 1 to 120 characters".into(),
        ));
    }
    let slug = normalize_environment_slug(req.slug.as_deref().unwrap_or(name));
    if slug.is_empty() {
        return Err(AppError::ValidationError(
            "Environment slug must contain alphanumeric characters".into(),
        ));
    }
    let contexts: Vec<String> = req
        .required_check_contexts
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty() && s.len() <= 120)
        .collect();

    let row = sqlx::query_as::<_, DeploymentEnvironment>(
        "INSERT INTO deployment_environments
            (project_id, name, slug, is_protected, require_change_request,
             require_approval, require_checks, enforce_freezes, required_check_contexts, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (project_id, slug) DO UPDATE SET
            name = EXCLUDED.name,
            is_protected = EXCLUDED.is_protected,
            require_change_request = EXCLUDED.require_change_request,
            require_approval = EXCLUDED.require_approval,
            require_checks = EXCLUDED.require_checks,
            enforce_freezes = EXCLUDED.enforce_freezes,
            required_check_contexts = EXCLUDED.required_check_contexts,
            updated_at = NOW()
         RETURNING id, project_id, name, slug, is_protected, require_change_request,
                   require_approval, require_checks, enforce_freezes, required_check_contexts,
                   created_at, updated_at",
    )
    .bind(project_id)
    .bind(name)
    .bind(&slug)
    .bind(req.is_protected.unwrap_or(true))
    .bind(req.require_change_request.unwrap_or(true))
    .bind(req.require_approval.unwrap_or(true))
    .bind(req.require_checks.unwrap_or(true))
    .bind(req.enforce_freezes.unwrap_or(true))
    .bind(&contexts)
    .bind(user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_deployment_environment(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, env_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM deployment_environments WHERE id = $1 AND project_id = $2")
        .bind(env_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "Deployment environment not found".into(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn list_deployment_decisions(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<DeploymentGateDecisionRecord>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, DeploymentGateDecisionRecord>(
        "SELECT id, workspace_id, project_id, job_id, issue_id, environment_slug, commit_sha,
                decision, reasons, next_action, actor_id, runner_id, correlation_id, created_at
         FROM deployment_gate_decisions
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT 100",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn list_project_deployment_jobs(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ProjectDeploymentJobItem>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ProjectDeploymentJobItem>(
        "SELECT j.id AS job_id, j.run_id, r.repository_id, repo.name AS repository_name,
                r.run_number, r.workflow_name, j.name AS job_name, j.job_kind,
                j.target_environment, j.change_request_issue_id,
                CASE WHEN i.id IS NOT NULL THEN (p.project_key || '-' || i.issue_number::text) ELSE NULL END AS change_identifier,
                COALESCE(j.commit_sha, r.commit_sha) AS commit_sha,
                j.artifact_version_id, j.status, j.gate_status,
                j.blocked_reason, j.blocked_next_action, j.runner_id,
                j.last_gate_evaluated_at, j.started_at, j.completed_at, j.created_at
         FROM ci_jobs j
         JOIN ci_workflow_runs r ON r.id = j.run_id
         JOIN repositories repo ON repo.id = r.repository_id
         LEFT JOIN issues i ON i.id = j.change_request_issue_id
         LEFT JOIN projects p ON p.id = i.project_id
         WHERE COALESCE(j.project_id, repo.project_id) = $1
           AND (j.job_kind = 'deployment' OR j.target_environment IS NOT NULL OR j.change_request_issue_id IS NOT NULL)
         ORDER BY j.created_at DESC
         LIMIT 100",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}
