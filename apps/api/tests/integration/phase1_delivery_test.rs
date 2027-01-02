use axum::{
    http::{Method, StatusCode},
    Router,
};
use chrono::{Duration, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;
use uuid::Uuid;

use crate::support::{fixture, json_request, test_pool, test_router};

async fn create_repo(pool: &PgPool, ws_id: Uuid, project_id: Uuid, user_id: Uuid) -> Uuid {
    let repo_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO repositories (id, workspace_id, project_id, name, slug, default_branch, visibility, created_by)
         VALUES ($1, $2, $3, 'delivery-repo', $4, 'main', 'private', $5)",
    )
    .bind(repo_id)
    .bind(ws_id)
    .bind(project_id)
    .bind(format!("delivery-repo-{}", Uuid::new_v4().simple()))
    .bind(user_id)
    .execute(pool)
    .await
    .unwrap();
    repo_id
}

async fn setup_done_status(pool: &PgPool, project_id: Uuid) -> Uuid {
    if let Some(existing) = sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM issue_statuses WHERE project_id=$1 AND lower(category)='done' LIMIT 1",
    )
    .bind(project_id)
    .fetch_optional(pool)
    .await
    .unwrap()
    {
        return existing;
    }
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO issue_statuses (id, project_id, name, category, position) VALUES ($1,$2,'Done','Done',99)",
    )
    .bind(id)
    .bind(project_id)
    .execute(pool)
    .await
    .unwrap();
    id
}

#[tokio::test]
async fn phase1b_durable_ci_queue_and_concurrency_limit() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let repo_id = create_repo(&pool, f.workspace_id, project_id, f.user_id).await;

    // Configure automatic CI with max_concurrent_runs = 1
    let saved = json_request(
        &app,
        &f.token,
        Method::PUT,
        &format!("/api/v1/repositories/{repo_id}/automatic-ci"),
        json!({
            "enabled": true,
            "on_push": true,
            "on_pr": true,
            "branch_pattern": "feat/*",
            "path_prefix": "",
            "revision": 0,
            "max_concurrent_runs": 1
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(saved["max_concurrent_runs"], 1);
    assert_eq!(saved["revision"], 1);

    // Enqueue two durable trigger events on two different branches
    let sha_a = "1111111111111111111111111111111111111111";
    let sha_b = "2222222222222222222222222222222222222222";
    for (branch, sha, key) in [
        ("feat/one", sha_a, "1-feat/one-sha-a"),
        ("feat/two", sha_b, "1-feat/two-sha-b"),
    ] {
        sqlx::query(
            "INSERT INTO ci_trigger_events (repository_id, event_key, event_type, git_ref, commit_sha)
             VALUES ($1, $2, 'push', $3, $4)",
        )
        .bind(repo_id)
        .bind(key)
        .bind(branch)
        .bind(sha)
        .execute(&pool)
        .await
        .unwrap();
    }
    // Drain both via durable trigger processor
    assert!(
        kanbrix_api::domain::actions::automatic::process_one_trigger(&pool)
            .await
            .unwrap()
    );
    assert!(
        kanbrix_api::domain::actions::automatic::process_one_trigger(&pool)
            .await
            .unwrap()
    );

    // Events endpoint lists both processed events
    let events = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/repositories/{repo_id}/automatic-ci/events"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(events.as_array().unwrap().len(), 2);
    assert!(events
        .as_array()
        .unwrap()
        .iter()
        .all(|e| e["status"] == "processed"));

    // Register two isolated-ci runners; max_concurrent_runs=1 allows only 1 in_progress at a time
    let r1 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/runners", f.workspace_id),
        json!({ "name": "iso-1", "labels": ["isolated-ci"] }),
        StatusCode::CREATED,
    )
    .await;
    let r2 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/runners", f.workspace_id),
        json!({ "name": "iso-2", "labels": ["isolated-ci"] }),
        StatusCode::CREATED,
    )
    .await;

    let first_claim = json_request(
        &app,
        r1["token"].as_str().unwrap(),
        Method::POST,
        "/api/v1/runners/poll",
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(
        first_claim.is_object(),
        "First isolated runner should claim first job"
    );

    // Second runner cannot claim second job while first run is in_progress (max_concurrent_runs = 1)
    let second_claim = json_request(
        &app,
        r2["token"].as_str().unwrap(),
        Method::POST,
        "/api/v1/runners/poll",
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(
        second_claim.is_null(),
        "Second automatic run must wait due to max_concurrent_runs=1"
    );

    // Complete first job -> second runner can now claim the queued job
    let first_job_id = first_claim["id"].as_str().unwrap();
    json_request(
        &app,
        r1["token"].as_str().unwrap(),
        Method::POST,
        &format!("/api/v1/runners/jobs/{first_job_id}/complete"),
        json!({ "status": "success", "logs": "ok", "exit_code": 0 }),
        StatusCode::OK,
    )
    .await;

    let next_claim = json_request(
        &app,
        r2["token"].as_str().unwrap(),
        Method::POST,
        "/api/v1/runners/poll",
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(
        next_claim.is_object(),
        "Second automatic run should become claimable once first run completes"
    );
}

#[tokio::test]
async fn phase1c_and_1d_multi_installation_rollback_customer_confirmation_and_three_org_rollout() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let done_id = setup_done_status(&pool, project_id).await;
    let initial_status_id: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_ne!(initial_status_id, done_id);

    // Create 3 customer organizations (Org 1: verified fixed, Org 2: fix available / opted out, Org 3: stale >30d)
    let org1 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/customer-orgs", f.workspace_id),
        json!({ "name": "Acme Corp", "domains": ["acme.test"] }),
        StatusCode::CREATED,
    )
    .await;
    let org2 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/customer-orgs", f.workspace_id),
        json!({ "name": "Beta LLC", "domains": ["beta.test"] }),
        StatusCode::CREATED,
    )
    .await;
    let org3 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/customer-orgs", f.workspace_id),
        json!({ "name": "Gamma Inc", "domains": ["gamma.test"] }),
        StatusCode::CREATED,
    )
    .await;
    let org1_id = Uuid::parse_str(org1["id"].as_str().unwrap()).unwrap();
    let org2_id = Uuid::parse_str(org2["id"].as_str().unwrap()).unwrap();
    let org3_id = Uuid::parse_str(org3["id"].as_str().unwrap()).unwrap();

    // Link issue to org1 and configure portal
    sqlx::query(
        "UPDATE issues SET customer_org_id=$1, reporter_email='alice@acme.test' WHERE id=$2",
    )
    .bind(org1_id)
    .bind(f.issue_id)
    .execute(&pool)
    .await
    .unwrap();

    // Enable multi-installation resolution policy
    json_request(
        &app,
        &f.token,
        Method::PUT,
        &format!("/api/v1/issues/{}/resolution-policy", f.issue_id),
        json!({
            "enabled": true,
            "product": "Kanbrix Server",
            "release_line": "1.4",
            "require_all_installations": true
        }),
        StatusCode::OK,
    )
    .await;

    let now = Utc::now();
    // 1. Staging verified fixed must NOT close the issue
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org1_id,
            "product": "Kanbrix Server",
            "environment": "staging",
            "release_line": "1.4",
            "installed": "1.4.2",
            "fixed_version": "1.4.2",
            "outcome": "verified fixed",
            "source": "manual",
            "observed_at": now,
            "published": false
        }),
        StatusCode::OK,
    )
    .await;
    let cur_status: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        cur_status, initial_status_id,
        "Staging verification cannot close issue"
    );

    // 2. Org 1 has two production release lines: 1.4 (verified fixed) and 1.3 (affected) -> still open
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org1_id,
            "product": "Kanbrix Server",
            "environment": "production",
            "release_line": "1.3",
            "installed": "1.3.9",
            "fixed_version": "1.3.10",
            "outcome": "affected",
            "source": "manual",
            "observed_at": now,
            "published": true
        }),
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org1_id,
            "product": "Kanbrix Server",
            "environment": "production",
            "release_line": "1.4",
            "installed": "1.4.2",
            "fixed_version": "1.4.2",
            "outcome": "verified fixed",
            "source": "manual",
            "observed_at": now,
            "published": true
        }),
        StatusCode::OK,
    )
    .await;
    let cur_status2: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        cur_status2, initial_status_id,
        "require_all_installations keeps issue open while 1.3 is still affected"
    );

    // 3. Verify 1.3 backport -> now ALL org1 production installations are verified fixed -> auto-closes to Done!
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org1_id,
            "product": "Kanbrix Server",
            "environment": "production",
            "release_line": "1.3",
            "installed": "1.3.10",
            "fixed_version": "1.3.10",
            "outcome": "verified fixed",
            "source": "manual",
            "observed_at": now + Duration::seconds(5),
            "published": true
        }),
        StatusCode::OK,
    )
    .await;
    let closed_status: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        closed_status, done_id,
        "Issue should auto-close once all installations are verified fixed"
    );

    // 4. Rollback on 1.4 restores initial_status_id without erasing history
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org1_id,
            "product": "Kanbrix Server",
            "environment": "production",
            "release_line": "1.4",
            "installed": "1.4.1",
            "fixed_version": "1.4.2",
            "outcome": "rolled back",
            "source": "manual",
            "observed_at": now + Duration::seconds(10),
            "published": true
        }),
        StatusCode::OK,
    )
    .await;
    let rolled_status: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        rolled_status, initial_status_id,
        "Rollback restores prior status"
    );

    // Immutable delivery timeline retains all events including rollback
    let timeline = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/issues/{}/delivery", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let kinds: Vec<&str> = timeline
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["kind"].as_str())
        .collect();
    assert!(
        kinds.contains(&"Rollback"),
        "Timeline must retain rollback history"
    );
    assert!(
        kinds.contains(&"Verification"),
        "Timeline must retain verification history"
    );

    // 5. Three-organization rollout: Org 2 = fix available, Org 3 = stale >30d -> current_status = unknown
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org2_id,
            "product": "Kanbrix Server",
            "environment": "production",
            "release_line": "1.4",
            "installed": "1.4.0",
            "fixed_version": "1.4.2",
            "outcome": "fix available",
            "source": "manual",
            "observed_at": now,
            "published": false
        }),
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        json!({
            "operation_id": Uuid::new_v4(),
            "organization_id": org3_id,
            "product": "Kanbrix Server",
            "environment": "production",
            "release_line": "1.4",
            "installed": "1.4.2",
            "fixed_version": "1.4.2",
            "outcome": "verified fixed",
            "source": "import",
            "observed_at": now - Duration::days(35),
            "published": false
        }),
        StatusCode::OK,
    )
    .await;
    let reports = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/issues/{}/installations", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let org3_row = reports
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["organization"] == "Gamma Inc")
        .unwrap();
    assert_eq!(
        org3_row["current_status"], "unknown",
        "Stale >30d report must be unknown"
    );

    // 6. Phase 1D: Preference-aware customer notifications + deduplication by operation_id
    json_request(
        &app,
        &f.token,
        Method::PUT,
        &format!(
            "/api/v1/workspaces/{}/customer-orgs/{org2_id}/notification-preferences",
            f.workspace_id
        ),
        json!({
            "channel": "email",
            "enabled": false,
            "recipient_email": "ops@beta.test"
        }),
        StatusCode::OK,
    )
    .await;

    let op_id = Uuid::new_v4();
    let preview = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/customer-notifications", f.issue_id),
        json!({
            "operation_id": op_id,
            "organization_id": org2_id,
            "event_kind": "fix available",
            "subject": "Fix 1.4.2 available",
            "body": "Upgrade to 1.4.2 at your convenience.",
            "preview": true
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(preview["will_suppress"], true);

    let sent1 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/customer-notifications", f.issue_id),
        json!({
            "operation_id": op_id,
            "organization_id": org2_id,
            "event_kind": "fix available",
            "subject": "Fix 1.4.2 available",
            "body": "Upgrade to 1.4.2 at your convenience.",
            "preview": false
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(sent1["status"], "suppressed");

    // Replay same operation_id returns identical record without duplicate insert
    let sent2 = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/customer-notifications", f.issue_id),
        json!({
            "operation_id": op_id,
            "organization_id": org2_id,
            "event_kind": "fix available",
            "subject": "Fix 1.4.2 available",
            "body": "Upgrade to 1.4.2 at your convenience.",
            "preview": false
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(sent1["id"], sent2["id"]);

    // 7. Customer portal confirm-fix & still-broken flow
    let slug = format!("portal-{}", Uuid::new_v4().simple());
    json_request(
        &app,
        &f.token,
        Method::PUT,
        &format!("/api/v1/projects/{project_id}/portal"),
        json!({
            "slug": slug,
            "title": "Acme Support",
            "enabled": true,
            "allow_signup": true
        }),
        StatusCode::OK,
    )
    .await;
    let reg = json_request(
        &app,
        "",
        Method::POST,
        &format!("/api/v1/portal/{slug}/auth/register"),
        json!({ "name": "Alice", "email": "alice@acme.test", "password": "Password123!" }),
        StatusCode::CREATED,
    )
    .await;
    let portal_token = reg["token"].as_str().unwrap();

    // Move issue to Done then customer reports "Still broken" -> reopens & records confirmation event
    sqlx::query("UPDATE issues SET status_id=$1 WHERE id=$2")
        .bind(done_id)
        .bind(f.issue_id)
        .execute(&pool)
        .await
        .unwrap();

    let broken = json_request(
        &app,
        portal_token,
        Method::POST,
        &format!("/api/v1/portal/{slug}/requests/{}/confirm-fix", f.issue_id),
        json!({ "confirmed": false, "note": "Still fails after refresh" }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(broken["reopened"], true);
    assert_eq!(broken["status"], "reopened");

    let detail = json_request(
        &app,
        portal_token,
        Method::GET,
        &format!("/api/v1/portal/{slug}/requests/{}", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(!detail["delivery_confirmations"]
        .as_array()
        .unwrap()
        .is_empty());
}
