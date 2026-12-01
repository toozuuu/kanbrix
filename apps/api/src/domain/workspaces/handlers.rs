use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use uuid::Uuid;
use validator::Validate;

use crate::{
    common::{
        auth::{
            generate_session_token, hash_token, verify_workspace_membership, AuthenticatedUser,
            WorkspaceRole,
        },
        error::AppError,
        state::AppState,
    },
    domain::workspaces::dto::{
        CreateWorkspaceRequest, InviteMemberRequest, InviteMemberResponse,
        TransferWorkspaceOwnershipRequest, UpdateWorkspaceMemberRoleRequest, UpdateWorkspaceRequest,
        WorkspaceMemberResponse,
        WorkspaceResponse,
    },
};

#[utoipa::path(get,path="/api/v1/workspaces",responses((status=200,body=[WorkspaceResponse])))]
pub async fn list_workspaces(
    auth_user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkspaceResponse>>, AppError> {
    let rows = sqlx::query!(
        r#"
        SELECT w.id, w.name, w.slug, w.owner_id, w.avatar_url, wm.role, w.created_at, w.updated_at
        FROM workspaces w
        JOIN workspace_members wm ON w.id = wm.workspace_id
        WHERE wm.user_id = $1
        ORDER BY w.name ASC
        "#,
        auth_user.id
    )
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let response = rows
        .into_iter()
        .map(|r| WorkspaceResponse {
            id: r.id,
            name: r.name,
            slug: r.slug,
            owner_id: r.owner_id,
            avatar_url: r.avatar_url,
            role: r.role,
            created_at: r.created_at,
            updated_at: r.updated_at,
        })
        .collect();

    Ok(Json(response))
}

#[utoipa::path(post,path="/api/v1/workspaces",request_body=CreateWorkspaceRequest,responses((status=201,body=WorkspaceResponse)))]
pub async fn create_workspace(
    auth_user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(payload): Json<CreateWorkspaceRequest>,
) -> Result<(StatusCode, Json<WorkspaceResponse>), AppError> {
    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    let existing = sqlx::query!("SELECT id FROM workspaces WHERE slug = $1", payload.slug)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    if existing.is_some() {
        return Err(AppError::Conflict("Workspace slug is already taken".into()));
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;

    let ws = sqlx::query!(
        r#"
        INSERT INTO workspaces (name, slug, owner_id)
        VALUES ($1, $2, $3)
        RETURNING id, name, slug, owner_id, avatar_url, created_at, updated_at
        "#,
        payload.name,
        payload.slug,
        auth_user.id
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    sqlx::query!(
        r#"
        INSERT INTO workspace_members (workspace_id, user_id, role)
        VALUES ($1, $2, 'Owner')
        "#,
        ws.id,
        auth_user.id
    )
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await.map_err(AppError::DatabaseError)?;

    Ok((
        StatusCode::CREATED,
        Json(WorkspaceResponse {
            id: ws.id,
            name: ws.name,
            slug: ws.slug,
            owner_id: ws.owner_id,
            avatar_url: ws.avatar_url,
            role: "Owner".to_string(),
            created_at: ws.created_at,
            updated_at: ws.updated_at,
        }),
    ))
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace_id}",params(("workspace_id"=Uuid,Path,description="workspace id")),responses((status=200,body=WorkspaceResponse)))]
pub async fn get_workspace(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<WorkspaceResponse>, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let ws = sqlx::query!(
        r#"
        SELECT id, name, slug, owner_id, avatar_url, created_at, updated_at
        FROM workspaces
        WHERE id = $1
        "#,
        workspace_id
    )
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(WorkspaceResponse {
        id: ws.id,
        name: ws.name,
        slug: ws.slug,
        owner_id: ws.owner_id,
        avatar_url: ws.avatar_url,
        role: role.to_str().to_string(),
        created_at: ws.created_at,
        updated_at: ws.updated_at,
    }))
}

#[utoipa::path(patch,path="/api/v1/workspaces/{workspace_id}",params(("workspace_id"=Uuid,Path,description="workspace id")),request_body=UpdateWorkspaceRequest,responses((status=200,body=WorkspaceResponse)))]
pub async fn update_workspace(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<UpdateWorkspaceRequest>,
) -> Result<Json<WorkspaceResponse>, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    crate::domain::workspaces::configuration::permit(
        &state.pool,
        workspace_id,
        role.to_str(),
        "manage_settings",
    )
    .await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can edit workspace details".into(),
        ));
    }

    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;

    fn normalize_slug(value: &str) -> String {
        value
            .trim()
            .to_ascii_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
            .split('-')
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("-")
    }

    // Prefer explicit slug; otherwise derive from the new name.
    let slug = payload
        .slug
        .as_deref()
        .map(normalize_slug)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            payload
                .name
                .as_deref()
                .map(normalize_slug)
                .filter(|value| !value.is_empty())
        });
    if let Some(ref slug) = slug {
        if slug.len() < 2 || slug.len() > 50 {
            return Err(AppError::ValidationError(
                "Slug must be between 2 and 50 characters".into(),
            ));
        }
        let taken = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM workspaces WHERE slug = $1 AND id <> $2)",
        )
        .bind(slug)
        .bind(workspace_id)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        if taken {
            return Err(AppError::Conflict("Workspace slug is already taken".into()));
        }
    }

    let ws = sqlx::query!(
        r#"
        UPDATE workspaces
        SET name = COALESCE($1, name),
            slug = COALESCE($2, slug),
            updated_at = NOW()
        WHERE id = $3
        RETURNING id, name, slug, owner_id, avatar_url, created_at, updated_at
        "#,
        payload.name,
        slug,
        workspace_id
    )
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(WorkspaceResponse {
        id: ws.id,
        name: ws.name,
        slug: ws.slug,
        owner_id: ws.owner_id,
        avatar_url: ws.avatar_url,
        role: role.to_str().to_string(),
        created_at: ws.created_at,
        updated_at: ws.updated_at,
    }))
}

pub async fn delete_workspace(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<axum::http::StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can delete workspaces".into(),
        ));
    }

    sqlx::query("DELETE FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    Ok(axum::http::StatusCode::NO_CONTENT)
}

#[utoipa::path(get,path="/api/v1/workspaces/{workspace_id}/members",params(("workspace_id"=Uuid,Path,description="workspace id")),responses((status=200,body=[WorkspaceMemberResponse])))]
pub async fn list_members(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<Vec<WorkspaceMemberResponse>>, AppError> {
    verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;

    let rows = sqlx::query!(
        r#"
        SELECT wm.user_id, u.name, u.email, u.avatar_url, wm.role, wm.joined_at
        FROM workspace_members wm
        JOIN users u ON wm.user_id = u.id
        WHERE wm.workspace_id = $1
        ORDER BY wm.joined_at ASC
        "#,
        workspace_id
    )
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let members = rows
        .into_iter()
        .map(|r| WorkspaceMemberResponse {
            user_id: r.user_id,
            name: r.name,
            email: r.email,
            avatar_url: r.avatar_url,
            role: r.role,
            joined_at: r.joined_at,
        })
        .collect();

    Ok(Json(members))
}

#[utoipa::path(
    patch,
    path = "/api/v1/workspaces/{workspace_id}/members/{user_id}",
    params(
        ("workspace_id" = Uuid, Path, description = "Workspace ID"),
        ("user_id" = Uuid, Path, description = "Member user ID")
    ),
    request_body = UpdateWorkspaceMemberRoleRequest,
    responses((status = 204), (status = 400), (status = 403), (status = 404))
)]
pub async fn update_member_role(
    auth_user: AuthenticatedUser,
    Path((workspace_id, user_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
    Json(payload): Json<UpdateWorkspaceMemberRoleRequest>,
) -> Result<StatusCode, AppError> {
    let actor_role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    let owner_id: Uuid = sqlx::query_scalar("SELECT owner_id FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;
    if actor_role != WorkspaceRole::Owner || owner_id != auth_user.id {
        return Err(AppError::Forbidden(
            "Only the workspace owner can change member roles".into(),
        ));
    }
    if user_id == owner_id {
        return Err(AppError::Forbidden(
            "The workspace owner's role cannot be changed".into(),
        ));
    }
    if !matches!(payload.role.as_str(), "Admin" | "Member" | "Viewer") {
        return Err(AppError::BadRequest(
            "Choose Admin, Member, or Viewer".into(),
        ));
    }

    let updated = sqlx::query(
        "UPDATE workspace_members AS m SET role = $3
         FROM workspaces AS w
         WHERE w.id = $1 AND w.owner_id = $4
           AND m.workspace_id = w.id AND m.user_id = $2 AND m.role <> 'Owner'",
    )
    .bind(workspace_id)
    .bind(user_id)
    .bind(payload.role)
    .bind(auth_user.id)
    .execute(&state.pool)
    .await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "Member not found in this workspace".into(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post,
    path = "/api/v1/workspaces/{workspace_id}/transfer-ownership",
    params(("workspace_id" = Uuid, Path, description = "Workspace ID")),
    request_body = TransferWorkspaceOwnershipRequest,
    responses((status = 204), (status = 400), (status = 403), (status = 404))
)]
pub async fn transfer_ownership(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<TransferWorkspaceOwnershipRequest>,
) -> Result<StatusCode, AppError> {
    let actor_role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    let owner_id: Uuid = sqlx::query_scalar("SELECT owner_id FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
        .ok_or_else(|| AppError::NotFound("Workspace not found".into()))?;

    if actor_role != WorkspaceRole::Owner || owner_id != auth_user.id {
        return Err(AppError::Forbidden(
            "Only the workspace owner can transfer ownership".into(),
        ));
    }
    if payload.user_id == owner_id {
        return Err(AppError::BadRequest(
            "You already own this workspace".into(),
        ));
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;

    let target_role: Option<String> = sqlx::query_scalar(
        "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(workspace_id)
    .bind(payload.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some(target_role) = target_role else {
        return Err(AppError::NotFound(
            "Member not found in this workspace".into(),
        ));
    };
    if target_role == "Owner" {
        return Err(AppError::BadRequest(
            "That member already owns this workspace".into(),
        ));
    }

    let ownership = sqlx::query(
        "UPDATE workspaces SET owner_id = $2, updated_at = NOW()
         WHERE id = $1 AND owner_id = $3",
    )
    .bind(workspace_id)
    .bind(payload.user_id)
    .bind(auth_user.id)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;
    if ownership.rows_affected() == 0 {
        return Err(AppError::Forbidden(
            "Only the workspace owner can transfer ownership".into(),
        ));
    }

    sqlx::query(
        "UPDATE workspace_members SET role = 'Owner'
         WHERE workspace_id = $1 AND user_id = $2",
    )
    .bind(workspace_id)
    .bind(payload.user_id)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    sqlx::query(
        "UPDATE workspace_members SET role = 'Admin'
         WHERE workspace_id = $1 AND user_id = $2",
    )
    .bind(workspace_id)
    .bind(auth_user.id)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await.map_err(AppError::DatabaseError)?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    delete,
    path = "/api/v1/workspaces/{workspace_id}/members/{user_id}",
    params(
        ("workspace_id" = Uuid, Path, description = "workspace id"),
        ("user_id" = Uuid, Path, description = "member user id")
    ),
    responses((status = 204))
)]
pub async fn remove_member(
    auth_user: AuthenticatedUser,
    Path((workspace_id, user_id)): Path<(Uuid, Uuid)>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let actor_role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    crate::domain::workspaces::configuration::permit(
        &state.pool,
        workspace_id,
        actor_role.to_str(),
        "manage_members",
    )
    .await?;
    if actor_role != WorkspaceRole::Owner {
        return Err(AppError::Forbidden(
            "Only the workspace owner can remove team members".into(),
        ));
    }
    if user_id == auth_user.id {
        return Err(AppError::BadRequest(
            "You cannot remove yourself from the workspace".into(),
        ));
    }

    let owner_id: Uuid = sqlx::query_scalar("SELECT owner_id FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if user_id == owner_id {
        return Err(AppError::Forbidden(
            "The workspace owner cannot be removed".into(),
        ));
    }

    let target_role: Option<String> = sqlx::query_scalar(
        "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some(target_role) = target_role else {
        return Err(AppError::NotFound(
            "Member not found in this workspace".into(),
        ));
    };
    if target_role == "Owner" {
        return Err(AppError::Forbidden(
            "The workspace owner cannot be removed".into(),
        ));
    }

    let deleted = sqlx::query(
        "DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND role <> 'Owner'",
    )
    .bind(workspace_id)
    .bind(user_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if deleted.rows_affected() == 0 {
        return Err(AppError::NotFound(
            "Member not found in this workspace".into(),
        ));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post,path="/api/v1/workspaces/{workspace_id}/invitations",params(("workspace_id"=Uuid,Path,description="workspace id")),request_body=InviteMemberRequest,responses((status=201,body=InviteMemberResponse)))]
pub async fn invite_member(
    auth_user: AuthenticatedUser,
    Path(workspace_id): Path<Uuid>,
    State(state): State<AppState>,
    Json(payload): Json<InviteMemberRequest>,
) -> Result<(StatusCode, Json<InviteMemberResponse>), AppError> {
    let role = verify_workspace_membership(&state.pool, workspace_id, auth_user.id).await?;
    crate::domain::workspaces::configuration::permit(
        &state.pool,
        workspace_id,
        role.to_str(),
        "manage_members",
    )
    .await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Only workspace owners and admins can invite members".into(),
        ));
    }

    payload
        .validate()
        .map_err(|e| AppError::ValidationError(e.to_string()))?;
    if !matches!(payload.role.as_str(), "Admin" | "Member" | "Viewer") {
        return Err(AppError::BadRequest("Invalid invitation role".into()));
    }

    let email = payload.email.to_ascii_lowercase();
    let already_member: bool = sqlx::query_scalar(
        "SELECT EXISTS(
            SELECT 1 FROM workspace_members wm
            JOIN users u ON u.id = wm.user_id
            WHERE wm.workspace_id = $1 AND lower(u.email) = $2
        )",
    )
    .bind(workspace_id)
    .bind(&email)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if already_member {
        return Err(AppError::Conflict(
            "That user is already a member of this workspace".into(),
        ));
    }

    let ws_name: String = sqlx::query_scalar("SELECT name FROM workspaces WHERE id = $1")
        .bind(workspace_id)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    let (token, token_hash) = generate_session_token();
    let mut tx = state.pool.begin().await?;
    let (invitation_id, recipient): (Uuid, Option<Uuid>) = sqlx::query_as(
        "INSERT INTO workspace_invitations (workspace_id, email, role, token_hash, expires_at, claimed_by)
         VALUES ($1, $2, $3, $4, NOW() + INTERVAL '7 days', (
             SELECT (array_agg(id))[1] FROM users WHERE lower(email) = $2 HAVING count(*) = 1
         ))
         ON CONFLICT (workspace_id, email) WHERE (accepted_at IS NULL AND declined_at IS NULL)
         DO UPDATE SET role = EXCLUDED.role, token_hash = EXCLUDED.token_hash,
                       expires_at = EXCLUDED.expires_at,
                       claimed_by = COALESCE(workspace_invitations.claimed_by, (
                           SELECT id FROM users WHERE id = EXCLUDED.claimed_by
                               AND created_at <= workspace_invitations.created_at
                       ))
         RETURNING id, claimed_by",
    )
    .bind(workspace_id)
    .bind(&email)
    .bind(&payload.role)
    .bind(token_hash)
    .fetch_one(&mut *tx)
    .await?;
    if let Some(recipient) = recipient {
        sqlx::query(
            "DELETE FROM notifications WHERE recipient_id = $1 AND type = 'workspace.invitation'
             AND payload->>'invitation_id' = $2::text",
        )
        .bind(recipient)
        .bind(invitation_id)
        .execute(&mut *tx)
        .await?;
        notify_invitee(
            &mut tx,
            recipient,
            invitation_id,
            workspace_id,
            &ws_name,
            &payload.role,
        )
        .await?;
    }
    tx.commit().await?;

    let origin = state.config.client_origin.trim_end_matches('/');
    let link = format!("{origin}/register#invite={token}");
    let steps = if recipient.is_some() {
        "Sign in and open Notifications to accept or decline."
    } else {
        "Open this link and sign in or register with this email. Then open Notifications to accept or decline."
    };
    let email_body = format!(
        "You were invited to join {ws_name} on Kanbrix as a {}.\n\n{steps}\n\n{link}\n\nThis invitation expires in 7 days.",
        payload.role
    );
    let email_sent = super::email::send_workspace_email(
        &state.pool,
        workspace_id,
        &email,
        &format!("Invitation to {ws_name} on Kanbrix"),
        &email_body,
        true,
    )
    .await
    .unwrap_or(false);
    Ok((
        StatusCode::CREATED,
        Json(InviteMemberResponse {
            invitation_link: link,
            email_sent,
            notified_existing_user: recipient.is_some(),
        }),
    ))
}

pub async fn claim_invitation(
    tx: &mut sqlx::PgTransaction<'_>,
    user_id: Uuid,
    email: &str,
    token: &str,
) -> Result<(), AppError> {
    let claim: Option<(Uuid, Uuid, String, String)> = sqlx::query_as(
        "UPDATE workspace_invitations AS i
         SET claimed_by = $1
         FROM workspaces AS w
         WHERE i.workspace_id = w.id AND i.token_hash = $2 AND lower(i.email) = lower($3)
           AND i.accepted_at IS NULL AND i.declined_at IS NULL AND i.expires_at > NOW()
           AND (i.claimed_by IS NULL OR i.claimed_by = $1)
         RETURNING i.id, i.workspace_id, w.name, i.role",
    )
    .bind(user_id)
    .bind(hash_token(token))
    .bind(email)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((invitation_id, workspace_id, workspace_name, role)) = claim else {
        return Err(AppError::BadRequest(
            "This invitation is unavailable or has expired".into(),
        ));
    };

    notify_invitee(
        tx,
        user_id,
        invitation_id,
        workspace_id,
        &workspace_name,
        &role,
    )
    .await
}

async fn notify_invitee(
    tx: &mut sqlx::PgTransaction<'_>,
    user_id: Uuid,
    invitation_id: Uuid,
    workspace_id: Uuid,
    workspace_name: &str,
    role: &str,
) -> Result<(), AppError> {
    let payload = serde_json::json!({
        "invitation_id": invitation_id,
        "workspace_id": workspace_id,
        "workspace_name": workspace_name,
        "role": role,
        "message": format!("You were invited to join {workspace_name} as {role}."),
    });
    sqlx::query(
        "INSERT INTO notifications (recipient_id, type, payload)
         SELECT $1, 'workspace.invitation', $2 WHERE NOT EXISTS (
             SELECT 1 FROM notifications WHERE recipient_id = $1 AND type = 'workspace.invitation'
                 AND payload->>'invitation_id' = $3::text
         )",
    )
    .bind(user_id)
    .bind(payload)
    .bind(invitation_id)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[utoipa::path(
    post,
    path = "/api/v1/invitations/{invitation_id}/accept",
    params(("invitation_id" = Uuid, Path, description = "Invitation id")),
    responses((status = 200, body = WorkspaceResponse))
)]
pub async fn accept_invitation(
    auth_user: AuthenticatedUser,
    Path(invitation_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<Json<WorkspaceResponse>, AppError> {
    let mut tx = state.pool.begin().await?;

    let row: Option<(Uuid, String)> = sqlx::query_as(
        "UPDATE workspace_invitations
         SET accepted_at = NOW()
         WHERE id = $1
           AND claimed_by = $2
           AND accepted_at IS NULL
           AND declined_at IS NULL
           AND expires_at > NOW()
         RETURNING workspace_id, role",
    )
    .bind(invitation_id)
    .bind(auth_user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((workspace_id, role)) = row else {
        return Err(AppError::BadRequest(
            "This invitation is unavailable or has expired".into(),
        ));
    };

    sqlx::query(
        "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role
         WHERE workspace_members.role <> 'Owner'",
    )
    .bind(workspace_id)
    .bind(auth_user.id)
    .bind(&role)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    sqlx::query(
        "UPDATE notifications
         SET read_at = COALESCE(read_at, NOW())
         WHERE recipient_id = $1
           AND type = 'workspace.invitation'
           AND payload->>'invitation_id' = $2::text",
    )
    .bind(auth_user.id)
    .bind(invitation_id)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    let ws = sqlx::query!(
        r#"
        SELECT id, name, slug, owner_id, avatar_url, created_at, updated_at
        FROM workspaces
        WHERE id = $1
        "#,
        workspace_id
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await?;

    Ok(Json(WorkspaceResponse {
        id: ws.id,
        name: ws.name,
        slug: ws.slug,
        owner_id: ws.owner_id,
        avatar_url: ws.avatar_url,
        role,
        created_at: ws.created_at,
        updated_at: ws.updated_at,
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/invitations/{invitation_id}/decline",
    params(("invitation_id" = Uuid, Path, description = "Invitation id")),
    responses((status = 204))
)]
pub async fn decline_invitation(
    auth_user: AuthenticatedUser,
    Path(invitation_id): Path<Uuid>,
    State(state): State<AppState>,
) -> Result<StatusCode, AppError> {
    let mut tx = state.pool.begin().await?;

    let updated = sqlx::query(
        "UPDATE workspace_invitations
         SET declined_at = NOW()
         WHERE id = $1
           AND claimed_by = $2
           AND accepted_at IS NULL
           AND declined_at IS NULL
           AND expires_at > NOW()
         RETURNING id",
    )
    .bind(invitation_id)
    .bind(auth_user.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    if updated.is_none() {
        return Err(AppError::BadRequest(
            "This invitation is unavailable or already resolved".into(),
        ));
    }

    sqlx::query(
        "UPDATE notifications
         SET read_at = COALESCE(read_at, NOW())
         WHERE recipient_id = $1
           AND type = 'workspace.invitation'
           AND payload->>'invitation_id' = $2::text",
    )
    .bind(auth_user.id)
    .bind(invitation_id)
    .execute(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}
