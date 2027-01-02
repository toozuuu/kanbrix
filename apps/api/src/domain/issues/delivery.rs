use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(serde::Serialize, sqlx::FromRow)]
pub struct Event {
    id: Uuid,
    kind: String,
    repository: String,
    project_id: Uuid,
    repository_id: Option<Uuid>,
    run_id: Option<Uuid>,
    label: String,
    status: String,
    sha: String,
    actor: Option<String>,
    evidence_url: Option<String>,
    occurred_at: DateTime<Utc>,
}

pub async fn timeline(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue): Path<Uuid>,
) -> Result<Json<Vec<Event>>, AppError> {
    // Keep the issue's private-project and security-level checks identical to the detail view.
    let Json(detail) = super::handlers::get_issue(user, Path(issue), State(state.clone())).await?;
    let events = sqlx::query_as::<_, Event>(
        r#"
        WITH linked AS (
            SELECT pr.*, repo.name AS repository
            FROM pull_request_issues link
            JOIN pull_requests pr ON pr.id=link.pull_request_id
            JOIN repositories repo ON repo.id=pr.repository_id
            JOIN projects project ON project.id=repo.project_id AND project.workspace_id=repo.workspace_id
            WHERE link.issue_id=$1 AND repo.project_id=$2
        ), commits AS (
            SELECT repository_id,repository,head_sha AS sha FROM linked WHERE head_sha<>''
            UNION
            SELECT repository_id,repository,merge_commit_sha FROM linked WHERE merge_commit_sha<>''
        ), events AS (
            SELECT p.id,'Pull request' AS kind,p.repository,
                   concat('#',p.number,' ',p.title,' · ',p.source_branch,' → ',p.target_branch) AS label,
                   p.state AS status,coalesce(nullif(p.merge_commit_sha,''),p.head_sha) AS sha,
                   coalesce(merger.name,author.name) AS actor,NULL::text AS evidence_url,
                   coalesce(p.merged_at,p.updated_at) AS occurred_at
            FROM linked p LEFT JOIN users author ON author.id=p.author_id
            LEFT JOIN users merger ON merger.id=p.merged_by
            UNION ALL
            SELECT s.id,'Check',c.repository,s.context,s.state,c.sha,NULL,s.target_url,s.updated_at
            FROM commits c JOIN ci_commit_statuses s ON s.repository_id=c.repository_id AND s.commit_sha=c.sha
            UNION ALL
            SELECT j.id,CASE WHEN j.job_kind='deployment' THEN 'Deployment' ELSE 'CI job' END,
                   c.repository,concat_ws(' · ',j.name,j.target_environment,concat('Run #',r.run_number)),
                   j.status,c.sha,u.name,NULL::text,coalesce(j.completed_at,j.started_at,j.created_at)
            FROM commits c JOIN ci_workflow_runs r ON r.repository_id=c.repository_id
            JOIN ci_jobs j ON j.run_id=r.id AND coalesce(nullif(j.commit_sha,''),r.commit_sha)=c.sha
            LEFT JOIN users u ON u.id=r.triggered_by
            UNION ALL
            SELECT DISTINCT v.id,'Artifact',c.repository,concat(pkg.name,' ',v.version,' · ',v.filename),
                   'uploaded',c.sha,u.name,NULL::text,v.created_at
            FROM commits c JOIN ci_workflow_runs r ON r.repository_id=c.repository_id
            JOIN ci_jobs j ON j.run_id=r.id AND coalesce(nullif(j.commit_sha,''),r.commit_sha)=c.sha
            JOIN registry_package_versions v ON v.id=j.artifact_version_id
            JOIN registry_packages pkg ON pkg.id=v.package_id AND pkg.project_id=$2 AND pkg.visibility<>'private'
            LEFT JOIN users u ON u.id=v.uploaded_by
            UNION ALL
            SELECT rel.id,'Release','Project',rel.name,rel.status,'',u.name,NULL::text,coalesce(rel.released_at,rel.updated_at)
            FROM issues i JOIN project_releases rel ON rel.id=i.release_id AND rel.project_id=$2
            LEFT JOIN users u ON u.id=rel.created_by WHERE i.id=$1
            UNION ALL
            SELECT r.id,'Installation',r.environment,concat(r.product,' ',r.release_line,' · ',r.installed),
                   r.outcome,'',u.name,NULL::text,r.observed_at
            FROM installation_reports r JOIN issues i ON i.id=r.issue_id AND i.customer_org_id=r.organization_id
            LEFT JOIN users u ON u.id=r.actor_id WHERE i.id=$1 AND r.published
            UNION ALL
            SELECT de.id,
                   CASE de.event_kind
                       WHEN 'customer_confirmation' THEN 'Customer confirmation'
                       WHEN 'verification' THEN 'Verification'
                       WHEN 'rollback' THEN 'Rollback'
                       WHEN 'hotfix' THEN 'Hotfix'
                       WHEN 'deployment' THEN 'Deployment record'
                       ELSE 'Delivery event'
                   END,
                   coalesce(nullif(de.environment,''),'Delivery'),
                   de.label,
                   de.status,
                   de.commit_sha,
                   coalesce(de.actor_label, u.name),
                   de.evidence_url,
                   de.occurred_at
            FROM issue_delivery_events de
            LEFT JOIN users u ON u.id=de.actor_id
            WHERE de.issue_id=$1
        )
        SELECT e.id, e.kind, e.repository, $2::uuid AS project_id,
               coalesce(pr.repository_id,run.repository_id) AS repository_id,
               run.id AS run_id,
               e.label, e.status, e.sha, e.actor, e.evidence_url, e.occurred_at
        FROM events e
        LEFT JOIN linked pr ON e.kind='Pull request' AND pr.id=e.id
        LEFT JOIN ci_jobs job ON e.kind IN ('CI job','Deployment') AND job.id=e.id
        LEFT JOIN ci_workflow_runs run ON run.id=job.run_id
        ORDER BY e.occurred_at DESC,e.id DESC LIMIT 150
        "#,
    )
    .bind(issue)
    .bind(detail.project_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(events))
}

#[derive(Deserialize)]
pub struct RecordDeliveryEvent {
    pub event_kind: String,
    #[serde(default)]
    pub environment: String,
    pub label: String,
    pub status: String,
    #[serde(default)]
    pub commit_sha: String,
    pub evidence_url: Option<String>,
    #[serde(default)]
    pub is_public: bool,
    pub occurred_at: Option<DateTime<Utc>>,
}

pub async fn record_event(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(issue): Path<Uuid>,
    Json(req): Json<RecordDeliveryEvent>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = super::evidence::access(&state, issue, user.id).await?;
    if req.is_public && !matches!(role.as_str(), "Admin" | "Owner") {
        return Err(AppError::Forbidden(
            "Admin approval required for public delivery updates".into(),
        ));
    }
    let kind = req.event_kind.trim();
    if !matches!(
        kind,
        "verification" | "rollback" | "hotfix" | "deployment" | "customer_confirmation"
    ) {
        return Err(AppError::ValidationError(
            "Event kind must be verification, rollback, hotfix, deployment, or customer_confirmation"
                .into(),
        ));
    }
    let label = req.label.trim();
    let status = req.status.trim();
    if label.is_empty() || label.len() > 240 || status.is_empty() || status.len() > 32 {
        return Err(AppError::ValidationError(
            "Provide a non-empty label (<=240 chars) and status (<=32 chars)".into(),
        ));
    }
    let env = req.environment.trim();
    if env.len() > 64 {
        return Err(AppError::ValidationError(
            "Environment must be at most 64 characters".into(),
        ));
    }
    let sha = req.commit_sha.trim();
    if sha.len() > 64 {
        return Err(AppError::ValidationError(
            "Commit SHA must be at most 64 characters".into(),
        ));
    }
    let url = req
        .evidence_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty());
    if let Some(u) = url {
        if u.len() > 500
            || (!u.starts_with("https://") && !u.starts_with("http://") && !u.starts_with('/'))
        {
            return Err(AppError::ValidationError(
                "Evidence URL must be a valid http(s) or relative URL".into(),
            ));
        }
    }
    let occurred_at = req.occurred_at.unwrap_or_else(Utc::now);
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO issue_delivery_events \
            (issue_id, event_kind, environment, label, status, commit_sha, actor_id, evidence_url, is_public, occurred_at) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
    )
    .bind(issue)
    .bind(kind)
    .bind(env)
    .bind(label)
    .bind(status)
    .bind(sha)
    .bind(user.id)
    .bind(url)
    .bind(req.is_public)
    .bind(occurred_at)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(
        json!({ "id": id, "event_kind": kind, "status": status }),
    ))
}
