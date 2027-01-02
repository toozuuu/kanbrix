use axum::{
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::Response,
    Json,
};
use chrono::{DateTime, Duration, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::FromRow;
use uuid::Uuid;

use crate::common::{
    auth::{
        hash_password, hash_token, verify_password, verify_workspace_membership, AuthenticatedUser,
    },
    error::AppError,
    state::AppState,
    storage,
};
use crate::domain::issues::attachments::{
    guess_content_type, is_active_content, store_attachment, Attachment, MAX_BYTES,
};

// ---------------------------------------------------------------------------
// Shared project authorization helper for service desk endpoints
// ---------------------------------------------------------------------------

pub async fn require_project_access(
    pool: &sqlx::PgPool,
    project_id: Uuid,
    user_id: Uuid,
) -> Result<(Uuid, String), AppError> {
    sqlx::query_as::<_, (Uuid, String)>(
        "SELECT p.workspace_id, wm.role
         FROM projects p
         JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
         WHERE p.id = $1
           AND p.archived_at IS NULL
           AND (
               NOT p.is_private
               OR wm.role IN ('Owner', 'Admin')
               OR EXISTS (
                   SELECT 1 FROM project_members pm
                   WHERE pm.project_id = p.id AND pm.user_id = $2
               )
           )",
    )
    .bind(project_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Project not found or access denied".into()))
}

pub fn require_admin_role(role: &str) -> Result<(), AppError> {
    if matches!(role, "Owner" | "Admin") {
        Ok(())
    } else {
        Err(AppError::Forbidden(
            "Workspace Owner or Admin role required".into(),
        ))
    }
}

pub fn require_editor_role(role: &str) -> Result<(), AppError> {
    if matches!(role, "Owner" | "Admin" | "Member") {
        Ok(())
    } else {
        Err(AppError::Forbidden("Editor access required".into()))
    }
}

pub fn generate_random_token(byte_len: usize) -> String {
    let mut buf = vec![0u8; byte_len];
    rand::rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

// ---------------------------------------------------------------------------
// Customer Organizations (Workspace-level)
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct CustomerOrganization {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub domains: Vec<String>,
    pub sla_tier: String,
    pub notes: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertCustomerOrgRequest {
    pub name: String,
    #[serde(default)]
    pub domains: Vec<String>,
    pub sla_tier: Option<String>,
    pub notes: Option<String>,
}

fn normalize_domains(domains: &[String]) -> Vec<String> {
    let mut out: Vec<String> = domains
        .iter()
        .map(|d| d.trim().trim_start_matches('@').to_ascii_lowercase())
        .filter(|d| !d.is_empty() && d.contains('.'))
        .collect();
    out.sort();
    out.dedup();
    out
}

pub async fn list_customer_orgs(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
) -> Result<Json<Vec<CustomerOrganization>>, AppError> {
    let _ = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    let orgs = sqlx::query_as::<_, CustomerOrganization>(
        "SELECT id, workspace_id, name, domains, sla_tier, notes, created_at, updated_at
         FROM customer_organizations
         WHERE workspace_id = $1
         ORDER BY name ASC",
    )
    .bind(ws_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(orgs))
}

pub async fn create_customer_org(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws_id): Path<Uuid>,
    Json(req): Json<UpsertCustomerOrgRequest>,
) -> Result<(StatusCode, Json<CustomerOrganization>), AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_admin_role(role.to_str())?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError(
            "Organization name is required".into(),
        ));
    }
    let domains = normalize_domains(&req.domains);
    let sla_tier = req
        .sla_tier
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("standard")
        .to_ascii_lowercase();

    let org = sqlx::query_as::<_, CustomerOrganization>(
        "INSERT INTO customer_organizations (workspace_id, name, domains, sla_tier, notes)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, workspace_id, name, domains, sla_tier, notes, created_at, updated_at",
    )
    .bind(ws_id)
    .bind(name)
    .bind(&domains)
    .bind(&sla_tier)
    .bind(req.notes.as_deref().map(str::trim))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(org)))
}

pub async fn update_customer_org(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws_id, org_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpsertCustomerOrgRequest>,
) -> Result<Json<CustomerOrganization>, AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_admin_role(role.to_str())?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError(
            "Organization name is required".into(),
        ));
    }
    let domains = normalize_domains(&req.domains);
    let sla_tier = req
        .sla_tier
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("standard")
        .to_ascii_lowercase();

    let org = sqlx::query_as::<_, CustomerOrganization>(
        "UPDATE customer_organizations
         SET name = $1, domains = $2, sla_tier = $3, notes = $4, updated_at = NOW()
         WHERE id = $5 AND workspace_id = $6
         RETURNING id, workspace_id, name, domains, sla_tier, notes, created_at, updated_at",
    )
    .bind(name)
    .bind(&domains)
    .bind(&sla_tier)
    .bind(req.notes.as_deref().map(str::trim))
    .bind(org_id)
    .bind(ws_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Customer organization not found".into()))?;

    Ok(Json(org))
}

pub async fn delete_customer_org(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws_id, org_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let role = verify_workspace_membership(&state.pool, ws_id, user.id).await?;
    require_admin_role(role.to_str())?;
    let res = sqlx::query("DELETE FROM customer_organizations WHERE id = $1 AND workspace_id = $2")
        .bind(org_id)
        .bind(ws_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Customer organization not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// Service Portal Configuration & Customer Status Mapping
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct ServicePortalConfig {
    pub project_id: Uuid,
    pub slug: String,
    pub title: String,
    pub welcome_message: Option<String>,
    pub logo_url: Option<String>,
    pub accent_color: Option<String>,
    pub enabled: bool,
    pub allow_signup: bool,
    pub kb_enabled: bool,
    pub virtual_agent_enabled: bool,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct SaveServicePortalRequest {
    pub slug: Option<String>,
    pub title: String,
    pub welcome_message: Option<String>,
    pub logo_url: Option<String>,
    pub accent_color: Option<String>,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub allow_signup: bool,
    #[serde(default = "default_true")]
    pub kb_enabled: bool,
    #[serde(default = "default_true")]
    pub virtual_agent_enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct UpdateStatusCustomerLabelRequest {
    pub customer_label: Option<String>,
}

fn sanitize_slug(raw: &str) -> String {
    let slug: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let collapsed: Vec<&str> = slug.split('-').filter(|s| !s.is_empty()).collect();
    collapsed.join("-")
}

pub async fn get_portal_config(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<ServicePortalConfig>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let existing = sqlx::query_as::<_, ServicePortalConfig>(
        "SELECT project_id, slug, title, welcome_message, logo_url, accent_color,
                enabled, allow_signup, kb_enabled, virtual_agent_enabled, updated_at
         FROM service_portals
         WHERE project_id = $1",
    )
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if let Some(cfg) = existing {
        return Ok(Json(cfg));
    }

    let (name, key): (String, String) =
        sqlx::query_as("SELECT name, project_key FROM projects WHERE id = $1")
            .bind(project_id)
            .fetch_one(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?;

    Ok(Json(ServicePortalConfig {
        project_id,
        slug: sanitize_slug(&key),
        title: format!("{name} Help Center"),
        welcome_message: Some("Search our knowledge base or raise a support request.".into()),
        logo_url: None,
        accent_color: None,
        enabled: false,
        allow_signup: true,
        kb_enabled: true,
        virtual_agent_enabled: true,
        updated_at: Utc::now(),
    }))
}

pub async fn save_portal_config(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<SaveServicePortalRequest>,
) -> Result<Json<ServicePortalConfig>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;

    let title = req.title.trim();
    if title.is_empty() {
        return Err(AppError::ValidationError("Portal title is required".into()));
    }
    let fallback_key: String = sqlx::query_scalar("SELECT project_key FROM projects WHERE id = $1")
        .bind(project_id)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    let slug = sanitize_slug(req.slug.as_deref().unwrap_or(&fallback_key));
    if slug.len() < 2 {
        return Err(AppError::ValidationError(
            "Portal slug must be at least 2 characters".into(),
        ));
    }

    let saved = sqlx::query_as::<_, ServicePortalConfig>(
        "INSERT INTO service_portals
            (project_id, slug, title, welcome_message, logo_url, accent_color,
             enabled, allow_signup, kb_enabled, virtual_agent_enabled)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (project_id) DO UPDATE SET
            slug = EXCLUDED.slug,
            title = EXCLUDED.title,
            welcome_message = EXCLUDED.welcome_message,
            logo_url = EXCLUDED.logo_url,
            accent_color = EXCLUDED.accent_color,
            enabled = EXCLUDED.enabled,
            allow_signup = EXCLUDED.allow_signup,
            kb_enabled = EXCLUDED.kb_enabled,
            virtual_agent_enabled = EXCLUDED.virtual_agent_enabled,
            updated_at = NOW()
         RETURNING project_id, slug, title, welcome_message, logo_url, accent_color,
                   enabled, allow_signup, kb_enabled, virtual_agent_enabled, updated_at",
    )
    .bind(project_id)
    .bind(&slug)
    .bind(title)
    .bind(req.welcome_message.as_deref().map(str::trim))
    .bind(req.logo_url.as_deref().map(str::trim))
    .bind(req.accent_color.as_deref().map(str::trim))
    .bind(req.enabled)
    .bind(req.allow_signup)
    .bind(req.kb_enabled)
    .bind(req.virtual_agent_enabled)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(saved))
}

pub async fn update_status_customer_label(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, status_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpdateStatusCustomerLabelRequest>,
) -> Result<Json<Value>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let label = req
        .customer_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let updated = sqlx::query(
        "UPDATE issue_statuses SET customer_label = $1 WHERE id = $2 AND project_id = $3",
    )
    .bind(&label)
    .bind(status_id)
    .bind(project_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    if updated.rows_affected() == 0 {
        return Err(AppError::NotFound("Status not found".into()));
    }
    Ok(Json(json!({ "id": status_id, "customer_label": label })))
}

// ---------------------------------------------------------------------------
// Request Types & Dynamic Conditional Forms
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, FromRow)]
pub struct ServiceRequestType {
    pub id: Uuid,
    pub project_id: Uuid,
    pub category: String,
    pub name: String,
    pub description: Option<String>,
    pub icon: String,
    pub default_issue_type: String,
    pub default_priority: String,
    pub default_status_id: Option<Uuid>,
    pub fields_schema: Value,
    pub enabled: bool,
    pub position: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertRequestTypeRequest {
    pub category: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub default_issue_type: Option<String>,
    pub default_priority: Option<String>,
    pub default_status_id: Option<Uuid>,
    #[serde(default)]
    pub fields_schema: Option<Value>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub position: Option<i32>,
}

/// Validates dynamic conditional form answers against a request type's `fields_schema`.
pub fn validate_dynamic_form_answers(
    fields_schema: &Value,
    answers: &Value,
) -> Result<(), AppError> {
    let Some(fields) = fields_schema.as_array() else {
        return Ok(());
    };
    let ans_map = answers.as_object();
    for field in fields {
        let Some(key) = field.get("key").and_then(Value::as_str) else {
            continue;
        };
        // Evaluate conditional visibility: `show_when: { field, equals }`
        if let Some(cond) = field.get("show_when").and_then(Value::as_object) {
            if let (Some(dep_field), Some(expected)) = (
                cond.get("field").and_then(Value::as_str),
                cond.get("equals"),
            ) {
                let actual = ans_map.and_then(|m| m.get(dep_field));
                if actual != Some(expected) {
                    continue;
                }
            }
        }
        let required = field
            .get("required")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if required {
            let val = ans_map.and_then(|m| m.get(key));
            let missing = match val {
                None | Some(Value::Null) => true,
                Some(Value::String(s)) => s.trim().is_empty(),
                Some(Value::Array(a)) => a.is_empty(),
                _ => false,
            };
            if missing {
                let label = field.get("label").and_then(Value::as_str).unwrap_or(key);
                return Err(AppError::ValidationError(format!(
                    "Required field '{label}' is missing"
                )));
            }
        }
    }
    Ok(())
}

pub async fn list_request_types(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<ServiceRequestType>>, AppError> {
    let _ = require_project_access(&state.pool, project_id, user.id).await?;
    let rows = sqlx::query_as::<_, ServiceRequestType>(
        "SELECT id, project_id, category, name, description, icon, default_issue_type,
                default_priority, default_status_id, fields_schema, enabled, position,
                created_at, updated_at
         FROM service_request_types
         WHERE project_id = $1
         ORDER BY category ASC, position ASC, name ASC",
    )
    .bind(project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(Json(rows))
}

pub async fn create_request_type(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<UpsertRequestTypeRequest>,
) -> Result<(StatusCode, Json<ServiceRequestType>), AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError(
            "Request type name is required".into(),
        ));
    }
    let category = req
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("General");
    let icon = req
        .icon
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("help-circle");
    let issue_type = req
        .default_issue_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Task");
    let priority = req
        .default_priority
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Medium");
    let fields = req.fields_schema.unwrap_or_else(|| json!([]));

    let row = sqlx::query_as::<_, ServiceRequestType>(
        "INSERT INTO service_request_types
            (project_id, category, name, description, icon, default_issue_type,
             default_priority, default_status_id, fields_schema, enabled, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, project_id, category, name, description, icon, default_issue_type,
                   default_priority, default_status_id, fields_schema, enabled, position,
                   created_at, updated_at",
    )
    .bind(project_id)
    .bind(category)
    .bind(name)
    .bind(req.description.as_deref().map(str::trim))
    .bind(icon)
    .bind(issue_type)
    .bind(priority)
    .bind(req.default_status_id)
    .bind(&fields)
    .bind(req.enabled)
    .bind(req.position.unwrap_or(0))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((StatusCode::CREATED, Json(row)))
}

pub async fn update_request_type(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, rt_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<UpsertRequestTypeRequest>,
) -> Result<Json<ServiceRequestType>, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let name = req.name.trim();
    if name.is_empty() {
        return Err(AppError::ValidationError(
            "Request type name is required".into(),
        ));
    }
    let category = req
        .category
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("General");
    let icon = req
        .icon
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("help-circle");
    let issue_type = req
        .default_issue_type
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Task");
    let priority = req
        .default_priority
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Medium");
    let fields = req.fields_schema.unwrap_or_else(|| json!([]));

    let row = sqlx::query_as::<_, ServiceRequestType>(
        "UPDATE service_request_types
         SET category = $1, name = $2, description = $3, icon = $4,
             default_issue_type = $5, default_priority = $6, default_status_id = $7,
             fields_schema = $8, enabled = $9, position = $10, updated_at = NOW()
         WHERE id = $11 AND project_id = $12
         RETURNING id, project_id, category, name, description, icon, default_issue_type,
                   default_priority, default_status_id, fields_schema, enabled, position,
                   created_at, updated_at",
    )
    .bind(category)
    .bind(name)
    .bind(req.description.as_deref().map(str::trim))
    .bind(icon)
    .bind(issue_type)
    .bind(priority)
    .bind(req.default_status_id)
    .bind(&fields)
    .bind(req.enabled)
    .bind(req.position.unwrap_or(0))
    .bind(rt_id)
    .bind(project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Request type not found".into()))?;

    Ok(Json(row))
}

pub async fn delete_request_type(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((project_id, rt_id)): Path<(Uuid, Uuid)>,
) -> Result<StatusCode, AppError> {
    let (_, role) = require_project_access(&state.pool, project_id, user.id).await?;
    require_admin_role(&role)?;
    let res = sqlx::query("DELETE FROM service_request_types WHERE id = $1 AND project_id = $2")
        .bind(rt_id)
        .bind(project_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Request type not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// Public Customer Portal (Auth, Requests, Comments, Reopen)
// ---------------------------------------------------------------------------

#[derive(Debug, FromRow)]
struct ResolvedPortal {
    project_id: Uuid,
    workspace_id: Uuid,
    project_key: String,
    owner_id: Uuid,
    slug: String,
    title: String,
    welcome_message: Option<String>,
    logo_url: Option<String>,
    accent_color: Option<String>,
    allow_signup: bool,
    kb_enabled: bool,
    virtual_agent_enabled: bool,
}

async fn resolve_enabled_portal(
    pool: &sqlx::PgPool,
    slug: &str,
) -> Result<ResolvedPortal, AppError> {
    sqlx::query_as::<_, ResolvedPortal>(
        "SELECT sp.project_id, p.workspace_id, p.project_key, w.owner_id,
                sp.slug, sp.title, sp.welcome_message, sp.logo_url, sp.accent_color,
                sp.allow_signup, sp.kb_enabled, sp.virtual_agent_enabled
         FROM service_portals sp
         JOIN projects p ON p.id = sp.project_id
         JOIN workspaces w ON w.id = p.workspace_id
         WHERE sp.slug = $1
           AND sp.enabled = TRUE
           AND p.archived_at IS NULL",
    )
    .bind(slug.trim())
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Help Center portal not found or disabled".into()))
}

#[derive(Debug, Serialize, FromRow)]
pub struct PortalCustomerProfile {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub email: String,
    pub name: String,
    pub customer_org_id: Option<Uuid>,
    pub customer_org_name: Option<String>,
    pub sla_tier: Option<String>,
}

fn extract_portal_token(headers: &HeaderMap) -> Option<String> {
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some((scheme, tok)) = auth.split_once(' ') {
            if scheme.eq_ignore_ascii_case("Bearer") && !tok.trim().is_empty() {
                return Some(tok.trim().to_owned());
            }
        }
    }
    if let Some(raw) = headers.get("x-portal-token").and_then(|v| v.to_str().ok()) {
        if !raw.trim().is_empty() {
            return Some(raw.trim().to_owned());
        }
    }
    None
}

async fn resolve_portal_customer(
    pool: &sqlx::PgPool,
    workspace_id: Uuid,
    headers: &HeaderMap,
) -> Result<Option<PortalCustomerProfile>, AppError> {
    let Some(token) = extract_portal_token(headers) else {
        return Ok(None);
    };
    let hash = hash_token(&token);
    let customer = sqlx::query_as::<_, PortalCustomerProfile>(
        "SELECT pc.id, pc.workspace_id, pc.email, pc.name,
                pc.customer_org_id, co.name AS customer_org_name, co.sla_tier
         FROM portal_sessions ps
         JOIN portal_customers pc ON pc.id = ps.customer_id
         LEFT JOIN customer_organizations co ON co.id = pc.customer_org_id
         WHERE ps.token_hash = $1
           AND ps.expires_at > NOW()
           AND pc.workspace_id = $2",
    )
    .bind(&hash)
    .bind(workspace_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?;
    Ok(customer)
}

#[derive(Debug, Serialize)]
pub struct PublicPortalInfoResponse {
    pub slug: String,
    pub title: String,
    pub welcome_message: Option<String>,
    pub logo_url: Option<String>,
    pub accent_color: Option<String>,
    pub allow_signup: bool,
    pub kb_enabled: bool,
    pub virtual_agent_enabled: bool,
    pub request_types: Vec<ServiceRequestType>,
}

pub async fn get_public_portal(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<PublicPortalInfoResponse>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let request_types = sqlx::query_as::<_, ServiceRequestType>(
        "SELECT id, project_id, category, name, description, icon, default_issue_type,
                default_priority, default_status_id, fields_schema, enabled, position,
                created_at, updated_at
         FROM service_request_types
         WHERE project_id = $1 AND enabled = TRUE
         ORDER BY category ASC, position ASC, name ASC",
    )
    .bind(portal.project_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(PublicPortalInfoResponse {
        slug: portal.slug,
        title: portal.title,
        welcome_message: portal.welcome_message,
        logo_url: portal.logo_url,
        accent_color: portal.accent_color,
        allow_signup: portal.allow_signup,
        kb_enabled: portal.kb_enabled,
        virtual_agent_enabled: portal.virtual_agent_enabled,
        request_types,
    }))
}

#[derive(Debug, Deserialize)]
pub struct PortalRegisterRequest {
    pub name: String,
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct PortalLoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct PortalAuthResponse {
    pub token: String,
    pub customer: PortalCustomerProfile,
}

pub async fn portal_register(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(req): Json<PortalRegisterRequest>,
) -> Result<(StatusCode, Json<PortalAuthResponse>), AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    if !portal.allow_signup {
        return Err(AppError::Forbidden(
            "Self-service customer registration is disabled for this portal".into(),
        ));
    }
    let email = req.email.trim().to_ascii_lowercase();
    let name = req.name.trim();
    if !email.contains('@') || name.is_empty() || req.password.len() < 8 {
        return Err(AppError::ValidationError(
            "Valid name, email, and password (8+ chars) are required".into(),
        ));
    }
    let pw_hash = hash_password(&req.password)?;

    let customer_org_id: Option<Uuid> = if let Some((_, domain)) = email.split_once('@') {
        sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM customer_organizations
             WHERE workspace_id = $1 AND $2 = ANY(domains)
             LIMIT 1",
        )
        .bind(portal.workspace_id)
        .bind(domain)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
    } else {
        None
    };

    let customer_id: Uuid = sqlx::query_scalar(
        "INSERT INTO portal_customers (workspace_id, customer_org_id, email, name, password_hash)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id",
    )
    .bind(portal.workspace_id)
    .bind(customer_org_id)
    .bind(&email)
    .bind(name)
    .bind(&pw_hash)
    .fetch_one(&state.pool)
    .await
    .map_err(|_| AppError::Conflict("An account with this email already exists".into()))?;

    let raw_token = format!("kbx_p_{}", generate_random_token(24));
    let tok_hash = hash_token(&raw_token);
    let expires = Utc::now() + Duration::days(30);
    sqlx::query(
        "INSERT INTO portal_sessions (customer_id, token_hash, expires_at)
         VALUES ($1, $2, $3)",
    )
    .bind(customer_id)
    .bind(&tok_hash)
    .bind(expires)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let profile = sqlx::query_as::<_, PortalCustomerProfile>(
        "SELECT pc.id, pc.workspace_id, pc.email, pc.name,
                pc.customer_org_id, co.name AS customer_org_name, co.sla_tier
         FROM portal_customers pc
         LEFT JOIN customer_organizations co ON co.id = pc.customer_org_id
         WHERE pc.id = $1",
    )
    .bind(customer_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((
        StatusCode::CREATED,
        Json(PortalAuthResponse {
            token: raw_token,
            customer: profile,
        }),
    ))
}

pub async fn portal_login(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(req): Json<PortalLoginRequest>,
) -> Result<Json<PortalAuthResponse>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let email = req.email.trim().to_ascii_lowercase();
    let row: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT id, password_hash FROM portal_customers
         WHERE workspace_id = $1 AND email = $2",
    )
    .bind(portal.workspace_id)
    .bind(&email)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((customer_id, pw_hash)) = row else {
        return Err(AppError::Unauthorized("Invalid email or password".into()));
    };
    if !verify_password(&req.password, &pw_hash)? {
        return Err(AppError::Unauthorized("Invalid email or password".into()));
    }

    let raw_token = format!("kbx_p_{}", generate_random_token(24));
    let tok_hash = hash_token(&raw_token);
    let expires = Utc::now() + Duration::days(30);
    sqlx::query(
        "INSERT INTO portal_sessions (customer_id, token_hash, expires_at)
         VALUES ($1, $2, $3)",
    )
    .bind(customer_id)
    .bind(&tok_hash)
    .bind(expires)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let profile = sqlx::query_as::<_, PortalCustomerProfile>(
        "SELECT pc.id, pc.workspace_id, pc.email, pc.name,
                pc.customer_org_id, co.name AS customer_org_name, co.sla_tier
         FROM portal_customers pc
         LEFT JOIN customer_organizations co ON co.id = pc.customer_org_id
         WHERE pc.id = $1",
    )
    .bind(customer_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(PortalAuthResponse {
        token: raw_token,
        customer: profile,
    }))
}

pub async fn portal_logout(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    headers: HeaderMap,
) -> Result<StatusCode, AppError> {
    let _ = resolve_enabled_portal(&state.pool, &slug).await?;
    if let Some(tok) = extract_portal_token(&headers) {
        let hash = hash_token(&tok);
        sqlx::query("DELETE FROM portal_sessions WHERE token_hash = $1")
            .bind(&hash)
            .execute(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn portal_me(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    headers: HeaderMap,
) -> Result<Json<PortalCustomerProfile>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;
    Ok(Json(customer))
}

#[derive(Debug, Deserialize)]
pub struct PortalListRequestsQuery {
    #[serde(default)]
    pub include_org: bool,
}

#[derive(Debug, Serialize, FromRow)]
pub struct PortalRequestSummary {
    pub id: Uuid,
    pub identifier: String,
    pub title: String,
    pub priority: String,
    pub status_name: String,
    pub status_category: String,
    pub reporter_email: Option<String>,
    pub reporter_name: Option<String>,
    pub request_type_name: Option<String>,
    pub csat_token: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

pub async fn portal_list_requests(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Query(query): Query<PortalListRequestsQuery>,
) -> Result<Json<Vec<PortalRequestSummary>>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let rows = if query.include_org && customer.customer_org_id.is_some() {
        sqlx::query_as::<_, PortalRequestSummary>(
            "SELECT i.id, (p.project_key || '-' || i.issue_number::text) AS identifier,
                    i.title, i.priority,
                    COALESCE(s.customer_label, s.name) AS status_name,
                    s.category AS status_category,
                    i.reporter_email, i.reporter_name,
                    rt.name AS request_type_name,
                    cs.token AS csat_token,
                    i.created_at, i.updated_at
             FROM issues i
             JOIN projects p ON p.id = i.project_id
             JOIN issue_statuses s ON s.id = i.status_id
             LEFT JOIN service_request_types rt ON rt.id = i.request_type_id
             LEFT JOIN csat_surveys cs ON cs.issue_id = i.id AND cs.submitted_at IS NULL
             WHERE i.project_id = $1
               AND i.archived_at IS NULL
               AND (LOWER(i.reporter_email) = $2 OR i.customer_org_id = $3)
             ORDER BY i.updated_at DESC
             LIMIT 100",
        )
        .bind(portal.project_id)
        .bind(&customer.email)
        .bind(customer.customer_org_id)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
    } else {
        sqlx::query_as::<_, PortalRequestSummary>(
            "SELECT i.id, (p.project_key || '-' || i.issue_number::text) AS identifier,
                    i.title, i.priority,
                    COALESCE(s.customer_label, s.name) AS status_name,
                    s.category AS status_category,
                    i.reporter_email, i.reporter_name,
                    rt.name AS request_type_name,
                    cs.token AS csat_token,
                    i.created_at, i.updated_at
             FROM issues i
             JOIN projects p ON p.id = i.project_id
             JOIN issue_statuses s ON s.id = i.status_id
             LEFT JOIN service_request_types rt ON rt.id = i.request_type_id
             LEFT JOIN csat_surveys cs ON cs.issue_id = i.id AND cs.submitted_at IS NULL
             WHERE i.project_id = $1
               AND i.archived_at IS NULL
               AND LOWER(i.reporter_email) = $2
             ORDER BY i.updated_at DESC
             LIMIT 100",
        )
        .bind(portal.project_id)
        .bind(&customer.email)
        .fetch_all(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
    };

    Ok(Json(rows))
}

#[derive(Debug, Deserialize)]
pub struct PortalCreateRequestBody {
    pub request_type_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub priority: Option<String>,
    pub reporter_email: Option<String>,
    pub reporter_name: Option<String>,
    #[serde(default)]
    pub form_answers: Value,
}

fn portal_upload_token(secret: &str, owner_id: Uuid, issue_id: Uuid) -> String {
    hash_token(&format!("portal-upload:{secret}:{owner_id}:{issue_id}"))
}

#[derive(Debug, Serialize)]
pub struct PortalCreateRequestResponse {
    pub id: Uuid,
    pub identifier: String,
    pub status_name: String,
    pub upload_token: String,
}

pub async fn portal_create_request(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    headers: HeaderMap,
    Json(req): Json<PortalCreateRequestBody>,
) -> Result<(StatusCode, Json<PortalCreateRequestResponse>), AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers).await?;

    let title = req.title.trim();
    if title.is_empty() || title.chars().count() > 255 {
        return Err(AppError::ValidationError(
            "Summary must be between 1 and 255 characters".into(),
        ));
    }

    let receipt_email = customer.as_ref().map(|c| c.email.clone());
    let (reporter_email, reporter_name, customer_org_id) = match customer {
        Some(c) => (Some(c.email), Some(c.name), c.customer_org_id),
        None => {
            let email = req
                .reporter_email
                .as_deref()
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| s.contains('@'));
            let name = req
                .reporter_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            let org = if let Some(ref em) = email {
                if let Some((_, dom)) = em.split_once('@') {
                    sqlx::query_scalar::<_, Uuid>(
                        "SELECT id FROM customer_organizations
                         WHERE workspace_id = $1 AND $2 = ANY(domains)
                         LIMIT 1",
                    )
                    .bind(portal.workspace_id)
                    .bind(dom)
                    .fetch_optional(&state.pool)
                    .await
                    .map_err(AppError::DatabaseError)?
                } else {
                    None
                }
            } else {
                None
            };
            (email, name, org)
        }
    };

    let mut default_type = "Task".to_owned();
    let mut default_priority = "Medium".to_owned();
    let mut default_status_id: Option<Uuid> = None;

    if let Some(rt_id) = req.request_type_id {
        let rt = sqlx::query_as::<_, ServiceRequestType>(
            "SELECT id, project_id, category, name, description, icon, default_issue_type,
                    default_priority, default_status_id, fields_schema, enabled, position,
                    created_at, updated_at
             FROM service_request_types
             WHERE id = $1 AND project_id = $2 AND enabled = TRUE",
        )
        .bind(rt_id)
        .bind(portal.project_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?
        .ok_or_else(|| AppError::NotFound("Request type not found".into()))?;

        validate_dynamic_form_answers(&rt.fields_schema, &req.form_answers)?;
        default_type = rt.default_issue_type;
        default_priority = rt.default_priority;
        default_status_id = rt.default_status_id;
    }

    let priority = req
        .priority
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_priority)
        .to_owned();

    let mut tx = state.pool.begin().await?;
    let (status_id, status_name): (Uuid, String) = if let Some(sid) = default_status_id {
        sqlx::query_as(
            "SELECT id, COALESCE(customer_label, name) FROM issue_statuses
             WHERE id = $1 AND project_id = $2",
        )
        .bind(sid)
        .bind(portal.project_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::BadRequest("Configured status not found".into()))?
    } else {
        sqlx::query_as(
            "SELECT id, COALESCE(customer_label, name) FROM issue_statuses
             WHERE project_id = $1
             ORDER BY CASE WHEN category IN ('Todo', 'Backlog') THEN 0 ELSE 1 END, position ASC
             LIMIT 1",
        )
        .bind(portal.project_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::BadRequest("Project has no workflow statuses".into()))?
    };

    let next_num: i32 = sqlx::query_scalar(
        "UPDATE projects SET issue_counter = issue_counter + 1, updated_at = NOW()
         WHERE id = $1
         RETURNING issue_counter",
    )
    .bind(portal.project_id)
    .fetch_one(&mut *tx)
    .await?;

    let next_pos: f64 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(position), 0)::float8 + 1000.0
         FROM issues WHERE project_id = $1 AND status_id = $2",
    )
    .bind(portal.project_id)
    .bind(status_id)
    .fetch_one(&mut *tx)
    .await?;

    // Check auto-assignment from project queues (round-robin / least-loaded).
    let auto_assignee = super::ops::pick_auto_assignee(&mut tx, portal.project_id).await?;

    let answers_json = if req.form_answers.is_object() {
        req.form_answers
    } else {
        json!({})
    };

    let issue_id: Uuid = sqlx::query_scalar(
        "INSERT INTO issues
            (project_id, status_id, issue_number, title, description, type, priority, position,
             reporter_id, assignee_id, reporter_email, reporter_name, customer_org_id,
             request_type_id, form_answers)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING id",
    )
    .bind(portal.project_id)
    .bind(status_id)
    .bind(next_num)
    .bind(title)
    .bind(req.description.as_deref().map(str::trim))
    .bind(&default_type)
    .bind(&priority)
    .bind(next_pos)
    .bind(portal.owner_id)
    .bind(auto_assignee)
    .bind(&reporter_email)
    .bind(&reporter_name)
    .bind(customer_org_id)
    .bind(req.request_type_id)
    .bind(&answers_json)
    .fetch_one(&mut *tx)
    .await?;

    if let Some(agent) = auto_assignee {
        sqlx::query("INSERT INTO issue_assignees(issue_id,user_id,position) VALUES($1,$2,0) ON CONFLICT DO NOTHING").bind(issue_id).bind(agent).execute(&mut *tx).await?;
    }
    let identifier = format!("{}-{next_num}", portal.project_key);
    let upload_token = portal_upload_token(&state.config.database_url, portal.owner_id, issue_id);
    tx.commit().await?;
    // Never use an anonymous form's free-text email as a delivery destination.
    if let Some(recipient) = receipt_email {
        let pool = state.pool.clone();
        let origin = state.config.client_origin.trim_end_matches('/');
        let subject = format!("Request {identifier} received");
        let body = format!(
            "We received request {identifier}. Sign in to view updates or reply.\n\n{origin}/portal/{}?request={issue_id}",
            portal.slug
        );
        tokio::spawn(async move {
            if crate::domain::workspaces::email::send_workspace_email(
                &pool,
                portal.workspace_id,
                &recipient,
                &subject,
                &body,
                false,
            )
            .await
            .is_err()
            {
                tracing::warn!(%issue_id, "Portal receipt could not be delivered");
            }
        });
    }

    Ok((
        StatusCode::CREATED,
        Json(PortalCreateRequestResponse {
            id: issue_id,
            identifier,
            status_name,
            upload_token,
        }),
    ))
}

#[derive(Debug, Serialize, FromRow)]
pub struct PortalComment {
    pub id: Uuid,
    pub author_name: String,
    pub is_customer: bool,
    pub can_edit: bool,
    pub body: String,
    pub created_at: DateTime<Utc>,
}

fn portal_edit_lock_reason(is_assigned: bool, status_bucket: &str) -> Option<&'static str> {
    if status_bucket == "Done" {
        return Some("This request is resolved. Reopen it if you need further changes.");
    }
    if matches!(status_bucket, "InProgress" | "InReview") {
        return Some(
            "This request is already in progress on the board and can no longer be edited. Add a reply below instead.",
        );
    }
    if is_assigned {
        return Some(
            "This request is already assigned to a developer and can no longer be edited. Add a reply below instead.",
        );
    }
    None
}

#[derive(Debug, Serialize)]
pub struct PortalRequestDetail {
    pub installation_updates: Vec<Value>,
    pub delivery_confirmations: Vec<Value>,
    pub id: Uuid,
    pub identifier: String,
    pub title: String,
    pub description: Option<String>,
    pub priority: String,
    pub status_name: String,
    pub status_category: String,
    pub is_assigned: bool,
    pub can_edit: bool,
    pub edit_lock_reason: Option<String>,
    pub reporter_email: Option<String>,
    pub reporter_name: Option<String>,
    pub form_answers: Value,
    pub csat_token: Option<String>,
    pub attachments: Vec<Attachment>,
    pub comments: Vec<PortalComment>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct PortalIssueDetailRow {
    id: Uuid,
    identifier: String,
    title: String,
    description: Option<String>,
    priority: String,
    status_name: String,
    status_category: String,
    status_bucket: String,
    is_assigned: bool,
    reporter_email: Option<String>,
    reporter_name: Option<String>,
    customer_org_id: Option<Uuid>,
    form_answers: Value,
    csat_token: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

pub async fn portal_get_request(
    State(state): State<AppState>,
    Path((slug, issue_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
) -> Result<Json<PortalRequestDetail>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let row = sqlx::query_as::<_, PortalIssueDetailRow>(
        "SELECT i.id, (p.project_key || '-' || i.issue_number::text) AS identifier,
                i.title, i.description, i.priority,
                COALESCE(s.customer_label, s.name) AS status_name,
                s.category AS status_category,
                workflow_category_bucket(i.project_id, s.category) AS status_bucket,
                (i.assignee_id IS NOT NULL OR EXISTS (SELECT 1 FROM issue_assignees ia WHERE ia.issue_id = i.id)) AS is_assigned,
                i.reporter_email, i.reporter_name, i.customer_org_id,
                i.form_answers,
                cs.token AS csat_token,
                i.created_at, i.updated_at
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         JOIN issue_statuses s ON s.id = i.status_id
         LEFT JOIN csat_surveys cs ON cs.issue_id = i.id AND cs.submitted_at IS NULL
         WHERE i.id = $1 AND i.project_id = $2 AND i.archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Request not found".into()))?;

    let owns = row
        .reporter_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org =
        customer.customer_org_id.is_some() && row.customer_org_id == customer.customer_org_id;
    if !owns && !same_org {
        return Err(AppError::NotFound("Request not found".into()));
    }

    // Only expose customer-visible comments (NEVER is_internal = TRUE).
    let comments = sqlx::query_as::<_, PortalComment>(
        "SELECT c.id,
                COALESCE(c.portal_author_name, u.name) AS author_name,
                (c.portal_author_email IS NOT NULL) AS is_customer,
                (c.portal_author_email IS NOT NULL AND LOWER(c.portal_author_email) = LOWER($2)) AS can_edit,
                c.body, c.created_at
         FROM comments c
         JOIN users u ON u.id = c.author_id
         WHERE c.issue_id = $1 AND c.is_internal = FALSE
         ORDER BY c.created_at ASC",
    )
    .bind(issue_id)
    .bind(&customer.email)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let attachments = sqlx::query_as::<_, Attachment>(
        "SELECT id, filename, size, content_type
         FROM attachments
         WHERE issue_id = $1
         ORDER BY created_at ASC, id ASC",
    )
    .bind(issue_id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let lock_reason = if !owns {
        None
    } else {
        portal_edit_lock_reason(row.is_assigned, &row.status_bucket).map(str::to_owned)
    };
    let can_edit = owns && lock_reason.is_none();

    let delivery_confirmations: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'status', status, 'label', label, 'actor', actor_label, 'occurred_at', occurred_at) \
         FROM issue_delivery_events \
         WHERE issue_id = $1 AND event_kind = 'customer_confirmation' AND is_public = TRUE \
         ORDER BY occurred_at DESC LIMIT 20",
    )
    .bind(row.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(PortalRequestDetail {
        installation_updates: crate::domain::issues::evidence::public_updates(
            &state.pool,
            row.id,
            row.customer_org_id,
        )
        .await?,
        delivery_confirmations,
        id: row.id,
        identifier: row.identifier,
        title: row.title,
        description: row.description,
        priority: row.priority,
        status_name: row.status_name,
        status_category: row.status_category,
        is_assigned: row.is_assigned,
        can_edit,
        edit_lock_reason: lock_reason,
        reporter_email: row.reporter_email,
        reporter_name: row.reporter_name,
        form_answers: row.form_answers,
        csat_token: row.csat_token,
        attachments,
        comments,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }))
}

#[derive(Debug, Deserialize)]
pub struct PortalUpdateRequestBody {
    pub title: String,
    pub description: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PortalUpdateRequestResponse {
    pub id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub updated_at: DateTime<Utc>,
}

pub async fn portal_update_request(
    State(state): State<AppState>,
    Path((slug, issue_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
    Json(req): Json<PortalUpdateRequestBody>,
) -> Result<Json<PortalUpdateRequestResponse>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let title = req.title.trim();
    if title.is_empty() || title.chars().count() > 255 {
        return Err(AppError::ValidationError(
            "Summary must be between 1 and 255 characters".into(),
        ));
    }
    let description = req
        .description
        .map(|d| d.trim().to_owned())
        .filter(|d| !d.is_empty());
    if description
        .as_ref()
        .is_some_and(|d| d.chars().count() > 50_000)
    {
        return Err(AppError::ValidationError(
            "Description must be 50,000 characters or fewer".into(),
        ));
    }

    type EditableRequest = (
        Option<String>,
        Option<Uuid>,
        String,
        bool,
        String,
        Option<String>,
    );
    let existing: Option<EditableRequest> =
        sqlx::query_as(
            "SELECT i.reporter_email, i.customer_org_id,
                    workflow_category_bucket(i.project_id, s.category) AS status_bucket,
                    (i.assignee_id IS NOT NULL OR EXISTS (SELECT 1 FROM issue_assignees ia WHERE ia.issue_id = i.id)) AS is_assigned,
                    i.title, i.description
             FROM issues i
             JOIN issue_statuses s ON s.id = i.status_id
             WHERE i.id = $1 AND i.project_id = $2 AND i.archived_at IS NULL",
        )
        .bind(issue_id)
        .bind(portal.project_id)
        .fetch_optional(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    let Some((rep_email, org_id, status_bucket, is_assigned, prev_title, prev_desc)) = existing
    else {
        return Err(AppError::NotFound("Request not found".into()));
    };

    let owns = rep_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org = customer.customer_org_id.is_some() && org_id == customer.customer_org_id;
    if !owns {
        if same_org {
            return Err(AppError::Forbidden(
                "Only the request reporter can edit this request".into(),
            ));
        }
        return Err(AppError::NotFound("Request not found".into()));
    }

    if let Some(reason) = portal_edit_lock_reason(is_assigned, &status_bucket) {
        return Err(AppError::BadRequest(reason.into()));
    }

    let updated_at: DateTime<Utc> = sqlx::query_scalar(
        "UPDATE issues
         SET title = $1, description = $2, updated_at = NOW()
         WHERE id = $3
         RETURNING updated_at",
    )
    .bind(title)
    .bind(&description)
    .bind(issue_id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let _ = sqlx::query(
        "INSERT INTO activity_logs (workspace_id, actor_id, entity_type, entity_id, action, metadata)
         VALUES ($1, $2, 'issue', $3, 'updated', $4)",
    )
    .bind(portal.workspace_id)
    .bind(portal.owner_id)
    .bind(issue_id)
    .bind(json!({
        "source": "customer_portal",
        "customer_email": customer.email,
        "customer_name": customer.name,
        "title_changed": prev_title != title,
        "description_changed": prev_desc != description,
    }))
    .execute(&state.pool)
    .await;

    Ok(Json(PortalUpdateRequestResponse {
        id: issue_id,
        title: title.to_owned(),
        description,
        updated_at,
    }))
}

#[derive(Debug, Deserialize)]
pub struct PortalCommentRequest {
    pub body: String,
}

pub async fn portal_add_comment(
    State(state): State<AppState>,
    Path((slug, issue_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
    Json(req): Json<PortalCommentRequest>,
) -> Result<(StatusCode, Json<PortalComment>), AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;
    let body = req.body.trim();
    if body.is_empty() || body.chars().count() > 10_000 {
        return Err(AppError::ValidationError(
            "Comment must be between 1 and 10,000 characters".into(),
        ));
    }

    let issue: Option<(Option<String>, Option<Uuid>)> = sqlx::query_as(
        "SELECT reporter_email, customer_org_id FROM issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((rep_email, org_id)) = issue else {
        return Err(AppError::NotFound("Request not found".into()));
    };
    let owns = rep_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org = customer.customer_org_id.is_some() && org_id == customer.customer_org_id;
    if !owns && !same_org {
        return Err(AppError::NotFound("Request not found".into()));
    }

    let (comment_id, created_at): (Uuid, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO comments
            (issue_id, author_id, body, is_internal, portal_author_email, portal_author_name)
         VALUES ($1, $2, $3, FALSE, $4, $5)
         RETURNING id, created_at",
    )
    .bind(issue_id)
    .bind(portal.owner_id)
    .bind(body)
    .bind(&customer.email)
    .bind(&customer.name)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    // Resume SLA clock if it was paused waiting for customer.
    sqlx::query(
        "UPDATE issues
         SET sla_paused_seconds = sla_paused_seconds + COALESCE(EXTRACT(EPOCH FROM (NOW() - sla_paused_at))::bigint, 0),
             sla_paused_at = NULL,
             updated_at = NOW()
         WHERE id = $1 AND sla_paused_at IS NOT NULL",
    )
    .bind(issue_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok((
        StatusCode::CREATED,
        Json(PortalComment {
            id: comment_id,
            author_name: customer.name,
            is_customer: true,
            can_edit: true,
            body: body.to_owned(),
            created_at,
        }),
    ))
}

pub async fn portal_update_comment(
    State(state): State<AppState>,
    Path((slug, issue_id, comment_id)): Path<(String, Uuid, Uuid)>,
    headers: HeaderMap,
    Json(req): Json<PortalCommentRequest>,
) -> Result<Json<PortalComment>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let body = req.body.trim();
    if body.is_empty() || body.chars().count() > 10_000 {
        return Err(AppError::ValidationError(
            "Comment must be between 1 and 10,000 characters".into(),
        ));
    }

    let existing: Option<(Option<String>, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT c.portal_author_email, c.portal_author_name, c.created_at
         FROM comments c
         JOIN issues i ON i.id = c.issue_id
         WHERE c.id = $1
           AND c.issue_id = $2
           AND i.project_id = $3
           AND i.archived_at IS NULL
           AND c.is_internal = FALSE",
    )
    .bind(comment_id)
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((author_email, author_name, created_at)) = existing else {
        return Err(AppError::NotFound("Comment not found".into()));
    };

    if !author_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email))
    {
        return Err(AppError::Forbidden(
            "You can only edit your own replies".into(),
        ));
    }

    sqlx::query("UPDATE comments SET body = $1, updated_at = NOW() WHERE id = $2")
        .bind(body)
        .bind(comment_id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    let _ = sqlx::query("UPDATE issues SET updated_at = NOW() WHERE id = $1")
        .bind(issue_id)
        .execute(&state.pool)
        .await;

    Ok(Json(PortalComment {
        id: comment_id,
        author_name: author_name.unwrap_or(customer.name),
        is_customer: true,
        can_edit: true,
        body: body.to_owned(),
        created_at,
    }))
}

pub async fn portal_reopen_request(
    State(state): State<AppState>,
    Path((slug, issue_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
) -> Result<Json<Value>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let issue: Option<(Option<String>, Option<Uuid>)> = sqlx::query_as(
        "SELECT reporter_email, customer_org_id FROM issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((rep_email, org_id)) = issue else {
        return Err(AppError::NotFound("Request not found".into()));
    };
    let owns = rep_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org = customer.customer_org_id.is_some() && org_id == customer.customer_org_id;
    if !owns && !same_org {
        return Err(AppError::NotFound("Request not found".into()));
    }

    let (open_status_id, open_status_name): (Uuid, String) = sqlx::query_as(
        "SELECT id, COALESCE(customer_label, name) FROM issue_statuses
         WHERE project_id = $1 AND category <> 'Done'
         ORDER BY CASE WHEN category = 'Todo' THEN 0 ELSE 1 END, position ASC
         LIMIT 1",
    )
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::BadRequest("No open workflow status available".into()))?;

    sqlx::query(
        "UPDATE issues SET status_id = $1, resolved_at = NULL, updated_at = NOW() WHERE id = $2",
    )
    .bind(open_status_id)
    .bind(issue_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(json!({
        "id": issue_id,
        "status_id": open_status_id,
        "status_name": open_status_name,
    })))
}

#[derive(Debug, Deserialize)]
pub struct PortalConfirmFixRequest {
    pub confirmed: bool,
    pub note: Option<String>,
}

pub async fn portal_confirm_fix(
    State(state): State<AppState>,
    Path((slug, issue_id)): Path<(String, Uuid)>,
    headers: HeaderMap,
    Json(req): Json<PortalConfirmFixRequest>,
) -> Result<Json<Value>, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let issue: Option<(Option<String>, Option<Uuid>, String)> = sqlx::query_as(
        "SELECT i.reporter_email, i.customer_org_id, s.category \
         FROM issues i JOIN issue_statuses s ON s.id = i.status_id \
         WHERE i.id = $1 AND i.project_id = $2 AND i.archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((rep_email, org_id, status_category)) = issue else {
        return Err(AppError::NotFound("Request not found".into()));
    };
    let owns = rep_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org = customer.customer_org_id.is_some() && org_id == customer.customer_org_id;
    if !owns && !same_org {
        return Err(AppError::NotFound("Request not found".into()));
    }

    let note = req
        .note
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(2000).collect::<String>());
    let status_label = if req.confirmed {
        "confirmed"
    } else {
        "reopened"
    };
    let event_label = match (&note, req.confirmed) {
        (Some(n), true) => format!("Customer confirmed fix: {n}"),
        (None, true) => "Customer confirmed fix in production".to_string(),
        (Some(n), false) => format!("Customer reported issue persists: {n}"),
        (None, false) => "Customer reported issue still broken".to_string(),
    };

    let mut tx = state.pool.begin().await?;
    let event_id: Uuid = sqlx::query_scalar(
        "INSERT INTO issue_delivery_events \
            (issue_id, event_kind, environment, label, status, actor_label, is_public, metadata) \
         VALUES ($1, 'customer_confirmation', 'production', $2, $3, $4, TRUE, $5) \
         RETURNING id",
    )
    .bind(issue_id)
    .bind(event_label.chars().take(240).collect::<String>())
    .bind(status_label)
    .bind(&customer.name)
    .bind(json!({ "customer_email": customer.email, "confirmed": req.confirmed }))
    .fetch_one(&mut *tx)
    .await?;

    let comment_body = if req.confirmed {
        match &note {
            Some(n) => format!("Confirmed fix: {n}"),
            None => "Confirmed that the fix resolves this request.".to_string(),
        }
    } else {
        match &note {
            Some(n) => format!("Fix did not resolve the issue: {n}"),
            None => "Reported that the issue is still occurring after the fix.".to_string(),
        }
    };
    sqlx::query(
        "INSERT INTO comments (issue_id, author_id, body, is_internal, portal_author_email, portal_author_name) \
         VALUES ($1, $2, $3, FALSE, $4, $5)",
    )
    .bind(issue_id)
    .bind(portal.owner_id)
    .bind(&comment_body)
    .bind(&customer.email)
    .bind(&customer.name)
    .execute(&mut *tx)
    .await?;

    let mut reopened = false;
    if !req.confirmed && status_category.eq_ignore_ascii_case("Done") {
        if let Some(open_status_id) = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM issue_statuses \
             WHERE project_id = $1 AND category <> 'Done' \
             ORDER BY CASE WHEN category = 'Todo' THEN 0 ELSE 1 END, position ASC \
             LIMIT 1",
        )
        .bind(portal.project_id)
        .fetch_optional(&mut *tx)
        .await?
        {
            sqlx::query(
                "UPDATE issues SET status_id = $1, resolved_at = NULL, updated_at = NOW() WHERE id = $2",
            )
            .bind(open_status_id)
            .bind(issue_id)
            .execute(&mut *tx)
            .await?;
            reopened = true;
        }
    }

    tx.commit().await?;
    Ok(Json(json!({
        "event_id": event_id,
        "confirmed": req.confirmed,
        "reopened": reopened,
        "status": status_label,
    })))
}

#[derive(Debug, Deserialize)]
pub struct PortalUploadQuery {
    pub upload_token: Option<String>,
}

pub async fn portal_upload_attachment(
    State(state): State<AppState>,
    Path((slug, issue_id)): Path<(String, Uuid)>,
    Query(query): Query<PortalUploadQuery>,
    headers: HeaderMap,
    mut form: Multipart,
) -> Result<(StatusCode, Json<Attachment>), AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers).await?;

    let issue: Option<(Option<String>, Option<Uuid>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT reporter_email, customer_org_id, created_at FROM issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((rep_email, org_id, created_at)) = issue else {
        return Err(AppError::NotFound("Request not found".into()));
    };

    let expected_upload_token =
        portal_upload_token(&state.config.database_url, portal.owner_id, issue_id);
    let has_valid_upload_token = (Utc::now() - created_at) <= Duration::minutes(10)
        && query
            .upload_token
            .as_deref()
            .is_some_and(|t| t == expected_upload_token);

    let authorized = if has_valid_upload_token {
        true
    } else if let Some(ref c) = customer {
        let owns = rep_email
            .as_deref()
            .is_some_and(|e| e.eq_ignore_ascii_case(&c.email));
        let same_org = c.customer_org_id.is_some() && org_id == c.customer_org_id;
        owns || same_org
    } else {
        false
    };
    if !authorized {
        return Err(AppError::Unauthorized("Portal sign-in required".into()));
    }

    let mut field = form
        .next_field()
        .await
        .map_err(|_| AppError::BadRequest("Invalid multipart upload".into()))?
        .ok_or_else(|| AppError::BadRequest("Select a file".into()))?;
    let name = field
        .file_name()
        .unwrap_or("")
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_owned();
    if field.name() != Some("file")
        || name.is_empty()
        || name.len() > 255
        || name.chars().any(char::is_control)
    {
        return Err(AppError::BadRequest("Invalid filename".into()));
    }
    let content_type = guess_content_type(&name, field.content_type());
    let mut buf = Vec::new();
    while let Some(chunk) = field
        .chunk()
        .await
        .map_err(|_| AppError::BadRequest("Upload exceeds 100 MiB or is incomplete".into()))?
    {
        if buf.len().saturating_add(chunk.len()) > MAX_BYTES {
            return Err(AppError::BadRequest(
                "Select a nonempty file up to 100 MiB".into(),
            ));
        }
        buf.extend_from_slice(&chunk);
    }
    if buf.is_empty() {
        return Err(AppError::BadRequest(
            "Select a nonempty file up to 100 MiB".into(),
        ));
    }
    drop(field);

    let attachment = store_attachment(
        &state.pool,
        issue_id,
        portal.owner_id,
        &name,
        &content_type,
        bytes::Bytes::from(buf),
        None,
        None,
    )
    .await?;

    Ok((StatusCode::CREATED, Json(attachment)))
}

#[derive(Debug, Deserialize)]
pub struct PortalDownloadQuery {
    #[serde(default)]
    pub inline: bool,
    pub token: Option<String>,
}

pub async fn portal_download_attachment(
    State(state): State<AppState>,
    Path((slug, issue_id, attachment_id)): Path<(String, Uuid, Uuid)>,
    Query(query): Query<PortalDownloadQuery>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let mut auth_headers = headers.clone();
    if extract_portal_token(&auth_headers).is_none() {
        if let Some(ref tok) = query.token {
            if let Ok(val) = HeaderValue::from_str(&format!("Bearer {}", tok.trim())) {
                auth_headers.insert(header::AUTHORIZATION, val);
            }
        }
    }
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &auth_headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let issue: Option<(Option<String>, Option<Uuid>)> = sqlx::query_as(
        "SELECT reporter_email, customer_org_id FROM issues
         WHERE id = $1 AND project_id = $2 AND archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((rep_email, org_id)) = issue else {
        return Err(AppError::NotFound("Request not found".into()));
    };
    let owns = rep_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org = customer.customer_org_id.is_some() && org_id == customer.customer_org_id;
    if !owns && !same_org {
        return Err(AppError::NotFound("Request not found".into()));
    }

    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT storage_key, filename, content_type
         FROM attachments
         WHERE id = $1 AND issue_id = $2",
    )
    .bind(attachment_id)
    .bind(issue_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;
    let Some((storage_key, filename, declared_ct)) = row else {
        return Err(AppError::NotFound("Attachment not found".into()));
    };

    let store = storage::from_env()
        .map_err(|_| AppError::Internal("Attachment storage unavailable".into()))?;
    let obj = store
        .get_stream(&storage_key)
        .await
        .map_err(|_| AppError::NotFound("Attachment unavailable".into()))?;

    let ct = guess_content_type(&filename, declared_ct.as_deref());
    let disp = if query.inline && !is_active_content(&ct) {
        "inline"
    } else {
        "attachment"
    };
    let safe_name = filename.replace(['"', '\\', '\r', '\n'], "_");
    let mut response = Response::new(Body::from_stream(obj.stream));
    if let Some(len) = obj.size {
        if let Ok(val) = HeaderValue::from_str(&len.to_string()) {
            response.headers_mut().insert(header::CONTENT_LENGTH, val);
        }
    }
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&ct)
            .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("{disp}; filename=\"{safe_name}\""))
            .unwrap_or_else(|_| HeaderValue::from_static("attachment")),
    );
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

pub async fn portal_delete_attachment(
    State(state): State<AppState>,
    Path((slug, issue_id, attachment_id)): Path<(String, Uuid, Uuid)>,
    headers: HeaderMap,
) -> Result<StatusCode, AppError> {
    let portal = resolve_enabled_portal(&state.pool, &slug).await?;
    let customer = resolve_portal_customer(&state.pool, portal.workspace_id, &headers)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Portal sign-in required".into()))?;

    let existing: Option<(Option<String>, Option<Uuid>, String, bool)> = sqlx::query_as(
        "SELECT i.reporter_email, i.customer_org_id,
                workflow_category_bucket(i.project_id, s.category) AS status_bucket,
                (i.assignee_id IS NOT NULL OR EXISTS (SELECT 1 FROM issue_assignees ia WHERE ia.issue_id = i.id)) AS is_assigned
         FROM issues i
         JOIN issue_statuses s ON s.id = i.status_id
         WHERE i.id = $1 AND i.project_id = $2 AND i.archived_at IS NULL",
    )
    .bind(issue_id)
    .bind(portal.project_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((rep_email, org_id, status_bucket, is_assigned)) = existing else {
        return Err(AppError::NotFound("Request not found".into()));
    };

    let owns = rep_email
        .as_deref()
        .is_some_and(|e| e.eq_ignore_ascii_case(&customer.email));
    let same_org = customer.customer_org_id.is_some() && org_id == customer.customer_org_id;
    if !owns {
        if same_org {
            return Err(AppError::Forbidden(
                "Only the request reporter can remove attachments".into(),
            ));
        }
        return Err(AppError::NotFound("Request not found".into()));
    }

    if let Some(reason) = portal_edit_lock_reason(is_assigned, &status_bucket) {
        return Err(AppError::BadRequest(reason.into()));
    }

    let deleted: Option<(String, String)> = sqlx::query_as(
        "DELETE FROM attachments
         WHERE id = $1 AND issue_id = $2
         RETURNING storage_key, filename",
    )
    .bind(attachment_id)
    .bind(issue_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let Some((storage_key, filename)) = deleted else {
        return Err(AppError::NotFound("Attachment not found".into()));
    };

    if let Ok(store) = storage::from_env() {
        let _ = store.delete(&storage_key).await;
    }

    let meta_key = format!("kanbrix:v1:attachment:meta:{issue_id}:{attachment_id}");
    let blob_prefix = format!("kanbrix:v1:attachment:blob:{storage_key}:");
    state.cache.del(&meta_key).await;
    state.cache.del_prefix(&blob_prefix).await;

    let _ = sqlx::query("UPDATE issues SET updated_at = NOW() WHERE id = $1")
        .bind(issue_id)
        .execute(&state.pool)
        .await;

    let _ = sqlx::query(
        "INSERT INTO activity_logs (workspace_id, actor_id, entity_type, entity_id, action, metadata)
         VALUES ($1, $2, 'issue', $3, 'attachment_removed', $4)",
    )
    .bind(portal.workspace_id)
    .bind(portal.owner_id)
    .bind(issue_id)
    .bind(json!({
        "source": "customer_portal",
        "customer_email": customer.email,
        "customer_name": customer.name,
        "filename": filename,
    }))
    .execute(&state.pool)
    .await;

    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conditional_form_validation_respects_show_when() {
        let schema = json!([
            { "key": "access_type", "label": "Access Type", "required": true },
            {
                "key": "vpn_region",
                "label": "VPN Region",
                "required": true,
                "show_when": { "field": "access_type", "equals": "vpn" }
            }
        ]);
        // Conditional field hidden -> valid
        assert!(validate_dynamic_form_answers(&schema, &json!({ "access_type": "email" })).is_ok());
        // Conditional field shown and missing -> error
        assert!(validate_dynamic_form_answers(&schema, &json!({ "access_type": "vpn" })).is_err());
        // Conditional field shown and present -> valid
        assert!(validate_dynamic_form_answers(
            &schema,
            &json!({ "access_type": "vpn", "vpn_region": "eu-west" })
        )
        .is_ok());
    }

    #[test]
    fn normalizes_org_domains() {
        assert_eq!(
            normalize_domains(&["@Acme.COM ".into(), "acme.com".into(), "invalid".into()]),
            vec!["acme.com".to_string()]
        );
    }

    #[test]
    fn locks_portal_editing_when_assigned_or_in_progress() {
        assert!(portal_edit_lock_reason(false, "Backlog").is_none());
        assert!(portal_edit_lock_reason(false, "Todo").is_none());
        assert!(portal_edit_lock_reason(true, "Todo").is_some());
        assert!(portal_edit_lock_reason(false, "InProgress").is_some());
        assert!(portal_edit_lock_reason(false, "InReview").is_some());
        assert!(portal_edit_lock_reason(false, "Done").is_some());
    }
}
