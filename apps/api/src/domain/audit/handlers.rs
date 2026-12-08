use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    common::{
        auth::{verify_workspace_membership, AuthenticatedUser},
        error::AppError,
        state::AppState,
    },
    domain::audit::dto::ActivityLogResponse,
};

#[derive(Deserialize)]
pub struct ActivityQuery {
    issue_id: Option<Uuid>,
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace_id}/activity",params(("workspace_id"=Uuid,Path,description="workspace id"),("issue_id"=Option<Uuid>,Query,description="Filter by issue")),responses((status=200,body=[ActivityLogResponse])))]
pub async fn list_workspace_activity(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    Query(query): Query<ActivityQuery>,
    State(state): State<AppState>,
) -> Result<Json<Vec<ActivityLogResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let rows = sqlx::query!(
        r#"
        SELECT a.id, a.workspace_id, a.actor_id, u.name as "actor_name?",
               u.avatar_url as "actor_avatar_url?",
               a.entity_type, a.entity_id, a.action, a.metadata, a.created_at
        FROM activity_logs a
        LEFT JOIN users u ON a.actor_id = u.id
        WHERE a.workspace_id = $1
          AND ($2::uuid IS NULL OR (a.entity_type = 'issue' AND a.entity_id = $2))
        ORDER BY a.created_at DESC
        LIMIT 50
        "#,
        workspace_id,
        query.issue_id
    )
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let logs = rows
        .into_iter()
        .map(|r| ActivityLogResponse {
            id: r.id,
            workspace_id: r.workspace_id,
            actor_id: r.actor_id,
            actor_name: r.actor_name,
            actor_avatar_url: r.actor_avatar_url,
            entity_type: r.entity_type,
            entity_id: r.entity_id,
            action: r.action,
            metadata: r.metadata,
            created_at: r.created_at,
        })
        .collect();

    Ok(Json(logs))
}

#[derive(Deserialize)]
pub struct ExportActivityQuery {
    format: Option<String>,
    action: Option<String>,
}

#[derive(sqlx::FromRow, serde::Serialize)]
struct ExportActivityRow {
    id: Uuid,
    created_at: chrono::DateTime<chrono::Utc>,
    actor_name: Option<String>,
    entity_type: String,
    entity_id: Uuid,
    action: String,
    metadata: serde_json::Value,
}

fn csv_cell(raw: &str) -> String {
    let safe = match raw.chars().next() {
        Some('=' | '+' | '-' | '@' | '\t' | '\r') => format!("'{raw}"),
        _ => raw.to_string(),
    };
    let escaped = safe.replace('"', "\"\"");
    format!("\"{escaped}\"")
}

pub async fn export_workspace_activity(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    Query(query): Query<ExportActivityQuery>,
    State(state): State<AppState>,
) -> Result<axum::response::Response, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can export audit logs".into(),
        ));
    }

    let action_filter = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let rows = sqlx::query_as::<_, ExportActivityRow>(
        "SELECT a.id, a.created_at, u.name AS actor_name, a.entity_type, a.entity_id, a.action, a.metadata
         FROM activity_logs a
         LEFT JOIN users u ON a.actor_id = u.id
         WHERE a.workspace_id = $1
           AND ($2::text IS NULL OR a.action ILIKE '%' || $2 || '%')
         ORDER BY a.created_at DESC
         LIMIT 2000",
    )
    .bind(workspace_id)
    .bind(action_filter)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let fmt = query
        .format
        .as_deref()
        .unwrap_or("csv")
        .trim()
        .to_ascii_lowercase();

    use axum::http::{header, StatusCode};
    use axum::response::IntoResponse;

    if fmt == "json" {
        let body = serde_json::to_string_pretty(&rows)
            .map_err(|_| AppError::Internal("Failed to serialize audit log".into()))?;
        return Ok((
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "application/json; charset=utf-8"),
                (
                    header::CONTENT_DISPOSITION,
                    "attachment; filename=\"kanbrix-audit-log.json\"",
                ),
            ],
            body,
        )
            .into_response());
    }

    let mut csv =
        String::from("id,created_at,actor_name,entity_type,entity_id,action,metadata\r\n");
    for row in rows {
        let meta = serde_json::to_string(&row.metadata).unwrap_or_default();
        csv.push_str(&format!(
            "{},{},{},{},{},{},{}\r\n",
            csv_cell(&row.id.to_string()),
            csv_cell(&row.created_at.to_rfc3339()),
            csv_cell(row.actor_name.as_deref().unwrap_or("System")),
            csv_cell(&row.entity_type),
            csv_cell(&row.entity_id.to_string()),
            csv_cell(&row.action),
            csv_cell(&meta),
        ));
    }

    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"kanbrix-audit-log.csv\"",
            ),
        ],
        csv,
    )
        .into_response())
}
