use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

#[derive(Debug, Serialize, FromRow)]
pub struct WorkflowTransitionRule {
    pub id: Uuid,
    pub project_id: Uuid,
    pub from_status_id: Option<Uuid>,
    pub to_status_id: Uuid,
    pub require_assignee: bool,
    pub require_resolution: bool,
    pub require_description: bool,
    pub require_comment: bool,
    pub post_set_resolution: Option<String>,
    pub post_add_label_id: Option<Uuid>,
    pub enabled: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateTransitionRuleRequest {
    pub from_status_id: Option<Uuid>,
    pub to_status_id: Uuid,
    #[serde(default)]
    pub require_assignee: bool,
    #[serde(default)]
    pub require_resolution: bool,
    #[serde(default)]
    pub require_description: bool,
    #[serde(default)]
    pub require_comment: bool,
    pub post_set_resolution: Option<String>,
    pub post_add_label_id: Option<Uuid>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, FromRow)]
pub struct FilterSubscription {
    pub id: Uuid,
    pub project_id: Uuid,
    pub user_id: Uuid,
    pub name: String,
    pub query: String,
    pub cadence: String,
    pub enabled: bool,
    pub last_sent_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct CreateFilterSubscriptionRequest {
    pub name: String,
    #[serde(default)]
    pub query: String,
    #[serde(default = "default_daily")]
    pub cadence: String,
}

fn default_daily() -> String {
    "daily".into()
}

async fn require_project_access(
    pool: &PgPool,
    project_id: Uuid,
    user_id: Uuid,
    require_admin: bool,
) -> Result<(Uuid, String), AppError> {
    let (workspace_id, role): (Uuid, String) = sqlx::query_as(
        r#"
        SELECT p.workspace_id, wm.role
        FROM projects p
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id
        WHERE p.id = $1
          AND p.archived_at IS NULL
          AND wm.user_id = $2
          AND (
              NOT p.is_private
              OR wm.role IN ('Owner', 'Admin')
              OR EXISTS (
                  SELECT 1 FROM project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = $2
              )
          )
        "#,
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Project not found or access denied".into()))?;

    if require_admin && !matches!(role.as_str(), "Owner" | "Admin") {
        return Err(AppError::Forbidden(
            "Admin or Owner role required to manage workflow transition rules".into(),
        ));
    }
    Ok((workspace_id, role))
}

pub async fn list_transition_rules(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkflowTransitionRule>>, AppError> {
    require_project_access(&state.pool, project_id, user.id, false).await?;
    let rules = sqlx::query_as::<_, WorkflowTransitionRule>(
        "SELECT id, project_id, from_status_id, to_status_id, require_assignee, require_resolution,
                require_description, require_comment, post_set_resolution, post_add_label_id,
                enabled, created_at, updated_at
         FROM workflow_transition_rules
         WHERE project_id = $1
         ORDER BY created_at ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rules))
}

pub async fn create_transition_rule(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<CreateTransitionRuleRequest>,
) -> Result<(StatusCode, Json<WorkflowTransitionRule>), AppError> {
    require_project_access(&state.pool, project_id, user.id, true).await?;

    let valid_to: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM issue_statuses WHERE id = $1 AND project_id = $2)",
    )
    .bind(payload.to_status_id)
    .bind(project_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if !valid_to {
        return Err(AppError::BadRequest(
            "Target status does not belong to this project".into(),
        ));
    }

    if let Some(from_id) = payload.from_status_id {
        let valid_from: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM issue_statuses WHERE id = $1 AND project_id = $2)",
        )
        .bind(from_id)
        .bind(project_id)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        if !valid_from {
            return Err(AppError::BadRequest(
                "Source status does not belong to this project".into(),
            ));
        }
    }

    let post_resolution = payload
        .post_set_resolution
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(64).collect::<String>());

    let rule = sqlx::query_as::<_, WorkflowTransitionRule>(
        r#"
        INSERT INTO workflow_transition_rules (
            project_id, from_status_id, to_status_id, require_assignee, require_resolution,
            require_description, require_comment, post_set_resolution, post_add_label_id, enabled
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING id, project_id, from_status_id, to_status_id, require_assignee, require_resolution,
                  require_description, require_comment, post_set_resolution, post_add_label_id,
                  enabled, created_at, updated_at
        "#,
    )
    .bind(project_id)
    .bind(payload.from_status_id)
    .bind(payload.to_status_id)
    .bind(payload.require_assignee)
    .bind(payload.require_resolution)
    .bind(payload.require_description)
    .bind(payload.require_comment)
    .bind(post_resolution)
    .bind(payload.post_add_label_id)
    .bind(payload.enabled)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(rule)))
}

pub async fn delete_transition_rule(
    user: AuthenticatedUser,
    Path((project_id, rule_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    require_project_access(&state.pool, project_id, user.id, true).await?;
    let res =
        sqlx::query("DELETE FROM workflow_transition_rules WHERE id = $1 AND project_id = $2")
            .bind(rule_id)
            .bind(project_id)
            .execute(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Transition rule not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Enforces project workflow validators before completing a status transition
/// and executes post-functions (setting resolution and/or adding a label).
pub async fn enforce_and_apply_transition_rules(
    tx: &mut Transaction<'_, Postgres>,
    project_id: Uuid,
    issue_id: Uuid,
    from_status_id: Uuid,
    to_status_id: Uuid,
) -> Result<(), AppError> {
    if from_status_id == to_status_id {
        return Ok(());
    }
    let rules = sqlx::query_as::<_, WorkflowTransitionRule>(
        r#"
        SELECT id, project_id, from_status_id, to_status_id, require_assignee, require_resolution,
               require_description, require_comment, post_set_resolution, post_add_label_id,
               enabled, created_at, updated_at
        FROM workflow_transition_rules
        WHERE project_id = $1
          AND to_status_id = $2
          AND enabled = TRUE
          AND (from_status_id IS NULL OR from_status_id = $3)
        ORDER BY created_at ASC
        "#,
    )
    .bind(project_id)
    .bind(to_status_id)
    .bind(from_status_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    if rules.is_empty() {
        return Ok(());
    }

    #[derive(FromRow)]
    struct IssueStateCheck {
        assignee_id: Option<Uuid>,
        has_extra_assignee: bool,
        resolution: Option<String>,
        description: Option<String>,
        comment_count: i64,
    }

    let check: IssueStateCheck = sqlx::query_as(
        r#"
        SELECT i.assignee_id,
               EXISTS(SELECT 1 FROM issue_assignees ia WHERE ia.issue_id = i.id) AS has_extra_assignee,
               i.resolution,
               i.description,
               (SELECT COUNT(*)::bigint FROM comments c WHERE c.issue_id = i.id) AS comment_count
        FROM issues i
        WHERE i.id = $1
        "#,
    )
    .bind(issue_id)
    .fetch_one(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut violations: Vec<&'static str> = Vec::new();
    let mut post_resolution: Option<String> = None;
    let mut post_labels: Vec<Uuid> = Vec::new();

    for rule in &rules {
        if rule.require_assignee && check.assignee_id.is_none() && !check.has_extra_assignee {
            violations.push("an assignee is required before this transition");
        }
        let has_res = check
            .resolution
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty())
            || rule.post_set_resolution.is_some();
        if rule.require_resolution && !has_res {
            violations.push("a resolution is required before this transition");
        }
        let has_desc = check
            .description
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty());
        if rule.require_description && !has_desc {
            violations.push("a non-empty description is required before this transition");
        }
        if rule.require_comment && check.comment_count == 0 {
            violations.push("at least one comment is required before this transition");
        }
        if let Some(ref res) = rule.post_set_resolution {
            post_resolution = Some(res.clone());
        }
        if let Some(label_id) = rule.post_add_label_id {
            post_labels.push(label_id);
        }
    }

    if !violations.is_empty() {
        violations.sort_unstable();
        violations.dedup();
        return Err(AppError::BadRequest(format!(
            "Workflow validator blocked transition: {}",
            violations.join("; ")
        )));
    }

    if let Some(res) = post_resolution {
        sqlx::query("UPDATE issues SET resolution = $2, updated_at = NOW() WHERE id = $1")
            .bind(issue_id)
            .bind(res)
            .execute(&mut **tx)
            .await
            .map_err(AppError::DatabaseError)?;
    }

    for label_id in post_labels {
        sqlx::query(
            "INSERT INTO issue_labels (issue_id, label_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(issue_id)
        .bind(label_id)
        .execute(&mut **tx)
        .await
        .map_err(AppError::DatabaseError)?;
    }

    Ok(())
}

// ── Saved Filter Email Subscriptions ────────────────────────────────────────

pub async fn list_filter_subscriptions(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<FilterSubscription>>, AppError> {
    require_project_access(&state.pool, project_id, user.id, false).await?;
    let subs = sqlx::query_as::<_, FilterSubscription>(
        "SELECT id, project_id, user_id, name, query, cadence, enabled, last_sent_at, created_at
         FROM filter_subscriptions
         WHERE project_id = $1 AND user_id = $2
         ORDER BY created_at DESC",
    )
    .bind(project_id)
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(subs))
}

pub async fn create_filter_subscription(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<CreateFilterSubscriptionRequest>,
) -> Result<(StatusCode, Json<FilterSubscription>), AppError> {
    require_project_access(&state.pool, project_id, user.id, false).await?;
    let name = payload.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Subscription name must be 1–120 characters".into(),
        ));
    }
    let cadence = match payload.cadence.trim().to_ascii_lowercase().as_str() {
        "daily" => "daily",
        "weekly" => "weekly",
        _ => {
            return Err(AppError::ValidationError(
                "Cadence must be 'daily' or 'weekly'".into(),
            ))
        }
    };
    let sub = sqlx::query_as::<_, FilterSubscription>(
        r#"
        INSERT INTO filter_subscriptions (project_id, user_id, name, query, cadence)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, project_id, user_id, name, query, cadence, enabled, last_sent_at, created_at
        "#,
    )
    .bind(project_id)
    .bind(user.id)
    .bind(name)
    .bind(payload.query.trim())
    .bind(cadence)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(sub)))
}

pub async fn delete_filter_subscription(
    user: AuthenticatedUser,
    Path((project_id, sub_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    require_project_access(&state.pool, project_id, user.id, false).await?;
    let res = sqlx::query(
        "DELETE FROM filter_subscriptions WHERE id = $1 AND project_id = $2 AND user_id = $3",
    )
    .bind(sub_id)
    .bind(project_id)
    .bind(user.id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Filter subscription not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}
