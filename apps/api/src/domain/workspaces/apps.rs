use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Field {
    key: String,
    label: String,
    kind: String,
    restricted: bool,
    required: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    relation_target: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct AppTransition {
    from: String,
    action: String,
    to: String,
    #[serde(default)]
    allowed_roles: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct CalculatedField {
    key: String,
    label: String,
    left_field: String,
    operator: String,
    right_field: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Definition {
    name: String,
    fields: Vec<Field>,
    receiving: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    transitions: Vec<AppTransition>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    calculated_fields: Vec<CalculatedField>,
}

#[derive(Deserialize)]
pub struct Publish {
    slug: String,
    revision: i32,
    definition: Definition,
    preview: bool,
}

fn invalid() -> AppError {
    AppError::ValidationError("Check schema, required fields and field types".into())
}

fn identifier(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key.as_bytes()[0].is_ascii_lowercase()
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        && !matches!(key, "constructor" | "prototype")
}

impl Definition {
    fn check(&self) -> Result<(), AppError> {
        if self.name.trim().is_empty()
            || self.name.len() > 100
            || self.fields.is_empty()
            || self.fields.len() > 32
            || self.transitions.len() > 32
            || self.calculated_fields.len() > 16
        {
            return Err(invalid());
        }
        let mut keys = std::collections::HashSet::new();
        let mut numeric_keys = std::collections::HashSet::new();
        for field in &self.fields {
            if !identifier(&field.key)
                || !keys.insert(field.key.as_str())
                || field.label.trim().is_empty()
                || field.label.len() > 80
                || !matches!(
                    field.kind.as_str(),
                    "text" | "number" | "date" | "checkbox" | "relation"
                )
            {
                return Err(invalid());
            }
            if field.kind == "number" {
                numeric_keys.insert(field.key.as_str());
            }
            if field.kind == "relation" {
                if let Some(target) = field.relation_target.as_deref() {
                    if target != "asset" && !identifier(target) {
                        return Err(invalid());
                    }
                }
            }
        }
        for tr in &self.transitions {
            if !identifier(&tr.from) || !identifier(&tr.action) || !identifier(&tr.to) {
                return Err(invalid());
            }
            if tr
                .allowed_roles
                .iter()
                .any(|r| !matches!(r.as_str(), "Owner" | "Admin" | "Member"))
            {
                return Err(invalid());
            }
        }
        for cf in &self.calculated_fields {
            if !identifier(&cf.key)
                || !keys.insert(cf.key.as_str())
                || cf.label.trim().is_empty()
                || cf.label.len() > 80
                || !numeric_keys.contains(cf.left_field.as_str())
                || !numeric_keys.contains(cf.right_field.as_str())
                || !matches!(cf.operator.as_str(), "+" | "-" | "*" | "/")
            {
                return Err(invalid());
            }
        }
        if self.receiving
            && !self
                .fields
                .iter()
                .any(|f| f.key == "item" && f.kind == "text" && f.required && !f.restricted)
        {
            return Err(invalid());
        }
        Ok(())
    }

    fn accepts(&self, fields: &Value) -> bool {
        let Some(map) = fields.as_object() else {
            return false;
        };
        map.keys().all(|k| self.fields.iter().any(|f| f.key == *k))
            && self.fields.iter().all(|f| {
                let Some(v) = map.get(&f.key) else {
                    return !f.required;
                };
                match f.kind.as_str() {
                    "text" => v
                        .as_str()
                        .is_some_and(|s| s.len() <= 2000 && (!f.required || !s.trim().is_empty())),
                    "number" => v.as_f64().is_some_and(|n| n.is_finite() && n.abs() < 1e12),
                    "date" => v
                        .as_str()
                        .is_some_and(|s| s.parse::<chrono::NaiveDate>().is_ok()),
                    "checkbox" => v.is_boolean(),
                    "relation" => v
                        .as_str()
                        .is_some_and(|s| Uuid::parse_str(s.trim()).is_ok()),
                    _ => false,
                }
            })
    }

    /// Strict allowlisted server-side arithmetic evaluation — no SQL or eval.
    pub fn evaluate_calculated(&self, fields: &Value) -> Value {
        let mut out = Map::new();
        let Some(map) = fields.as_object() else {
            return Value::Object(out);
        };
        for cf in &self.calculated_fields {
            let Some(l) = map.get(&cf.left_field).and_then(Value::as_f64) else {
                continue;
            };
            let Some(r) = map.get(&cf.right_field).and_then(Value::as_f64) else {
                continue;
            };
            let val = match cf.operator.as_str() {
                "+" => l + r,
                "-" => l - r,
                "*" => l * r,
                "/" if r.abs() > f64::EPSILON => l / r,
                _ => f64::NAN,
            };
            if val.is_finite() {
                let rounded = (val * 10_000.0).round() / 10_000.0;
                out.insert(cf.key.clone(), json!(rounded));
            }
        }
        Value::Object(out)
    }
}

async fn admin(s: &AppState, ws: Uuid, user: Uuid) -> Result<(), AppError> {
    let role = verify_workspace_membership(&s.pool, ws, user).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Administrator access required".into()));
    }
    super::configuration::permit(&s.pool, ws, role.to_str(), "manage_settings").await
}

pub async fn versions(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    verify_workspace_membership(&s.pool, ws, u.id).await?;
    Ok(Json(sqlx::query_scalar("SELECT to_jsonb(v) FROM workspace_app_versions v WHERE workspace_id=$1 ORDER BY slug,revision DESC").bind(ws).fetch_all(&s.pool).await?))
}

pub async fn publish(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(p): Json<Publish>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    if !identifier(&p.slug) {
        return Err(invalid());
    }
    p.definition.check()?;
    let mut tx = s.pool.begin().await?;
    sqlx::query("SELECT id FROM workspaces WHERE id=$1 FOR UPDATE")
        .bind(ws)
        .execute(&mut *tx)
        .await?;
    let version: i32 = sqlx::query_scalar(
        "SELECT coalesce(max(revision),0) FROM workspace_app_versions WHERE workspace_id=$1 AND slug=$2",
    )
    .bind(ws)
    .bind(&p.slug)
    .fetch_one(&mut *tx)
    .await?;
    if version != p.revision {
        return Err(AppError::Conflict(
            "Schema changed. Reload before publishing".into(),
        ));
    }
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT fields FROM workspace_app_records WHERE workspace_id=$1 AND slug=$2",
    )
    .bind(ws)
    .bind(&p.slug)
    .fetch_all(&mut *tx)
    .await?;
    let incompatible = rows.iter().filter(|v| !p.definition.accepts(v)).count();
    if p.preview {
        return Ok(Json(
            json!({"records":rows.len(),"incompatible":incompatible,"revision":version+1}),
        ));
    }
    if incompatible > 0 {
        return Err(AppError::Conflict(format!(
            "{incompatible} records need migration before publication"
        )));
    }
    sqlx::query(
        "INSERT INTO workspace_app_versions(workspace_id,slug,revision,definition,actor_id) VALUES($1,$2,$3,$4,$5)",
    )
    .bind(ws)
    .bind(p.slug)
    .bind(version + 1)
    .bind(json!(p.definition))
    .bind(u.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"revision":version+1})))
}

#[derive(Deserialize)]
pub struct Submit {
    revision: i32,
    fields: Value,
    operation_id: Uuid,
}

pub async fn submit(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, slug)): Path<(Uuid, String)>,
    Json(req): Json<Submit>,
) -> Result<Json<Uuid>, AppError> {
    let role = verify_workspace_membership(&s.pool, ws, u.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden("Members only".into()));
    }
    let mut tx = s.pool.begin().await?;
    sqlx::query("SELECT id FROM workspaces WHERE id=$1 FOR SHARE")
        .bind(ws)
        .execute(&mut *tx)
        .await?;
    let (revision, raw): (i32, Value) = sqlx::query_as(
        "SELECT revision,definition FROM workspace_app_versions WHERE workspace_id=$1 AND slug=$2 ORDER BY revision DESC LIMIT 1",
    )
    .bind(ws)
    .bind(&slug)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(invalid)?;
    let def: Definition = serde_json::from_value(raw).map_err(|_| invalid())?;
    if revision != req.revision || !def.accepts(&req.fields) {
        return Err(invalid());
    }
    // Verify relation field targets belong to the same workspace (prevent cross-workspace leaks)
    for f in def.fields.iter().filter(|f| f.kind == "relation") {
        if let Some(target_id) = req
            .fields
            .get(&f.key)
            .and_then(Value::as_str)
            .and_then(|s| Uuid::parse_str(s.trim()).ok())
        {
            let target_kind = f.relation_target.as_deref().unwrap_or("asset");
            let exists: bool = if target_kind == "asset" {
                sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM assets WHERE id=$1 AND workspace_id=$2)",
                )
                .bind(target_id)
                .bind(ws)
                .fetch_one(&mut *tx)
                .await?
            } else {
                sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM workspace_app_records WHERE id=$1 AND workspace_id=$2 AND slug=$3)",
                )
                .bind(target_id)
                .bind(ws)
                .bind(target_kind)
                .fetch_one(&mut *tx)
                .await?
            };
            if !exists {
                return Err(AppError::Forbidden(
                    "Related record not found in this workspace".into(),
                ));
            }
        }
    }
    let computed = def.evaluate_calculated(&req.fields);
    let id = sqlx::query_scalar(
        "INSERT INTO workspace_app_records(workspace_id,slug,revision,creator_id,fields,computed_fields,operation_id) \
         VALUES($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT(workspace_id,operation_id) DO UPDATE SET operation_id=$7 \
         WHERE workspace_app_records.creator_id=$4 AND workspace_app_records.slug=$2 AND workspace_app_records.fields=$5 \
         RETURNING id",
    )
    .bind(ws)
    .bind(slug)
    .bind(revision)
    .bind(u.id)
    .bind(req.fields)
    .bind(computed)
    .bind(req.operation_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(invalid)?;
    tx.commit().await?;
    Ok(Json(id))
}

pub async fn records(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, slug)): Path<(Uuid, String)>,
) -> Result<Json<Vec<Value>>, AppError> {
    verify_workspace_membership(&s.pool, ws, u.id).await?;
    let all = admin(&s, ws, u.id).await.is_ok();
    let rows = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id',r.id,'revision',r.revision,'state',r.state,'asset_id',r.asset_id,'created_at',r.created_at,
            'computed_fields', CASE WHEN $3 THEN r.computed_fields ELSE '{}'::jsonb END,
            'fields',
            CASE WHEN $3 THEN r.fields ELSE coalesce((
                SELECT jsonb_object_agg(f->>'key',r.fields->(f->>'key'))
                FROM jsonb_array_elements(v.definition->'fields') f
                WHERE f->>'restricted'='false' AND EXISTS (
                    SELECT 1 FROM jsonb_array_elements(latest.definition->'fields') g
                    WHERE g->>'key'=f->>'key' AND g->>'restricted'='false'
                )
            ),'{}'::jsonb) END
         )
         FROM workspace_app_records r JOIN workspace_app_versions v USING(workspace_id,slug,revision)
         JOIN LATERAL (SELECT definition FROM workspace_app_versions WHERE workspace_id=r.workspace_id AND slug=r.slug ORDER BY revision DESC LIMIT 1) latest ON true
         WHERE r.workspace_id=$1 AND r.slug=$2 AND ($3 OR r.creator_id=$4) ORDER BY r.created_at DESC LIMIT 200",
    )
    .bind(ws)
    .bind(slug)
    .bind(all)
    .bind(u.id)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct Transition {
    action: String,
}

pub async fn transition(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, slug, id)): Path<(Uuid, String, Uuid)>,
    Json(t): Json<Transition>,
) -> Result<Json<String>, AppError> {
    let role = verify_workspace_membership(&s.pool, ws, u.id).await?;
    let is_admin = role.can_manage_workspace();
    let mut tx = s.pool.begin().await?;
    let (state, fields, raw_def): (String, Value, Value) = sqlx::query_as(
        "SELECT r.state,r.fields,v.definition FROM workspace_app_records r JOIN workspace_app_versions v USING(workspace_id,slug,revision) \
         WHERE r.workspace_id=$1 AND r.slug=$2 AND r.id=$3 FOR UPDATE OF r",
    )
    .bind(ws)
    .bind(slug)
    .bind(id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(invalid)?;
    let def: Definition = serde_json::from_value(raw_def).map_err(|_| invalid())?;

    let mut asset: Option<Uuid> = None;
    let next = if let Some(custom) = def
        .transitions
        .iter()
        .find(|tr| tr.from == state && tr.action == t.action)
    {
        let permitted = if custom.allowed_roles.is_empty() {
            is_admin
        } else {
            custom.allowed_roles.iter().any(|r| r == role.to_str())
        };
        if !permitted {
            return Err(AppError::Forbidden(
                "Your role is not permitted to perform this workflow transition".into(),
            ));
        }
        custom.to.clone()
    } else {
        if !is_admin {
            return Err(AppError::Forbidden("Administrator access required".into()));
        }
        super::configuration::permit(&s.pool, ws, role.to_str(), "manage_settings").await?;
        match (state.as_str(), t.action.as_str()) {
            ("submitted", "approve") => "approved".to_string(),
            ("submitted", "decline") => "declined".to_string(),
            ("received", "receive") => return Ok(Json(state)),
            ("approved", "receive") if def.receiving => {
                let schema: Uuid = sqlx::query_scalar(
                    "INSERT INTO asset_schemas(workspace_id,name) VALUES($1,'Received purchases') \
                     ON CONFLICT(workspace_id,name) DO UPDATE SET name=EXCLUDED.name RETURNING id",
                )
                .bind(ws)
                .fetch_one(&mut *tx)
                .await?;
                let name = fields["item"]
                    .as_str()
                    .ok_or_else(invalid)?
                    .chars()
                    .take(250)
                    .collect::<String>();
                asset = Some(
                    sqlx::query_scalar(
                        "INSERT INTO assets(workspace_id,schema_id,asset_key,name) VALUES($1,$2,$3,$4) RETURNING id",
                    )
                    .bind(ws)
                    .bind(schema)
                    .bind(format!("PUR-{id}"))
                    .bind(name)
                    .fetch_one(&mut *tx)
                    .await?,
                );
                "received".to_string()
            }
            _ => return Err(AppError::Conflict("Invalid or stale transition".into())),
        }
    };
    sqlx::query(
        "UPDATE workspace_app_records SET state=$2,asset_id=coalesce($3,asset_id),reviewer_id=coalesce(reviewer_id,$4) WHERE id=$1",
    )
    .bind(id)
    .bind(&next)
    .bind(asset)
    .bind(u.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(next))
}
