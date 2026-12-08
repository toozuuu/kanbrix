use std::time::Instant;

use axum::{
    extract::State,
    http::{header, HeaderValue, StatusCode},
    response::IntoResponse,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use utoipa::ToSchema;

use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};

#[derive(Debug, Serialize, ToSchema)]
pub struct DatabaseStatus {
    pub status: &'static str,
    pub latency_ms: u64,
    pub pool_size: u32,
    pub idle_connections: usize,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct CacheStatus {
    pub status: &'static str,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct SystemStatusResponse {
    pub status: &'static str,
    pub checked_at: DateTime<Utc>,
    pub uptime_seconds: u64,
    pub api_version: &'static str,
    pub environment: String,
    pub storage_backend: String,
    pub realtime_subscribers: usize,
    pub database: DatabaseStatus,
    pub cache: CacheStatus,
}

#[utoipa::path(
    get,
    path = "/api/v1/system/status",
    responses((status = 200, body = SystemStatusResponse)),
    tag = "system"
)]
pub async fn get_status(
    _auth_user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<SystemStatusResponse>, AppError> {
    let db_start = Instant::now();
    let db_ok = sqlx::query("SELECT 1").execute(&state.pool).await.is_ok();
    let db_latency_ms = db_start.elapsed().as_millis() as u64;

    let cache_status = state.cache.status().await;
    let overall = if db_ok && cache_status != "degraded" {
        "operational"
    } else {
        "degraded"
    };

    let storage_backend = std::env::var("STORAGE_BACKEND")
        .ok()
        .map(|v| v.trim().to_ascii_lowercase())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "local".to_string());

    Ok(Json(SystemStatusResponse {
        status: overall,
        checked_at: Utc::now(),
        uptime_seconds: state.started_at.elapsed().as_secs(),
        api_version: env!("CARGO_PKG_VERSION"),
        environment: state.config.app_env.clone(),
        storage_backend,
        realtime_subscribers: state.events.receiver_count(),
        database: DatabaseStatus {
            status: if db_ok { "connected" } else { "unavailable" },
            latency_ms: db_latency_ms,
            pool_size: state.pool.size(),
            idle_connections: state.pool.num_idle(),
        },
        cache: CacheStatus {
            status: cache_status,
        },
    }))
}

pub async fn get_metrics(State(state): State<AppState>) -> impl IntoResponse {
    let db_up = i32::from(sqlx::query("SELECT 1").execute(&state.pool).await.is_ok());
    let uptime = state.started_at.elapsed().as_secs();
    let pool_size = state.pool.size();
    let pool_idle = state.pool.num_idle();
    let subscribers = state.events.receiver_count();

    let body = format!(
        "# HELP kanbrix_uptime_seconds Process uptime in seconds.\n\
         # TYPE kanbrix_uptime_seconds gauge\n\
         kanbrix_uptime_seconds {uptime}\n\
         # HELP kanbrix_db_up Whether PostgreSQL responded to SELECT 1.\n\
         # TYPE kanbrix_db_up gauge\n\
         kanbrix_db_up {db_up}\n\
         # HELP kanbrix_db_pool_size Total PostgreSQL connections in the pool.\n\
         # TYPE kanbrix_db_pool_size gauge\n\
         kanbrix_db_pool_size {pool_size}\n\
         # HELP kanbrix_db_pool_idle Idle PostgreSQL connections in the pool.\n\
         # TYPE kanbrix_db_pool_idle gauge\n\
         kanbrix_db_pool_idle {pool_idle}\n\
         # HELP kanbrix_realtime_subscribers Active WebSocket board subscribers.\n\
         # TYPE kanbrix_realtime_subscribers gauge\n\
         kanbrix_realtime_subscribers {subscribers}\n"
    );

    (
        StatusCode::OK,
        [(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
        )],
        body,
    )
}
