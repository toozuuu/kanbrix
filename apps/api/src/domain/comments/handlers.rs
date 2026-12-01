use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use uuid::Uuid;
use validator::Validate;

use crate::{
    common::{
        auth::{AuthenticatedUser, WorkspaceRole},
        error::AppError,
        state::AppState,
    },
    domain::comments::dto::{CommentResponse, CreateCommentRequest},
    domain::notifications::mentions::{notify_new_mentions, MentionTarget},
};

#[utoipa::path(get,path="/api/v1/issues/{issue_id}/comments",params(("issue_id"=Uuid,Path,description="issue id")),responses((status=200,body=[CommentResponse])))]
pub async fn list_comments(
    auth_user: AuthenticatedUser,
    Path(issue_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<CommentResponse>>, AppError> {
    // Verify membership
    let has_access = sqlx::query!(
        r#"
        SELECT 1 as ok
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
    .is_some();

    if !has_access {
        return Err(AppError::NotFound(
            "Issue not found or access denied".into(),
        ));
    }

    let rows = sqlx::query!(
        r#"
        SELECT c.id, c.issue_id, c.author_id, u.name as author_name, u.avatar_url as author_avatar_url,
               c.body, c.created_at, c.updated_at
        FROM comments c
        JOIN users u ON c.author_id = u.id
        WHERE c.issue_id = $1
        ORDER BY c.created_at ASC
        "#,
        issue_id
    )
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let comments = rows
        .into_iter()
        .map(|r| CommentResponse {
            id: r.id,
            issue_id: r.issue_id,
            author_id: r.author_id,
            author_name: r.author_name,
            author_avatar_url: r.author_avatar_url,
            body: r.body,
            created_at: r.created_at,
            updated_at: r.updated_at,
        })
        .collect();

    Ok(Json(comments))
}

fn authorize_comment_creation(role: &WorkspaceRole) -> Result<(), AppError> {
    if role.can_edit_project() {
        Ok(())
    } else {
        Err(AppError::Forbidden(
            "Edit access required to comment".into(),
        ))
    }
}

#[cfg(test)]
mod permission_tests {
    use super::authorize_comment_creation;
    use crate::common::auth::WorkspaceRole;
    use axum::{http::StatusCode, response::IntoResponse};

    #[test]
    fn comment_creation_requires_edit_role() {
        for role in [
            WorkspaceRole::Owner,
            WorkspaceRole::Admin,
            WorkspaceRole::Member,
        ] {
            assert!(authorize_comment_creation(&role).is_ok());
        }
        let response = authorize_comment_creation(&WorkspaceRole::Viewer)
            .unwrap_err()
            .into_response();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
}

#[utoipa::path(post,path="/api/v1/issues/{issue_id}/comments",params(("issue_id"=Uuid,Path,description="issue id")),request_body=CreateCommentRequest,responses((status=201,body=CommentResponse)))]
pub async fn create_comment(
    auth_user: AuthenticatedUser,
    Path(issue_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<CreateCommentRequest>,
) -> Result<(StatusCode, Json<CommentResponse>), AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    // Verify membership
    let (workspace_id, membership, project_id, issue_title): (Uuid, String, Uuid, String) =
        sqlx::query_as(
            r#"
        SELECT p.workspace_id, wm.role, p.id, i.title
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
    let role = WorkspaceRole::parse(&membership)
        .ok_or_else(|| AppError::Internal("Unknown workspace role in database".into()))?;
    authorize_comment_creation(&role)?;
    crate::domain::workspaces::configuration::permit(
        &state.pool,
        workspace_id,
        &membership,
        "edit_issues",
    )
    .await?;

    let mut tx = state.pool.begin().await?;
    let row = sqlx::query!(
        r#"
        INSERT INTO comments (issue_id, author_id, body)
        VALUES ($1, $2, $3)
        RETURNING id, issue_id, author_id, body, created_at, updated_at
        "#,
        issue_id,
        auth_user.id,
        payload.body
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    notify_new_mentions(
        &mut tx,
        auth_user.id,
        project_id,
        MentionTarget::Comment {
            issue_id,
            id: row.id,
            title: &issue_title,
        },
        "",
        &row.body,
    )
    .await?;
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(CommentResponse {
            id: row.id,
            issue_id: row.issue_id,
            author_id: row.author_id,
            author_name: auth_user.name,
            author_avatar_url: auth_user.avatar_url,
            body: row.body,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }),
    ))
}
