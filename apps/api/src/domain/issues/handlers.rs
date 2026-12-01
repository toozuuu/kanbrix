use std::collections::HashMap;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use uuid::Uuid;
use validator::Validate;

use crate::{
    common::{auth::AuthenticatedUser, error::AppError, state::AppState},
    domain::issues::dto::{
        CreateIssueRequest, IssueFilterQuery, IssueResponse, ReorderIssueRequest,
        UpdateIssueRequest,
    },
    domain::labels::dto::Label,
    domain::notifications::mentions::{notify_new_mentions, MentionTarget},
    domain::workspaces::configuration::Configuration,
};

async fn fetch_issue_labels<'e>(
    issue_id: Uuid,
    executor: impl sqlx::PgExecutor<'e>,
) -> Result<Vec<Label>, AppError> {
    sqlx::query_as::<_, Label>(
        r#"
        SELECT l.id, l.workspace_id, l.name, l.color
        FROM labels l
        JOIN issue_labels il ON l.id = il.label_id
        WHERE il.issue_id = $1
        ORDER BY l.name
        "#,
    )
    .bind(issue_id)
    .fetch_all(executor)
    .await
    .map_err(AppError::DatabaseError)
}

#[utoipa::path(get,path="/api/v1/projects/{project_id}/issues",params(("project_id"=Uuid,Path,description="project id"),("field_id"=Option<String>,Query,description="field id"),("field_value"=Option<String>,Query,description="field value"),("status_id"=Option<Uuid>,Query,description="status id"),("assignee_id"=Option<Uuid>,Query,description="assignee id"),("type"=Option<String>,Query,description="type"),("priority"=Option<String>,Query,description="priority"),("sprint_id"=Option<Uuid>,Query,description="sprint id"),("label_id"=Option<Uuid>,Query,description="filter by label id"),("label_ids"=Option<String>,Query,description="comma-separated label ids (issues having ALL specified labels)"),("search"=Option<String>,Query,description="search"),("limit"=Option<i64>,Query,description="limit"),("offset"=Option<i64>,Query,description="offset"),("unassigned"=Option<bool>,Query,description="unassigned"),("open_only"=Option<bool>,Query,description="Exclude completed issues"),("recently_updated"=Option<bool>,Query,description="Updated within the last 24 hours"),("due_before"=Option<String>,Query,description="due before")),responses((status=200,body=[IssueResponse])))]
pub async fn list_project_issues(
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    Query(filters): Query<IssueFilterQuery>,
    State(state): State<AppState>,
) -> Result<Json<Vec<IssueResponse>>, AppError> {
    // Tenant check
    let has_access = sqlx::query!(
        r#"
        SELECT 1 as ok
        FROM projects p
        JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
        WHERE p.id = $1 AND wm.user_id = $2
        "#,
        project_id,
        auth_user.id
    )
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .is_some();

    if !has_access {
        return Err(AppError::NotFound(
            "Project not found or access denied".into(),
        ));
    }

    let search_term = filters.search.as_ref().map(|s| s.trim().to_lowercase());

    #[derive(sqlx::FromRow)]
    struct ProjectIssueRow {
        id: Uuid,
        project_id: Uuid,
        project_key: String,
        issue_number: i32,
        title: String,
        description: Option<String>,
        r#type: String,
        priority: String,
        status_id: Uuid,
        status_name: String,
        status_category: String,
        assignee_id: Option<Uuid>,
        assignee_name: Option<String>,
        assignee_avatar_url: Option<String>,
        reporter_id: Uuid,
        reporter_name: String,
        reporter_avatar_url: Option<String>,
        custom_values: serde_json::Value,
        parent_issue_id: Option<Uuid>,
        sprint_id: Option<Uuid>,
        release_id: Option<Uuid>,
        component_id: Option<Uuid>,
        resolution: Option<String>,
        security_level: String,
        story_points: Option<i32>,
        position: f64,
        start_date: Option<chrono::DateTime<chrono::Utc>>,
        due_date: Option<chrono::DateTime<chrono::Utc>>,
        created_at: chrono::DateTime<chrono::Utc>,
        updated_at: chrono::DateTime<chrono::Utc>,
    }

    let limit = filters
        .limit
        .map(|limit| limit.clamp(1, 101))
        .unwrap_or(500);
    let rows = sqlx::query_as::<_, ProjectIssueRow>(
        r#"
        SELECT i.id, i.project_id, p.project_key, i.issue_number, i.title, i.description,
               i.type, i.priority, i.status_id, s.name AS status_name, s.category AS status_category,
               i.assignee_id, u_assignee.name AS assignee_name,
               u_assignee.avatar_url AS assignee_avatar_url,
               i.reporter_id, u_reporter.name AS reporter_name,
               u_reporter.avatar_url AS reporter_avatar_url,
               i.custom_values, i.parent_issue_id, i.sprint_id, i.release_id, i.component_id,
               i.resolution, i.security_level, i.story_points, i.position, i.start_date, i.due_date,
               i.created_at, i.updated_at
        FROM issues i
        JOIN projects p ON i.project_id = p.id
        JOIN issue_statuses s ON i.status_id = s.id
        LEFT JOIN users u_assignee ON i.assignee_id = u_assignee.id
        JOIN users u_reporter ON i.reporter_id = u_reporter.id
        WHERE i.project_id = $1
          AND i.archived_at IS NULL
          AND ($2::uuid IS NULL OR i.status_id = $2)
          AND ($3::uuid IS NULL OR i.assignee_id = $3)
          AND ($4::varchar IS NULL OR i.type = $4)
          AND ($5::varchar IS NULL OR i.priority = $5)
          AND ($6::uuid IS NULL OR i.sprint_id = $6)
          AND ($7::varchar IS NULL OR (
                strpos(LOWER(i.title), $7) > 0 OR
                strpos(LOWER(COALESCE(i.description, '')), $7) > 0 OR
                strpos(LOWER(CONCAT(p.project_key, '-', i.issue_number)), $7) > 0
          ))
          AND (NOT $8::boolean OR i.assignee_id IS NULL)
          AND ($9::timestamptz IS NULL OR (workflow_category_bucket(i.project_id, s.category) <> 'Done' AND i.due_date < $9))
          AND (($10::text IS NULL OR $11::text IS NULL) OR (i.custom_values->>$10)=$11 OR (jsonb_typeof(i.custom_values->$10)='array' AND (i.custom_values->$10) ? $11))
          AND ($12::boolean IS NOT TRUE OR i.updated_at >= CURRENT_TIMESTAMP - INTERVAL '24 hours')
          AND ($15::uuid IS NULL OR EXISTS (
              SELECT 1 FROM issue_labels il WHERE il.issue_id = i.id AND il.label_id = $15
          ))
          AND ($16::uuid[] IS NULL OR $16 <@ ARRAY(
              SELECT il.label_id FROM issue_labels il WHERE il.issue_id = i.id
          ))
          AND (NOT $17::boolean OR workflow_category_bucket(i.project_id, s.category) <> 'Done')
        ORDER BY i.position, i.created_at, i.id
        LIMIT $13 OFFSET $14
        "#,
    )
    .bind(project_id)
    .bind(filters.status_id)
    .bind(filters.assignee_id)
    .bind(&filters.r#type)
    .bind(&filters.priority)
    .bind(filters.sprint_id)
    .bind(&search_term)
    .bind(filters.unassigned.unwrap_or(false))
    .bind(filters.due_before)
    .bind(&filters.field_id)
    .bind(&filters.field_value)
    .bind(filters.recently_updated.unwrap_or(false))
    .bind(limit)
    .bind(filters.offset.unwrap_or(0).max(0))
    .bind(filters.label_id)
    .bind(filters.label_ids.as_deref())
    .bind(filters.open_only.unwrap_or(false))
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let issue_ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
    let mut labels_map: HashMap<Uuid, Vec<Label>> = HashMap::new();
    if !issue_ids.is_empty() {
        let all_labels = sqlx::query_as::<_, (Uuid, Uuid, Uuid, String, String)>(
            r#"
            SELECT il.issue_id, l.id, l.workspace_id, l.name, l.color
            FROM issue_labels il
            JOIN labels l ON l.id = il.label_id
            WHERE il.issue_id = ANY($1)
            ORDER BY l.name
            "#,
        )
        .bind(&issue_ids)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        for (issue_id, id, workspace_id, name, color) in all_labels {
            labels_map.entry(issue_id).or_default().push(Label {
                id,
                workspace_id,
                name,
                color,
            });
        }
    }

    let mut subtask_counts: HashMap<Uuid, (i64, i64)> = HashMap::new();
    if !issue_ids.is_empty() {
        let counts: Vec<(Uuid, i64, i64)> = sqlx::query_as(
            r#"
            SELECT c.parent_issue_id,
                   COUNT(*)::bigint AS total,
                   COUNT(*) FILTER (
                       WHERE workflow_category_bucket(c.project_id, st.category) = 'Done'
                   )::bigint AS done
            FROM issues c
            JOIN issue_statuses st ON st.id = c.status_id
            WHERE c.parent_issue_id = ANY($1) AND c.archived_at IS NULL
            GROUP BY c.parent_issue_id
            "#,
        )
        .bind(&issue_ids)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        for (parent_id, total, done) in counts {
            subtask_counts.insert(parent_id, (total, done));
        }
    }

    let issues = rows
        .into_iter()
        .map(|r| {
            let labels = labels_map.remove(&r.id).unwrap_or_default();
            let (subtask_count, subtask_done_count) =
                subtask_counts.get(&r.id).copied().unwrap_or((0, 0));
            let identifier = format!("{}-{}", r.project_key, r.issue_number);
            IssueResponse {
                id: r.id,
                project_id: r.project_id,
                project_key: r.project_key,
                issue_number: r.issue_number,
                identifier,
                title: r.title,
                description: r.description,
                r#type: r.r#type,
                priority: r.priority,
                status_id: r.status_id,
                status_name: r.status_name,
                status_category: r.status_category,
                assignee_id: r.assignee_id,
                assignee_name: r.assignee_name,
                assignee_avatar_url: r.assignee_avatar_url,
                reporter_id: r.reporter_id,
                reporter_name: r.reporter_name,
                reporter_avatar_url: r.reporter_avatar_url,
                parent_issue_id: r.parent_issue_id,
                sprint_id: r.sprint_id,
                release_id: r.release_id,
                component_id: r.component_id,
                resolution: r.resolution,
                security_level: r.security_level,
                story_points: r.story_points,
                position: r.position,
                custom_values: r.custom_values,
                start_date: r.start_date,
                due_date: r.due_date,
                created_at: r.created_at,
                updated_at: r.updated_at,
                labels,
                subtask_count,
                subtask_done_count,
            }
        })
        .collect();

    Ok(Json(issues))
}

async fn issue_position_before(
    tx: &mut sqlx::PgConnection,
    project_id: Uuid,
    status_id: Uuid,
    before_issue_id: Uuid,
) -> Result<f64, AppError> {
    let (position, previous) = sqlx::query_as::<_, (f64, Option<f64>)>(
        "SELECT position, previous_position FROM (
            SELECT id, position, LAG(position) OVER (ORDER BY position, created_at, id) AS previous_position
            FROM issues WHERE project_id = $1 AND status_id = $2
        ) ordered WHERE id = $3",
    )
    .bind(project_id)
    .bind(status_id)
    .bind(before_issue_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::BadRequest("The issue you selected is no longer in this column".into()))?;

    let insertion = previous.map_or(position - 1000.0, |previous| {
        previous / 2.0 + position / 2.0
    });
    if insertion.is_finite()
        && insertion < position
        && previous.is_none_or(|previous| insertion > previous)
    {
        return Ok(insertion);
    }

    // Keep the existing order when two positions are equal or too close for a midpoint.
    let (position,) = sqlx::query_as::<_, (f64,)>(
        "WITH ordered AS (
            SELECT id, ROW_NUMBER() OVER (ORDER BY position, created_at, id) * 1000.0 AS position
            FROM issues WHERE project_id = $1 AND status_id = $2
        ), renumbered AS (
            UPDATE issues SET position = ordered.position FROM ordered WHERE issues.id = ordered.id
            RETURNING issues.id, issues.position
        ) SELECT position FROM renumbered WHERE id = $3",
    )
    .bind(project_id)
    .bind(status_id)
    .bind(before_issue_id)
    .fetch_one(tx)
    .await?;
    Ok(position - 500.0)
}

#[utoipa::path(post,path="/api/v1/projects/{project_id}/issues",params(("project_id"=Uuid,Path,description="project id")),request_body=CreateIssueRequest,responses((status=201,body=IssueResponse)))]
pub async fn create_issue(
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(mut payload): Json<CreateIssueRequest>,
) -> Result<(StatusCode, Json<IssueResponse>), AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    // Check project and workspace membership
    let proj = sqlx::query!(
        r#"
        SELECT p.workspace_id, p.project_key, wm.role
        FROM projects p
        JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
        WHERE p.id = $1 AND wm.user_id = $2
        "#,
        project_id,
        auth_user.id
    )
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Project not found or access denied".into()))?;

    crate::domain::workspaces::configuration::permit(
        &state.pool,
        proj.workspace_id,
        &proj.role,
        "edit_issues",
    )
    .await?;
    if proj.role == "Viewer" {
        return Err(AppError::Forbidden("Viewers cannot create issues".into()));
    }

    let mut tx = state.pool.begin().await?;
    let cfg =
        crate::domain::workspaces::configuration::effective(&mut tx, proj.workspace_id, project_id)
            .await?;
    let subtasks = std::mem::take(&mut payload.subtasks);
    let links = std::mem::take(&mut payload.links);
    let parent = create_issue_in_transaction(
        &mut tx,
        &auth_user,
        project_id,
        proj.workspace_id,
        &proj.project_key,
        &cfg,
        payload,
    )
    .await?;

    for link in links {
        super::relations::insert_link(&mut tx, proj.workspace_id, parent.id, link).await?;
    }

    let default_subtask_type = cfg
        .types
        .iter()
        .find(|kind| kind.eq_ignore_ascii_case("subtask"))
        .or_else(|| cfg.types.iter().find(|kind| kind.as_str() == "Task"));
    let default_subtask_priority = cfg
        .priorities
        .iter()
        .find(|priority| priority.as_str() == "Medium");
    for subtask in subtasks {
        create_issue_in_transaction(
            &mut tx,
            &auth_user,
            project_id,
            proj.workspace_id,
            &proj.project_key,
            &cfg,
            CreateIssueRequest {
                title: subtask.title,
                r#type: subtask.r#type.or_else(|| default_subtask_type.cloned()),
                priority: subtask
                    .priority
                    .or_else(|| default_subtask_priority.cloned()),
                custom_values: subtask.custom_values,
                status_id: parent.status_id,
                parent_issue_id: Some(parent.id),
                ..Default::default()
            },
        )
        .await?;
    }
    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok((StatusCode::CREATED, Json(parent)))
}

async fn create_issue_in_transaction(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    auth_user: &AuthenticatedUser,
    project_id: Uuid,
    workspace_id: Uuid,
    project_key: &str,
    cfg: &Configuration,
    payload: CreateIssueRequest,
) -> Result<IssueResponse, AppError> {
    let issue_type = payload.r#type.unwrap_or_else(|| cfg.types[0].clone());
    let issue_priority = payload
        .priority
        .unwrap_or_else(|| cfg.priorities[0].clone());
    if !cfg.types.contains(&issue_type) || !cfg.priorities.contains(&issue_priority) {
        return Err(AppError::BadRequest("Unknown type or priority".into()));
    }
    let values = payload
        .custom_values
        .unwrap_or_else(|| serde_json::json!({}));
    crate::domain::workspaces::configuration::validate_values(
        cfg,
        &issue_type,
        &values,
        &serde_json::Value::Null,
    )?;
    // Atomically increment project issue counter
    let updated_proj = sqlx::query!(
        r#"
        UPDATE projects
        SET issue_counter = issue_counter + 1
        WHERE id = $1
        RETURNING issue_counter
        "#,
        project_id
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let issue_number = updated_proj.issue_counter;

    let new_pos = if let Some(before_issue_id) = payload.before_issue_id {
        issue_position_before(tx, project_id, payload.status_id, before_issue_id).await?
    } else {
        let max_pos_row = sqlx::query!(
            r#"
        SELECT COALESCE(MAX(position), 0.0) as max_pos
        FROM issues
        WHERE status_id = $1
        "#,
            payload.status_id
        )
        .fetch_one(&mut **tx)
        .await?;
        max_pos_row.max_pos.unwrap_or(0.0) + 1000.0
    };

    let issue = sqlx::query!(
        r#"
        INSERT INTO issues (
            project_id, issue_number, title, description, type, priority,
            status_id, assignee_id, reporter_id, parent_issue_id, sprint_id,
            story_points, position, due_date, custom_values
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        RETURNING id, project_id, issue_number, title, description, type, priority,
                  status_id, assignee_id, reporter_id, parent_issue_id, sprint_id,
                  story_points, position, due_date, custom_values, created_at, updated_at
        "#,
        project_id,
        issue_number,
        payload.title,
        payload.description,
        issue_type,
        issue_priority,
        payload.status_id,
        payload.assignee_id,
        auth_user.id,
        payload.parent_issue_id,
        payload.sprint_id,
        payload.story_points,
        new_pos,
        payload.due_date,
        values
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    // Log activity
    let log_metadata = serde_json::json!({
        "issue_number": issue.issue_number,
        "title": issue.title,
        "type": issue.r#type
    });

    sqlx::query!(
        r#"
        INSERT INTO activity_logs (workspace_id, actor_id, entity_type, entity_id, action, metadata)
        VALUES ($1, $2, 'issue', $3, 'created', $4)
        "#,
        workspace_id,
        auth_user.id,
        issue.id,
        log_metadata
    )
    .execute(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    // Handle labels if provided
    if let Some(label_ids) = payload.labels {
        crate::domain::labels::handlers::replace_issue_labels(
            tx,
            issue.id,
            workspace_id,
            &label_ids,
            false,
        )
        .await?;
    }

    notify_new_mentions(
        tx,
        auth_user.id,
        project_id,
        MentionTarget::Issue {
            id: issue.id,
            title: &issue.title,
        },
        "",
        issue.description.as_deref().unwrap_or_default(),
    )
    .await?;

    // Fetch status name and details
    let status_info = sqlx::query!(
        "SELECT name, category FROM issue_statuses WHERE id = $1",
        issue.status_id
    )
    .fetch_one(&mut **tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let (assignee_name, assignee_avatar_url) = if let Some(aid) = issue.assignee_id {
        match sqlx::query!("SELECT name, avatar_url FROM users WHERE id = $1", aid)
            .fetch_optional(&mut **tx)
            .await
            .map_err(AppError::DatabaseError)?
        {
            Some(u) => (Some(u.name), u.avatar_url),
            None => (None, None),
        }
    } else {
        (None, None)
    };

    // Fetch labels for the issue
    let labels = fetch_issue_labels(issue.id, &mut **tx).await?;

    Ok(IssueResponse {
        id: issue.id,
        project_id: issue.project_id,
        project_key: project_key.to_owned(),
        issue_number: issue.issue_number,
        identifier: format!("{project_key}-{}", issue.issue_number),
        title: issue.title,
        description: issue.description,
        r#type: issue.r#type,
        priority: issue.priority,
        status_id: issue.status_id,
        status_name: status_info.name,
        status_category: status_info.category,
        assignee_id: issue.assignee_id,
        assignee_name,
        assignee_avatar_url,
        reporter_id: issue.reporter_id,
        reporter_name: auth_user.name.clone(),
        reporter_avatar_url: auth_user.avatar_url.clone(),
        parent_issue_id: issue.parent_issue_id,
        sprint_id: issue.sprint_id,
        release_id: payload.release_id,
        component_id: payload.component_id,
        resolution: payload.resolution,
        security_level: payload.security_level.unwrap_or_else(|| "workspace".into()),
        story_points: issue.story_points,
        position: issue.position,
        custom_values: issue.custom_values,
        start_date: payload.start_date,
        due_date: issue.due_date,
        created_at: issue.created_at,
        updated_at: issue.updated_at,
        labels,
        subtask_count: payload.subtasks.len() as i64,
        subtask_done_count: 0,
    })
}

#[utoipa::path(get,path="/api/v1/issues/{issue_id}",params(("issue_id"=Uuid,Path,description="issue id")),responses((status=200,body=IssueResponse)))]
pub async fn get_issue(
    auth_user: AuthenticatedUser,
    Path(issue_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<IssueResponse>, AppError> {
    let r = sqlx::query!(
        r#"
        SELECT i.id, i.project_id, p.project_key, i.issue_number, i.title, i.description,
               i.type, i.priority, i.status_id, s.name as status_name, s.category as status_category,
               i.assignee_id, u_assignee.name as "assignee_name?",
               u_assignee.avatar_url as "assignee_avatar_url?",
               i.reporter_id, u_reporter.name as reporter_name,
               u_reporter.avatar_url as "reporter_avatar_url?",
               i.custom_values, i.parent_issue_id, i.sprint_id, i.story_points, i.position, i.due_date,
               i.created_at, i.updated_at
        FROM issues i
        JOIN projects p ON i.project_id = p.id
        JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
        JOIN issue_statuses s ON i.status_id = s.id
        LEFT JOIN users u_assignee ON i.assignee_id = u_assignee.id
        JOIN users u_reporter ON i.reporter_id = u_reporter.id
        WHERE i.id = $1 AND wm.user_id = $2 AND i.archived_at IS NULL
        "#,
        issue_id,
        auth_user.id
    )
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Issue not found or access denied".into()))?;

    let labels = fetch_issue_labels(r.id, &state.pool).await?;
    type IssueMetaRow = (
        Option<Uuid>,
        Option<Uuid>,
        Option<String>,
        String,
        Option<chrono::DateTime<chrono::Utc>>,
        String,
    );
    let (release_id, component_id, resolution, security_level, start_date, viewer_role): IssueMetaRow =
        sqlx::query_as(
        r#"
        SELECT i.release_id, i.component_id, i.resolution, i.security_level, i.start_date, wm.role
        FROM issues i
        JOIN projects p ON p.id = i.project_id
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
        WHERE i.id = $1
        "#,
    )
    .bind(r.id)
    .bind(auth_user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if (security_level == "admins" && !matches!(viewer_role.as_str(), "Owner" | "Admin"))
        || (security_level == "members" && viewer_role == "Viewer")
    {
        return Err(AppError::NotFound(
            "Issue not found or access denied".into(),
        ));
    }

    let (subtask_count, subtask_done_count): (i64, i64) = sqlx::query_as(
        r#"
        SELECT COUNT(*)::bigint,
               COUNT(*) FILTER (
                   WHERE workflow_category_bucket(c.project_id, st.category) = 'Done'
               )::bigint
        FROM issues c
        JOIN issue_statuses st ON st.id = c.status_id
        WHERE c.parent_issue_id = $1 AND c.archived_at IS NULL
        "#,
    )
    .bind(r.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(IssueResponse {
        id: r.id,
        project_id: r.project_id,
        project_key: r.project_key.clone(),
        issue_number: r.issue_number,
        identifier: format!("{}-{}", r.project_key, r.issue_number),
        title: r.title,
        description: r.description,
        r#type: r.r#type,
        priority: r.priority,
        status_id: r.status_id,
        status_name: r.status_name,
        status_category: r.status_category,
        assignee_id: r.assignee_id,
        assignee_name: r.assignee_name,
        assignee_avatar_url: r.assignee_avatar_url,
        reporter_id: r.reporter_id,
        reporter_name: r.reporter_name,
        reporter_avatar_url: r.reporter_avatar_url,
        parent_issue_id: r.parent_issue_id,
        sprint_id: r.sprint_id,
        release_id,
        component_id,
        resolution,
        security_level,
        story_points: r.story_points,
        position: r.position,
        custom_values: r.custom_values,
        start_date,
        due_date: r.due_date,
        created_at: r.created_at,
        updated_at: r.updated_at,
        labels,
        subtask_count,
        subtask_done_count,
    }))
}

#[utoipa::path(patch,path="/api/v1/issues/{issue_id}",params(("issue_id"=Uuid,Path,description="issue id")),request_body=UpdateIssueRequest,responses((status=200,body=IssueResponse)))]
pub async fn update_issue(
    auth_user: AuthenticatedUser,
    Path(issue_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<UpdateIssueRequest>,
) -> Result<Json<IssueResponse>, AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    // Check workspace membership
    let (workspace_id, role): (Uuid, String) = sqlx::query_as(
        r#"
        SELECT p.workspace_id, wm.role
        FROM issues i
        JOIN projects p ON i.project_id = p.id
        JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
        WHERE i.id = $1 AND wm.user_id = $2 AND i.archived_at IS NULL
        "#,
    )
    .bind(issue_id)
    .bind(auth_user.id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Issue not found or access denied".into()))?;

    crate::domain::workspaces::configuration::permit(
        &state.pool,
        workspace_id,
        &role,
        "edit_issues",
    )
    .await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden("Viewers cannot edit issues".into()));
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;

    #[derive(sqlx::FromRow)]
    struct IssueBeforeUpdate {
        workspace_id: Uuid,
        project_id: Uuid,
        kind: String,
        priority: String,
        custom_values: serde_json::Value,
        title: String,
        description: Option<String>,
    }

    let IssueBeforeUpdate {
        workspace_id: ws,
        project_id,
        kind: old_kind,
        priority: old_priority,
        custom_values: old_values,
        title: old_title,
        description: old_description,
    } = sqlx::query_as(
        "SELECT p.workspace_id, p.id AS project_id, i.type AS kind, i.priority, i.custom_values, i.title,
                CASE WHEN $2 THEN i.description END AS description
         FROM issues i JOIN projects p ON p.id = i.project_id WHERE i.id = $1 FOR UPDATE OF i",
    )
    .bind(issue_id)
    .bind(payload.description.is_some())
    .fetch_one(&mut *tx)
    .await?;
    let cfg = crate::domain::workspaces::configuration::effective(&mut tx, ws, project_id).await?;
    if payload
        .r#type
        .as_ref()
        .is_some_and(|k| k != &old_kind && !cfg.types.contains(k))
        || payload
            .priority
            .as_ref()
            .is_some_and(|v| v != &old_priority && !cfg.priorities.contains(v))
    {
        return Err(AppError::BadRequest("Unknown type or priority".into()));
    }
    let values = payload.custom_values.as_ref().unwrap_or(&old_values);
    crate::domain::workspaces::configuration::validate_values(
        &cfg,
        payload.r#type.as_deref().unwrap_or(&old_kind),
        values,
        &old_values,
    )?;
    sqlx::query!(
        r#"
        UPDATE issues
        SET custom_values=$13, title = COALESCE($1, title),
            description = COALESCE($2, description),
            type = COALESCE($3, type),
            priority = COALESCE($4, priority),
            status_id = COALESCE($5, status_id),
            assignee_id = CASE WHEN $6::boolean THEN $7 ELSE assignee_id END,
            sprint_id = CASE WHEN $8::boolean THEN $9 ELSE sprint_id END,
            position = COALESCE($10, position),
            due_date = CASE WHEN $14::boolean THEN $11 ELSE due_date END,
            story_points = CASE WHEN $15::boolean THEN $16 ELSE story_points END,
            updated_at = NOW()
        WHERE id = $12
        "#,
        payload.title,
        payload.description,
        payload.r#type,
        payload.priority,
        payload.status_id,
        payload.assignee_id.is_some(),
        payload.assignee_id.flatten(),
        payload.sprint_id.is_some(),
        payload.sprint_id.flatten(),
        payload.position,
        payload.due_date.flatten(),
        issue_id,
        values,
        payload.due_date.is_some(),
        payload.story_points.is_some(),
        payload.story_points.flatten()
    )
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    if payload.release_id.is_some()
        || payload.component_id.is_some()
        || payload.resolution.is_some()
        || payload.start_date.is_some()
        || payload.security_level.is_some()
    {
        if let Some(ref level) = payload.security_level {
            if !matches!(level.as_str(), "workspace" | "members" | "admins") {
                return Err(AppError::ValidationError(
                    "Security level must be workspace, members, or admins".into(),
                ));
            }
        }
        sqlx::query(
            r#"
            UPDATE issues
            SET release_id = CASE WHEN $2 THEN $3 ELSE release_id END,
                component_id = CASE WHEN $4 THEN $5 ELSE component_id END,
                resolution = CASE WHEN $6 THEN $7 ELSE resolution END,
                start_date = CASE WHEN $8 THEN $9 ELSE start_date END,
                security_level = COALESCE($10, security_level),
                updated_at = NOW()
            WHERE id = $1
            "#,
        )
        .bind(issue_id)
        .bind(payload.release_id.is_some())
        .bind(payload.release_id.flatten())
        .bind(payload.component_id.is_some())
        .bind(payload.component_id.flatten())
        .bind(payload.resolution.is_some())
        .bind(payload.resolution.flatten())
        .bind(payload.start_date.is_some())
        .bind(payload.start_date.flatten())
        .bind(payload.security_level.as_deref())
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;
    }

    // Record audit log
    let audit_meta = serde_json::json!({
        "updated_by": auth_user.name,
        "payload": {
            "title": payload.title,
            "status_id": payload.status_id,
            "priority": payload.priority
        }
    });

    sqlx::query!(
        r#"
        INSERT INTO activity_logs (workspace_id, actor_id, entity_type, entity_id, action, metadata)
        VALUES ($1, $2, 'issue', $3, 'updated', $4)
        "#,
        workspace_id,
        auth_user.id,
        issue_id,
        audit_meta
    )
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    // Handle labels update if provided (inside transaction)
    if let Some(label_ids) = payload.labels {
        crate::domain::labels::handlers::replace_issue_labels(
            &mut tx,
            issue_id,
            workspace_id,
            &label_ids,
            true,
        )
        .await?;
    }

    if let Some(description) = payload.description.as_deref() {
        notify_new_mentions(
            &mut tx,
            auth_user.id,
            project_id,
            MentionTarget::Issue {
                id: issue_id,
                title: payload.title.as_deref().unwrap_or(&old_title),
            },
            old_description.as_deref().unwrap_or_default(),
            description,
        )
        .await?;
    }
    tx.commit().await.map_err(AppError::DatabaseError)?;

    get_issue(auth_user, Path(issue_id), State(state)).await
}

#[utoipa::path(post,path="/api/v1/issues/{issue_id}/reorder",params(("issue_id"=Uuid,Path,description="issue id")),request_body=ReorderIssueRequest,responses((status=200)))]
pub async fn reorder_issue(
    auth_user: AuthenticatedUser,
    Path(issue_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<ReorderIssueRequest>,
) -> Result<StatusCode, AppError> {
    let (workspace_id, role): (Uuid, String) = sqlx::query_as(
        r#"
        SELECT p.workspace_id, wm.role
        FROM issues i
        JOIN projects p ON i.project_id = p.id
        JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
        WHERE i.id = $1 AND wm.user_id = $2 AND i.archived_at IS NULL
        "#,
    )
    .bind(issue_id)
    .bind(auth_user.id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Issue not found".into()))?;

    crate::domain::workspaces::configuration::permit(
        &state.pool,
        workspace_id,
        &role,
        "edit_issues",
    )
    .await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden("Viewers cannot move issues".into()));
    }

    sqlx::query!(
        r#"
        UPDATE issues
        SET status_id = $1,
            position = $2,
            updated_at = NOW()
        WHERE id = $3
        "#,
        payload.status_id,
        payload.position,
        issue_id
    )
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(StatusCode::OK)
}

#[utoipa::path(delete,path="/api/v1/issues/{issue_id}",params(("issue_id"=Uuid,Path,description="issue id")),responses((status=204)))]
pub async fn delete_issue(
    auth_user: AuthenticatedUser,
    Path(issue_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let existing = sqlx::query!(
        r#"
        SELECT p.workspace_id, wm.role
        FROM issues i
        JOIN projects p ON i.project_id = p.id
        JOIN workspace_members wm ON p.workspace_id = wm.workspace_id
        WHERE i.id = $1 AND wm.user_id = $2
        "#,
        issue_id,
        auth_user.id
    )
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Issue not found".into()))?;

    crate::domain::workspaces::configuration::permit(
        &state.pool,
        existing.workspace_id,
        &existing.role,
        "edit_issues",
    )
    .await?;
    if existing.role == "Viewer" {
        return Err(AppError::Forbidden("Viewers cannot delete issues".into()));
    }

    sqlx::query!(
        "UPDATE issues SET archived_at = NOW() WHERE id = $1",
        issue_id
    )
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(StatusCode::NO_CONTENT)
}

#[derive(serde::Serialize, sqlx::FromRow, utoipa::ToSchema)]
pub struct IssueCounts {
    total: i64,
    assigned: i64,
    in_progress: i64,
    completed: i64,
    workload: serde_json::Value,
}

#[utoipa::path(get,path="/api/v1/projects/{project_id}/issue-counts",params(("project_id"=Uuid,Path,description="project id"),("sprint_id"=Option<Uuid>,Query,description="Limit workload breakdown to this sprint")),responses((status=200,body=IssueCounts)))]
pub async fn issue_counts(
    Query(filters): Query<IssueFilterQuery>,
    auth_user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<IssueCounts>, AppError> {
    let counts = sqlx::query_as::<_, IssueCounts>(
        "SELECT count(i.id) AS total,
                count(*) FILTER (WHERE i.assignee_id = $2) AS assigned,
                count(*) FILTER (WHERE workflow_category_bucket(p.id, s.category) = 'InProgress') AS in_progress,
                count(*) FILTER (WHERE workflow_category_bucket(p.id, s.category) = 'Done') AS completed,
                (SELECT coalesce(jsonb_agg(bucket ORDER BY bucket.count DESC, bucket.name, bucket.id), '[]'::jsonb)
                 FROM (
                     SELECT work.assignee_id AS id, coalesce(u.name, 'Unassigned') AS name, count(*) AS count, coalesce(sum(work.story_points), 0) AS points,
                            count(*) FILTER (WHERE work.story_points IS NULL) AS unestimated
                     FROM issues work
                     JOIN issue_statuses stage ON stage.id = work.status_id
                     LEFT JOIN users u ON u.id = work.assignee_id
                     WHERE work.project_id = p.id AND work.archived_at IS NULL AND workflow_category_bucket(p.id, stage.category) <> 'Done'
                       AND ($3::uuid IS NULL OR work.sprint_id = $3)
                     GROUP BY work.assignee_id, u.name
                 ) bucket) AS workload
         FROM projects p JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = $2
         LEFT JOIN issues i ON i.project_id = p.id AND i.archived_at IS NULL
         LEFT JOIN issue_statuses s ON s.id = i.status_id
         WHERE p.id = $1 GROUP BY p.id"
    ).bind(project_id).bind(auth_user.id).bind(filters.sprint_id).fetch_optional(&state.pool).await?
     .ok_or_else(|| AppError::NotFound("Project not found".into()))?;
    Ok(Json(counts))
}
