use crate::config::AppConfig;
use sqlx::PgPool;
use std::sync::Arc;
use std::time::Instant;

#[derive(Clone)]
pub struct AppState {
    pub cache: super::cache::Cache,
    pub events: tokio::sync::broadcast::Sender<super::live::LiveEvent>,
    pub presence: Arc<super::live::PresenceRegistry>,
    pub pool: PgPool,
    pub config: Arc<AppConfig>,
    pub rate_limiter: Arc<super::security::RateLimiter>,
    pub started_at: Instant,
}

impl AppState {
    pub fn new(pool: PgPool, config: AppConfig) -> Self {
        Self {
            cache: super::cache::Cache::from_env(),
            events: tokio::sync::broadcast::channel(512).0,
            presence: Arc::new(super::live::PresenceRegistry::default()),
            pool,
            config: Arc::new(config),
            rate_limiter: Arc::new(super::security::RateLimiter::default()),
            started_at: Instant::now(),
        }
    }
}
