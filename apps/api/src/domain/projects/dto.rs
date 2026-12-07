use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
use validator::Validate;

#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct CreateProjectRequest {
    pub template: Option<String>,
    #[validate(length(
        min = 2,
        max = 100,
        message = "Name must be between 2 and 100 characters"
    ))]
    pub name: String,
    #[validate(length(
        min = 2,
        max = 10,
        message = "Project key must be between 2 and 10 characters"
    ))]
    pub project_key: String,
    pub description: Option<String>,
    /// Optional `#RRGGBB` accent for this project.
    pub theme_color: Option<String>,
    #[serde(default)]
    pub is_private: bool,
}

#[derive(Debug, Deserialize, Validate, ToSchema)]
pub struct UpdateProjectRequest {
    pub name: Option<String>,
    pub description: Option<String>,
    /// Set to a `#RRGGBB` value, or `null` to clear and fall back to workspace branding.
    #[serde(default, deserialize_with = "deserialize_optional_color")]
    pub theme_color: Option<Option<String>>,
    pub is_private: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct StatusSummary {
    pub id: Uuid,
    pub name: String,
    pub category: String,
    pub position: f64,
    pub wip_limit: Option<i32>,
}

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct ProjectResponse {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub name: String,
    pub project_key: String,
    pub description: Option<String>,
    pub theme_color: Option<String>,
    #[serde(default)]
    pub is_private: bool,
    pub issue_counter: i32,
    pub archived_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub statuses: Option<Vec<StatusSummary>>,
}

fn deserialize_optional_color<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

pub fn normalize_theme_color(value: Option<&str>) -> Result<Option<String>, String> {
    let Some(raw) = value.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let color = raw.to_ascii_lowercase();
    if color.len() == 7
        && color.starts_with('#')
        && color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
    {
        Ok(Some(color))
    } else {
        Err("Theme color must be a #RRGGBB hex value".into())
    }
}
