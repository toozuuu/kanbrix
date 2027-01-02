use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

use super::deployment_policy::{
    evaluate_deployment_policy, normalize_environment_slug, DeploymentPolicyInput,
};
use super::portal::{
    generate_random_token, require_admin_role, require_editor_role, require_project_access,
};

// ---------------------------------------------------------------------------
// 1. Approvals (Multi-Approver Workflow Gates)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct ApprovalVote {
    pub id: Uuid,
    pub approval_id: Uuid,
    pub approver_id: Option<Uuid>,
    pub approver_email: String,
    pub decision: String,
    pub comment: Option<String>,
    pub decided_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct IssueApprovalRow {
    pub id: Uuid,
    pub issue_id: Uuid,
    pub project_id: Uuid,
    pub title: String,
    pub required_approvals: i32,
    pub target_status_id: Option<Uuid>,
    pub decline_status_id: Option<Uuid>,
    pub status: String,
    pub reviewed_commit_sha: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub decided_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
pub struct IssueApprovalResponse {
    pub id: Uuid,
    pub issue_id: Uuid,
    pub project_id: Uuid,
    pub title: String,
    pub required_approvals: i32,
    pub target_status_id: Option<Uuid>,
    pub decline_status_id: Option<Uuid>,
    pub status: String,
    pub reviewed_commit_sha: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub decided_at: Option<DateTime<Utc>>,
    pub votes: Vec<ApprovalVote>,
}

#[derive(Debug, Deserialize)]
pub struct CreateApprovalRequest {
    pub title: String,
    pub required_approvals: Option<i32>,
    pub target_status_id: Option<Uuid>,
    pub decline_status_id: Option<Uuid>,
    pub approver_emails: Vec<String>,
    pub reviewed_commit_sha: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
pub struct DecideApprovalRequest {
    pub decision: String,
    pub comment: Option<String>,
}

pub async fn list_issue_approvals(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<IssueApprovalResponse>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let approvals = sqlx::query_as::<_, IssueApprovalRow>(
        "SELECT id, issue_id, project_id, title, required_approvals, target_status_id,
                decline_status_id, status, reviewed_commit_sha, expires_at, created_at, decided_at
         FROM issue_approvals
         WHERE project_id = $1 AND issue_id = $2
         ORDER BY created_at DESC",
    )
    .bind(project_id)
    .bind(issue_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut out = Vec::with_capacity(approvals.len());
    for a in approvals {
        let votes = sqlx::query_as::<_, ApprovalVote>(
            "SELECT id, approval_id, approver_id, approver_email, decision, comment, decided_at
             FROM issue_approval_votes
             WHERE approval_id = $1
             ORDER BY approver_email ASC",
        )
        .bind(a.id)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        out.push(IssueApprovalResponse {
            id: a.id,
            issue_id: a.issue_id,
            project_id: a.project_id,
            title: a.title,
            required_approvals: a.required_approvals,
            target_status_id: a.target_status_id,
            decline_status_id: a.decline_status_id,
            status: a.status,
            reviewed_commit_sha: a.reviewed_commit_sha,
            expires_at: a.expires_at,
            created_at: a.created_at,
            decided_at: a.decided_at,
            votes,
        });
    }
    Ok(Json(out))
}

pub async fn list_project_approvals(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<IssueApprovalResponse>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let approvals = sqlx::query_as::<_, IssueApprovalRow>(
        "SELECT id, issue_id, project_id, title, required_approvals, target_status_id,
                decline_status_id, status, reviewed_commit_sha, expires_at, created_at, decided_at
         FROM issue_approvals
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT 100",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut out = Vec::with_capacity(approvals.len());
    for a in approvals {
        let votes = sqlx::query_as::<_, ApprovalVote>(
            "SELECT id, approval_id, approver_id, approver_email, decision, comment, decided_at
             FROM issue_approval_votes
             WHERE approval_id = $1
             ORDER BY approver_email ASC",
        )
        .bind(a.id)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        out.push(IssueApprovalResponse {
            id: a.id,
            issue_id: a.issue_id,
            project_id: a.project_id,
            title: a.title,
            required_approvals: a.required_approvals,
            target_status_id: a.target_status_id,
            decline_status_id: a.decline_status_id,
            status: a.status,
            reviewed_commit_sha: a.reviewed_commit_sha,
            expires_at: a.expires_at,
            created_at: a.created_at,
            decided_at: a.decided_at,
            votes,
        });
    }
    Ok(Json(out))
}

pub async fn create_issue_approval(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<CreateApprovalRequest>,
) -> Result<(StatusCode, Json<IssueApprovalResponse>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let title = req.title.trim();
    if title.is_empty() || req.approver_emails.is_empty() {
        return Err(AppError::ValidationError(
            "Approval title and at least one approver email are required".into(),
        ));
    }

    let mut emails: Vec<String> = req
        .approver_emails
        .iter()
        .map(|e| e.trim().to_ascii_lowercase())
        .filter(|e| e.contains('@'))
        .collect();
    emails.sort();
    emails.dedup();
    if emails.is_empty() {
        return Err(AppError::ValidationError(
            "At least one valid approver email is required".into(),
        ));
    }
    let required = req
        .required_approvals
        .unwrap_or(1)
        .clamp(1, emails.len() as i32);

    let mut tx = state.pool.begin().await?;
    let explicit_sha = req
        .reviewed_commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let reviewed_commit_sha = if explicit_sha.is_some() {
        explicit_sha
    } else {
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT commit_sha FROM change_requests WHERE issue_id = $1 AND project_id = $2",
        )
        .bind(issue_id)
        .bind(project_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?
        .flatten()
    };

    let approval = sqlx::query_as::<_, IssueApprovalRow>(
        "INSERT INTO issue_approvals
            (issue_id, project_id, title, required_approvals, target_status_id, decline_status_id,
             reviewed_commit_sha, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, issue_id, project_id, title, required_approvals, target_status_id,
                   decline_status_id, status, reviewed_commit_sha, expires_at, created_at, decided_at",
    )
    .bind(issue_id)
    .bind(project_id)
    .bind(title)
    .bind(required)
    .bind(req.target_status_id)
    .bind(req.decline_status_id)
    .bind(&reviewed_commit_sha)
    .bind(req.expires_at)
    .bind(user.id)
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut votes = Vec::with_capacity(emails.len());
    for email in emails {
        let uid: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE LOWER(email) = $1")
            .bind(&email)
            .fetch_optional(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
        let vote = sqlx::query_as::<_, ApprovalVote>(
            "INSERT INTO issue_approval_votes (approval_id, approver_id, approver_email)
             VALUES ($1, $2, $3)
             RETURNING id, approval_id, approver_id, approver_email, decision, comment, decided_at",
        )
        .bind(approval.id)
        .bind(uid)
        .bind(&email)
        .fetch_one(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
        votes.push(vote);
    }
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(IssueApprovalResponse {
            id: approval.id,
            issue_id: approval.issue_id,
            project_id: approval.project_id,
            title: approval.title,
            required_approvals: approval.required_approvals,
            target_status_id: approval.target_status_id,
            decline_status_id: approval.decline_status_id,
            status: approval.status,
            reviewed_commit_sha: approval.reviewed_commit_sha,
            expires_at: approval.expires_at,
            created_at: approval.created_at,
            decided_at: approval.decided_at,
            votes,
        }),
    ))
}

pub async fn decide_approval(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, approval_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<DecideApprovalRequest>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    let decision = req.decision.trim().to_ascii_lowercase();
    if !matches!(decision.as_str(), "approved" | "declined") {
        return Err(AppError::ValidationError(
            "Decision must be 'approved' or 'declined'".into(),
        ));
    }

    let mut tx = state.pool.begin().await?;
    let approval = sqlx::query_as::<_, IssueApprovalRow>(
        "SELECT id, issue_id, project_id, title, required_approvals, target_status_id,
                decline_status_id, status, reviewed_commit_sha, expires_at, created_at, decided_at
         FROM issue_approvals
         WHERE id = $1 AND project_id = $2
         FOR UPDATE",
    )
    .bind(approval_id)
    .bind(project_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Approval not found".into()))?;

    if approval.status != "pending" {
        return Err(AppError::Conflict(
            "This approval has already been decided".into(),
        ));
    }
    if approval.expires_at.is_some_and(|exp| exp <= Utc::now()) {
        sqlx::query(
            "UPDATE issue_approvals SET status = 'expired', decided_at = NOW() WHERE id = $1",
        )
        .bind(approval_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
        tx.commit().await?;
        return Err(AppError::Conflict(
            "This approval has expired and cannot accept votes".into(),
        ));
    }
    let email: String = sqlx::query_scalar("SELECT LOWER(email) FROM users WHERE id = $1")
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    let updated = sqlx::query(
        "UPDATE issue_approval_votes
         SET decision = $1, comment = $2, approver_id = $3, decided_at = NOW()
         WHERE approval_id = $4 AND (approver_id = $3 OR LOWER(approver_email) = $5)",
    )
    .bind(&decision)
    .bind(req.comment.as_deref().map(str::trim))
    .bind(user.id)
    .bind(approval_id)
    .bind(&email)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    if updated.rows_affected() == 0 {
        // Admins can cast a direct vote even if not pre-listed.
        if !matches!(role.as_str(), "Owner" | "Admin") {
            return Err(AppError::Forbidden(
                "You are not a designated approver for this gate".into(),
            ));
        }
        sqlx::query(
            "INSERT INTO issue_approval_votes (approval_id, approver_id, approver_email, decision, comment, decided_at)
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (approval_id, approver_email) DO UPDATE
               SET decision = EXCLUDED.decision, comment = EXCLUDED.comment, decided_at = NOW()",
        )
        .bind(approval_id)
        .bind(user.id)
        .bind(&email)
        .bind(&decision)
        .bind(req.comment.as_deref().map(str::trim))
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    }

    let (approved_cnt, declined_cnt): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*) FILTER (WHERE decision = 'approved'),
                COUNT(*) FILTER (WHERE decision = 'declined')
         FROM issue_approval_votes
         WHERE approval_id = $1",
    )
    .bind(approval_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let new_status = if declined_cnt > 0 {
        "declined"
    } else if approved_cnt >= i64::from(approval.required_approvals) {
        "approved"
    } else {
        "pending"
    };

    if new_status != approval.status {
        sqlx::query("UPDATE issue_approvals SET status = $1, decided_at = NOW() WHERE id = $2")
            .bind(new_status)
            .bind(approval_id)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;

        if new_status == "approved" {
            if let Some(target_sid) = approval.target_status_id {
                sqlx::query("UPDATE issues SET status_id = $1, updated_at = NOW() WHERE id = $2")
                    .bind(target_sid)
                    .bind(approval.issue_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(AppError::DatabaseError)?;
            }
        } else if new_status == "declined" {
            if let Some(decline_sid) = approval.decline_status_id {
                sqlx::query("UPDATE issues SET status_id = $1, updated_at = NOW() WHERE id = $2")
                    .bind(decline_sid)
                    .bind(approval.issue_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(AppError::DatabaseError)?;
            }
        }
    }

    if new_status != approval.status {
        if new_status == "approved" {
            sqlx::query(
                "UPDATE change_requests
                 SET cab_approved = TRUE,
                     approved_commit_sha = COALESCE($1, commit_sha),
                     updated_at = NOW()
                 WHERE issue_id = $2 AND project_id = $3",
            )
            .bind(&approval.reviewed_commit_sha)
            .bind(approval.issue_id)
            .bind(project_id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "UPDATE change_requests
                 SET cab_approved = FALSE,
                     approved_commit_sha = NULL,
                     updated_at = NOW()
                 WHERE issue_id = $1 AND project_id = $2",
            )
            .bind(approval.issue_id)
            .bind(project_id)
            .execute(&mut *tx)
            .await?;
        }
    }
    tx.commit().await?;
    Ok(Json(json!({
        "approval_id": approval_id,
        "status": new_status,
        "approved_count": approved_cnt,
        "declined_count": declined_cnt,
    })))
}

// ---------------------------------------------------------------------------
// 2. Change Management, Change Calendar, Freeze Windows & CI/CD Deployment Gate
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct ChangeRequestItem {
    pub issue_id: Uuid,
    pub identifier: String,
    pub title: String,
    pub status_name: String,
    pub change_type: String,
    pub risk_level: String,
    pub impact: String,
    pub planned_start: Option<DateTime<Utc>>,
    pub planned_end: Option<DateTime<Utc>>,
    pub backout_plan: Option<String>,
    pub implementation_plan: Option<String>,
    pub cab_approved: bool,
    pub repository_id: Option<Uuid>,
    pub commit_sha: Option<String>,
    pub artifact_version_id: Option<Uuid>,
    pub target_environment: Option<String>,
    pub approved_commit_sha: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertChangeRequestBody {
    pub change_type: Option<String>,
    pub risk_level: Option<String>,
    pub impact: Option<String>,
    pub planned_start: Option<DateTime<Utc>>,
    pub planned_end: Option<DateTime<Utc>>,
    pub backout_plan: Option<String>,
    pub implementation_plan: Option<String>,
    pub cab_approved: Option<bool>,
    pub repository_id: Option<Uuid>,
    pub commit_sha: Option<String>,
    pub artifact_version_id: Option<Uuid>,
    pub target_environment: Option<String>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct ChangeFreezeWindow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub window_type: String,
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    pub reason: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateFreezeWindowRequest {
    pub name: String,
    pub window_type: Option<String>,
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    pub reason: Option<String>,
}

pub async fn list_changes(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ChangeRequestItem>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ChangeRequestItem>(
        "SELECT cr.issue_id, (p.project_key || '-' || i.issue_number::text) AS identifier,
                i.title, s.name AS status_name,
                cr.change_type, cr.risk_level, cr.impact, cr.planned_start, cr.planned_end,
                cr.backout_plan, cr.implementation_plan, cr.cab_approved,
                cr.repository_id, cr.commit_sha, cr.artifact_version_id,
                cr.target_environment, cr.approved_commit_sha, cr.updated_at
         FROM change_requests cr
         JOIN issues i ON i.id = cr.issue_id
         JOIN projects p ON p.id = cr.project_id
         JOIN issue_statuses s ON s.id = i.status_id
         WHERE cr.project_id = $1 AND i.archived_at IS NULL
         ORDER BY COALESCE(cr.planned_start, cr.updated_at) DESC
         LIMIT 200",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn upsert_change_request(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpsertChangeRequestBody>,
) -> Result<Json<Value>, AppError> {
    let (workspace_id, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;

    // Ensure the issue belongs to this project.
    let issue_exists: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM issues WHERE id = $1 AND project_id = $2 AND archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if issue_exists.is_none() {
        return Err(AppError::NotFound("Issue not found in this project".into()));
    }

    // Ensure any linked repository belongs to the same workspace.
    if let Some(repo_id) = req.repository_id {
        let repo_ws: Option<Uuid> =
            sqlx::query_scalar("SELECT workspace_id FROM repositories WHERE id = $1")
                .bind(repo_id)
                .fetch_optional(&state.pool)
                .await
                .map_err(AppError::DatabaseError)?;
        if repo_ws != Some(workspace_id) {
            return Err(AppError::Forbidden(
                "Repository does not belong to this workspace".into(),
            ));
        }
    }

    let ctype = req
        .change_type
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "standard" | "normal" | "emergency"))
        .unwrap_or_else(|| "normal".into());
    let risk = req
        .risk_level
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "low" | "medium" | "high" | "critical"))
        .unwrap_or_else(|| "medium".into());
    let impact = req
        .impact
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "low" | "medium" | "high"))
        .unwrap_or_else(|| "low".into());
    let commit_sha = req
        .commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let target_env = req
        .target_environment
        .as_deref()
        .map(normalize_environment_slug)
        .filter(|s| !s.is_empty());

    // Prevent non-admin users from self-approving via a client-supplied boolean; preserve existing approval unless commit changed.
    let existing_cr: Option<(bool, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT cab_approved, commit_sha, approved_commit_sha FROM change_requests WHERE issue_id = $1",
    )
    .bind(issue_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let commit_revised = existing_cr
        .as_ref()
        .and_then(|(_, prev_sha, _)| prev_sha.as_deref())
        .is_some_and(|prev| {
            commit_sha
                .as_deref()
                .is_some_and(|next| !prev.eq_ignore_ascii_case(next))
        });

    let (cab, approved_commit_sha) = if ctype == "standard" {
        (true, commit_sha.clone())
    } else if commit_revised {
        // Revised commit requires fresh approval.
        (false, None)
    } else if let Some(explicit_cab) = req.cab_approved {
        if explicit_cab && matches!(role.as_str(), "Owner" | "Admin") {
            (true, commit_sha.clone())
        } else if !explicit_cab {
            (false, None)
        } else {
            existing_cr.map(|(c, _, a)| (c, a)).unwrap_or((false, None))
        }
    } else {
        existing_cr.map(|(c, _, a)| (c, a)).unwrap_or((false, None))
    };

    let gate_token = generate_random_token(16);

    sqlx::query(
        "INSERT INTO change_requests
            (issue_id, project_id, change_type, risk_level, impact, planned_start, planned_end,
             backout_plan, implementation_plan, cab_approved, deployment_gate_token,
             repository_id, commit_sha, artifact_version_id, target_environment, approved_commit_sha)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         ON CONFLICT (issue_id) DO UPDATE SET
            change_type = EXCLUDED.change_type,
            risk_level = EXCLUDED.risk_level,
            impact = EXCLUDED.impact,
            planned_start = EXCLUDED.planned_start,
            planned_end = EXCLUDED.planned_end,
            backout_plan = EXCLUDED.backout_plan,
            implementation_plan = EXCLUDED.implementation_plan,
            cab_approved = EXCLUDED.cab_approved,
            repository_id = COALESCE(EXCLUDED.repository_id, change_requests.repository_id),
            commit_sha = COALESCE(EXCLUDED.commit_sha, change_requests.commit_sha),
            artifact_version_id = COALESCE(EXCLUDED.artifact_version_id, change_requests.artifact_version_id),
            target_environment = COALESCE(EXCLUDED.target_environment, change_requests.target_environment),
            approved_commit_sha = EXCLUDED.approved_commit_sha,
            updated_at = NOW()",
    )
    .bind(issue_id)
    .bind(project_id)
    .bind(&ctype)
    .bind(&risk)
    .bind(&impact)
    .bind(req.planned_start)
    .bind(req.planned_end)
    .bind(req.backout_plan.as_deref().map(str::trim))
    .bind(req.implementation_plan.as_deref().map(str::trim))
    .bind(cab)
    .bind(&gate_token)
    .bind(req.repository_id)
    .bind(&commit_sha)
    .bind(req.artifact_version_id)
    .bind(&target_env)
    .bind(&approved_commit_sha)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(json!({
        "issue_id": issue_id,
        "change_type": ctype,
        "risk_level": risk,
        "impact": impact,
        "cab_approved": cab,
        "repository_id": req.repository_id,
        "commit_sha": commit_sha,
        "target_environment": target_env,
        "approved_commit_sha": approved_commit_sha,
    })))
}

pub async fn list_freeze_windows(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ChangeFreezeWindow>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ChangeFreezeWindow>(
        "SELECT id, project_id, name, window_type, starts_at, ends_at, reason, created_at
         FROM change_freeze_windows
         WHERE project_id = $1
         ORDER BY starts_at DESC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_freeze_window(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<CreateFreezeWindowRequest>,
) -> Result<(StatusCode, Json<ChangeFreezeWindow>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    if req.name.trim().is_empty() || req.ends_at <= req.starts_at {
        return Err(AppError::ValidationError(
            "Valid name and end time after start time are required".into(),
        ));
    }
    let wtype = req
        .window_type
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "freeze" | "maintenance"))
        .unwrap_or_else(|| "freeze".into());

    let row = sqlx::query_as::<_, ChangeFreezeWindow>(
        "INSERT INTO change_freeze_windows (project_id, name, window_type, starts_at, ends_at, reason)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, project_id, name, window_type, starts_at, ends_at, reason, created_at",
    )
    .bind(project_id)
    .bind(req.name.trim())
    .bind(&wtype)
    .bind(req.starts_at)
    .bind(req.ends_at)
    .bind(req.reason.as_deref().map(str::trim))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_freeze_window(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, win_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM change_freeze_windows WHERE id = $1 AND project_id = $2")
        .bind(win_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Freeze window not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Serialize)]
pub struct DeploymentGateResponse {
    pub issue_id: Uuid,
    pub allowed: bool,
    pub change_type: String,
    pub cab_approved: bool,
    pub target_environment: Option<String>,
    pub commit_sha: Option<String>,
    pub active_freezes: Vec<String>,
    pub reasons: Vec<String>,
    pub next_action: Option<String>,
}

/// Evaluates whether a CI/CD deployment gated by a Change Request is allowed to proceed right now
/// using the same shared policy evaluator enforced at runner pickup.
pub async fn check_deployment_gate(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<DeploymentGateResponse>, AppError> {
    let (workspace_id, _) = require_project_access(&state.pool, project_id, user.id).await?;
    type ChangeGateMeta = (Option<Uuid>, Option<String>, Option<Uuid>, Option<String>);
    let meta: Option<ChangeGateMeta> = sqlx::query_as(
        "SELECT repository_id, commit_sha, artifact_version_id, target_environment
             FROM change_requests
             WHERE issue_id = $1 AND project_id = $2",
    )
    .bind(issue_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((repository_id, commit_sha, artifact_version_id, target_environment)) = meta else {
        return Err(AppError::NotFound("Change request not found".into()));
    };

    let mut conn = state
        .pool
        .acquire()
        .await
        .map_err(AppError::DatabaseError)?;
    let eval = evaluate_deployment_policy(
        &mut conn,
        &DeploymentPolicyInput {
            workspace_id,
            project_id: Some(project_id),
            repository_id,
            job_kind: "standard".into(),
            target_environment,
            change_request_issue_id: Some(issue_id),
            commit_sha,
            artifact_version_id,
            self_workflow_context: None,
        },
        Utc::now(),
    )
    .await?;

    Ok(Json(DeploymentGateResponse {
        issue_id,
        allowed: eval.allowed,
        change_type: eval.change_type.unwrap_or_else(|| "normal".into()),
        cab_approved: eval.cab_approved,
        target_environment: eval.environment_slug,
        commit_sha: eval.effective_commit_sha,
        active_freezes: eval.active_freezes,
        reasons: eval.reasons,
        next_action: eval.next_action,
    }))
}

// ---------------------------------------------------------------------------
// 3. Alerts, On-Call Schedules, Incident Updates & Public Statuspage
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct AlertIntegration {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub provider: String,
    pub token: String,
    pub auto_create_incident: bool,
    pub default_priority: String,
    pub enabled: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateAlertIntegrationRequest {
    pub name: String,
    pub provider: Option<String>,
    #[serde(default = "default_true")]
    pub auto_create_incident: bool,
    pub default_priority: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, FromRow)]
pub struct ServiceAlert {
    pub id: Uuid,
    pub project_id: Uuid,
    pub integration_id: Option<Uuid>,
    pub fingerprint: String,
    pub title: String,
    pub message: Option<String>,
    pub severity: String,
    pub status: String,
    pub source: String,
    pub occurrence_count: i32,
    pub linked_issue_id: Option<Uuid>,
    pub acknowledged_by: Option<Uuid>,
    pub acknowledged_at: Option<DateTime<Utc>>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub first_seen_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct OncallSchedule {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub timezone: String,
    pub rotation_interval_hours: i32,
    pub members: Value,
    pub escalation_minutes: i32,
    pub escalation_target_user_id: Option<Uuid>,
    pub starts_at: DateTime<Utc>,
    pub enabled: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateOncallScheduleRequest {
    pub name: String,
    pub timezone: Option<String>,
    pub rotation_interval_hours: Option<i32>,
    pub members: Vec<Uuid>,
    pub escalation_minutes: Option<i32>,
    pub escalation_target_user_id: Option<Uuid>,
    pub starts_at: Option<DateTime<Utc>>,
}

/// Computes which user in `members` is currently on call at `now`.
pub fn compute_current_oncall(
    members: &[Uuid],
    starts_at: DateTime<Utc>,
    interval_hours: i32,
    now: DateTime<Utc>,
) -> Option<Uuid> {
    if members.is_empty() {
        return None;
    }
    let hours = i64::from(interval_hours.max(1));
    let elapsed_hours = (now - starts_at).num_hours().max(0);
    let slot = ((elapsed_hours / hours) as usize) % members.len();
    Some(members[slot])
}

pub async fn list_alert_integrations(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<AlertIntegration>>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    let mut rows = sqlx::query_as::<_, AlertIntegration>(
        "SELECT id, project_id, name, provider, token, auto_create_incident, default_priority, enabled, created_at
         FROM alert_integrations
         WHERE project_id = $1
         ORDER BY created_at DESC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if !matches!(role.as_str(), "Owner" | "Admin") {
        for r in &mut rows {
            r.token = "redacted".into();
        }
    }
    Ok(Json(rows))
}

pub async fn create_alert_integration(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<CreateAlertIntegrationRequest>,
) -> Result<(StatusCode, Json<AlertIntegration>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    if req.name.trim().is_empty() {
        return Err(AppError::ValidationError(
            "Integration name is required".into(),
        ));
    }
    let provider = req
        .provider
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            matches!(
                s.as_str(),
                "prometheus" | "grafana" | "datadog" | "cloudwatch" | "generic"
            )
        })
        .unwrap_or_else(|| "generic".into());
    let priority = req
        .default_priority
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Urgent");
    let token = format!("kbx_alt_{}", generate_random_token(20));

    let row = sqlx::query_as::<_, AlertIntegration>(
        "INSERT INTO alert_integrations
            (project_id, name, provider, token, auto_create_incident, default_priority)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, project_id, name, provider, token, auto_create_incident, default_priority, enabled, created_at",
    )
    .bind(project_id)
    .bind(req.name.trim())
    .bind(&provider)
    .bind(&token)
    .bind(req.auto_create_incident)
    .bind(priority)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_alert_integration(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, integration_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM alert_integrations WHERE id = $1 AND project_id = $2")
        .bind(integration_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Alert integration not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Public alert ingestion webhook supporting Prometheus Alertmanager, Grafana, Datadog, or Generic JSON.
pub async fn ingest_public_alert(
    State(state): State<AppState>,
    Path(token): Path<String>,
    Json(payload): Json<Value>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let row: Option<(Uuid, Uuid, String, bool, String, Uuid)> = sqlx::query_as(
        "SELECT ai.id, ai.project_id, ai.provider, ai.auto_create_incident, ai.default_priority, w.owner_id
         FROM alert_integrations ai
         JOIN projects p ON p.id = ai.project_id
         JOIN workspaces w ON w.id = p.workspace_id
         WHERE ai.token = $1 AND ai.enabled = TRUE AND p.archived_at IS NULL",
    )
    .bind(token.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((integration_id, project_id, provider, auto_create, default_priority, owner_id)) = row
    else {
        return Err(AppError::NotFound(
            "Alert integration not found or disabled".into(),
        ));
    };

    // Extract title/message/severity/fingerprint across Alertmanager, Grafana, Datadog, Generic formats.
    let first_am = payload
        .get("alerts")
        .and_then(Value::as_array)
        .and_then(|a| a.first());
    let title = first_am
        .and_then(|a| {
            a.pointer("/annotations/summary")
                .or_else(|| a.pointer("/labels/alertname"))
        })
        .or_else(|| payload.get("title"))
        .or_else(|| payload.get("alertname"))
        .or_else(|| payload.get("ruleName"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Incoming monitoring alert")
        .chars()
        .take(255)
        .collect::<String>();
    let message = first_am
        .and_then(|a| a.pointer("/annotations/description"))
        .or_else(|| payload.get("message"))
        .or_else(|| payload.get("body"))
        .and_then(Value::as_str)
        .map(str::trim)
        .map(str::to_owned);
    let severity = first_am
        .and_then(|a| a.pointer("/labels/severity"))
        .or_else(|| payload.get("severity"))
        .and_then(Value::as_str)
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "info" | "warning" | "high" | "critical"))
        .unwrap_or_else(|| "critical".into());
    let fingerprint = first_am
        .and_then(|a| a.get("fingerprint"))
        .or_else(|| payload.get("fingerprint"))
        .or_else(|| payload.get("dedup_key"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("{provider}:{}", title.to_ascii_lowercase()));

    let mut tx = state.pool.begin().await?;
    // Deduplicate against an existing open/acknowledged alert with same fingerprint.
    let existing: Option<(Uuid, i32, Option<Uuid>)> = sqlx::query_as(
        "SELECT id, occurrence_count, linked_issue_id
         FROM service_alerts
         WHERE project_id = $1 AND fingerprint = $2 AND status IN ('open', 'acknowledged')
         ORDER BY last_seen_at DESC
         LIMIT 1
         FOR UPDATE",
    )
    .bind(project_id)
    .bind(&fingerprint)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    if let Some((alert_id, count, linked_issue_id)) = existing {
        sqlx::query(
            "UPDATE service_alerts
             SET occurrence_count = occurrence_count + 1, last_seen_at = NOW(), payload = $1
             WHERE id = $2",
        )
        .bind(&payload)
        .bind(alert_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
        tx.commit().await?;
        return Ok((
            StatusCode::OK,
            Json(json!({
                "action": "deduplicated",
                "alert_id": alert_id,
                "occurrence_count": count + 1,
                "linked_issue_id": linked_issue_id,
            })),
        ));
    }

    // Determine active on-call responder if any schedule is configured.
    let schedule: Option<(Value, DateTime<Utc>, i32)> = sqlx::query_as(
        "SELECT members, starts_at, rotation_interval_hours
         FROM oncall_schedules
         WHERE project_id = $1 AND enabled = TRUE
         ORDER BY created_at ASC
         LIMIT 1",
    )
    .bind(project_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;
    let oncall_user = schedule.and_then(|(members_val, starts_at, hours)| {
        let members: Vec<Uuid> = members_val
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .filter_map(|s| Uuid::parse_str(s).ok())
                    .collect()
            })
            .unwrap_or_default();
        compute_current_oncall(&members, starts_at, hours, Utc::now())
    });

    let mut linked_issue_id: Option<Uuid> = None;
    if auto_create {
        if let Some(status_id) = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM issue_statuses
             WHERE project_id = $1
             ORDER BY CASE WHEN category IN ('Todo', 'Backlog') THEN 0 ELSE 1 END, position ASC
             LIMIT 1",
        )
        .bind(project_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?
        {
            let next_num: i32 = sqlx::query_scalar(
                "UPDATE projects SET issue_counter = issue_counter + 1, updated_at = NOW()
                 WHERE id = $1
                 RETURNING issue_counter",
            )
            .bind(project_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
            let next_pos: f64 = sqlx::query_scalar(
                "SELECT COALESCE(MAX(position), 0)::float8 + 1000.0
                 FROM issues WHERE project_id = $1 AND status_id = $2",
            )
            .bind(project_id)
            .bind(status_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
            let desc = format!(
                "**Alert Source:** {provider}\n**Severity:** {severity}\n**Fingerprint:** `{fingerprint}`\n\n{}",
                message.as_deref().unwrap_or("Automated incident from alert ingestion.")
            );
            let iid: Uuid = sqlx::query_scalar(
                "INSERT INTO issues
                    (project_id, status_id, issue_number, title, description, type, priority, position, reporter_id, assignee_id)
                 VALUES ($1, $2, $3, $4, $5, 'Bug', $6, $7, $8, $9)
                 RETURNING id",
            )
            .bind(project_id)
            .bind(status_id)
            .bind(next_num)
            .bind(&title)
            .bind(&desc)
            .bind(&default_priority)
            .bind(next_pos)
            .bind(owner_id)
            .bind(oncall_user)
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
            linked_issue_id = Some(iid);
        }
    }

    let alert_id: Uuid = sqlx::query_scalar(
        "INSERT INTO service_alerts
            (project_id, integration_id, fingerprint, title, message, severity, source, payload, linked_issue_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id",
    )
    .bind(project_id)
    .bind(integration_id)
    .bind(&fingerprint)
    .bind(&title)
    .bind(&message)
    .bind(&severity)
    .bind(&provider)
    .bind(&payload)
    .bind(linked_issue_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "action": "created",
            "alert_id": alert_id,
            "linked_issue_id": linked_issue_id,
            "assigned_oncall_user_id": oncall_user,
        })),
    ))
}

pub async fn list_alerts(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ServiceAlert>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ServiceAlert>(
        "SELECT id, project_id, integration_id, fingerprint, title, message, severity, status,
                source, occurrence_count, linked_issue_id, acknowledged_by, acknowledged_at,
                resolved_at, first_seen_at, last_seen_at
         FROM service_alerts
         WHERE project_id = $1
         ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END, last_seen_at DESC
         LIMIT 200",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn acknowledge_alert(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, alert_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let res = sqlx::query(
        "UPDATE service_alerts
         SET status = 'acknowledged', acknowledged_by = $1, acknowledged_at = NOW()
         WHERE id = $2 AND project_id = $3 AND status = 'open'",
    )
    .bind(user.id)
    .bind(alert_id)
    .bind(project_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Open alert not found".into()));
    }
    Ok(Json(json!({ "id": alert_id, "status": "acknowledged" })))
}

pub async fn resolve_alert(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, alert_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let res = sqlx::query(
        "UPDATE service_alerts
         SET status = 'resolved', resolved_at = NOW()
         WHERE id = $1 AND project_id = $2",
    )
    .bind(alert_id)
    .bind(project_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Alert not found".into()));
    }
    Ok(Json(json!({ "id": alert_id, "status": "resolved" })))
}

#[derive(Debug, Serialize)]
pub struct OncallScheduleWithActive {
    pub schedule: OncallSchedule,
    pub current_oncall_user_id: Option<Uuid>,
}

pub async fn list_oncall_schedules(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<OncallScheduleWithActive>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, OncallSchedule>(
        "SELECT id, project_id, name, timezone, rotation_interval_hours, members,
                escalation_minutes, escalation_target_user_id, starts_at, enabled, created_at, updated_at
         FROM oncall_schedules
         WHERE project_id = $1
         ORDER BY created_at ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let now = Utc::now();
    let out = rows
        .into_iter()
        .map(|s| {
            let members: Vec<Uuid> = s
                .members
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .filter_map(|v| Uuid::parse_str(v).ok())
                        .collect()
                })
                .unwrap_or_default();
            let current =
                compute_current_oncall(&members, s.starts_at, s.rotation_interval_hours, now);
            OncallScheduleWithActive {
                schedule: s,
                current_oncall_user_id: current,
            }
        })
        .collect();
    Ok(Json(out))
}

pub async fn create_oncall_schedule(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<CreateOncallScheduleRequest>,
) -> Result<(StatusCode, Json<OncallSchedule>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    if req.name.trim().is_empty() || req.members.is_empty() {
        return Err(AppError::ValidationError(
            "Schedule name and at least one on-call member are required".into(),
        ));
    }
    let tz = req
        .timezone
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("UTC");
    let hours = req.rotation_interval_hours.unwrap_or(168).clamp(1, 720);
    let esc_mins = req.escalation_minutes.unwrap_or(15).clamp(1, 1440);
    let starts_at = req.starts_at.unwrap_or_else(Utc::now);
    let members_json = json!(req.members);

    let row = sqlx::query_as::<_, OncallSchedule>(
        "INSERT INTO oncall_schedules
            (project_id, name, timezone, rotation_interval_hours, members,
             escalation_minutes, escalation_target_user_id, starts_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, project_id, name, timezone, rotation_interval_hours, members,
                   escalation_minutes, escalation_target_user_id, starts_at, enabled, created_at, updated_at",
    )
    .bind(project_id)
    .bind(req.name.trim())
    .bind(tz)
    .bind(hours)
    .bind(&members_json)
    .bind(esc_mins)
    .bind(req.escalation_target_user_id)
    .bind(starts_at)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn delete_oncall_schedule(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, sched_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM oncall_schedules WHERE id = $1 AND project_id = $2")
        .bind(sched_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("On-call schedule not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Serialize, FromRow)]
pub struct IncidentUpdate {
    pub id: Uuid,
    pub issue_id: Uuid,
    pub project_id: Uuid,
    pub update_type: String,
    pub status_label: String,
    pub title: String,
    pub body: String,
    pub is_public: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateIncidentUpdateRequest {
    pub update_type: Option<String>,
    pub status_label: Option<String>,
    pub title: String,
    pub body: String,
    #[serde(default = "default_true")]
    pub is_public: bool,
}

pub async fn list_incident_updates(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Vec<IncidentUpdate>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, IncidentUpdate>(
        "SELECT id, issue_id, project_id, update_type, status_label, title, body, is_public, created_at
         FROM incident_updates
         WHERE project_id = $1 AND issue_id = $2
         ORDER BY created_at DESC",
    )
    .bind(project_id)
    .bind(issue_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_incident_update(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<CreateIncidentUpdateRequest>,
) -> Result<(StatusCode, Json<IncidentUpdate>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    if req.title.trim().is_empty() || req.body.trim().is_empty() {
        return Err(AppError::ValidationError(
            "Title and body are required".into(),
        ));
    }
    let utype = req
        .update_type
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "status" | "stakeholder" | "pir"))
        .unwrap_or_else(|| "status".into());
    let slabel = req
        .status_label
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            matches!(
                s.as_str(),
                "investigating" | "identified" | "monitoring" | "resolved"
            )
        })
        .unwrap_or_else(|| "investigating".into());

    let row = sqlx::query_as::<_, IncidentUpdate>(
        "INSERT INTO incident_updates
            (issue_id, project_id, update_type, status_label, title, body, is_public, author_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, issue_id, project_id, update_type, status_label, title, body, is_public, created_at",
    )
    .bind(issue_id)
    .bind(project_id)
    .bind(&utype)
    .bind(&slabel)
    .bind(req.title.trim())
    .bind(req.body.trim())
    .bind(req.is_public)
    .bind(user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

#[derive(Debug, Serialize, FromRow)]
pub struct StatuspageComponent {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub status: String,
    pub position: i32,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertStatusComponentRequest {
    pub name: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub position: Option<i32>,
}

pub async fn list_statuspage_components(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<StatuspageComponent>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, StatuspageComponent>(
        "SELECT id, project_id, name, description, status, position, updated_at
         FROM statuspage_components
         WHERE project_id = $1
         ORDER BY position ASC, name ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_statuspage_component(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<UpsertStatusComponentRequest>,
) -> Result<(StatusCode, Json<StatuspageComponent>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    if req.name.trim().is_empty() {
        return Err(AppError::ValidationError(
            "Component name is required".into(),
        ));
    }
    let st = req
        .status
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            matches!(
                s.as_str(),
                "operational" | "degraded" | "partial_outage" | "major_outage" | "maintenance"
            )
        })
        .unwrap_or_else(|| "operational".into());
    let row = sqlx::query_as::<_, StatuspageComponent>(
        "INSERT INTO statuspage_components (project_id, name, description, status, position)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, project_id, name, description, status, position, updated_at",
    )
    .bind(project_id)
    .bind(req.name.trim())
    .bind(req.description.as_deref().map(str::trim))
    .bind(&st)
    .bind(req.position.unwrap_or(0))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_statuspage_component(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, comp_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpsertStatusComponentRequest>,
) -> Result<Json<StatuspageComponent>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    let st = req
        .status
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| {
            matches!(
                s.as_str(),
                "operational" | "degraded" | "partial_outage" | "major_outage" | "maintenance"
            )
        })
        .unwrap_or_else(|| "operational".into());
    let row = sqlx::query_as::<_, StatuspageComponent>(
        "UPDATE statuspage_components
         SET name = $1, description = $2, status = $3, position = $4, updated_at = NOW()
         WHERE id = $5 AND project_id = $6
         RETURNING id, project_id, name, description, status, position, updated_at",
    )
    .bind(req.name.trim())
    .bind(req.description.as_deref().map(str::trim))
    .bind(&st)
    .bind(req.position.unwrap_or(0))
    .bind(comp_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Status component not found".into()))?;
    Ok(Json(row))
}

pub async fn delete_statuspage_component(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, comp_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM statuspage_components WHERE id = $1 AND project_id = $2")
        .bind(comp_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Status component not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Serialize)]
pub struct PublicStatuspageResponse {
    pub slug: String,
    pub title: String,
    pub overall_status: String,
    pub components: Vec<StatuspageComponent>,
    pub updates: Vec<IncidentUpdate>,
}

pub async fn get_public_statuspage(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<PublicStatuspageResponse>, AppError> {
    let portal: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT sp.project_id, sp.slug, sp.title
         FROM service_portals sp
         JOIN projects p ON p.id = sp.project_id
         WHERE sp.slug = $1 AND sp.enabled = TRUE AND p.archived_at IS NULL",
    )
    .bind(slug.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((project_id, portal_slug, title)) = portal else {
        return Err(AppError::NotFound("Statuspage not found".into()));
    };

    let components = sqlx::query_as::<_, StatuspageComponent>(
        "SELECT id, project_id, name, description, status, position, updated_at
         FROM statuspage_components
         WHERE project_id = $1
         ORDER BY position ASC, name ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let updates = sqlx::query_as::<_, IncidentUpdate>(
        "SELECT id, issue_id, project_id, update_type, status_label, title, body, is_public, created_at
         FROM incident_updates
         WHERE project_id = $1 AND is_public = TRUE
         ORDER BY created_at DESC
         LIMIT 25",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let overall = if components.iter().any(|c| c.status == "major_outage") {
        "major_outage"
    } else if components.iter().any(|c| c.status == "partial_outage") {
        "partial_outage"
    } else if components.iter().any(|c| c.status == "degraded") {
        "degraded"
    } else if components.iter().any(|c| c.status == "maintenance") {
        "maintenance"
    } else {
        "operational"
    };

    Ok(Json(PublicStatuspageResponse {
        slug: portal_slug,
        title,
        overall_status: overall.into(),
        components,
        updates,
    }))
}

// ---------------------------------------------------------------------------
// 4. Problem Management (Root Cause, Workaround & Bulk Incident Resolution)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct ProblemRecordItem {
    pub issue_id: Uuid,
    pub identifier: String,
    pub title: String,
    pub status_name: String,
    pub root_cause: Option<String>,
    pub workaround: Option<String>,
    pub known_error: bool,
    pub linked_incident_count: i64,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertProblemRequest {
    pub root_cause: Option<String>,
    pub workaround: Option<String>,
    #[serde(default)]
    pub known_error: bool,
}

#[derive(Debug, Deserialize)]
pub struct LinkProblemIncidentRequest {
    pub incident_issue_id: Uuid,
}

pub async fn list_problems(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ProblemRecordItem>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ProblemRecordItem>(
        "SELECT pr.issue_id, (p.project_key || '-' || i.issue_number::text) AS identifier,
                i.title, s.name AS status_name, pr.root_cause, pr.workaround, pr.known_error,
                (SELECT COUNT(*) FROM problem_incidents pi WHERE pi.problem_issue_id = pr.issue_id) AS linked_incident_count,
                pr.updated_at
         FROM problem_records pr
         JOIN issues i ON i.id = pr.issue_id
         JOIN projects p ON p.id = pr.project_id
         JOIN issue_statuses s ON s.id = i.status_id
         WHERE pr.project_id = $1 AND i.archived_at IS NULL
         ORDER BY pr.updated_at DESC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn upsert_problem_record(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpsertProblemRequest>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    sqlx::query(
        "INSERT INTO problem_records (issue_id, project_id, root_cause, workaround, known_error)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (issue_id) DO UPDATE SET
            root_cause = EXCLUDED.root_cause,
            workaround = EXCLUDED.workaround,
            known_error = EXCLUDED.known_error,
            updated_at = NOW()",
    )
    .bind(issue_id)
    .bind(project_id)
    .bind(req.root_cause.as_deref().map(str::trim))
    .bind(req.workaround.as_deref().map(str::trim))
    .bind(req.known_error)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(
        json!({ "issue_id": issue_id, "known_error": req.known_error }),
    ))
}

pub async fn link_incident_to_problem(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, problem_issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<LinkProblemIncidentRequest>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;
    if problem_issue_id == req.incident_issue_id {
        return Err(AppError::ValidationError(
            "Cannot link a problem to itself".into(),
        ));
    }
    sqlx::query(
        "INSERT INTO problem_incidents (problem_issue_id, incident_issue_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING",
    )
    .bind(problem_issue_id)
    .bind(req.incident_issue_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(StatusCode::CREATED)
}

pub async fn resolve_problem_and_incidents(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, problem_issue_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_editor_role(&role)?;

    let mut tx = state.pool.begin().await?;
    let done_status_id: Uuid = sqlx::query_scalar(
        "SELECT id FROM issue_statuses
         WHERE project_id = $1 AND category = 'Done'
         ORDER BY position ASC
         LIMIT 1",
    )
    .bind(project_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::BadRequest("Project has no Done workflow status".into()))?;

    let (root_cause, workaround): (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT root_cause, workaround FROM problem_records WHERE issue_id = $1 AND project_id = $2",
    )
    .bind(problem_issue_id)
    .bind(project_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Problem record not found".into()))?;

    // Resolve the problem itself.
    sqlx::query(
        "UPDATE issues SET status_id = $1, resolved_at = NOW(), updated_at = NOW() WHERE id = $2",
    )
    .bind(done_status_id)
    .bind(problem_issue_id)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    // Bulk resolve and notify all linked incidents.
    let incident_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT pi.incident_issue_id FROM problem_incidents pi JOIN issues i ON i.id=pi.incident_issue_id WHERE pi.problem_issue_id = $1 AND i.project_id=$2 FOR UPDATE OF i",
    )
    .bind(problem_issue_id).bind(project_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let note = format!(
        "Resolved via linked Problem record.\n\n**Root cause:** {}\n**Workaround / Fix:** {}",
        root_cause
            .as_deref()
            .unwrap_or("Documented in parent problem."),
        workaround.as_deref().unwrap_or("Fix deployed."),
    );

    for inc_id in &incident_ids {
        sqlx::query(
            "UPDATE issues SET status_id = $1, resolved_at = NOW(), updated_at = NOW() WHERE id = $2",
        )
        .bind(done_status_id)
        .bind(inc_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;

        sqlx::query(
            "INSERT INTO comments (issue_id, author_id, body, is_internal)
             VALUES ($1, $2, $3, FALSE)",
        )
        .bind(inc_id)
        .bind(user.id)
        .bind(&note)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    }

    tx.commit().await?;
    Ok(Json(json!({
        "problem_issue_id": problem_issue_id,
        "resolved_incidents": incident_ids.len(),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn oncall_rotation_cycles_deterministically() {
        let u1 = Uuid::new_v4();
        let u2 = Uuid::new_v4();
        let start = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
        assert_eq!(
            compute_current_oncall(&[u1, u2], start, 24, start + chrono::Duration::hours(5)),
            Some(u1)
        );
        assert_eq!(
            compute_current_oncall(&[u1, u2], start, 24, start + chrono::Duration::hours(30)),
            Some(u2)
        );
        assert_eq!(
            compute_current_oncall(&[u1, u2], start, 24, start + chrono::Duration::hours(50)),
            Some(u1)
        );
    }
}
