use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{
    pool::PoolConnection,
    postgres::{PgAdvisoryLock, PgAdvisoryLockGuard},
    PgPool, Postgres,
};
use std::path::PathBuf;
use tokio::process::Command;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct BackupSettings {
    pub enabled: bool,
    pub interval_hours: i32,
    pub retention_count: i32,
    pub next_run_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateBackupSettings {
    pub enabled: bool,
    pub interval_hours: i32,
    pub retention_count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct BackupRecord {
    pub id: Uuid,
    pub created_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    pub created_by: Option<Uuid>,
    pub trigger: String,
    pub status: String,
    pub filename: Option<String>,
    pub size_bytes: Option<i64>,
    pub error: Option<String>,
}

fn backup_root() -> PathBuf {
    std::env::var_os("BACKUP_LOCAL_PATH")
        .unwrap_or_else(|| "backups".into())
        .into()
}

fn uploads_root() -> PathBuf {
    std::env::var_os("STORAGE_LOCAL_PATH")
        .unwrap_or_else(|| "uploads".into())
        .into()
}

fn require_admin(state: &AppState, user_id: Uuid) -> Result<(), AppError> {
    if state.config.can_manage_instance_backups(user_id) {
        Ok(())
    } else {
        Err(AppError::Forbidden(
            "Instance backup administrator access required".into(),
        ))
    }
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/settings", get(read_settings).put(update_settings))
        .route("/", get(list_backups).post(run_backup))
        .route("/{id}/download", get(download_backup))
}

pub async fn run(pool: PgPool, database_url: String) {
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        if let Err(error) = maybe_run_scheduled(&pool, &database_url).await {
            tracing::warn!("Scheduled backup check failed: {error}");
        }
    }
}

async fn maybe_run_scheduled(pool: &PgPool, database_url: &str) -> Result<(), AppError> {
    let Some(_lock) = acquire_backup_lock(pool).await? else {
        return Ok(());
    };
    recover_interrupted_backups(pool).await?;
    let settings = load_settings(pool).await?;
    let Some(next_run_at) = settings.next_run_at else {
        return Ok(());
    };
    if !settings.enabled || next_run_at > Utc::now() {
        return Ok(());
    }
    let retry_hours = match create_backup(pool, database_url, None, "scheduled").await {
        Ok(_) => i64::from(settings.interval_hours),
        Err(error) => {
            tracing::error!("Scheduled backup failed: {error}");
            1
        }
    };
    sqlx::query(
        "UPDATE system_backup_settings
         SET next_run_at = $1, updated_at = NOW()
         WHERE id = TRUE AND enabled AND next_run_at = $2",
    )
    .bind(Utc::now() + Duration::hours(retry_hours))
    .bind(next_run_at)
    .execute(pool)
    .await?;
    Ok(())
}

async fn acquire_backup_lock(
    pool: &PgPool,
) -> Result<Option<PgAdvisoryLockGuard<PoolConnection<Postgres>>>, AppError> {
    let mut connection = pool.acquire().await?;
    // Close the session if lock acquisition is cancelled before its result is known.
    connection.close_on_drop();
    Ok(PgAdvisoryLock::new("kanbrix.instance-backup")
        .try_acquire(connection)
        .await?
        .left())
}

async fn recover_interrupted_backups(pool: &PgPool) -> Result<(), AppError> {
    // The caller holds the instance lock, so no worker can own these records.
    let interrupted: Vec<Uuid> = sqlx::query_scalar(
        "UPDATE system_backups SET status = 'failed', finished_at = NOW(),
             error = 'Backup was interrupted'
         WHERE status = 'running' RETURNING id",
    )
    .fetch_all(pool)
    .await?;
    for id in interrupted {
        let root = backup_root();
        let _ = tokio::fs::remove_dir_all(root.join(format!(".work-{id}"))).await;
        let _ = tokio::fs::remove_file(root.join(format!("{id}.tar.gz"))).await;
    }
    Ok(())
}

async fn load_settings(pool: &PgPool) -> Result<BackupSettings, AppError> {
    Ok(sqlx::query_as(
        "SELECT enabled, interval_hours, retention_count, next_run_at, updated_at
         FROM system_backup_settings
         WHERE id = TRUE",
    )
    .fetch_one(pool)
    .await?)
}

async fn read_settings(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<BackupSettings>, AppError> {
    require_admin(&state, user.id)?;
    Ok(Json(load_settings(&state.pool).await?))
}

async fn update_settings(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(body): Json<UpdateBackupSettings>,
) -> Result<Json<BackupSettings>, AppError> {
    require_admin(&state, user.id)?;
    if ![6, 12, 24, 168].contains(&body.interval_hours) {
        return Err(AppError::BadRequest(
            "Interval must be 6, 12, 24, or 168 hours".into(),
        ));
    }
    if !(1..=30).contains(&body.retention_count) {
        return Err(AppError::BadRequest(
            "Retention must be between 1 and 30 backups".into(),
        ));
    }
    let next_run_at = if body.enabled {
        Some(Utc::now() + Duration::hours(body.interval_hours as i64))
    } else {
        None
    };
    sqlx::query(
        "UPDATE system_backup_settings
         SET enabled = $1,
             interval_hours = $2,
             retention_count = $3,
             next_run_at = $4,
             updated_at = NOW(),
             updated_by = $5
         WHERE id = TRUE",
    )
    .bind(body.enabled)
    .bind(body.interval_hours)
    .bind(body.retention_count)
    .bind(next_run_at)
    .bind(user.id)
    .execute(&state.pool)
    .await?;
    Ok(Json(load_settings(&state.pool).await?))
}

async fn list_backups(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<BackupRecord>>, AppError> {
    require_admin(&state, user.id)?;
    let rows = sqlx::query_as(
        "SELECT id, created_at, finished_at, created_by, trigger, status, filename, size_bytes, error
         FROM system_backups
         ORDER BY created_at DESC
         LIMIT 50",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

async fn run_backup(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<BackupRecord>), AppError> {
    require_admin(&state, user.id)?;
    let Some(_lock) = acquire_backup_lock(&state.pool).await? else {
        return Err(AppError::Conflict("A backup is already running".into()));
    };
    recover_interrupted_backups(&state.pool).await?;
    let record = create_backup(
        &state.pool,
        &state.config.database_url,
        Some(user.id),
        "manual",
    )
    .await?;
    Ok((StatusCode::CREATED, Json(record)))
}

async fn download_backup(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Response, AppError> {
    require_admin(&state, user.id)?;
    let row: (String, Option<String>, Option<String>) = sqlx::query_as(
        "SELECT status, filename, storage_key
         FROM system_backups
         WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Backup unavailable".into()))?;
    let (status, filename, storage_key) = row;
    if status != "ready" {
        return Err(AppError::BadRequest(
            "Backup is not ready to download".into(),
        ));
    }
    let (Some(filename), Some(storage_key)) = (filename, storage_key) else {
        return Err(AppError::NotFound("Backup file metadata missing".into()));
    };
    let path = backup_root().join(storage_key);
    let file = tokio::fs::File::open(&path)
        .await
        .map_err(|_| AppError::NotFound("Backup file missing".into()))?;
    let stream = tokio_util::io::ReaderStream::new(file);
    let encoded: String = filename.bytes().map(|b| format!("%{b:02X}")).collect();
    Ok((
        [
            (header::CONTENT_TYPE, "application/gzip".to_owned()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename*=UTF-8''{encoded}"),
            ),
            (header::CACHE_CONTROL, "private, no-store".into()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".into()),
        ],
        Body::from_stream(stream),
    )
        .into_response())
}

async fn create_backup(
    pool: &PgPool,
    database_url: &str,
    created_by: Option<Uuid>,
    trigger: &str,
) -> Result<BackupRecord, AppError> {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO system_backups (id, created_by, trigger, status)
         VALUES ($1, $2, $3, 'running')",
    )
    .bind(id)
    .bind(created_by)
    .bind(trigger)
    .execute(pool)
    .await?;

    match build_backup_archive(id, database_url).await {
        Ok((filename, storage_key, size_bytes)) => {
            sqlx::query(
                "UPDATE system_backups
                 SET status = 'ready',
                     finished_at = NOW(),
                     filename = $2,
                     storage_key = $3,
                     size_bytes = $4,
                     error = NULL
                 WHERE id = $1",
            )
            .bind(id)
            .bind(&filename)
            .bind(&storage_key)
            .bind(size_bytes)
            .execute(pool)
            .await?;
            if let Err(error) = prune_backups(pool).await {
                tracing::warn!("Backup prune failed: {error}");
            }
        }
        Err(error) => {
            let message = error.to_string();
            sqlx::query(
                "UPDATE system_backups
                 SET status = 'failed',
                     finished_at = NOW(),
                     error = $2
                 WHERE id = $1",
            )
            .bind(id)
            .bind(&message)
            .execute(pool)
            .await?;
            return Err(error);
        }
    }

    Ok(sqlx::query_as(
        "SELECT id, created_at, finished_at, created_by, trigger, status, filename, size_bytes, error
         FROM system_backups
         WHERE id = $1",
    )
    .bind(id)
    .fetch_one(pool)
    .await?)
}

async fn build_backup_archive(
    id: Uuid,
    database_url: &str,
) -> Result<(String, String, i64), AppError> {
    let root = backup_root();
    let work = root.join(format!(".work-{id}"));
    let filename = format!(
        "kanbrix-backup-{}.tar.gz",
        Utc::now().format("%Y%m%dT%H%M%SZ")
    );
    let storage_key = format!("{id}.tar.gz");
    let archive_path = root.join(&storage_key);

    tokio::fs::create_dir_all(&root)
        .await
        .map_err(|e| AppError::Internal(format!("Backup directory unavailable: {e}")))?;
    if work.exists() {
        tokio::fs::remove_dir_all(&work)
            .await
            .map_err(|e| AppError::Internal(format!("Could not reset backup workspace: {e}")))?;
    }
    tokio::fs::create_dir_all(&work)
        .await
        .map_err(|e| AppError::Internal(format!("Could not create backup workspace: {e}")))?;

    let dump_path = work.join("database.dump");
    let uploads_archive = work.join("uploads.tar.gz");
    let meta_path = work.join("meta.json");

    let mut pg_dump = Command::new("pg_dump");
    pg_dump
        .kill_on_drop(true)
        .arg("--format=custom")
        .arg("--no-owner")
        .arg("--no-acl")
        .arg("--file")
        .arg(&dump_path);
    if let Ok(mut parsed) = reqwest::Url::parse(database_url) {
        if let Some(password) = parsed.password().map(str::to_owned) {
            let _ = parsed.set_password(None);
            pg_dump.env("PGPASSWORD", password);
        }
        pg_dump.arg("--dbname").arg(parsed.as_str());
    } else {
        pg_dump.arg("--dbname").arg(database_url);
    }
    let dump_status = pg_dump
        .status()
        .await
        .map_err(|e| {
            AppError::Internal(format!(
                "pg_dump is unavailable. Install PostgreSQL client tools: {e}"
            ))
        })?;
    if !dump_status.success() {
        let _ = tokio::fs::remove_dir_all(&work).await;
        return Err(AppError::Internal(
            "pg_dump failed while creating the database backup".into(),
        ));
    }

    let uploads = uploads_root();
    let uploads_source = if uploads.exists() {
        uploads
    } else {
        let empty = work.join("empty-uploads");
        tokio::fs::create_dir_all(&empty)
            .await
            .map_err(|e| AppError::Internal(format!("Could not stage empty uploads: {e}")))?;
        empty
    };
    let status = Command::new("tar")
        .kill_on_drop(true)
        .arg("-czf")
        .arg(&uploads_archive)
        .arg("-C")
        .arg(&uploads_source)
        .arg(".")
        .status()
        .await
        .map_err(|e| AppError::Internal(format!("tar is unavailable: {e}")))?;
    if !status.success() {
        let _ = tokio::fs::remove_dir_all(&work).await;
        return Err(AppError::Internal(
            "Could not archive attachment uploads".into(),
        ));
    }

    let meta = serde_json::json!({
        "id": id,
        "created_at": Utc::now(),
        "format": "kanbrix-instance-v1",
        "contains": ["database.dump", "uploads.tar.gz"],
    });
    tokio::fs::write(&meta_path, serde_json::to_vec_pretty(&meta).unwrap())
        .await
        .map_err(|e| AppError::Internal(format!("Could not write backup metadata: {e}")))?;

    let status = Command::new("tar")
        .kill_on_drop(true)
        .arg("-czf")
        .arg(&archive_path)
        .arg("-C")
        .arg(&work)
        .arg("database.dump")
        .arg("uploads.tar.gz")
        .arg("meta.json")
        .status()
        .await
        .map_err(|e| AppError::Internal(format!("tar is unavailable: {e}")))?;
    let _ = tokio::fs::remove_dir_all(&work).await;
    if !status.success() {
        let _ = tokio::fs::remove_file(&archive_path).await;
        return Err(AppError::Internal(
            "Could not package the backup archive".into(),
        ));
    }

    let size_bytes = tokio::fs::metadata(&archive_path)
        .await
        .map_err(|e| AppError::Internal(format!("Could not read backup size: {e}")))?
        .len() as i64;

    Ok((filename, storage_key, size_bytes))
}

async fn prune_backups(pool: &PgPool) -> Result<(), AppError> {
    let retention: i32 =
        sqlx::query_scalar("SELECT retention_count FROM system_backup_settings WHERE id = TRUE")
            .fetch_one(pool)
            .await?;
    let stale: Vec<(Uuid, Option<String>)> = sqlx::query_as(
        "SELECT id, storage_key
         FROM system_backups
         WHERE status = 'ready'
         ORDER BY created_at DESC
         OFFSET $1",
    )
    .bind(retention)
    .fetch_all(pool)
    .await?;
    for (id, storage_key) in stale {
        if let Some(key) = storage_key {
            let _ = tokio::fs::remove_file(backup_root().join(key)).await;
        }
        sqlx::query("DELETE FROM system_backups WHERE id = $1")
            .bind(id)
            .execute(pool)
            .await?;
    }
    let failed: Vec<(Uuid, Option<String>)> = sqlx::query_as(
        "SELECT id, storage_key
         FROM system_backups
         WHERE status = 'failed'
           AND created_at < NOW() - INTERVAL '7 days'",
    )
    .fetch_all(pool)
    .await?;
    for (id, storage_key) in failed {
        if let Some(key) = storage_key {
            let _ = tokio::fs::remove_file(backup_root().join(key)).await;
        }
        sqlx::query("DELETE FROM system_backups WHERE id = $1")
            .bind(id)
            .execute(pool)
            .await?;
    }
    Ok(())
}
