use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, QueryBuilder};
use uuid::Uuid;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

#[derive(Debug, Deserialize)]
pub struct JqlQueryParams {
    #[serde(default)]
    pub jql: String,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct JqlIssueHit {
    pub id: Uuid,
    pub identifier: String,
    pub title: String,
    pub r#type: String,
    pub priority: String,
    pub status_name: String,
    pub status_category: String,
    pub story_points: Option<i32>,
    pub due_date: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ParsedJql {
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub status_was: Option<String>,
    pub status_changed: bool,
    pub priority_changed: bool,
    pub min_points: Option<i32>,
    pub text_terms: Vec<String>,
    pub order_by: Option<(String, bool)>, // (field, asc)
}

pub fn parse_jql(input: &str) -> ParsedJql {
    let mut parsed = ParsedJql::default();
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return parsed;
    }

    let (filter_part, order_part) = if let Some(idx) = trimmed.to_ascii_uppercase().find("ORDER BY")
    {
        (&trimmed[..idx], Some(trimmed[idx + 8..].trim()))
    } else {
        (trimmed, None)
    };

    if let Some(order_str) = order_part {
        let mut parts = order_str.split_whitespace();
        if let Some(field) = parts.next() {
            let normalized = match field.to_ascii_lowercase().as_str() {
                "created" | "created_at" => Some("created_at"),
                "updated" | "updated_at" => Some("updated_at"),
                "due" | "due_date" => Some("due_date"),
                "points" | "story_points" => Some("story_points"),
                "priority" => Some("priority"),
                _ => None,
            };
            if let Some(f) = normalized {
                let asc = parts
                    .next()
                    .map(|dir| !dir.eq_ignore_ascii_case("DESC"))
                    .unwrap_or(true);
                parsed.order_by = Some((f.to_string(), asc));
            }
        }
    }

    let upper = filter_part.to_ascii_uppercase();
    if upper.contains("STATUS CHANGED") {
        parsed.status_changed = true;
    }
    if upper.contains("PRIORITY CHANGED") {
        parsed.priority_changed = true;
    }

    // Parse `status WAS "In Progress"` or `status WAS Todo`
    if let Some(was_idx) = upper.find("STATUS WAS ") {
        let rest = filter_part[was_idx + 11..].trim_start();
        let value = if let Some(stripped) = rest.strip_prefix('"') {
            stripped
                .split('"')
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        } else {
            rest.split_whitespace().next()
        };
        if let Some(v) = value {
            parsed.status_was = Some(v.to_string());
        }
    }

    for token in filter_part.split_whitespace() {
        let lower = token.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "and" | "or" | "status" | "was" | "changed" | "priority"
        ) {
            continue;
        }
        if let Some(val) = lower
            .strip_prefix("priority:")
            .or_else(|| lower.strip_prefix("priority="))
        {
            parsed.priority = Some(val.trim_matches('"').to_string());
        } else if let Some(val) = lower
            .strip_prefix("type:")
            .or_else(|| lower.strip_prefix("type="))
        {
            parsed.issue_type = Some(val.trim_matches('"').to_string());
        } else if let Some(val) = lower.strip_prefix("points:>=") {
            if let Ok(n) = val.parse::<i32>() {
                parsed.min_points = Some(n);
            }
        } else if !token.starts_with('"')
            && !token.ends_with('"')
            && parsed
                .status_was
                .as_deref()
                .is_none_or(|sw| !sw.eq_ignore_ascii_case(token))
        {
            parsed.text_terms.push(token.to_string());
        }
    }

    parsed
}

pub async fn query_project_issues(
    user: AuthenticatedUser,
    Path(project_id): Path<Uuid>,
    Query(params): Query<JqlQueryParams>,
    State(state): State<AppState>,
) -> Result<Json<Vec<JqlIssueHit>>, AppError> {
    let has_access = sqlx::query_scalar::<_, i32>(
        r#"
        SELECT 1
        FROM projects p
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id
        WHERE p.id = $1 AND p.archived_at IS NULL AND wm.user_id = $2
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
    .bind(user.id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .is_some();

    if !has_access {
        return Err(AppError::NotFound(
            "Project not found or access denied".into(),
        ));
    }

    let parsed = parse_jql(&params.jql);
    let limit = params.limit.unwrap_or(100).clamp(1, 250);

    let mut qb: QueryBuilder<Postgres> = QueryBuilder::new(
        r#"
        SELECT i.id,
               (p.project_key || '-' || i.issue_number::text) AS identifier,
               i.title,
               i.type,
               i.priority,
               s.name AS status_name,
               s.category AS status_category,
               i.story_points,
               i.due_date,
               i.created_at,
               i.updated_at
        FROM issues i
        JOIN projects p ON p.id = i.project_id
        JOIN issue_statuses s ON s.id = i.status_id
        WHERE i.project_id = "#,
    );
    qb.push_bind(project_id);
    qb.push(" AND i.archived_at IS NULL");

    if let Some(ref priority) = parsed.priority {
        qb.push(" AND LOWER(i.priority) = LOWER(")
            .push_bind(priority.clone())
            .push(")");
    }
    if let Some(ref issue_type) = parsed.issue_type {
        qb.push(" AND LOWER(i.type) = LOWER(")
            .push_bind(issue_type.clone())
            .push(")");
    }
    if let Some(min_pts) = parsed.min_points {
        qb.push(" AND COALESCE(i.story_points, 0) >= ")
            .push_bind(min_pts);
    }
    if let Some(ref status_was) = parsed.status_was {
        qb.push(
            " AND (LOWER(s.name) = LOWER(",
        )
        .push_bind(status_was.clone())
        .push(
            ") OR EXISTS (SELECT 1 FROM activity_logs al WHERE al.entity_type = 'issue' AND al.entity_id = i.id AND al.metadata::text ILIKE ",
        )
        .push_bind(format!("%{status_was}%"))
        .push("))");
    }
    if parsed.status_changed {
        qb.push(
            " AND EXISTS (SELECT 1 FROM activity_logs al WHERE al.entity_type = 'issue' AND al.entity_id = i.id AND al.metadata::text ILIKE '%status_id%')",
        );
    }
    if parsed.priority_changed {
        qb.push(
            " AND EXISTS (SELECT 1 FROM activity_logs al WHERE al.entity_type = 'issue' AND al.entity_id = i.id AND al.metadata::text ILIKE '%priority%')",
        );
    }
    for term in &parsed.text_terms {
        let pattern = format!("%{term}%");
        qb.push(" AND (i.title ILIKE ")
            .push_bind(pattern.clone())
            .push(" OR COALESCE(i.description, '') ILIKE ")
            .push_bind(pattern)
            .push(")");
    }

    match parsed.order_by.as_ref() {
        Some((field, asc)) => {
            let dir = if *asc { "ASC" } else { "DESC" };
            match field.as_str() {
                "created_at" => qb.push(format!(" ORDER BY i.created_at {dir}")),
                "updated_at" => qb.push(format!(" ORDER BY i.updated_at {dir}")),
                "due_date" => qb.push(format!(" ORDER BY i.due_date {dir} NULLS LAST")),
                "story_points" => qb.push(format!(" ORDER BY i.story_points {dir} NULLS LAST")),
                "priority" => qb.push(format!(
                    " ORDER BY CASE LOWER(i.priority) WHEN 'critical' THEN 4 WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END {dir}"
                )),
                _ => qb.push(" ORDER BY i.updated_at DESC"),
            };
        }
        None => {
            qb.push(" ORDER BY i.position ASC, i.created_at DESC");
        }
    }

    qb.push(" LIMIT ").push_bind(limit);

    let hits = qb
        .build_query_as::<JqlIssueHit>()
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    Ok(Json(hits))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_jql_history_and_order_by() {
        let q = parse_jql(
            r#"priority:high points:>=5 status WAS "In Review" status CHANGED ORDER BY due_date DESC"#,
        );
        assert_eq!(q.priority.as_deref(), Some("high"));
        assert_eq!(q.min_points, Some(5));
        assert_eq!(q.status_was.as_deref(), Some("In Review"));
        assert!(q.status_changed);
        assert_eq!(q.order_by, Some(("due_date".to_string(), false)));
    }
}
