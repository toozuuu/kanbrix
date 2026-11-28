use axum::Router;
use rusttrack_api::{common::state::AppState, config::AppConfig, routes::create_router};
use sqlx::{postgres::PgPoolOptions, PgPool};
use uuid::Uuid;

pub struct Fixture {
    pub user_id: Uuid,
    pub token: String,
    pub workspace_id: Uuid,
    pub issue_id: Uuid,
}

pub async fn test_pool() -> PgPool {
    let url = std::env::var("DATABASE_URL")
        .expect("integration tests require the CI PostgreSQL DATABASE_URL");
    let parsed = reqwest::Url::parse(&url).expect("DATABASE_URL must be a valid PostgreSQL URL");
    assert!(
        parsed.path().trim_start_matches('/').ends_with("_test"),
        "refusing endpoint tests unless DATABASE_URL names a *_test database"
    );
    PgPoolOptions::new()
        .max_connections(4)
        .connect(&url)
        .await
        .expect("CI PostgreSQL test database must be available and migrated")
}

pub fn test_router(pool: PgPool) -> Router {
    let database_url = std::env::var("DATABASE_URL").expect("DATABASE_URL is set by CI");
    let config = AppConfig {
        app_env: "test".into(),
        server_host: "127.0.0.1".into(),
        server_port: 0,
        client_origin: "http://localhost".into(),
        database_url,
        session_ttl_hours: 1,
        cookie_secure: false,
    };
    create_router(AppState::new(pool, config))
}

pub async fn fixture(pool: &PgPool, role: &str) -> Fixture {
    let user_id = Uuid::new_v4();
    let token = format!("endpoint-test-{user_id}");
    let workspace_id = Uuid::new_v4();
    let project_id = Uuid::new_v4();
    let status_id = Uuid::new_v4();
    let issue_id = Uuid::new_v4();

    sqlx::query("INSERT INTO users(id,name,email,password_hash) VALUES($1,$2,$3,'test-hash')")
        .bind(user_id)
        .bind("Endpoint Test User")
        .bind(format!("{user_id}@endpoint-test.invalid"))
        .execute(pool)
        .await
        .unwrap();
    add_session(pool, user_id, &token).await;
    sqlx::query("INSERT INTO workspaces(id,name,slug,owner_id) VALUES($1,'Endpoint Test',$2,$3)")
        .bind(workspace_id)
        .bind(format!("endpoint-test-{workspace_id}"))
        .bind(user_id)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,$3)")
        .bind(workspace_id)
        .bind(user_id)
        .bind(role)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO projects(id,workspace_id,name,project_key) VALUES($1,$2,'Endpoint Test','TST')")
        .bind(project_id)
        .bind(workspace_id)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO issue_statuses(id,project_id,name,category) VALUES($1,$2,'Open','Todo')",
    )
    .bind(status_id)
    .bind(project_id)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO issues(id,project_id,issue_number,title,status_id,reporter_id) VALUES($1,$2,1,'Endpoint test issue',$3,$4)")
        .bind(issue_id)
        .bind(project_id)
        .bind(status_id)
        .bind(user_id)
        .execute(pool)
        .await
        .unwrap();

    Fixture {
        user_id,
        token,
        workspace_id,
        issue_id,
    }
}

pub async fn add_session(pool: &PgPool, user_id: Uuid, token: &str) {
    sqlx::query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,$3)")
        .bind(user_id)
        .bind(rusttrack_api::common::auth::hash_token(token))
        .bind(chrono::Utc::now() + chrono::Duration::hours(1))
        .execute(pool)
        .await
        .unwrap();
}

pub async fn cleanup(pool: &PgPool, fixtures: &[Fixture]) {
    for fixture in fixtures {
        sqlx::query("DELETE FROM workspaces WHERE id=$1")
            .bind(fixture.workspace_id)
            .execute(pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM users WHERE id=$1")
            .bind(fixture.user_id)
            .execute(pool)
            .await
            .unwrap();
    }
}
