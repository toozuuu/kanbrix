use crate::common::auth::{verify_workspace_membership, AuthenticatedUser};
use crate::common::error::AppError;
use crate::common::outbound::pin_public_destination;
use crate::common::state::AppState;
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::time::Duration;
use uuid::Uuid;

const MAX_SYNC_PAGES: usize = 100;

#[derive(Deserialize)]
pub struct SyncPreviewRequest {
    pub provider: String,
    pub base_url: Option<String>,
    pub email: Option<String>,
    pub token: String,
    pub target: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SyncIssueItem {
    pub external_id: String,
    pub title: String,
    pub description: Option<String>,
    pub issue_type: String,
    pub priority: String,
    pub status: String,
    #[serde(default)]
    pub labels: Vec<String>,
}

#[derive(Serialize)]
pub struct SyncPreviewResponse {
    pub provider: String,
    pub source_id: String,
    pub project_name: String,
    pub project_key: String,
    pub description: Option<String>,
    pub statuses: Vec<String>,
    pub issues: Vec<SyncIssueItem>,
}

#[derive(Deserialize)]
pub struct SyncImportRequest {
    pub target_project_id: Option<Uuid>,
    pub source_id: Option<String>,
    pub project_name: String,
    pub project_key: String,
    pub description: Option<String>,
    #[serde(default)]
    pub status_map: HashMap<String, String>,
    pub status_mapping: Option<ImportStatusMapping>,
    pub issues: Vec<SyncIssueItem>,
}

#[derive(Deserialize)]
pub struct ImportStatusMapping {
    workflow_revision: i64,
    status_ids: HashMap<String, Uuid>,
}

#[derive(Serialize)]
pub struct SyncImportResponse {
    pub project_id: Uuid,
    pub project_key: String,
    pub imported_count: usize,
    pub updated_count: usize,
    pub outcomes: Vec<serde_json::Value>,
    pub skipped_count: usize,
    pub unknown_source_count: usize,
}

fn normalize_key(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .take(10)
        .collect();
    if cleaned.len() >= 2 {
        cleaned
    } else {
        "SYNC".to_string()
    }
}

fn normalize_priority(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "highest" | "critical" | "urgent" | "p0" => "critical".to_string(),
        "high" | "p1" => "high".to_string(),
        "low" | "lowest" | "p3" | "p4" => "low".to_string(),
        _ => "medium".to_string(),
    }
}

fn normalize_type(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "bug" | "defect" | "incident" => "bug".to_string(),
        "story" | "feature" | "enhancement" => "feature".to_string(),
        "epic" => "epic".to_string(),
        _ => "task".to_string(),
    }
}

fn http_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Kanbrix-Sync/1.0")
        .build()
        .map_err(|_| AppError::Internal("Failed to initialize HTTP client".into()))
}

pub async fn preview(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<SyncPreviewRequest>,
) -> Result<Json<SyncPreviewResponse>, AppError> {
    let role = verify_workspace_membership(&state.pool, ws, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Administrator access required".into()));
    }
    crate::domain::workspaces::configuration::permit(
        &state.pool,
        ws,
        role.to_str(),
        "manage_integrations",
    )
    .await?;

    let token = req.token.trim();
    let target = req.target.trim();
    if token.is_empty() || target.is_empty() {
        return Err(AppError::BadRequest(
            "API token and project/repository target are required".into(),
        ));
    }

    let client = http_client()?;
    let result = match req.provider.trim().to_ascii_lowercase().as_str() {
        "jira" => {
            let allowed_origins: Vec<String> = sqlx::query_scalar(
                "SELECT jira_allowed_origins FROM integration_settings WHERE workspace_id = $1",
            )
            .bind(ws)
            .fetch_optional(&state.pool)
            .await?
            .unwrap_or_default();
            preview_jira(
                req.base_url.as_deref(),
                &allowed_origins,
                req.email.as_deref(),
                token,
                target,
            )
            .await?
        }
        "github" => preview_github(&client, token, target).await?,
        "linear" => preview_linear(&client, token, target).await?,
        "forgejo" | "gitea" => preview_forgejo(req.base_url.as_deref(), token, target).await?,
        _ => {
            return Err(AppError::BadRequest(
                "Unsupported sync provider. Use jira, github, linear, forgejo, or gitea.".into(),
            ))
        }
    };

    Ok(Json(result))
}

fn jira_description(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        return Some(text.to_owned());
    }
    if let Some(text) = value.get("text").and_then(Value::as_str) {
        return Some(text.to_owned());
    }
    if value.get("type").and_then(Value::as_str) == Some("hardBreak") {
        return Some("\n".into());
    }
    let parts: Vec<_> = value
        .get("content")?
        .as_array()?
        .iter()
        .filter_map(jira_description)
        .collect();
    let separator = match value.get("type").and_then(Value::as_str) {
        Some("paragraph" | "heading") => "",
        _ => "\n",
    };
    Some(parts.join(separator))
}

async fn preview_jira(
    base_url: Option<&str>,
    allowed_origins: &[String],
    email: Option<&str>,
    token: &str,
    project_key: &str,
) -> Result<SyncPreviewResponse, AppError> {
    let (base, client) = jira_client_for_url(base_url, allowed_origins).await?;
    preview_jira_with_client(&client, &base, email, token, project_key).await
}

pub(super) fn normalize_jira_origin(input: &str) -> Option<String> {
    let url = reqwest::Url::parse(input.trim()).ok()?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

fn jira_request_origin(input: &str) -> Option<String> {
    let url = reqwest::Url::parse(input.trim()).ok()?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

async fn jira_client_for_url(
    base_url: Option<&str>,
    allowed_origins: &[String],
) -> Result<(String, reqwest::Client), AppError> {
    let url = base_url
        .map(str::trim)
        .and_then(|value| reqwest::Url::parse(value).ok())
        .filter(|url| url.scheme() == "https" && url.host_str().is_some())
        .filter(|url| {
            url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
        })
        .ok_or_else(|| {
            AppError::BadRequest(
                "Valid HTTPS Jira base URL without credentials, query, or fragment is required"
                    .into(),
            )
        })?;
    let origin = jira_request_origin(url.as_str())
        .ok_or_else(|| AppError::BadRequest("Valid HTTPS Jira origin is required".into()))?;
    if !allowed_origins.iter().any(|approved| approved == &origin) {
        return Err(AppError::Forbidden(
            "Jira destination is not approved for this workspace".into(),
        ));
    }
    let client = pin_public_destination(
        &url,
        reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("Kanbrix-Sync/1.0"),
    )
    .await?;
    Ok((url.as_str().trim_end_matches('/').to_owned(), client))
}

async fn preview_jira_with_client(
    client: &reqwest::Client,
    base: &str,
    email: Option<&str>,
    token: &str,
    project_key: &str,
) -> Result<SyncPreviewResponse, AppError> {
    let apply_auth = |builder: reqwest::RequestBuilder| -> reqwest::RequestBuilder {
        let builder = builder.header("Accept", "application/json");
        if let Some(mail) = email.map(str::trim).filter(|s| !s.is_empty()) {
            builder.basic_auth(mail, Some(token))
        } else {
            builder.bearer_auth(token)
        }
    };

    let mut api_ver = "3";
    let mut proj_resp = apply_auth(client.get(format!("{base}/rest/api/3/project/{project_key}")))
        .send()
        .await
        .map_err(|e| AppError::BadRequest(format!("Could not reach Jira: {e}")))?;

    if proj_resp.status() == reqwest::StatusCode::NOT_FOUND {
        api_ver = "2";
        proj_resp = apply_auth(client.get(format!("{base}/rest/api/2/project/{project_key}")))
            .send()
            .await
            .map_err(|e| AppError::BadRequest(format!("Could not reach Jira: {e}")))?;
    }

    if !proj_resp.status().is_success() {
        let status = proj_resp.status();
        let body = proj_resp.text().await.unwrap_or_default();
        let detail = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| {
                v.get("errorMessages")
                    .and_then(Value::as_array)
                    .and_then(|a| a.first())
                    .and_then(Value::as_str)
                    .or_else(|| v.get("message").and_then(Value::as_str))
                    .map(str::to_string)
            })
            .filter(|s| !s.is_empty());
        let hint = if status == reqwest::StatusCode::FORBIDDEN {
            " For Jira Cloud, use your Atlassian email with an unscoped (classic) API token and ensure your account has Browse Projects permission."
        } else {
            ""
        };
        let msg = match detail {
            Some(d) => format!("Jira project lookup failed (HTTP {status}): {d}.{hint}"),
            None => format!("Jira project lookup failed (HTTP {status}).{hint}"),
        };
        return Err(AppError::BadRequest(msg));
    }
    let proj_json: Value = proj_resp
        .json()
        .await
        .map_err(|_| AppError::BadRequest("Invalid Jira project response".into()))?;

    let search_url = if api_ver == "3" {
        format!("{base}/rest/api/3/search/jql")
    } else {
        format!("{base}/rest/api/2/search")
    };
    let mut statuses = BTreeSet::new();
    let mut issues = Vec::new();
    let mut next_page_token: Option<String> = None;
    let mut start_at: usize = 0;

    let mut seen_tokens = BTreeSet::new();
    loop {
        if issues.len() >= 10_000 {
            return Err(AppError::BadRequest(
                "Jira preview exceeds 10,000 issues".into(),
            ));
        }
        let mut params = vec![
            ("jql", format!("project = \"{project_key}\"")),
            ("maxResults", "100".into()),
            (
                "fields",
                "summary,description,issuetype,priority,status,labels".into(),
            ),
        ];
        if api_ver == "3" {
            if let Some(ref token) = next_page_token {
                params.push(("nextPageToken", token.clone()));
            }
        } else {
            params.push(("startAt", start_at.to_string()));
        }

        let search_resp = apply_auth(client.get(&search_url).query(&params))
            .send()
            .await
            .map_err(|e| AppError::BadRequest(format!("Could not query Jira issues: {e}")))?;

        if !search_resp.status().is_success() {
            return Err(AppError::BadRequest(format!(
                "Jira issue search failed (HTTP {})",
                search_resp.status()
            )));
        }
        let search_json: Value = search_resp
            .json()
            .await
            .map_err(|_| AppError::BadRequest("Invalid Jira search response".into()))?;

        let items = search_json
            .get("issues")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                AppError::BadRequest("Jira search response is missing its issues list".into())
            })?;
        let count = items.len();
        if issues.len() + count > 10_000 {
            return Err(AppError::BadRequest(
                "Jira preview exceeds 10,000 issues".into(),
            ));
        }
        for item in items {
            let key = item
                .get("key")
                .and_then(Value::as_str)
                .filter(|key| !key.is_empty())
                .ok_or_else(|| AppError::BadRequest("Jira returned an issue without a key".into()))?
                .to_string();
            let fields = item.get("fields").unwrap_or(&Value::Null);
            let title = fields
                .get("summary")
                .and_then(Value::as_str)
                .unwrap_or("Untitled issue")
                .to_string();
            let description = fields.get("description").and_then(jira_description);
            let status = fields
                .pointer("/status/name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let priority = normalize_priority(
                fields
                    .pointer("/priority/name")
                    .and_then(Value::as_str)
                    .unwrap_or("medium"),
            );
            let issue_type = normalize_type(
                fields
                    .pointer("/issuetype/name")
                    .and_then(Value::as_str)
                    .unwrap_or("task"),
            );
            let labels = fields
                .get("labels")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            statuses.insert(status.clone());
            issues.push(SyncIssueItem {
                external_id: key,
                title,
                description,
                issue_type,
                priority,
                status,
                labels,
            });
        }

        if api_ver == "3" {
            next_page_token = search_json
                .get("nextPageToken")
                .and_then(Value::as_str)
                .map(str::to_string);
            if let Some(token) = &next_page_token {
                if !seen_tokens.insert(token.clone()) {
                    return Err(AppError::BadRequest("Jira repeated a page token".into()));
                }
            }
            if next_page_token.is_none() || count == 0 {
                break;
            }
        } else {
            start_at += count;
            let total = search_json.get("total").and_then(Value::as_u64);
            if count == 0 || total.is_some_and(|total| start_at as u64 >= total) {
                break;
            }
        }
    }

    Ok(SyncPreviewResponse {
        provider: "jira".into(),
        source_id: format!(
            "jira:{base}:{}",
            proj_json
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_else(|| proj_json
                    .get("key")
                    .and_then(Value::as_str)
                    .unwrap_or(project_key))
                .to_ascii_uppercase()
        ),
        project_name: proj_json
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(project_key)
            .to_string(),
        project_key: normalize_key(
            proj_json
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or(project_key),
        ),
        description: proj_json
            .get("description")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        statuses: statuses.into_iter().collect(),
        issues,
    })
}

async fn preview_forgejo(
    base_url: Option<&str>,
    token: &str,
    repo: &str,
) -> Result<SyncPreviewResponse, AppError> {
    let raw_base = base_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("https://codeberg.org")
        .trim_end_matches('/');
    let parsed = reqwest::Url::parse(raw_base)
        .map_err(|_| AppError::BadRequest("Invalid Forgejo/Gitea instance URL".into()))?;
    if !matches!(parsed.scheme(), "https" | "http") || parsed.host_str().is_none() {
        return Err(AppError::BadRequest(
            "Forgejo/Gitea URL must use http:// or https://".into(),
        ));
    }
    let client = pin_public_destination(
        &parsed,
        reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("kanbrix-sync/1.0"),
    )
    .await?;

    let (owner, name) = repo
        .split_once('/')
        .map(|(o, n)| (o.trim(), n.trim()))
        .filter(|(o, n)| !o.is_empty() && !n.is_empty())
        .ok_or_else(|| {
            AppError::BadRequest("Forgejo/Gitea target must be in owner/repo format".into())
        })?;

    let api_base = format!("{raw_base}/api/v1");
    let auth_header = format!("token {token}");

    let repo_resp = client
        .get(format!("{api_base}/repos/{owner}/{name}"))
        .header(reqwest::header::AUTHORIZATION, &auth_header)
        .send()
        .await
        .map_err(|e| AppError::BadRequest(format!("Could not reach Forgejo/Gitea: {e}")))?;

    if !repo_resp.status().is_success() {
        return Err(AppError::BadRequest(format!(
            "Forgejo/Gitea repository lookup failed (HTTP {})",
            repo_resp.status()
        )));
    }
    let repo_json: Value = repo_resp
        .json()
        .await
        .map_err(|_| AppError::BadRequest("Invalid Forgejo/Gitea repository response".into()))?;
    let repository_id = repo_json
        .get("id")
        .and_then(Value::as_u64)
        .map(|id| id.to_string())
        .unwrap_or_else(|| format!("{owner}/{name}"));

    let mut statuses = BTreeSet::new();
    let mut issues = Vec::new();
    for page in 1..=MAX_SYNC_PAGES {
        let issues_resp = client
            .get(format!("{api_base}/repos/{owner}/{name}/issues"))
            .query(&[
                ("state", "all".to_string()),
                ("type", "issues".to_string()),
                ("limit", "50".to_string()),
                ("page", page.to_string()),
            ])
            .header(reqwest::header::AUTHORIZATION, &auth_header)
            .send()
            .await
            .map_err(|e| {
                AppError::BadRequest(format!("Could not fetch Forgejo/Gitea issues: {e}"))
            })?;

        if !issues_resp.status().is_success() {
            return Err(AppError::BadRequest(format!(
                "Forgejo/Gitea issues lookup failed (HTTP {})",
                issues_resp.status()
            )));
        }
        let items: Vec<Value> = issues_resp
            .json()
            .await
            .map_err(|_| AppError::BadRequest("Invalid Forgejo/Gitea issues response".into()))?;

        if items.is_empty() {
            break;
        }

        for item in &items {
            if item.get("pull_request").is_some_and(|v| !v.is_null()) {
                continue;
            }
            let num = item.get("number").and_then(Value::as_u64).ok_or_else(|| {
                AppError::BadRequest("Forgejo/Gitea returned an issue without a number".into())
            })?;
            let title = item
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Untitled issue")
                .to_string();
            let description = item
                .get("body")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let state = item.get("state").and_then(Value::as_str).unwrap_or("open");
            let labels: Vec<String> = item
                .get("labels")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|l| l.get("name").and_then(Value::as_str))
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();

            let status = if state.eq_ignore_ascii_case("closed") {
                "Done".to_string()
            } else {
                "Todo".to_string()
            };
            let priority = labels
                .iter()
                .find_map(|label| {
                    let lower = label.to_ascii_lowercase();
                    if lower.contains("urgent") || lower.contains("critical") || lower == "p0" {
                        Some("critical".to_string())
                    } else if lower.contains("high") || lower == "p1" {
                        Some("high".to_string())
                    } else if lower.contains("low") || lower == "p3" {
                        Some("low".to_string())
                    } else {
                        None
                    }
                })
                .unwrap_or_else(|| "medium".to_string());
            let issue_type = if labels
                .iter()
                .any(|l| l.to_ascii_lowercase().contains("bug"))
            {
                "bug".to_string()
            } else if labels.iter().any(|l| {
                let lower = l.to_ascii_lowercase();
                lower.contains("feature") || lower.contains("enhancement")
            }) {
                "story".to_string()
            } else {
                "task".to_string()
            };

            statuses.insert(status.clone());
            issues.push(SyncIssueItem {
                external_id: format!("forgejo-{num}"),
                title,
                description,
                issue_type,
                priority,
                status,
                labels,
            });
        }

        if items.len() < 50 {
            break;
        }
    }

    Ok(SyncPreviewResponse {
        provider: "forgejo".into(),
        source_id: format!("forgejo:{raw_base}:{repository_id}"),
        project_name: repo_json
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(name)
            .to_string(),
        project_key: normalize_key(name),
        description: repo_json
            .get("description")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        statuses: statuses.into_iter().collect(),
        issues,
    })
}

async fn preview_github(
    client: &reqwest::Client,
    token: &str,
    repo: &str,
) -> Result<SyncPreviewResponse, AppError> {
    preview_github_with_client(client, "https://api.github.com", token, repo).await
}

async fn preview_github_with_client(
    client: &reqwest::Client,
    api_base: &str,
    token: &str,
    repo: &str,
) -> Result<SyncPreviewResponse, AppError> {
    let (owner, name) = repo
        .split_once('/')
        .map(|(o, n)| (o.trim(), n.trim()))
        .filter(|(o, n)| !o.is_empty() && !n.is_empty())
        .ok_or_else(|| AppError::BadRequest("GitHub target must be in owner/repo format".into()))?;

    let repo_resp = client
        .get(format!("{api_base}/repos/{owner}/{name}"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| AppError::BadRequest(format!("Could not reach GitHub: {e}")))?;

    if !repo_resp.status().is_success() {
        return Err(AppError::BadRequest(format!(
            "GitHub repository lookup failed (HTTP {})",
            repo_resp.status()
        )));
    }
    let repo_json: Value = repo_resp
        .json()
        .await
        .map_err(|_| AppError::BadRequest("Invalid GitHub repository response".into()))?;
    let repository_id = repo_json
        .get("id")
        .and_then(Value::as_u64)
        .ok_or_else(|| AppError::BadRequest("GitHub repository ID is missing".into()))?;

    let mut statuses = BTreeSet::new();
    let mut issues = Vec::new();
    for page in 1..=MAX_SYNC_PAGES {
        let issues_resp = client
            .get(format!("{api_base}/repositories/{repository_id}/issues"))
            .query(&[
                ("state", "all".to_string()),
                ("per_page", "100".to_string()),
                ("page", page.to_string()),
            ])
            .bearer_auth(token)
            .send()
            .await
            .map_err(|e| AppError::BadRequest(format!("Could not fetch GitHub issues: {e}")))?;

        if !issues_resp.status().is_success() {
            return Err(AppError::BadRequest(format!(
                "GitHub issues lookup failed (HTTP {})",
                issues_resp.status()
            )));
        }
        // Use the header to detect another page and keep the authenticated request on GitHub.
        let has_next = issues_resp
            .headers()
            .get_all(reqwest::header::LINK)
            .iter()
            .any(|value| {
                value.to_str().is_ok_and(|links| {
                    links.split(',').any(|link| {
                        link.split_once('>').is_some_and(|(_, attrs)| {
                            attrs.split(';').any(|attr| attr.trim() == "rel=\"next\"")
                        })
                    })
                })
            });
        let items: Vec<Value> = issues_resp
            .json()
            .await
            .map_err(|_| AppError::BadRequest("Invalid GitHub issues response".into()))?;

        for item in &items {
            if item.get("pull_request").is_some() {
                continue;
            }
            let num = item.get("number").and_then(Value::as_u64).ok_or_else(|| {
                AppError::BadRequest("GitHub returned an issue without a number".into())
            })?;
            let title = item
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Untitled issue")
                .to_string();
            let description = item
                .get("body")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let state = item.get("state").and_then(Value::as_str).unwrap_or("open");
            let status = if state == "closed" { "Done" } else { "Todo" }.to_string();
            let labels: Vec<String> = item
                .get("labels")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|l| l.get("name").and_then(Value::as_str))
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let issue_type = if labels.iter().any(|l| l.eq_ignore_ascii_case("bug")) {
                "bug"
            } else if labels.iter().any(|l| l.eq_ignore_ascii_case("enhancement")) {
                "feature"
            } else {
                "task"
            }
            .to_string();
            statuses.insert(status.clone());
            issues.push(SyncIssueItem {
                external_id: format!("#{num}"),
                title,
                description,
                issue_type,
                priority: "medium".into(),
                status,
                labels,
            });
        }
        if !has_next {
            break;
        }
        if page == MAX_SYNC_PAGES {
            return Err(AppError::BadRequest(
                "GitHub preview exceeds 10,000 issues and pull requests. Import a CSV or JSON export instead.".into(),
            ));
        }
    }

    Ok(SyncPreviewResponse {
        provider: "github".into(),
        source_id: format!("github:{repository_id}"),
        project_name: repo_json
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(name)
            .to_string(),
        project_key: normalize_key(name),
        description: repo_json
            .get("description")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        statuses: statuses.into_iter().collect(),
        issues,
    })
}

async fn preview_linear(
    client: &reqwest::Client,
    token: &str,
    team_key: &str,
) -> Result<SyncPreviewResponse, AppError> {
    preview_linear_with_client(client, "https://api.linear.app/graphql", token, team_key).await
}

async fn preview_linear_with_client(
    client: &reqwest::Client,
    endpoint: &str,
    token: &str,
    team_key: &str,
) -> Result<SyncPreviewResponse, AppError> {
    let query = r#"
      query($key: String!, $after: String) {
        teams(filter: { key: { eq: $key } }, first: 1) {
          nodes {
            id
            name
            key
            description
            issues(first: 100, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                identifier
                title
                description
                priorityLabel
                state { name }
                labels { nodes { name } }
              }
            }
          }
        }
      }
    "#;

    let normalized_key = team_key.to_ascii_uppercase();
    let mut statuses = BTreeSet::new();
    let mut issues = Vec::new();
    let mut after = None;
    let mut cursors = BTreeSet::new();
    let mut source_team = None;
    for _ in 0..MAX_SYNC_PAGES {
        let resp = client
            .post(endpoint)
            .header("Authorization", token)
            .json(
                &json!({ "query": query, "variables": { "key": normalized_key, "after": after } }),
            )
            .send()
            .await
            .map_err(|e| AppError::BadRequest(format!("Could not reach Linear: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::BadRequest(format!(
                "Linear query failed (HTTP {})",
                resp.status()
            )));
        }
        let body: Value = resp
            .json()
            .await
            .map_err(|_| AppError::BadRequest("Invalid Linear response".into()))?;

        if body
            .get("errors")
            .and_then(Value::as_array)
            .is_some_and(|errors| !errors.is_empty())
        {
            return Err(AppError::BadRequest(
                "Linear reported errors while reading the team or its issues".into(),
            ));
        }
        let team = body
            .pointer("/data/teams/nodes/0")
            .ok_or_else(|| AppError::NotFound(format!("Linear team '{team_key}' not found")))?;

        let team_id = team
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .ok_or_else(|| AppError::BadRequest("Linear team ID is missing".into()))?;
        if source_team
            .get_or_insert_with(|| team_id.to_owned())
            .as_str()
            != team_id
        {
            return Err(AppError::BadRequest(
                "Linear team changed during the preview".into(),
            ));
        }
        let items = team
            .pointer("/issues/nodes")
            .and_then(Value::as_array)
            .ok_or_else(|| {
                AppError::BadRequest("Linear response is missing its issues list".into())
            })?;
        for item in items {
            let external_id = item
                .get("identifier")
                .and_then(Value::as_str)
                .filter(|identifier| !identifier.is_empty())
                .ok_or_else(|| {
                    AppError::BadRequest("Linear returned an issue without an identifier".into())
                })?
                .to_string();
            let title = item
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Untitled issue")
                .to_string();
            let description = item
                .get("description")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let status = item
                .pointer("/state/name")
                .and_then(Value::as_str)
                .unwrap_or("Todo")
                .to_string();
            let priority = normalize_priority(
                item.get("priorityLabel")
                    .and_then(Value::as_str)
                    .unwrap_or("medium"),
            );
            let labels = item
                .pointer("/labels/nodes")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|l| l.get("name").and_then(Value::as_str))
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            statuses.insert(status.clone());
            issues.push(SyncIssueItem {
                external_id,
                title,
                description,
                issue_type: "task".into(),
                priority,
                status,
                labels,
            });
        }
        let has_next = team
            .pointer("/issues/pageInfo/hasNextPage")
            .and_then(Value::as_bool)
            .ok_or_else(|| {
                AppError::BadRequest("Linear pagination information is missing".into())
            })?;
        if !has_next {
            return Ok(SyncPreviewResponse {
                provider: "linear".into(),
                source_id: format!("linear:{team_id}"),
                project_name: team
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or(team_key)
                    .to_string(),
                project_key: normalize_key(
                    team.get("key").and_then(Value::as_str).unwrap_or(team_key),
                ),
                description: team
                    .get("description")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
                statuses: statuses.into_iter().collect(),
                issues,
            });
        }
        let cursor = team
            .pointer("/issues/pageInfo/endCursor")
            .and_then(Value::as_str)
            .filter(|cursor| !cursor.is_empty())
            .ok_or_else(|| {
                AppError::BadRequest("Linear did not return a cursor for its next page".into())
            })?;
        if !cursors.insert(cursor.to_owned()) {
            return Err(AppError::BadRequest("Linear repeated a page cursor".into()));
        }
        after = Some(cursor.to_owned());
    }

    Err(AppError::BadRequest(
        "Linear preview exceeds 10,000 issues. Import a CSV or JSON export instead.".into(),
    ))
}

pub async fn import_project(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<SyncImportRequest>,
) -> Result<Json<SyncImportResponse>, AppError> {
    let role = verify_workspace_membership(&state.pool, ws, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Administrator access required".into()));
    }
    crate::domain::workspaces::configuration::permit(
        &state.pool,
        ws,
        role.to_str(),
        "manage_integrations",
    )
    .await?;

    let project_name = req.project_name.trim();
    if project_name.is_empty() {
        return Err(AppError::BadRequest("Project name is required".into()));
    }
    let source_id = req.source_id.as_deref().map(str::trim);
    if source_id.is_some_and(|id| id.is_empty() || id.len() > 1024 || id.contains('\0')) {
        return Err(AppError::BadRequest("Invalid import source ID".into()));
    }
    let project_key = normalize_key(&req.project_key);
    if req.status_mapping.is_some() && req.target_project_id.is_none() {
        return Err(AppError::BadRequest(
            "Create a destination project before mapping its workflow statuses.".into(),
        ));
    }

    let mut tx = state.pool.begin().await.map_err(AppError::DatabaseError)?;

    let (project_id, final_key, mut issue_counter): (Uuid, String, i32) = if let Some(pid) =
        req.target_project_id
    {
        let (id, key, counter, revision, archived) = sqlx::query_as::<_, (Uuid, String, i32, i64, bool)>(
                "SELECT id, project_key, issue_counter, workflow_revision, archived_at IS NOT NULL FROM projects WHERE id = $1 AND workspace_id = $2 FOR UPDATE",
            )
            .bind(pid)
            .bind(ws)
            .fetch_optional(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?
            .ok_or_else(|| AppError::NotFound("Target project not found in workspace".into()))?;
        if archived {
            return Err(AppError::NotFound(
                "The destination project was archived.".into(),
            ));
        }
        if let Some(mapping) = &req.status_mapping {
            if mapping.workflow_revision != revision {
                return Err(AppError::Conflict(
                    "The destination workflow changed. Review the status mappings and try again."
                        .into(),
                ));
            }
        }
        (id, key, counter)
    } else {
        let created = sqlx::query_as::<_, (Uuid, String, i32)>(
                "INSERT INTO projects (workspace_id, name, project_key, description) VALUES ($1, $2, $3, $4) RETURNING id, project_key, issue_counter",
            )
            .bind(ws)
            .bind(project_name)
            .bind(&project_key)
            .bind(&req.description)
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;

        let default_cols = [
            ("Todo", "Todo", 0),
            ("In Progress", "InProgress", 1),
            ("In Review", "InReview", 2),
            ("Done", "Done", 3),
        ];
        for (name, category, pos) in default_cols {
            sqlx::query(
                    "INSERT INTO issue_statuses (project_id, name, category, position) VALUES ($1, $2, $3, $4)",
                )
                .bind(created.0)
                .bind(name)
                .bind(category)
                .bind(pos)
                .execute(&mut *tx)
                .await
                .map_err(AppError::DatabaseError)?;
        }
        crate::domain::projects::boards::insert_default_board(&mut *tx, created.0, user.id).await?;
        created
    };

    let status_rows = sqlx::query_as::<_, (Uuid, String, String)>(
        "SELECT id, name, category FROM issue_statuses WHERE project_id = $1 ORDER BY position ASC",
    )
    .bind(project_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(AppError::DatabaseError)?;

    if let Some(mapping) = &req.status_mapping {
        validate_import_status_mapping(mapping, &req.issues, &status_rows)?;
    }

    let fallback_status_id = status_rows
        .first()
        .map(|r| r.0)
        .ok_or_else(|| AppError::Internal("Project has no workflow statuses".into()))?;

    let resolve_status = |ext_status: &str| -> Uuid {
        let mapped_name = req
            .status_map
            .get(ext_status)
            .map(String::as_str)
            .unwrap_or(ext_status);
        let lower = mapped_name.trim().to_ascii_lowercase();
        if let Some(exact) = status_rows
            .iter()
            .find(|(_, n, _)| n.to_ascii_lowercase() == lower)
        {
            return exact.0;
        }
        let target_cat = if lower.contains("done")
            || lower.contains("closed")
            || lower.contains("resolved")
        {
            "Done"
        } else if lower.contains("review") {
            "InReview"
        } else if lower.contains("progress") || lower.contains("doing") || lower.contains("active")
        {
            "InProgress"
        } else {
            "Todo"
        };
        status_rows
            .iter()
            .find(|(_, _, cat)| cat == target_cat)
            .map(|r| r.0)
            .unwrap_or(fallback_status_id)
    };

    let existing_labels =
        sqlx::query_as::<_, (Uuid, String)>("SELECT id, name FROM labels WHERE workspace_id = $1")
            .bind(ws)
            .fetch_all(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
    let mut label_map: HashMap<String, Uuid> = existing_labels
        .into_iter()
        .map(|(id, name)| (name.to_ascii_lowercase(), id))
        .collect();

    let mut imported_count = 0usize;
    let mut updated_count = 0usize;
    let mut unknown_source_count = 0usize;
    let mut outcomes = Vec::with_capacity(req.issues.len());
    for (idx, item) in req.issues.iter().enumerate() {
        let title = item.title.trim();
        if title.is_empty() {
            outcomes.push(json!({"row":idx+1,"external_id":item.external_id,"result":"skipped","reason":"Empty title"}));
            continue;
        }
        let ext_id = item.external_id.trim();
        let ext_opt = if ext_id.is_empty() {
            None
        } else {
            Some(ext_id)
        };
        let status_id = if let Some(mapping) = &req.status_mapping {
            mapping.status_ids[&item.status]
        } else {
            resolve_status(&item.status)
        };
        let norm_type = normalize_type(&item.issue_type);
        let norm_prio = normalize_priority(&item.priority);

        let existing: Option<(Uuid, bool)> = if let Some(eid) = ext_opt {
            sqlx::query_as(
                "SELECT id, external_source IS NULL
                 FROM issues
                 WHERE project_id = $1 AND external_id = $2
                   AND (COALESCE(external_source, '') = COALESCE($3, '') OR external_source IS NULL)
                 ORDER BY external_source NULLS LAST LIMIT 1",
            )
            .bind(project_id)
            .bind(eid)
            .bind(source_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?
        } else {
            None
        };
        if source_id.is_some() && existing.is_some_and(|(_, source_unknown)| source_unknown) {
            unknown_source_count += 1;
            outcomes.push(json!({
                "row": idx + 1,
                "external_id": item.external_id,
                "result": "skipped",
                "reason": "An existing issue has this external ID and an unknown source",
            }));
            continue;
        }
        let existing_id = existing.map(|(id, _)| id);

        let issue_id = if let Some(eid) = existing_id {
            updated_count += 1;
            sqlx::query(
                r#"
                UPDATE issues
                SET title = $1, description = $2, type = $3, priority = $4, status_id = $5, updated_at = NOW()
                WHERE id = $6
                "#,
            )
            .bind(title)
            .bind(&item.description)
            .bind(&norm_type)
            .bind(&norm_prio)
            .bind(status_id)
            .bind(eid)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
            eid
        } else {
            issue_counter += 1;
            let position = ((idx as f64) + 1.0) * 1000.0;
            sqlx::query_scalar::<_, Uuid>(
                r#"
                INSERT INTO issues (project_id, issue_number, title, description, type, priority, status_id, position, reporter_id, external_id, external_source)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                RETURNING id
                "#,
            )
            .bind(project_id)
            .bind(issue_counter)
            .bind(title)
            .bind(&item.description)
            .bind(&norm_type)
            .bind(&norm_prio)
            .bind(status_id)
            .bind(position)
            .bind(user.id)
            .bind(ext_opt)
            .bind(source_id.filter(|_| ext_opt.is_some()))
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?
        };

        let mut attached_ids = Vec::new();
        for raw_label in &item.labels {
            let trimmed = raw_label.trim();
            if trimmed.is_empty() {
                continue;
            }
            let key = trimmed.to_ascii_lowercase();
            let label_id = if let Some(&id) = label_map.get(&key) {
                id
            } else {
                let id = sqlx::query_scalar::<_, Uuid>(
                    "INSERT INTO labels (workspace_id, name, color) VALUES ($1, $2, '#64748b') RETURNING id",
                )
                .bind(ws)
                .bind(trimmed)
                .fetch_one(&mut *tx)
                .await
                .map_err(AppError::DatabaseError)?;
                label_map.insert(key, id);
                id
            };
            attached_ids.push(label_id);
        }

        if !attached_ids.is_empty() {
            sqlx::query(
                "INSERT INTO issue_labels (issue_id, label_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING",
            )
            .bind(issue_id)
            .bind(&attached_ids)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;
        }

        outcomes.push(
            json!({"row":idx+1,"external_id":item.external_id,"issue_id":issue_id,
            "result":if existing_id.is_some() { "updated" } else { "created" }}),
        );
        imported_count += 1;
    }

    sqlx::query("UPDATE projects SET issue_counter = $1 WHERE id = $2")
        .bind(issue_counter)
        .bind(project_id)
        .execute(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;

    tx.commit().await.map_err(AppError::DatabaseError)?;

    Ok(Json(SyncImportResponse {
        project_id,
        project_key: final_key,
        imported_count,
        updated_count,
        outcomes,
        skipped_count: req.issues.len() - imported_count,
        unknown_source_count,
    }))
}

fn validate_import_status_mapping(
    mapping: &ImportStatusMapping,
    issues: &[SyncIssueItem],
    statuses: &[(Uuid, String, String)],
) -> Result<(), AppError> {
    let destination_ids: BTreeSet<_> = statuses.iter().map(|entry| entry.0).collect();
    for issue in issues.iter().filter(|issue| !issue.title.trim().is_empty()) {
        let Some(id) = mapping.status_ids.get(&issue.status) else {
            let label = if issue.status.trim().is_empty() {
                "(No Jira status)"
            } else {
                &issue.status
            };
            return Err(AppError::BadRequest(format!(
                "Choose a destination column for {label}."
            )));
        };
        if !destination_ids.contains(id) {
            return Err(AppError::Conflict(
                "A mapped destination column is no longer available. Review the status mappings and try again.".into(),
            ));
        }
    }
    Ok(())
}

pub async fn seed_demo(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<SyncImportResponse>, AppError> {
    let demo_issues = vec![
        SyncIssueItem {
            external_id: "DEMO-1".into(),
            title: "Set up PostgreSQL connection pool and health checks".into(),
            description: Some("Verify /ready checks database and Redis connectivity.".into()),
            issue_type: "task".into(),
            priority: "high".into(),
            status: "Done".into(),
            labels: vec!["backend".into()],
        },
        SyncIssueItem {
            external_id: "DEMO-2".into(),
            title: "Configure organization workflow templates".into(),
            description: Some("Create default Kanban and Support Desk templates.".into()),
            issue_type: "feature".into(),
            priority: "medium".into(),
            status: "Done".into(),
            labels: vec!["frontend".into()],
        },
        SyncIssueItem {
            external_id: "DEMO-3".into(),
            title: "Review sprint burndown and cumulative flow reports".into(),
            description: Some("Check daily snapshot chart on the Dashboard.".into()),
            issue_type: "feature".into(),
            priority: "medium".into(),
            status: "In Review".into(),
            labels: vec!["frontend".into(), "design".into()],
        },
        SyncIssueItem {
            external_id: "DEMO-4".into(),
            title: "Implement webhook retry backoff for external integrations".into(),
            description: Some("Exponential backoff up to 5 delivery attempts.".into()),
            issue_type: "bug".into(),
            priority: "critical".into(),
            status: "In Progress".into(),
            labels: vec!["backend".into()],
        },
        SyncIssueItem {
            external_id: "DEMO-5".into(),
            title: "Refine mobile Kanban column drag-and-drop".into(),
            description: Some("Ensure smooth touch scrolling and drop targets on mobile.".into()),
            issue_type: "bug".into(),
            priority: "high".into(),
            status: "In Progress".into(),
            labels: vec!["frontend".into(), "design".into()],
        },
        SyncIssueItem {
            external_id: "DEMO-6".into(),
            title: "Import existing Jira tickets into Kanbrix".into(),
            description: Some("Test Settings -> Integrations -> Sync & Import.".into()),
            issue_type: "task".into(),
            priority: "medium".into(),
            status: "Todo".into(),
            labels: vec!["backend".into(), "frontend".into()],
        },
    ];

    let suffix = &Uuid::new_v4().simple().to_string()[..4].to_uppercase();
    import_project(
        user,
        State(state),
        Path(ws),
        Json(SyncImportRequest {
            target_project_id: None,
            source_id: None,
            project_name: format!("Sample Product ({suffix})"),
            project_key: format!("DM{suffix}"),
            description: Some(
                "Sample project seeded with realistic issues, labels, and workflow states.".into(),
            ),
            status_map: HashMap::new(),
            status_mapping: None,
            issues: demo_issues,
        }),
    )
    .await
}

fn extract_issue_refs(text: &str) -> Vec<(String, i32)> {
    let mut refs = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphanumeric() {
            let start = i;
            while i < bytes.len() && bytes[i].is_ascii_alphanumeric() {
                i += 1;
            }
            if i < bytes.len() && bytes[i] == b'-' && (2..=10).contains(&(i - start)) {
                let key = &text[start..i];
                if key
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
                    && key.chars().any(|c| c.is_ascii_uppercase())
                {
                    let num_start = i + 1;
                    let mut j = num_start;
                    while j < bytes.len() && bytes[j].is_ascii_digit() {
                        j += 1;
                    }
                    if j > num_start {
                        if let Ok(num) = text[num_start..j].parse::<i32>() {
                            let pair = (key.to_string(), num);
                            if !refs.contains(&pair) {
                                refs.push(pair);
                            }
                        }
                        i = j;
                        continue;
                    }
                }
            }
        } else {
            i += 1;
        }
    }
    refs
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub struct GitSettings {
    opened: Option<Uuid>,
    merged: Option<Uuid>,
}

pub async fn git_settings(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws, project)): Path<(Uuid, Uuid)>,
) -> Result<Json<GitSettings>, AppError> {
    verify_workspace_membership(&state.pool, ws, user.id).await?;
    let settings = sqlx::query_as("SELECT git_opened_status AS opened, git_merged_status AS merged FROM projects WHERE id=$1 AND workspace_id=$2")
        .bind(project).bind(ws).fetch_optional(&state.pool).await?
        .ok_or_else(|| AppError::NotFound("Project".into()))?;
    Ok(Json(settings))
}

pub async fn save_git_settings(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path((ws, project)): Path<(Uuid, Uuid)>,
    Json(settings): Json<GitSettings>,
) -> Result<Json<GitSettings>, AppError> {
    if !verify_workspace_membership(&state.pool, ws, user.id)
        .await?
        .can_manage_workspace()
    {
        return Err(AppError::Forbidden("Administrator access required".into()));
    }
    let updated = sqlx::query("UPDATE projects SET git_opened_status=$3, git_merged_status=$4 WHERE id=$1 AND workspace_id=$2 AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM issue_statuses WHERE project_id=$1 AND id=$3)) AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM issue_statuses WHERE project_id=$1 AND id=$4))")
        .bind(project).bind(ws).bind(settings.opened).bind(settings.merged).execute(&state.pool).await?;
    if updated.rows_affected() == 0 {
        return Err(AppError::BadRequest(
            "Choose a status from the selected project".into(),
        ));
    }
    Ok(Json(settings))
}

pub async fn git_webhook(
    State(state): State<AppState>,
    Path(ws): Path<Uuid>,
    headers: HeaderMap,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, AppError> {
    let raw = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or_else(|| AppError::Unauthorized("Integration token required".into()))?;

    let valid: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM integration_settings WHERE workspace_id=$1 AND token_hash=$2)",
    )
    .bind(ws)
    .bind(crate::common::auth::hash_token(raw))
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if !valid {
        return Err(AppError::Unauthorized("Invalid integration token".into()));
    }

    let pr_title = payload
        .pointer("/pull_request/title")
        .or_else(|| payload.pointer("/object_attributes/title"))
        .or_else(|| payload.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let pr_url = payload
        .pointer("/pull_request/html_url")
        .or_else(|| payload.pointer("/object_attributes/url"))
        .or_else(|| payload.get("url"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let merged = payload
        .pointer("/pull_request/merged")
        .or_else(|| payload.get("merged"))
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || payload
            .pointer("/object_attributes/state")
            .or_else(|| payload.get("state"))
            .and_then(Value::as_str)
            .is_some_and(|s| s.eq_ignore_ascii_case("merged"));
    let action = payload
        .get("action")
        .or_else(|| payload.pointer("/object_attributes/action"))
        .or_else(|| payload.get("state"))
        .and_then(Value::as_str)
        .unwrap_or(if merged { "merged" } else { "updated" });

    let mut search_text = pr_title.to_string();
    if let Some(commits) = payload.get("commits").and_then(Value::as_array) {
        for c in commits {
            if let Some(msg) = c.get("message").and_then(Value::as_str) {
                search_text.push(' ');
                search_text.push_str(msg);
            }
        }
    }

    let refs = extract_issue_refs(&search_text);
    let mut linked = Vec::new();

    let mut tx = state.pool.begin().await?;
    for (proj_key, issue_num) in refs {
        let found = sqlx::query_as::<_, (Uuid, Uuid, Uuid)>(
            r#"
            SELECT i.id, i.project_id, i.reporter_id
            FROM issues i
            JOIN projects p ON p.id = i.project_id
            WHERE p.workspace_id = $1 AND p.project_key = $2 AND i.issue_number = $3
            "#,
        )
        .bind(ws)
        .bind(&proj_key)
        .bind(issue_num)
        .fetch_optional(&mut *tx)
        .await
        .map_err(AppError::DatabaseError)?;

        let Some((issue_id, project_id, reporter_id)) = found else {
            continue;
        };

        let comment_body = if pr_url.is_empty() {
            format!("Git activity ({action}): {pr_title}")
        } else {
            format!("Git PR ({action}): [{pr_title}]({pr_url})")
        };

        sqlx::query("INSERT INTO comments (issue_id, author_id, body) VALUES ($1, $2, $3)")
            .bind(issue_id)
            .bind(reporter_id)
            .bind(comment_body)
            .execute(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?;

        let target_cat = if merged {
            Some("Done")
        } else if matches!(action, "opened" | "open") {
            Some("InReview")
        } else {
            None
        };
        if let Some(cat) = target_cat {
            if let Some(status_id) = sqlx::query_scalar::<_, Option<Uuid>>(
                "SELECT COALESCE(CASE WHEN $2 = 'Done' THEN git_merged_status ELSE git_opened_status END, (SELECT id FROM issue_statuses WHERE project_id=$1 AND category=$2 ORDER BY position LIMIT 1)) FROM projects WHERE id=$1",
            )
            .bind(project_id)
            .bind(cat)
            .fetch_one(&mut *tx)
            .await
            .map_err(AppError::DatabaseError)?
            {
                sqlx::query("UPDATE issues SET status_id = $1, updated_at = NOW() WHERE id = $2")
                    .bind(status_id)
                    .bind(issue_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(AppError::DatabaseError)?;
            }
        }

        linked.push(format!("{proj_key}-{issue_num}"));
    }

    tx.commit().await?;
    Ok(Json(json!({ "linked_issues": linked })))
}
#[cfg(test)]
mod sync_tests {
    use super::*;
    use axum::{
        extract::Query,
        http::{header::LINK, HeaderMap, HeaderValue},
        routing::{get, post},
        Router,
    };

    #[tokio::test]
    async fn github_preview_follows_link_headers_past_pull_request_pages() {
        async fn issues(Query(params): Query<HashMap<String, String>>) -> (HeaderMap, Json<Value>) {
            let page = params["page"].parse::<usize>().unwrap();
            let mut headers = HeaderMap::new();
            let item = if page < 6 {
                headers.insert(
                    LINK,
                    HeaderValue::from_str(&format!(
                        "<https://api.github.com/repositories/42/issues?page={}>; rel=\"next\"",
                        page + 1
                    ))
                    .unwrap(),
                );
                json!({"number": page, "title": "Pull request", "pull_request": {}})
            } else {
                json!({"number": 67, "title": "An issue", "state": "open"})
            };
            (headers, Json(json!([item])))
        }

        let app = Router::new()
            .route(
                "/repos/example/review",
                get(|| async { Json(json!({"id": 42, "name": "Review"})) }),
            )
            .route("/repositories/42/issues", get(issues));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let result =
            preview_github_with_client(&reqwest::Client::new(), &base, "fixture", "example/review")
                .await
                .unwrap();
        server.abort();
        assert_eq!(result.source_id, "github:42");
        assert_eq!(result.issues.len(), 1);
        assert_eq!(result.issues[0].external_id, "#67");
    }

    #[tokio::test]
    async fn linear_preview_reads_each_page_using_the_end_cursor() {
        async fn issues(Json(request): Json<Value>) -> Json<Value> {
            let (identifier, has_next_page, end_cursor) = match &request["variables"]["after"] {
                Value::Null => ("ENG-1", true, Some("page-2")),
                Value::String(cursor) if cursor == "page-2" => ("ENG-2", false, None),
                cursor => panic!("unexpected cursor: {cursor}"),
            };
            Json(json!({"data": {"teams": {"nodes": [{
                "id": "test-team", "key": "ENG", "name": "Engineering",
                "issues": {
                    "pageInfo": {"hasNextPage": has_next_page, "endCursor": end_cursor},
                    "nodes": [{"identifier": identifier, "title": "An issue"}],
                },
            }]}}}))
        }

        let app = Router::new().route("/graphql", post(issues));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/graphql", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let result =
            preview_linear_with_client(&reqwest::Client::new(), &endpoint, "fixture", "ENG")
                .await
                .unwrap();
        server.abort();
        assert_eq!(result.source_id, "linear:test-team");
        assert_eq!(result.issues.len(), 2);
        assert_eq!(result.issues[0].external_id, "ENG-1");
        assert_eq!(result.issues[1].external_id, "ENG-2");
    }

    #[test]
    fn strict_status_mapping_requires_an_explicit_column_in_the_destination() {
        let destination = Uuid::new_v4();
        let columns = [(destination, "Todo".into(), "Todo".into())];
        let issues = [SyncIssueItem {
            external_id: "ENG-1".into(),
            title: "Issue".into(),
            description: None,
            issue_type: "task".into(),
            priority: "medium".into(),
            status: "Todo".into(),
            labels: vec![],
        }];
        let mut mapping = ImportStatusMapping {
            workflow_revision: 0,
            status_ids: HashMap::new(),
        };
        assert!(matches!(
            validate_import_status_mapping(&mapping, &issues, &columns),
            Err(AppError::BadRequest(_))
        ));
        mapping.status_ids.insert("Todo".into(), Uuid::new_v4());
        assert!(matches!(
            validate_import_status_mapping(&mapping, &issues, &columns),
            Err(AppError::Conflict(_))
        ));
        mapping.status_ids.insert("Todo".into(), destination);
        assert!(validate_import_status_mapping(&mapping, &issues, &columns).is_ok());
    }

    #[test]
    fn blocks_private_and_reserved_ip_ranges() {
        for ip in [
            "0.1.2.3",
            "10.1.2.3",
            "100.64.0.1",
            "127.0.0.1",
            "169.254.1.1",
            "172.16.0.1",
            "192.168.1.1",
            "192.0.2.1",
            "198.18.0.1",
            "203.0.113.1",
            "224.0.0.1",
            "::1",
            "fc00::1",
            "fe80::1",
            "2001:db8::1",
            "3fff::1",
            "3fff:0fff:ffff:ffff:ffff:ffff:ffff:ffff",
        ] {
            assert!(
                !crate::common::outbound::is_public_destination(ip.parse().unwrap()),
                "{ip} must be blocked"
            );
        }
        for ip in ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"] {
            assert!(
                crate::common::outbound::is_public_destination(ip.parse().unwrap()),
                "{ip} should be allowed"
            );
        }
    }

    #[tokio::test]
    async fn rejects_private_jira_hosts_and_url_credentials() {
        assert!(jira_client_for_url(
            Some("http://127.0.0.1:8080"),
            &["https://127.0.0.1:8080".into()]
        )
        .await
        .is_err());
        assert!(jira_client_for_url(
            Some("https://user:pass@127.0.0.1"),
            &["https://127.0.0.1".into()]
        )
        .await
        .is_err());
        assert!(jira_client_for_url(
            Some("https://example.invalid"),
            &["https://127.0.0.1".into()]
        )
        .await
        .is_err());
    }

    #[tokio::test]
    async fn blocks_private_jira_destinations_even_when_allowlisted() {
        let result = jira_client_for_url(
            Some("https://127.0.0.1:8443/jira"),
            &["https://127.0.0.1:8443".into()],
        )
        .await;
        assert!(matches!(result, Err(AppError::Forbidden(_))));
    }

    #[test]
    fn request_origin_must_match_exact_approved_https_origin() {
        let approved = normalize_jira_origin("https://jira.local:443/").unwrap();
        assert_eq!(approved, "https://jira.local");
        assert_eq!(
            jira_request_origin("https://JIRA.local/rest/api"),
            Some(approved)
        );
        assert_ne!(
            jira_request_origin("https://jira.local.evil/rest/api"),
            Some("https://jira.local".into())
        );
        assert!(normalize_jira_origin("http://jira.local").is_none());
        assert!(normalize_jira_origin("https://jira.local/context").is_none());
    }

    #[tokio::test]
    async fn jira_client_does_not_follow_redirects() {
        use axum::{http::StatusCode, routing::get};
        use std::net::SocketAddr;

        let redirected = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = redirected.clone();
        let app = Router::new()
            .route(
                "/start",
                get(|| async { (StatusCode::FOUND, [("location", "/target")]) }),
            )
            .route(
                "/target",
                get(move || {
                    let flag = flag.clone();
                    async move {
                        flag.store(true, std::sync::atomic::Ordering::SeqCst);
                        StatusCode::OK
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address: SocketAddr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = crate::common::outbound::build_pinned_client(
            "jira-test.invalid",
            address,
            reqwest::Client::builder(),
        )
        .unwrap();
        let response = client
            .get(format!("http://jira-test.invalid:{}/start", address.port()))
            .bearer_auth("fixture-secret")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FOUND);
        assert!(!redirected.load(std::sync::atomic::Ordering::SeqCst));
        server.abort();
    }

    #[tokio::test]
    async fn cloud_preview_reads_six_pages_and_preserves_description_text() {
        async fn page(Query(params): Query<HashMap<String, String>>) -> Json<Value> {
            let page = params
                .get("nextPageToken")
                .map(|v| v.parse::<usize>().unwrap())
                .unwrap_or(0);
            let issues: Vec<_> = (1..=100).map(|index| json!({
                "key": format!("SRC-{}", page * 100 + index),
                "fields": {"summary": "Pilot ticket", "description": {
                    "type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Details"}]}]
                }}
            })).collect();
            Json(
                json!({"issues":issues, "nextPageToken":(page < 5).then(|| (page + 1).to_string())}),
            )
        }

        let app = Router::new()
            .route(
                "/rest/api/3/project/SRC",
                get(|| async { Json(json!({"name":"Pilot", "key":"SRC"})) }),
            )
            .route("/rest/api/3/search/jql", get(page));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let result =
            preview_jira_with_client(&reqwest::Client::new(), &base, None, "fixture", "SRC")
                .await
                .unwrap();
        server.abort();
        assert_eq!(result.issues.len(), 600);
        assert_eq!(result.issues[599].external_id, "SRC-600");
        assert_eq!(result.issues[599].description.as_deref(), Some("Details"));
    }
}
