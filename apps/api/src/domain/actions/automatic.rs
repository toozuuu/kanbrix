use super::{load_repo_access, AppError, AppState, AuthenticatedUser};
use crate::domain::git::engine;
use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::time::Duration;
use uuid::Uuid;

fn default_max_concurrent() -> i32 {
    1
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub struct Workflow {
    enabled: bool,
    on_push: bool,
    on_pr: bool,
    branch_pattern: String,
    path_prefix: String,
    #[serde(default)]
    revision: i64,
    #[serde(default = "default_max_concurrent")]
    max_concurrent_runs: i32,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct TriggerEventRow {
    pub id: i64,
    pub repository_id: Uuid,
    pub event_key: String,
    pub event_type: String,
    pub git_ref: String,
    pub old_sha: String,
    pub commit_sha: String,
    pub status: String,
    pub attempts: i32,
    pub last_error: Option<String>,
    pub available_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub processed_at: Option<DateTime<Utc>>,
}

pub async fn get(
    user: AuthenticatedUser,
    Path(id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Workflow>, AppError> {
    let (_, role) = load_repo_access(&state.pool, id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    Ok(Json(
        sqlx::query_as::<_, Workflow>(
            "SELECT enabled, on_push, on_pr, branch_pattern, path_prefix, revision, max_concurrent_runs \
             FROM ci_auto_workflows WHERE repository_id=$1",
        )
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .unwrap_or(Workflow {
            enabled: false,
            on_push: true,
            on_pr: true,
            branch_pattern: "*".into(),
            path_prefix: String::new(),
            revision: 0,
            max_concurrent_runs: 1,
        }),
    ))
}

pub async fn save(
    user: AuthenticatedUser,
    Path(id): Path<Uuid>,
    State(state): State<AppState>,
    Json(w): Json<Workflow>,
) -> Result<Json<Workflow>, AppError> {
    let (_, role) = load_repo_access(&state.pool, id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    let pattern = w.branch_pattern.trim();
    let prefix = w.path_prefix.trim();
    if (w.enabled && !w.on_push && !w.on_pr)
        || !(1..=20).contains(&w.max_concurrent_runs)
        || pattern.is_empty()
        || pattern.len() > 120
        || pattern.trim_end_matches('*').contains('*')
        || pattern.ends_with("**")
        || prefix.len() > 255
        || prefix.starts_with('/')
        || prefix.split('/').any(|p| p == "..")
    {
        return Err(AppError::ValidationError(
            "Choose an event, a branch or trailing wildcard, relative path prefix, and concurrency between 1 and 20".into(),
        ));
    }
    let stored = sqlx::query_as::<_, Workflow>(
        "INSERT INTO ci_auto_workflows (repository_id, enabled, on_push, on_pr, branch_pattern, path_prefix, max_concurrent_runs)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (repository_id) DO UPDATE SET
             enabled=$2, on_push=$3, on_pr=$4, branch_pattern=$5, path_prefix=$6, max_concurrent_runs=$7,
             revision=ci_auto_workflows.revision+1
         WHERE ci_auto_workflows.revision=$8
         RETURNING enabled, on_push, on_pr, branch_pattern, path_prefix, revision, max_concurrent_runs",
    )
    .bind(id)
    .bind(w.enabled)
    .bind(w.on_push)
    .bind(w.on_pr)
    .bind(pattern)
    .bind(prefix)
    .bind(w.max_concurrent_runs)
    .bind(w.revision)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::Conflict("Workflow changed. Refresh and retry".into()))?;
    Ok(Json(stored))
}

pub async fn list_events(
    user: AuthenticatedUser,
    Path(id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<TriggerEventRow>>, AppError> {
    let (_, role) = load_repo_access(&state.pool, id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    let rows = sqlx::query_as::<_, TriggerEventRow>(
        "SELECT id, repository_id, event_key, event_type, git_ref, old_sha, commit_sha, \
                status, attempts, last_error, available_at, created_at, processed_at \
         FROM ci_trigger_events WHERE repository_id=$1 ORDER BY id DESC LIMIT 50",
    )
    .bind(id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn retry_event(
    user: AuthenticatedUser,
    Path((repo_id, event_id)): Path<(Uuid, i64)>,
    State(state): State<AppState>,
) -> Result<Json<bool>, AppError> {
    let (_, role) = load_repo_access(&state.pool, repo_id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    let res = sqlx::query(
        "UPDATE ci_trigger_events SET status='pending', available_at=now(), last_error=NULL \
         WHERE id=$1 AND repository_id=$2 AND status='failed'",
    )
    .bind(event_id)
    .bind(repo_id)
    .execute(&state.pool)
    .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::Conflict(
            "Only failed trigger events can be retried".into(),
        ));
    }
    let _ = process_one_trigger(&state.pool).await;
    Ok(Json(true))
}

pub async fn retry(
    user: AuthenticatedUser,
    Path((id, run)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<Json<Uuid>, AppError> {
    let (_, role) = load_repo_access(&state.pool, id, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    let (branch, sha): (String, String) = sqlx::query_as(
        "SELECT git_ref,commit_sha FROM ci_workflow_runs \
         WHERE repository_id=$1 AND id=$2 AND auto_key IS NOT NULL AND status IN ('failure','cancelled')",
    )
    .bind(id)
    .bind(run)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| {
        AppError::Conflict("Only failed or cancelled automatic runs can be retried".into())
    })?;
    let key = format!("retry-{run}");
    Ok(Json(
        queue(&state.pool, id, &branch, &sha, "retry", &key).await?,
    ))
}

// Use a fixed test job and a dedicated runner label. No job commands or secrets come from a pushed ref.
async fn queue(
    pool: &PgPool,
    id: Uuid,
    branch: &str,
    sha: &str,
    event: &str,
    key: &str,
) -> Result<Uuid, AppError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT id FROM repositories WHERE id=$1 FOR UPDATE")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if let Some(existing) =
        sqlx::query_scalar("SELECT id FROM ci_workflow_runs WHERE repository_id=$1 AND auto_key=$2")
            .bind(id)
            .bind(key)
            .fetch_optional(&mut *tx)
            .await?
    {
        return Ok(existing);
    }
    // Supersede queued work only. Never interrupt a running process by changing its database state.
    if event != "retry" {
        sqlx::query("UPDATE ci_jobs SET status='cancelled', completed_at=now() WHERE status='queued' AND run_id IN
          (SELECT id FROM ci_workflow_runs WHERE repository_id=$1 AND git_ref=$2 AND auto_key IS NOT NULL AND status='queued' AND commit_sha<>$3)")
          .bind(id).bind(branch).bind(sha).execute(&mut *tx).await?;
        sqlx::query("UPDATE ci_workflow_runs SET status='cancelled',completed_at=now() WHERE repository_id=$1 AND status='queued' AND auto_key IS NOT NULL AND git_ref=$2 AND commit_sha<>$3")
          .bind(id).bind(branch).bind(sha).execute(&mut *tx).await?;
    }
    let run:Uuid=sqlx::query_scalar("INSERT INTO ci_workflow_runs(repository_id,run_number,workflow_name,workflow_path,event,git_ref,commit_sha,auto_key)
        SELECT $1,COALESCE(MAX(run_number),0)+1,'ci/automatic','kanbrix/automatic/v1',$2,$3,$4,$5 FROM ci_workflow_runs WHERE repository_id=$1 RETURNING id")
        .bind(id).bind(event).bind(branch).bind(sha).bind(key).fetch_one(&mut *tx).await?;
    sqlx::query("INSERT INTO ci_jobs(run_id,name,required_labels,commit_sha) VALUES($1,'build-and-test',ARRAY['isolated-ci']::text[],$2)")
        .bind(run).bind(sha).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO ci_commit_statuses(repository_id,commit_sha,context,state) VALUES($1,$2,'ci/automatic','pending')
        ON CONFLICT(repository_id,commit_sha,context) DO UPDATE SET state='pending',updated_at=now(),description=''")
        .bind(id).bind(sha).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(run)
}

/// Processes one pending durable CI trigger event with bounded retry backoff.
pub async fn process_one_trigger(pool: &PgPool) -> Result<bool, AppError> {
    let mut tx = pool.begin().await?;
    let event: Option<(i64, Uuid, String, String, String, String, i32)> = sqlx::query_as(
        "SELECT id, repository_id, event_key, event_type, git_ref, commit_sha, attempts \
         FROM ci_trigger_events \
         WHERE status='pending' AND available_at <= now() \
         ORDER BY available_at ASC, id ASC \
         FOR UPDATE SKIP LOCKED LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some((event_id, repo_id, event_key, event_type, git_ref, commit_sha, attempts)) = event
    else {
        return Ok(false);
    };
    sqlx::query(
        "UPDATE ci_trigger_events SET attempts = attempts + 1, available_at = now() + interval '30 seconds' WHERE id=$1",
    )
    .bind(event_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    match queue(
        pool,
        repo_id,
        &git_ref,
        &commit_sha,
        &event_type,
        &event_key,
    )
    .await
    {
        Ok(_) => {
            sqlx::query(
                "UPDATE ci_trigger_events SET status='processed', last_error=NULL, processed_at=now() WHERE id=$1",
            )
            .bind(event_id)
            .execute(pool)
            .await?;
        }
        Err(err) => {
            let next_attempts = attempts + 1;
            let next_status = if next_attempts >= 5 {
                "failed"
            } else {
                "pending"
            };
            let backoff_secs = (next_attempts * 15).min(300);
            sqlx::query(
                "UPDATE ci_trigger_events SET status=$2, last_error=$3, \
                 available_at = now() + make_interval(secs => $4) WHERE id=$1",
            )
            .bind(event_id)
            .bind(next_status)
            .bind(err.to_string())
            .bind(backoff_secs)
            .execute(pool)
            .await?;
        }
    }
    Ok(true)
}

/// Background worker draining durable CI trigger events across API replicas.
pub async fn run_worker(pool: PgPool) {
    let mut tick = tokio::time::interval(Duration::from_secs(3));
    loop {
        tick.tick().await;
        for _ in 0..20 {
            match process_one_trigger(&pool).await {
                Ok(true) => {}
                Ok(false) => break,
                Err(e) => {
                    tracing::warn!("Automatic CI trigger worker error: {e}");
                    break;
                }
            }
        }
    }
}

pub async fn on_ref(
    pool: &PgPool,
    id: Uuid,
    path: &std::path::Path,
    branch: &str,
    old: &str,
    sha: &str,
    opened: bool,
) -> Result<(), AppError> {
    if sha.is_empty() || sha.bytes().all(|b| b == b'0') {
        return Ok(());
    }
    engine::validate_oid(sha)?;
    if engine::resolve_ref_oid(path, branch).await? != sha {
        return Ok(());
    }
    let has_pr=sqlx::query("UPDATE pull_requests SET head_sha=$3,updated_at=NOW() WHERE repository_id=$1 AND source_branch=$2 AND state='open'")
        .bind(id).bind(branch).bind(sha).execute(pool).await?.rows_affected()>0;
    let Some(w) = sqlx::query_as::<_, Workflow>(
        "SELECT enabled, on_push, on_pr, branch_pattern, path_prefix, revision, max_concurrent_runs \
         FROM ci_auto_workflows WHERE repository_id=$1 AND enabled",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?
    else {
        return Ok(());
    };
    let event = if has_pr && w.on_pr {
        if opened {
            "pull_request_opened"
        } else {
            "pull_request_updated"
        }
    } else if !opened && w.on_push {
        "push"
    } else {
        return Ok(());
    };
    if !engine::branch_matches_pattern(branch, &w.branch_pattern) {
        return Ok(());
    }
    if !w.path_prefix.is_empty() && !engine::paths_changed(path, old, sha, &w.path_prefix).await? {
        return Ok(());
    }
    // One build per revision and branch head, durably enqueued before execution.
    let key = format!("{}-{branch}-{sha}", w.revision);
    sqlx::query(
        "INSERT INTO ci_trigger_events(repository_id, event_key, event_type, git_ref, old_sha, commit_sha) \
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (repository_id, event_key) DO NOTHING",
    )
    .bind(id)
    .bind(&key)
    .bind(event)
    .bind(branch)
    .bind(old)
    .bind(sha)
    .execute(pool)
    .await?;
    let _ = process_one_trigger(pool).await?;
    Ok(())
}
