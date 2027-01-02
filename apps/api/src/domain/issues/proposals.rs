use super::evidence::access;
use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub async fn list(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(issue): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, issue, u.id).await?;
    Ok(Json(sqlx::query_scalar("SELECT to_jsonb(p)||jsonb_build_object('stale',i.updated_at<>p.issue_version) FROM assistant_proposals p JOIN issues i ON i.id=p.issue_id WHERE p.issue_id=$1 ORDER BY p.created_at DESC LIMIT 50").bind(issue).fetch_all(&s.pool).await?))
}
#[derive(Deserialize)]
pub struct Draft {
    specialist: String,
    content: String,
    issue_version: chrono::DateTime<chrono::Utc>,
}
fn check(text: &str) -> Result<(), AppError> {
    if text.trim().is_empty() || text.len() > 24000 {
        return Err(AppError::ValidationError(
            "Draft must contain 1 to 24000 bytes".into(),
        ));
    }
    Ok(())
}
pub async fn draft(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(issue): Path<Uuid>,
    Json(d): Json<Draft>,
) -> Result<Json<Uuid>, AppError> {
    access(&s, issue, u.id).await?;
    check(&d.content)?;
    if !matches!(
        d.specialist.as_str(),
        "developer" | "qa" | "support" | "pm" | "docs" | "devops"
    ) {
        return Err(AppError::ValidationError("Unknown assistant".into()));
    }
    let public_comment_count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM comments WHERE issue_id=$1 AND NOT is_internal")
            .bind(issue)
            .fetch_one(&s.pool)
            .await?;
    let warnings = crate::domain::workspaces::ai_bot::validate_citations(
        &d.content,
        public_comment_count.max(0) as usize,
    );
    let id=sqlx::query_scalar("INSERT INTO assistant_proposals(issue_id,author_id,specialist,content,issue_version,citation_warnings) SELECT id,$2,$3,$4,updated_at,$6 FROM issues WHERE id=$1 AND updated_at=$5 RETURNING id")
        .bind(issue).bind(u.id).bind(d.specialist).bind(d.content).bind(d.issue_version).bind(json!(warnings)).fetch_optional(&s.pool).await?
        .ok_or_else(||AppError::Conflict("Ticket changed. Refresh and review the new evidence".into()))?;
    Ok(Json(id))
}
#[derive(Deserialize)]
pub struct Action {
    revision: i32,
    action: String,
    content: Option<String>,
    #[serde(default)]
    apply_mode: Option<String>,
}
#[derive(sqlx::FromRow)]
struct Locked {
    author_id: Uuid,
    reviewer_id: Option<Uuid>,
    specialist: String,
    state: String,
    revision: i32,
    content: String,
    stale: bool,
    project_id: Uuid,
    issue_title: String,
}
pub async fn act(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((issue, id)): Path<(Uuid, Uuid)>,
    Json(a): Json<Action>,
) -> Result<Json<String>, AppError> {
    let (_, role) = access(&s, issue, u.id).await?;
    let admin = matches!(role.as_str(), "Admin" | "Owner");
    let mut tx = s.pool.begin().await?;
    let p=sqlx::query_as::<_,Locked>("SELECT p.author_id,p.reviewer_id,p.specialist,p.state,p.revision,p.content,p.issue_version<>i.updated_at AS stale,i.project_id,i.title AS issue_title FROM assistant_proposals p JOIN issues i ON i.id=p.issue_id WHERE p.id=$1 AND i.id=$2 FOR UPDATE OF p,i")
        .bind(id).bind(issue).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::NotFound("Proposal not found".into()))?;
    if p.revision != a.revision {
        return Err(AppError::Conflict("Proposal revision changed".into()));
    }
    if p.state == "applied" && a.action == "apply" {
        return Ok(Json(p.state));
    }
    if p.stale && !matches!(a.action.as_str(), "cancel" | "reject") {
        return Err(AppError::Conflict(
            "Ticket changed. Create a fresh proposal".into(),
        ));
    }
    let mut text = p.content;
    let mut reviewer = p.reviewer_id;
    let mut comment: Option<Uuid> = None;
    let mut applied_target_type: Option<String> = None;
    let mut applied_target_id: Option<Uuid> = None;
    let mut revision = p.revision;
    let next = match (p.state.as_str(), a.action.as_str()) {
        ("draft" | "approved", "edit") if p.author_id == u.id => {
            text = a.content.unwrap_or_default();
            check(&text)?;
            reviewer = None;
            revision += 1;
            "draft"
        }
        ("draft" | "approved", "cancel") if p.author_id == u.id => "cancelled",
        ("draft", "approve") if admin => {
            reviewer = Some(u.id);
            "approved"
        }
        ("draft" | "approved", "reject") if admin => {
            reviewer = Some(u.id);
            "rejected"
        }
        ("approved", "apply") if admin => {
            for person in [Some(p.author_id), p.reviewer_id, Some(u.id)] {
                let person = person
                    .ok_or_else(|| AppError::Forbidden("Reviewer no longer available".into()))?;
                let current:String=sqlx::query_scalar("SELECT m.role FROM issues i JOIN projects pr ON pr.id=i.project_id
                   JOIN workspace_members m ON m.workspace_id=pr.workspace_id AND m.user_id=$2
                   WHERE i.id=$1 AND i.archived_at IS NULL AND m.role<>'Viewer'
                   AND (i.security_level<>'admins' OR m.role IN ('Admin','Owner'))
                   AND (NOT pr.is_private OR m.role IN ('Admin','Owner') OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=pr.id AND pm.user_id=$2))
                   AND (m.role='Owner' OR NOT coalesce((SELECT (configuration->'restrictions'->m.role) ? 'edit_issues' FROM configuration_revisions WHERE workspace_id=pr.workspace_id ORDER BY revision DESC LIMIT 1),false))
                   FOR SHARE OF m")
                   .bind(issue).bind(person).fetch_optional(&mut *tx).await?.ok_or_else(||AppError::Forbidden("A proposal participant lost access".into()))?;
                if (person == u.id || Some(person) == p.reviewer_id)
                    && !matches!(current.as_str(), "Owner" | "Admin")
                {
                    return Err(AppError::Forbidden("Reviewer's access changed".into()));
                }
            }
            let mode = a.apply_mode.as_deref().unwrap_or("note");
            match (p.specialist.as_str(), mode) {
                ("qa", "qa_cases") => {
                    let mut created_cases = 0usize;
                    let mut last_case_id: Option<Uuid> = None;
                    for raw_line in text.lines() {
                        let cleaned = raw_line
                            .trim()
                            .trim_start_matches(['-', '*', '•'])
                            .trim()
                            .trim_start_matches(|c: char| {
                                c.is_ascii_digit() || c == '.' || c == ')'
                            })
                            .trim();
                        if cleaned.len() < 4 {
                            continue;
                        }
                        let title: String = cleaned.chars().take(240).collect();
                        let cid: Uuid = sqlx::query_scalar(
                            "INSERT INTO requirement_cases(issue_id,suite,title,expected,author_id) \
                             VALUES($1,'AI QA Draft',$2,$3,$4) \
                             ON CONFLICT(issue_id,suite,title) DO UPDATE SET title=EXCLUDED.title \
                             RETURNING id",
                        )
                        .bind(issue)
                        .bind(&title)
                        .bind(cleaned.chars().take(2000).collect::<String>())
                        .bind(u.id)
                        .fetch_one(&mut *tx)
                        .await?;
                        last_case_id = Some(cid);
                        created_cases += 1;
                        if created_cases >= 20 {
                            break;
                        }
                    }
                    if created_cases == 0 {
                        return Err(AppError::ValidationError(
                            "QA proposal has no valid test lines to create cases".into(),
                        ));
                    }
                    applied_target_type = Some("qa_cases".into());
                    applied_target_id = last_case_id;
                }
                ("docs", "doc_draft") => {
                    let doc_title = format!(
                        "Draft: {}",
                        p.issue_title.chars().take(180).collect::<String>()
                    );
                    let doc_id: Uuid = sqlx::query_scalar(
                        "INSERT INTO project_docs(project_id,title,content,created_by,updated_by) \
                         VALUES($1,$2,$3,$4,$4) RETURNING id",
                    )
                    .bind(p.project_id)
                    .bind(&doc_title)
                    .bind(&text)
                    .bind(u.id)
                    .fetch_one(&mut *tx)
                    .await?;
                    applied_target_type = Some("doc_draft".into());
                    applied_target_id = Some(doc_id);
                }
                (_, "note") => {
                    applied_target_type = Some("note".into());
                }
                _ => {
                    return Err(AppError::ValidationError(
                        "Unsupported apply_mode for this specialist".into(),
                    ));
                }
            }
            let safe = text
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('\n', "<br>");
            comment=Some(sqlx::query_scalar("INSERT INTO comments(issue_id,author_id,body,is_internal) VALUES ($1,$2,$3,true) RETURNING id")
                 .bind(issue).bind(u.id).bind(format!("<p>{safe}</p>")).fetch_one(&mut *tx).await?);
            "applied"
        }
        _ => {
            return Err(AppError::Conflict(
                "This action requires an eligible proposal and the correct author or administrator"
                    .into(),
            ))
        }
    };
    sqlx::query(
        "UPDATE assistant_proposals SET state=$2,reviewer_id=$3,revision=$4,content=$5,comment_id=$6,applied_target_type=coalesce($7,applied_target_type),applied_target_id=coalesce($8,applied_target_id),updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(next)
    .bind(reviewer)
    .bind(revision)
    .bind(text)
    .bind(comment)
    .bind(applied_target_type)
    .bind(applied_target_id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(next.to_string()))
}
