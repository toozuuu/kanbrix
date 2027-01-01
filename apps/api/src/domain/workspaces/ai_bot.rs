use crate::common::auth::{verify_workspace_membership, AuthenticatedUser};
use crate::common::error::AppError;
use crate::common::state::AppState;
use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::PgPool;
use std::time::Duration;
use uuid::Uuid;

const BOT_COMMENT_MARKER: &str = "<!-- kanbrix-ai-bot -->";

#[derive(Serialize)]
pub struct AiBotSettingsResponse {
    pub enabled: bool,
    pub provider: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub api_base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub system_prompt: Option<String>,
    pub auto_reply_mentions: bool,
}

#[derive(Serialize)]
pub struct AiBotStatusResponse {
    pub enabled: bool,
    pub provider: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub model: String,
    pub auto_reply_mentions: bool,
}

#[derive(Deserialize)]
pub struct SaveAiBotSettingsRequest {
    pub enabled: bool,
    pub provider: String,
    pub bot_name: String,
    pub bot_handle: String,
    pub api_base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    pub clear_api_key: Option<bool>,
    pub system_prompt: Option<String>,
    pub auto_reply_mentions: bool,
}

#[derive(Serialize)]
pub struct AiBotTestResponse {
    pub ok: bool,
    pub reply: String,
    pub model: String,
}

#[derive(Deserialize)]
pub struct AiBotAssistRequest {
    pub action: String,
    pub prompt: Option<String>,
    pub post_comment: Option<bool>,
}

#[derive(Serialize)]
pub struct AiBotAssistResponse {
    pub bot_name: String,
    pub model: String,
    pub content: String,
    pub comment_id: Option<Uuid>,
}

#[derive(Deserialize)]
pub struct DraftReleaseNotesRequest {
    pub project_id: Uuid,
    pub release_name: Option<String>,
    pub issue_ids: Vec<Uuid>,
}

#[derive(Serialize)]
pub struct DraftReleaseNotesResponse {
    pub bot_name: String,
    pub model: String,
    pub content: String,
}

#[derive(sqlx::FromRow, Clone)]
struct StoredBotConfig {
    enabled: bool,
    provider: String,
    bot_name: String,
    bot_handle: String,
    api_base_url: String,
    model: String,
    api_key: Option<String>,
    system_prompt: Option<String>,
    auto_reply_mentions: bool,
}

impl Default for StoredBotConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: "openai".to_string(),
            bot_name: "Kanbrix AI".to_string(),
            bot_handle: "bot".to_string(),
            api_base_url: "https://api.openai.com/v1".to_string(),
            model: "gpt-4o-mini".to_string(),
            api_key: None,
            system_prompt: None,
            auto_reply_mentions: true,
        }
    }
}

async fn require_admin(state: &AppState, ws: Uuid, user_id: Uuid) -> Result<(), AppError> {
    let role = verify_workspace_membership(&state.pool, ws, user_id).await?;
    super::configuration::permit(&state.pool, ws, role.to_str(), "manage_settings").await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Administrator access required".into()));
    }
    Ok(())
}

async fn load_config(pool: &PgPool, ws: Uuid) -> Result<StoredBotConfig, AppError> {
    let row = sqlx::query_as::<_, StoredBotConfig>(
        r#"
        SELECT enabled, provider, bot_name, bot_handle, api_base_url, model,
               api_key, system_prompt, auto_reply_mentions
        FROM workspace_ai_bot_settings
        WHERE workspace_id = $1
        "#,
    )
    .bind(ws)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(row.unwrap_or_default())
}

fn normalize_handle(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('@');
    let clean: String = trimmed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .map(|c| c.to_ascii_lowercase())
        .take(40)
        .collect();
    if clean.is_empty() {
        "bot".to_string()
    } else {
        clean
    }
}

fn default_base_url_for_provider(provider: &str) -> &'static str {
    match provider {
        "grok" => "https://api.x.ai/v1",
        "openrouter" => "https://openrouter.ai/api/v1",
        _ => "https://api.openai.com/v1",
    }
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn contains_bot_mention(text: &str, handle: &str) -> bool {
    let plain = strip_html_tags(text).to_ascii_lowercase();
    let needle = format!("@{}", handle.to_ascii_lowercase());
    let bytes = plain.as_bytes();
    let needle_bytes = needle.as_bytes();
    if needle_bytes.len() <= 1 || bytes.len() < needle_bytes.len() {
        return false;
    }
    let mut start = 0;
    while let Some(pos) = plain[start..].find(&needle) {
        let abs = start + pos;
        let before_ok =
            abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric() && bytes[abs - 1] != b'_';
        let end = abs + needle_bytes.len();
        let after_ok = end == bytes.len()
            || (!bytes[end].is_ascii_alphanumeric() && bytes[end] != b'_' && bytes[end] != b'-');
        if before_ok && after_ok {
            return true;
        }
        start = abs + 1;
    }
    false
}

async fn call_chat_completion(
    cfg: &StoredBotConfig,
    system: &str,
    user_prompt: &str,
) -> Result<String, AppError> {
    let api_key = cfg
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::ValidationError("AI Bot API key is not configured".into()))?;

    let base = cfg.api_base_url.trim().trim_end_matches('/');
    if !base.starts_with("http://") && !base.starts_with("https://") {
        return Err(AppError::ValidationError(
            "API base URL must start with http:// or https://".into(),
        ));
    }
    let endpoint = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let parsed_url = reqwest::Url::parse(&endpoint)
        .map_err(|_| AppError::ValidationError("Invalid AI provider API base URL".into()))?;
    if !matches!(parsed_url.scheme(), "http" | "https") || parsed_url.host_str().is_none() {
        return Err(AppError::ValidationError(
            "API base URL must be a valid http:// or https:// URL".into(),
        ));
    }

    let client = crate::common::outbound::pin_public_destination(
        &parsed_url,
        reqwest::Client::builder().timeout(Duration::from_secs(45)),
    )
    .await?;

    let body = json!({
        "model": cfg.model,
        "temperature": 0.3,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user_prompt }
        ]
    });

    let mut req = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Content-Type", "application/json");
    if cfg.provider == "openrouter" {
        req = req.header("X-Title", "Kanbrix AI Bot");
    }

    let response = req
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::ValidationError(format!("Could not reach AI provider: {e}")))?;

    let status = response.status();
    let payload_text = response
        .text()
        .await
        .map_err(|e| AppError::Internal(format!("Failed reading AI response: {e}")))?;

    if !status.is_success() {
        let err_msg = serde_json::from_str::<Value>(&payload_text)
            .ok()
            .and_then(|v| {
                v.get("error")
                    .and_then(|e| e.get("message"))
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            })
            .unwrap_or_else(|| format!("Provider returned HTTP {}", status.as_u16()));
        return Err(AppError::ValidationError(err_msg));
    }

    let parsed: Value = serde_json::from_str(&payload_text)
        .map_err(|e| AppError::Internal(format!("Invalid JSON from AI provider: {e}")))?;

    let content = parsed
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Internal("AI provider returned an empty reply".into()))?;

    Ok(content.to_string())
}

async fn build_issue_context(
    pool: &PgPool,
    workspace_id: Uuid,
    issue_id: Uuid,
) -> Result<String, AppError> {
    #[derive(sqlx::FromRow)]
    struct IssueCtx {
        project_key: String,
        issue_number: i32,
        title: String,
        description: Option<String>,
        r#type: String,
        priority: String,
        status_name: String,
        flagged: bool,
        flag_reason: Option<String>,
    }

    let issue = sqlx::query_as::<_, IssueCtx>(
        r#"
        SELECT p.project_key, i.issue_number, i.title, i.description,
               i.type, i.priority, s.name AS status_name, i.flagged, i.flag_reason
        FROM issues i
        JOIN projects p ON i.project_id = p.id
        JOIN issue_statuses s ON i.status_id = s.id
        WHERE i.id = $1 AND p.workspace_id = $2 AND i.archived_at IS NULL
        "#,
    )
    .bind(issue_id)
    .bind(workspace_id)
    .fetch_optional(pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Issue not found".into()))?;

    let comments: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT u.name, c.body
        FROM comments c
        JOIN users u ON c.author_id = u.id
        WHERE c.issue_id = $1 AND NOT c.is_internal
        ORDER BY c.created_at DESC
        LIMIT 8
        "#,
    )
    .bind(issue_id)
    .fetch_all(pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut ctx = format!(
        "Ticket: {}-{}\nTitle: {}\nType: {}\nPriority: {}\nStatus: {}\n",
        issue.project_key,
        issue.issue_number,
        issue.title,
        issue.r#type,
        issue.priority,
        issue.status_name,
    );
    if issue.flagged {
        ctx.push_str(&format!(
            "Flagged: yes ({})\n",
            issue.flag_reason.as_deref().unwrap_or("blocked")
        ));
    }
    if let Some(desc) = issue
        .description
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        ctx.push_str(&format!("\nDescription:\n{}\n", strip_html_tags(desc)));
    }
    if !comments.is_empty() {
        ctx.push_str("\nRecent comments (oldest to newest):\n");
        for (author, body) in comments.into_iter().rev() {
            ctx.push_str(&format!("- {}: {}\n", author, strip_html_tags(&body)));
        }
    }
    Ok(ctx)
}

pub async fn read(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<AiBotSettingsResponse>, AppError> {
    require_admin(&state, ws, user.id).await?;
    let cfg = load_config(&state.pool, ws).await?;
    Ok(Json(AiBotSettingsResponse {
        enabled: cfg.enabled,
        provider: cfg.provider,
        bot_name: cfg.bot_name,
        bot_handle: cfg.bot_handle,
        api_base_url: cfg.api_base_url,
        model: cfg.model,
        has_api_key: cfg.api_key.as_deref().is_some_and(|k| !k.trim().is_empty()),
        system_prompt: cfg.system_prompt,
        auto_reply_mentions: cfg.auto_reply_mentions,
    }))
}

pub async fn status(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<AiBotStatusResponse>, AppError> {
    verify_workspace_membership(&state.pool, ws, user.id).await?;
    let cfg = load_config(&state.pool, ws).await?;
    let ready = cfg.enabled && cfg.api_key.as_deref().is_some_and(|k| !k.trim().is_empty());
    Ok(Json(AiBotStatusResponse {
        enabled: ready,
        provider: cfg.provider,
        bot_name: cfg.bot_name,
        bot_handle: cfg.bot_handle,
        model: cfg.model,
        auto_reply_mentions: cfg.auto_reply_mentions,
    }))
}

pub async fn save(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<SaveAiBotSettingsRequest>,
) -> Result<Json<AiBotSettingsResponse>, AppError> {
    require_admin(&state, ws, user.id).await?;

    let provider = req.provider.trim().to_ascii_lowercase();
    if !matches!(
        provider.as_str(),
        "openai" | "grok" | "openrouter" | "custom"
    ) {
        return Err(AppError::ValidationError(
            "Provider must be openai, grok, openrouter, or custom".into(),
        ));
    }

    let bot_name = {
        let trimmed = req.bot_name.trim();
        if trimmed.is_empty() {
            "Kanbrix AI".to_string()
        } else {
            trimmed.chars().take(80).collect()
        }
    };
    let bot_handle = normalize_handle(&req.bot_handle);
    let api_base_url = {
        let trimmed = req.api_base_url.trim().trim_end_matches('/');
        if trimmed.is_empty() {
            default_base_url_for_provider(&provider).to_string()
        } else {
            if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
                return Err(AppError::ValidationError(
                    "API base URL must start with http:// or https://".into(),
                ));
            }
            trimmed.to_string()
        }
    };
    let model = {
        let trimmed = req.model.trim();
        if trimmed.is_empty() {
            return Err(AppError::ValidationError("Model name is required".into()));
        }
        trimmed.chars().take(120).collect::<String>()
    };
    let system_prompt = req
        .system_prompt
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let existing = load_config(&state.pool, ws).await?;
    let next_api_key = if req.clear_api_key.unwrap_or(false) {
        None
    } else if let Some(key) = req
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(key.to_string())
    } else {
        existing.api_key
    };

    sqlx::query(
        r#"
        INSERT INTO workspace_ai_bot_settings (
            workspace_id, enabled, provider, bot_name, bot_handle,
            api_base_url, model, api_key, system_prompt, auto_reply_mentions, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
        ON CONFLICT (workspace_id) DO UPDATE SET
            enabled = EXCLUDED.enabled,
            provider = EXCLUDED.provider,
            bot_name = EXCLUDED.bot_name,
            bot_handle = EXCLUDED.bot_handle,
            api_base_url = EXCLUDED.api_base_url,
            model = EXCLUDED.model,
            api_key = EXCLUDED.api_key,
            system_prompt = EXCLUDED.system_prompt,
            auto_reply_mentions = EXCLUDED.auto_reply_mentions,
            updated_at = NOW()
        "#,
    )
    .bind(ws)
    .bind(req.enabled)
    .bind(&provider)
    .bind(&bot_name)
    .bind(&bot_handle)
    .bind(&api_base_url)
    .bind(&model)
    .bind(&next_api_key)
    .bind(&system_prompt)
    .bind(req.auto_reply_mentions)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(AiBotSettingsResponse {
        enabled: req.enabled,
        provider,
        bot_name,
        bot_handle,
        api_base_url,
        model,
        has_api_key: next_api_key.as_deref().is_some_and(|k| !k.is_empty()),
        system_prompt,
        auto_reply_mentions: req.auto_reply_mentions,
    }))
}

pub async fn test_connection(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<AiBotTestResponse>, AppError> {
    require_admin(&state, ws, user.id).await?;
    let cfg = load_config(&state.pool, ws).await?;
    let reply = call_chat_completion(
        &cfg,
        "You are a helpful project management assistant. Reply in one short sentence.",
        "Confirm you are connected to Kanbrix.",
    )
    .await?;

    Ok(Json(AiBotTestResponse {
        ok: true,
        reply,
        model: cfg.model,
    }))
}

pub async fn assist_issue(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws, issue_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<AiBotAssistRequest>,
) -> Result<Json<AiBotAssistResponse>, AppError> {
    let role = verify_workspace_membership(&state.pool, ws, user.id).await?;
    if !role.can_edit_project() && req.post_comment.unwrap_or(false) {
        return Err(AppError::Forbidden(
            "Edit access required to post bot comments".into(),
        ));
    }

    let cfg = load_config(&state.pool, ws).await?;
    if !cfg.enabled {
        return Err(AppError::ValidationError(
            "AI Bot is not enabled for this workspace".into(),
        ));
    }

    let context = build_issue_context(&state.pool, ws, issue_id).await?;
    let default_system = format!(
        "You are {}, an AI project assistant inside Kanbrix. Be concise, actionable, and use clean Markdown.",
        cfg.bot_name
    );
    let system = cfg
        .system_prompt
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&default_system);

    let instruction = match req.action.as_str() {
        "summarize" => "Summarize this ticket, key discussion points, and clear next steps in concise bullet points.".to_string(),
        "triage" => "Triage this ticket: suggest an appropriate priority (Lowest/Low/Medium/High/Urgent), issue type (Bug/Task/Story/Epic), potential risks or blockers, and acceptance criteria.".to_string(),
        "suggest_reply" => "Draft a helpful, concise reply comment addressing the latest question or update on this ticket.".to_string(),
        "break_down" => "Break this issue down into 4 to 8 concrete, actionable subtasks. Format as a Markdown checklist with a short title, 1-sentence scope, and suggested story points (1, 2, 3, or 5) for each subtask.".to_string(),
        "ask" => {
            let q = req.prompt.as_deref().map(str::trim).unwrap_or("");
            if q.is_empty() {
                return Err(AppError::ValidationError("Please enter a question for the AI bot".into()));
            }
            format!("Answer the user's question about this ticket:\n\nQuestion: {q}")
        }
        _ => return Err(AppError::ValidationError("Unsupported AI action".into())),
    };

    let user_prompt = format!("{context}\n---\n{instruction}");
    let content = call_chat_completion(&cfg, system, &user_prompt).await?;

    let comment_id = if req.post_comment.unwrap_or(false) {
        let formatted = format!(
            "🤖 **{}**\n\n{}\n{}",
            cfg.bot_name, content, BOT_COMMENT_MARKER
        );
        let (id,): (Uuid,) = sqlx::query_as(
            "INSERT INTO comments (issue_id, author_id, body) VALUES ($1, $2, $3) RETURNING id",
        )
        .bind(issue_id)
        .bind(user.id)
        .bind(&formatted)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
        Some(id)
    } else {
        None
    };

    Ok(Json(AiBotAssistResponse {
        bot_name: cfg.bot_name,
        model: cfg.model,
        content,
        comment_id,
    }))
}

pub async fn draft_release_notes(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<DraftReleaseNotesRequest>,
) -> Result<Json<DraftReleaseNotesResponse>, AppError> {
    verify_workspace_membership(&state.pool, ws, user.id).await?;
    let cfg = load_config(&state.pool, ws).await?;
    if !cfg.enabled {
        return Err(AppError::ValidationError(
            "AI Bot is not enabled for this workspace".into(),
        ));
    }
    if req.issue_ids.is_empty() {
        return Err(AppError::ValidationError(
            "Select at least one issue to draft release notes".into(),
        ));
    }

    let rows: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT p.project_key || '-' || i.issue_number::text, i.type, i.title, i.description
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         WHERE p.workspace_id = $1 AND i.project_id = $2 AND i.id = ANY($3)
         ORDER BY i.issue_number ASC
         LIMIT 100",
    )
    .bind(ws)
    .bind(req.project_id)
    .bind(&req.issue_ids)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if rows.is_empty() {
        return Err(AppError::NotFound(
            "No matching issues found in this project".into(),
        ));
    }

    let mut items = String::new();
    for (identifier, issue_type, title, desc) in rows {
        let short_desc = desc
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| {
                let snippet: String = s.chars().take(180).collect();
                format!(" — {snippet}")
            })
            .unwrap_or_default();
        items.push_str(&format!(
            "- [{identifier}] ({issue_type}) {title}{short_desc}\n"
        ));
    }

    let version_label = req
        .release_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Upcoming Release");

    let default_system = format!(
        "You are {}, an AI release manager inside Kanbrix. Write concise, customer-friendly Markdown release notes.",
        cfg.bot_name
    );
    let system = cfg
        .system_prompt
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&default_system);
    let prompt = format!(
        "Draft clean, concise release notes for version \"{version_label}\" based on these completed tickets. Group into short Highlights/Features, Improvements, and Bug Fixes sections where applicable, referencing ticket keys.\n\nTickets:\n{items}"
    );

    let content = call_chat_completion(&cfg, system, &prompt).await?;
    Ok(Json(DraftReleaseNotesResponse {
        bot_name: cfg.bot_name,
        model: cfg.model,
        content,
    }))
}

pub fn maybe_spawn_mention_reply(
    pool: PgPool,
    workspace_id: Uuid,
    issue_id: Uuid,
    author_id: Uuid,
    comment_body: String,
) {
    if comment_body.contains(BOT_COMMENT_MARKER) {
        return;
    }
    tokio::spawn(async move {
        let Ok(cfg) = load_config(&pool, workspace_id).await else {
            return;
        };
        if !cfg.enabled
            || !cfg.auto_reply_mentions
            || cfg
                .api_key
                .as_deref()
                .map(str::trim)
                .unwrap_or("")
                .is_empty()
        {
            return;
        }
        if !contains_bot_mention(&comment_body, &cfg.bot_handle) {
            return;
        }
        let Ok(context) = build_issue_context(&pool, workspace_id, issue_id).await else {
            return;
        };
        let default_system = format!(
            "You are {}, an AI project assistant inside Kanbrix. A teammate just mentioned @{} in a ticket comment. Reply concisely and helpfully in Markdown.",
            cfg.bot_name, cfg.bot_handle
        );
        let system = cfg
            .system_prompt
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&default_system);
        let prompt = format!(
            "{context}\n---\nRespond directly to the latest comment mentioning @{}.",
            cfg.bot_handle
        );
        match call_chat_completion(&cfg, system, &prompt).await {
            Ok(reply) => {
                let formatted = format!(
                    "🤖 **{}**\n\n{}\n{}",
                    cfg.bot_name, reply, BOT_COMMENT_MARKER
                );
                if let Err(err) = sqlx::query(
                    "INSERT INTO comments (issue_id, author_id, body) VALUES ($1, $2, $3)",
                )
                .bind(issue_id)
                .bind(author_id)
                .bind(&formatted)
                .execute(&pool)
                .await
                {
                    tracing::warn!(%issue_id, error = %err, "failed saving AI bot auto-reply comment");
                }
            }
            Err(err) => {
                tracing::warn!(%issue_id, error = ?err, "AI bot auto-reply call failed");
            }
        }
    });
}
