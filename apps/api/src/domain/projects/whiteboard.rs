use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use crate::domain::{
    issues::{dto::CreateIssueRequest, handlers::create_issue_in_transaction},
    workspaces::configuration,
};
use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

async fn access(
    s: &AppState,
    id: Uuid,
    user: Uuid,
    edit: bool,
) -> Result<(Uuid, String, String), AppError> {
    let (ws, key, role): (Uuid, String, String) = sqlx::query_as(
        "SELECT p.workspace_id,p.project_key,m.role FROM projects p JOIN workspace_members m ON m.workspace_id=p.workspace_id \
         WHERE p.id=$1 AND m.user_id=$2 AND (NOT p.is_private OR m.role IN ('Admin','Owner') OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=$2))",
    )
    .bind(id)
    .bind(user)
    .fetch_optional(&s.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Project unavailable".into()))?;
    if edit {
        if role == "Viewer" {
            return Err(AppError::Forbidden("Project editor required".into()));
        }
        configuration::permit(&s.pool, ws, &role, "edit_issues").await?;
    }
    Ok((ws, key, role))
}

pub async fn list(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, id, u.id, false).await?;
    Ok(Json(sqlx::query_scalar("SELECT (to_jsonb(n)-'issue_id')||jsonb_build_object('converted',n.issue_id IS NOT NULL,'issue_id',i.id,'author',a.name)
 FROM project_board_notes n LEFT JOIN users a ON a.id=n.author_id JOIN projects p ON p.id=n.project_id JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=$2
 LEFT JOIN issues i ON i.id=n.issue_id AND i.project_id=n.project_id AND i.archived_at IS NULL AND (i.security_level<>'admins' OR m.role IN ('Owner','Admin')) AND (i.security_level<>'members' OR m.role<>'Viewer')
 WHERE n.project_id=$1 ORDER BY n.y,n.x,n.id").bind(id).bind(u.id).fetch_all(&s.pool).await?))
}

fn default_kind() -> String {
    "sticky".to_string()
}
fn default_width() -> i32 {
    192
}
fn default_height() -> i32 {
    144
}
fn default_meta() -> Value {
    json!({})
}

#[derive(Deserialize)]
pub struct Note {
    id: Uuid,
    body: String,
    x: i32,
    y: i32,
    revision: i32,
    #[serde(default = "default_kind")]
    kind: String,
    #[serde(default = "default_width")]
    width: i32,
    #[serde(default = "default_height")]
    height: i32,
    #[serde(default = "default_meta")]
    meta: Value,
}

pub async fn save(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(n): Json<Note>,
) -> Result<Json<i32>, AppError> {
    access(&s, id, u.id, true).await?;
    let body = n.body.trim();
    if !(2..=2000).contains(&body.chars().count())
        || !(0..=2000).contains(&n.x)
        || !(0..=2000).contains(&n.y)
        || !matches!(n.kind.as_str(), "sticky" | "shape" | "frame" | "connector")
        || !(40..=2000).contains(&n.width)
        || !(40..=2000).contains(&n.height)
        || !n.meta.is_object()
    {
        return Err(AppError::ValidationError(
            "Check note length, kind, dimensions, and coordinates".into(),
        ));
    }
    let saved = if n.revision == 0 {
        sqlx::query_scalar(
            "INSERT INTO project_board_notes(id,project_id,author_id,body,x,y,kind,width,height,meta) \
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT(id) DO UPDATE SET id=$1 \
             WHERE project_board_notes.project_id=$2 AND project_board_notes.author_id=$3 \
               AND project_board_notes.body=$4 AND project_board_notes.x=$5 AND project_board_notes.y=$6 \
             RETURNING revision",
        )
        .bind(n.id)
        .bind(id)
        .bind(u.id)
        .bind(body)
        .bind(n.x)
        .bind(n.y)
        .bind(&n.kind)
        .bind(n.width)
        .bind(n.height)
        .bind(&n.meta)
        .fetch_optional(&s.pool)
        .await?
    } else {
        sqlx::query_scalar(
            "UPDATE project_board_notes \
             SET body=$3,x=$4,y=$5,kind=$7,width=$8,height=$9,meta=$10,revision=revision+1,updated_at=now() \
             WHERE id=$1 AND project_id=$2 AND revision=$6 AND issue_id IS NULL RETURNING revision",
        )
        .bind(n.id)
        .bind(id)
        .bind(body)
        .bind(n.x)
        .bind(n.y)
        .bind(n.revision)
        .bind(&n.kind)
        .bind(n.width)
        .bind(n.height)
        .bind(&n.meta)
        .fetch_optional(&s.pool)
        .await?
    };
    Ok(Json(saved.ok_or_else(|| {
        AppError::Conflict(
            "Another editor changed this note. Compare with the refreshed board".into(),
        )
    })?))
}

#[derive(Deserialize)]
pub struct Convert {
    revision: i32,
}

pub async fn convert(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((id, note)): Path<(Uuid, Uuid)>,
    Json(req): Json<Convert>,
) -> Result<Json<bool>, AppError> {
    let (ws, key, _) = access(&s, id, u.id, true).await?;
    let mut tx = s.pool.begin().await?;
    let (body, existing, revision): (String, Option<Uuid>, i32) = sqlx::query_as(
        "SELECT body,issue_id,revision FROM project_board_notes WHERE id=$1 AND project_id=$2 FOR UPDATE",
    )
    .bind(note)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("No such note".into()))?;
    if existing.is_some() {
        return Ok(Json(true));
    }
    if revision != req.revision {
        return Err(AppError::Conflict(
            "Review the latest note before converting".into(),
        ));
    }
    let status_id = sqlx::query_scalar(
        "SELECT id FROM issue_statuses WHERE project_id=$1 AND lower(category)<>'done' ORDER BY position,id LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::Conflict("Create an open status first".into()))?;
    let cfg = configuration::effective(&mut tx, ws, id).await?;
    let issue = create_issue_in_transaction(
        &mut tx,
        &u,
        id,
        ws,
        &key,
        &cfg,
        CreateIssueRequest {
            title: body
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(240)
                .collect(),
            status_id,
            ..Default::default()
        },
    )
    .await?;
    sqlx::query("UPDATE project_board_notes SET issue_id=$2,revision=revision+1,updated_at=now() WHERE id=$1")
        .bind(note)
        .bind(issue.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(true))
}

// ---------------------------------------------------------------------------
// Phase 5A: Whiteboard named snapshots & presence
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct CreateSnapshot {
    pub name: String,
}

pub async fn list_snapshots(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, id, u.id, false).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',sn.id,'name',sn.name,'created_at',sn.created_at,'created_by',u.name,'node_count',jsonb_array_length(sn.nodes_json)) \
         FROM whiteboard_snapshots sn LEFT JOIN users u ON u.id=sn.created_by \
         WHERE sn.project_id=$1 ORDER BY sn.created_at DESC LIMIT 30",
    )
    .bind(id)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn create_snapshot(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(req): Json<CreateSnapshot>,
) -> Result<Json<Value>, AppError> {
    access(&s, id, u.id, true).await?;
    let name = req.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(AppError::ValidationError(
            "Snapshot name must be 1-120 characters".into(),
        ));
    }
    let nodes: Value = sqlx::query_scalar(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'body',body,'x',x,'y',y,'kind',kind,'width',width,'height',height,'meta',meta) ORDER BY y,x,id),'[]'::jsonb) \
         FROM project_board_notes WHERE project_id=$1",
    )
    .bind(id)
    .fetch_one(&s.pool)
    .await?;
    let snap: Value = sqlx::query_scalar(
        "INSERT INTO whiteboard_snapshots (project_id, name, nodes_json, created_by) \
         VALUES ($1,$2,$3,$4) RETURNING to_jsonb(whiteboard_snapshots)",
    )
    .bind(id)
    .bind(name)
    .bind(&nodes)
    .bind(u.id)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(snap))
}

pub async fn restore_snapshot(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((id, snap_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<usize>, AppError> {
    access(&s, id, u.id, true).await?;
    let nodes: Option<Value> = sqlx::query_scalar(
        "SELECT nodes_json FROM whiteboard_snapshots WHERE id=$1 AND project_id=$2",
    )
    .bind(snap_id)
    .bind(id)
    .fetch_optional(&s.pool)
    .await?;
    let Some(Value::Array(arr)) = nodes else {
        return Err(AppError::NotFound("Snapshot not found".into()));
    };
    let mut tx = s.pool.begin().await?;
    // Only replace unconverted notes so converted issue links are never lost
    sqlx::query("DELETE FROM project_board_notes WHERE project_id=$1 AND issue_id IS NULL")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let mut restored = 0usize;
    for item in arr {
        let nid = item["id"]
            .as_str()
            .and_then(|v| Uuid::parse_str(v).ok())
            .unwrap_or_else(Uuid::new_v4);
        let body = item["body"].as_str().unwrap_or("").trim();
        if body.len() < 2 {
            continue;
        }
        let x = item["x"].as_i64().unwrap_or(20).clamp(0, 2000) as i32;
        let y = item["y"].as_i64().unwrap_or(20).clamp(0, 2000) as i32;
        let kind = item["kind"].as_str().unwrap_or("sticky");
        let width = item["width"].as_i64().unwrap_or(192).clamp(40, 2000) as i32;
        let height = item["height"].as_i64().unwrap_or(144).clamp(40, 2000) as i32;
        let meta = if item["meta"].is_object() {
            item["meta"].clone()
        } else {
            json!({})
        };
        sqlx::query(
            "INSERT INTO project_board_notes (id,project_id,author_id,body,x,y,kind,width,height,meta) \
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING",
        )
        .bind(nid)
        .bind(id)
        .bind(u.id)
        .bind(body)
        .bind(x)
        .bind(y)
        .bind(kind)
        .bind(width)
        .bind(height)
        .bind(meta)
        .execute(&mut *tx)
        .await?;
        restored += 1;
    }
    tx.commit().await?;
    Ok(Json(restored))
}

#[derive(Deserialize)]
pub struct PresenceHeartbeat {
    pub cursor_x: i32,
    pub cursor_y: i32,
}

pub async fn presence(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, id, u.id, false).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('user_id',p.user_id,'name',u.name,'cursor_x',p.cursor_x,'cursor_y',p.cursor_y,'seen_at',p.seen_at) \
         FROM whiteboard_presence p JOIN users u ON u.id=p.user_id \
         WHERE p.project_id=$1 AND p.seen_at > now() - interval '45 seconds' \
         ORDER BY p.seen_at DESC",
    )
    .bind(id)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn heartbeat_presence(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(req): Json<PresenceHeartbeat>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, id, u.id, false).await?;
    sqlx::query(
        "INSERT INTO whiteboard_presence (project_id, user_id, cursor_x, cursor_y, seen_at) \
         VALUES ($1,$2,$3,$4,now()) \
         ON CONFLICT (project_id, user_id) DO UPDATE SET cursor_x=$3, cursor_y=$4, seen_at=now()",
    )
    .bind(id)
    .bind(u.id)
    .bind(req.cursor_x.clamp(0, 2000))
    .bind(req.cursor_y.clamp(0, 2000))
    .execute(&s.pool)
    .await?;
    presence(u, State(s), Path(id)).await
}

// ---------------------------------------------------------------------------
// Phase 5C: Incremental offline sync (issues, docs, tombstones)
// ---------------------------------------------------------------------------

#[derive(Deserialize, Default)]
pub struct OfflineSyncQuery {
    pub since: Option<DateTime<Utc>>,
}

pub async fn offline_sync(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(project_id): Path<Uuid>,
    Query(q): Query<OfflineSyncQuery>,
) -> Result<Json<Value>, AppError> {
    let (_, _, role) = access(&s, project_id, u.id, false).await?;
    let since = q
        .since
        .unwrap_or_else(|| DateTime::from_timestamp(0, 0).unwrap_or_else(Utc::now));
    let synced_at = Utc::now();

    let issues: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id', i.id,
            'issue_number', i.issue_number,
            'title', i.title,
            'description', i.description,
            'status_id', i.status_id,
            'priority', i.priority,
            'type', i.type,
            'due_date', i.due_date,
            'updated_at', i.updated_at
         )
         FROM issues i
         WHERE i.project_id=$1 AND i.archived_at IS NULL AND i.updated_at >= $2
           AND (i.security_level<>'admins' OR $3 IN ('Admin','Owner'))
           AND (i.security_level<>'members' OR $3<>'Viewer')
         ORDER BY i.updated_at ASC LIMIT 500",
    )
    .bind(project_id)
    .bind(since)
    .bind(&role)
    .fetch_all(&s.pool)
    .await?;

    let docs: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id', d.id,
            'parent_id', d.parent_id,
            'title', d.title,
            'content', d.content,
            'updated_at', d.updated_at
         )
         FROM project_docs d
         WHERE d.project_id=$1 AND d.updated_at >= $2
         ORDER BY d.updated_at ASC LIMIT 200",
    )
    .bind(project_id)
    .bind(since)
    .fetch_all(&s.pool)
    .await?;

    let tombstones: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('entity_type', entity_type, 'entity_id', entity_id, 'deleted_at', deleted_at) \
         FROM project_sync_tombstones \
         WHERE project_id=$1 AND deleted_at >= $2 \
         ORDER BY deleted_at ASC LIMIT 500",
    )
    .bind(project_id)
    .bind(since)
    .fetch_all(&s.pool)
    .await?;

    Ok(Json(json!({
        "project_id": project_id,
        "synced_at": synced_at,
        "issues": issues,
        "docs": docs,
        "tombstones": tombstones,
    })))
}
