use axum::{
    body::{to_bytes, Body},
    http::{header, Method, Request, StatusCode},
    Router,
};
use chrono::{Duration, Utc};
use serde_json::{json, Value};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

use crate::support::{add_session, fixture, json_request, test_pool, test_router};

struct DeployFixture {
    project_id: Uuid,
    repo_id: Uuid,
    issue_id: Uuid,
    owner_token: String,
    owner_email: String,
    runner_token: String,
    runner2_token: String,
}

async fn setup_deploy_fixture(pool: &PgPool, app: &Router) -> DeployFixture {
    let f = fixture(pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id = $1")
        .bind(f.issue_id)
        .fetch_one(pool)
        .await
        .unwrap();
    let owner_email: String = sqlx::query_scalar("SELECT email FROM users WHERE id = $1")
        .bind(f.user_id)
        .fetch_one(pool)
        .await
        .unwrap();

    let repo_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO repositories (id, workspace_id, project_id, name, slug, default_branch, visibility, created_by)
         VALUES ($1, $2, $3, 'app-repo', $4, 'main', 'private', $5)",
    )
    .bind(repo_id)
    .bind(f.workspace_id)
    .bind(project_id)
    .bind(format!("app-repo-{}", Uuid::new_v4().simple()))
    .bind(f.user_id)
    .execute(pool)
    .await
    .unwrap();

    // Register two workspace runners
    let r1 = json_request(
        app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/runners", f.workspace_id),
        json!({ "name": "runner-1", "labels": ["linux", "deploy"] }),
        StatusCode::CREATED,
    )
    .await;
    let r2 = json_request(
        app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/runners", f.workspace_id),
        json!({ "name": "runner-2", "labels": ["linux", "deploy"] }),
        StatusCode::CREATED,
    )
    .await;

    // Configure protected 'production' environment
    json_request(
        app,
        &f.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/deployment-environments"),
        json!({
            "name": "Production",
            "slug": "production",
            "is_protected": true,
            "require_change_request": true,
            "require_approval": true,
            "require_checks": true,
            "enforce_freezes": true,
            "required_check_contexts": ["ci/test"]
        }),
        StatusCode::CREATED,
    )
    .await;

    DeployFixture {
        project_id,
        repo_id,
        issue_id: f.issue_id,
        owner_token: f.token,
        owner_email,
        runner_token: r1["token"].as_str().unwrap().to_owned(),
        runner2_token: r2["token"].as_str().unwrap().to_owned(),
    }
}

async fn runner_poll(app: &Router, runner_token: &str) -> Value {
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/runners/poll")
                .header(header::AUTHORIZATION, format!("Bearer {runner_token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bytes = to_bytes(resp.into_body(), 64 * 1024).await.unwrap();
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
async fn phase1a_freeze_after_enqueue_blocks_pickup_and_does_not_starve_tests() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let fx = setup_deploy_fixture(&pool, &app).await;
    let sha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    // Mark required check passing
    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/repositories/{}/statuses/{sha}", fx.repo_id),
        json!({ "context": "ci/test", "state": "success", "description": "All tests green" }),
        StatusCode::OK,
    )
    .await;

    // Create normal change request bound to commit SHA and approve it
    json_request(
        &app,
        &fx.owner_token,
        Method::PUT,
        &format!(
            "/api/v1/projects/{}/issues/{}/change",
            fx.project_id, fx.issue_id
        ),
        json!({
            "change_type": "normal",
            "risk_level": "medium",
            "impact": "low",
            "repository_id": fx.repo_id,
            "commit_sha": sha,
            "target_environment": "production"
        }),
        StatusCode::OK,
    )
    .await;

    let approval = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/issues/{}/approvals",
            fx.project_id, fx.issue_id
        ),
        json!({
            "title": "Prod deploy approval",
            "required_approvals": 1,
            "approver_emails": [fx.owner_email],
            "reviewed_commit_sha": sha,
            "expires_at": (Utc::now() + Duration::hours(4)).to_rfc3339()
        }),
        StatusCode::CREATED,
    )
    .await;
    let approval_id = approval["id"].as_str().unwrap();

    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/approvals/{approval_id}/decide",
            fx.project_id
        ),
        json!({ "decision": "approved" }),
        StatusCode::OK,
    )
    .await;

    // Enqueue deployment job while eligible (gate_status == allowed)
    let deploy_run = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/repositories/{}/runs", fx.repo_id),
        json!({
            "workflow_name": "Deploy Production",
            "commit_sha": sha,
            "jobs": [{
                "name": "deploy-prod",
                "job_kind": "deployment",
                "target_environment": "production",
                "change_request_issue_id": fx.issue_id,
                "commit_sha": sha,
                "required_labels": ["linux", "deploy"]
            }]
        }),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(deploy_run["jobs"][0]["gate_status"], "allowed");
    let deploy_job_id = deploy_run["jobs"][0]["id"].as_str().unwrap();

    // A passing result on another build cannot satisfy the built-in QA gate.
    sqlx::query("UPDATE deployment_environments SET required_check_contexts=ARRAY['ci/test','qa/requirements'] WHERE project_id=$1")
        .bind(fx.project_id).execute(&pool).await.unwrap();
    let case:Uuid=sqlx::query_scalar("INSERT INTO requirement_cases(issue_id,suite,title,expected) VALUES($1,'release','boot','ready') RETURNING id")
        .bind(fx.issue_id).fetch_one(&pool).await.unwrap();
    for build in ["other", sha] {
        sqlx::query("INSERT INTO case_results(case_id,operation_id,build,outcome) VALUES($1,$2,$3,'passed')")
            .bind(case).bind(Uuid::new_v4()).bind(build).execute(&pool).await.unwrap();
        if build != sha {
            assert!(runner_poll(&app, &fx.runner_token).await.is_null());
        }
    }

    // Now start an active change freeze AFTER enqueue
    let freeze = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/projects/{}/change-freezes", fx.project_id),
        json!({
            "name": "Emergency Holiday Freeze",
            "window_type": "freeze",
            "starts_at": (Utc::now() - Duration::minutes(5)).to_rfc3339(),
            "ends_at": (Utc::now() + Duration::hours(2)).to_rfc3339()
        }),
        StatusCode::CREATED,
    )
    .await;
    let freeze_id = freeze["id"].as_str().unwrap();

    // Enqueue an unrelated ordinary test job AFTER the blocked deployment
    let test_run = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/repositories/{}/runs", fx.repo_id),
        json!({
            "workflow_name": "Unit Tests",
            "commit_sha": sha,
            "job_names": ["unit-tests"]
        }),
        StatusCode::CREATED,
    )
    .await;
    let test_job_id = test_run["jobs"][0]["id"].as_str().unwrap();

    // Runner poll MUST skip the freeze-blocked deployment and claim the ordinary test job
    let claimed = runner_poll(&app, &fx.runner_token).await;
    assert_eq!(claimed["id"].as_str(), Some(test_job_id));

    // Next runner poll MUST return null while the freeze is active
    assert!(runner_poll(&app, &fx.runner_token).await.is_null());
    // Polling again should NOT flood deployment_gate_decisions
    assert!(runner_poll(&app, &fx.runner_token).await.is_null());

    let blocked_decisions: Vec<String> = sqlx::query_scalar(
        "SELECT reasons::text FROM deployment_gate_decisions WHERE job_id = $1 AND decision = 'blocked' ORDER BY created_at",
    )
    .bind(Uuid::parse_str(deploy_job_id).unwrap())
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        blocked_decisions.len(),
        2,
        "one decision per distinct blocking reason"
    );
    assert!(blocked_decisions[0].contains("qa/requirements"));
    assert!(blocked_decisions[1].contains("change freeze"));
    assert!(!blocked_decisions[1].contains("qa/requirements"));

    // Lift the freeze -> now two concurrent runners race to claim the eligible deployment
    json_request(
        &app,
        &fx.owner_token,
        Method::DELETE,
        &format!(
            "/api/v1/projects/{}/change-freezes/{freeze_id}",
            fx.project_id
        ),
        json!({}),
        StatusCode::NO_CONTENT,
    )
    .await;

    let (poll_a, poll_b) = tokio::join!(
        runner_poll(&app, &fx.runner_token),
        runner_poll(&app, &fx.runner2_token),
    );
    let claimed_ids: Vec<&str> = [poll_a["id"].as_str(), poll_b["id"].as_str()]
        .into_iter()
        .flatten()
        .collect();
    assert_eq!(
        claimed_ids,
        vec![deploy_job_id],
        "exactly one runner must claim the eligible deployment job"
    );

    // Subsequent poll gets nothing (eligible deployment runs once)
    assert!(runner_poll(&app, &fx.runner_token).await.is_null());
}

#[tokio::test]
async fn phase1a_denied_expired_revised_commit_late_vote_and_cross_workspace_blocked() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let fx = setup_deploy_fixture(&pool, &app).await;
    let sha_a = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    let sha_b = "cccccccccccccccccccccccccccccccccccccccc";

    // Mark checks passing for both commits
    for sha in [sha_a, sha_b] {
        json_request(
            &app,
            &fx.owner_token,
            Method::POST,
            &format!("/api/v1/repositories/{}/statuses/{sha}", fx.repo_id),
            json!({ "context": "ci/test", "state": "success" }),
            StatusCode::OK,
        )
        .await;
    }

    // Create change request bound to sha_a
    json_request(
        &app,
        &fx.owner_token,
        Method::PUT,
        &format!(
            "/api/v1/projects/{}/issues/{}/change",
            fx.project_id, fx.issue_id
        ),
        json!({
            "change_type": "normal",
            "repository_id": fx.repo_id,
            "commit_sha": sha_a,
            "target_environment": "production"
        }),
        StatusCode::OK,
    )
    .await;

    // 1. Declined approval blocks deployment AND late vote cannot reverse it
    let declined_app = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/issues/{}/approvals",
            fx.project_id, fx.issue_id
        ),
        json!({
            "title": "First review",
            "required_approvals": 1,
            "approver_emails": [fx.owner_email],
            "reviewed_commit_sha": sha_a
        }),
        StatusCode::CREATED,
    )
    .await;
    let declined_id = declined_app["id"].as_str().unwrap();

    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/approvals/{declined_id}/decide",
            fx.project_id
        ),
        json!({ "decision": "declined", "comment": "Missing rollback test" }),
        StatusCode::OK,
    )
    .await;

    // Late vote trying to flip declined -> approved must fail with 409 Conflict
    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/approvals/{declined_id}/decide",
            fx.project_id
        ),
        json!({ "decision": "approved" }),
        StatusCode::CONFLICT,
    )
    .await;

    let run_declined = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/repositories/{}/runs", fx.repo_id),
        json!({
            "workflow_name": "Deploy Prod",
            "commit_sha": sha_a,
            "jobs": [{
                "name": "deploy-prod",
                "job_kind": "deployment",
                "target_environment": "production",
                "change_request_issue_id": fx.issue_id,
                "commit_sha": sha_a,
                "required_labels": ["linux", "deploy"]
            }]
        }),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(run_declined["jobs"][0]["gate_status"], "blocked");
    assert!(runner_poll(&app, &fx.runner_token).await.is_null());

    // 2. Expired approval cannot authorize deployment
    let expired_app = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/issues/{}/approvals",
            fx.project_id, fx.issue_id
        ),
        json!({
            "title": "Expired review",
            "required_approvals": 1,
            "approver_emails": [fx.owner_email],
            "reviewed_commit_sha": sha_a,
            "expires_at": (Utc::now() - Duration::minutes(10)).to_rfc3339()
        }),
        StatusCode::CREATED,
    )
    .await;
    let expired_id = expired_app["id"].as_str().unwrap();

    // Voting on expired approval returns 409 Conflict
    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/approvals/{expired_id}/decide",
            fx.project_id
        ),
        json!({ "decision": "approved" }),
        StatusCode::CONFLICT,
    )
    .await;
    assert!(runner_poll(&app, &fx.runner_token).await.is_null());

    // Cancel first run before testing revised commit
    let run_declined_id = run_declined["run"]["id"].as_str().unwrap();
    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/repositories/{}/runs/{run_declined_id}/cancel",
            fx.repo_id
        ),
        json!({}),
        StatusCode::OK,
    )
    .await;

    // 3. Approve commit sha_a, then attempt to deploy revised commit sha_b -> MUST BE BLOCKED
    let app_a = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/issues/{}/approvals",
            fx.project_id, fx.issue_id
        ),
        json!({
            "title": "Approve sha_a",
            "required_approvals": 1,
            "approver_emails": [fx.owner_email],
            "reviewed_commit_sha": sha_a,
            "expires_at": (Utc::now() + Duration::hours(2)).to_rfc3339()
        }),
        StatusCode::CREATED,
    )
    .await;
    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!(
            "/api/v1/projects/{}/approvals/{}/decide",
            fx.project_id,
            app_a["id"].as_str().unwrap()
        ),
        json!({ "decision": "approved" }),
        StatusCode::OK,
    )
    .await;

    // Update change request to revised commit sha_b -> invalidates sha_a approval
    json_request(
        &app,
        &fx.owner_token,
        Method::PUT,
        &format!(
            "/api/v1/projects/{}/issues/{}/change",
            fx.project_id, fx.issue_id
        ),
        json!({
            "change_type": "normal",
            "repository_id": fx.repo_id,
            "commit_sha": sha_b,
            "target_environment": "production"
        }),
        StatusCode::OK,
    )
    .await;

    let run_b = json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/repositories/{}/runs", fx.repo_id),
        json!({
            "workflow_name": "Deploy Prod B",
            "commit_sha": sha_b,
            "jobs": [{
                "name": "deploy-prod-b",
                "job_kind": "deployment",
                "target_environment": "production",
                "change_request_issue_id": fx.issue_id,
                "commit_sha": sha_b,
                "required_labels": ["linux", "deploy"]
            }]
        }),
        StatusCode::CREATED,
    )
    .await;
    assert_eq!(run_b["jobs"][0]["gate_status"], "blocked");
    assert!(runner_poll(&app, &fx.runner_token).await.is_null());

    // 4. Cross-workspace change link MUST be rejected with 403 Forbidden
    let other_ws = fixture(&pool, "Owner").await;
    let _other_token = {
        let tok = format!("other-{}", Uuid::new_v4());
        add_session(&pool, other_ws.user_id, &tok).await;
        tok
    };
    json_request(
        &app,
        &fx.owner_token,
        Method::POST,
        &format!("/api/v1/repositories/{}/runs", fx.repo_id),
        json!({
            "workflow_name": "Cross Workspace Deploy",
            "commit_sha": sha_b,
            "jobs": [{
                "name": "deploy-cross-ws",
                "job_kind": "deployment",
                "target_environment": "production",
                "change_request_issue_id": other_ws.issue_id,
                "commit_sha": sha_b,
                "required_labels": ["linux", "deploy"]
            }]
        }),
        StatusCode::FORBIDDEN,
    )
    .await;
}
#[tokio::test]
async fn automatic_ci_rejects_stale_edits_and_reuses_retry() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = setup_deploy_fixture(&pool, &app).await;
    let base = format!("/api/v1/repositories/{}", f.repo_id);
    let config = json!({"enabled":true,"on_push":true,"on_pr":true,"branch_pattern":"main","path_prefix":"src","revision":0});
    for status in [StatusCode::OK, StatusCode::CONFLICT] {
        json_request(
            &app,
            &f.owner_token,
            Method::PUT,
            &format!("{base}/automatic-ci"),
            config.clone(),
            status,
        )
        .await;
    }
    let run:Uuid=sqlx::query_scalar("INSERT INTO ci_workflow_runs (repository_id,run_number,workflow_name,git_ref,commit_sha,auto_key,status) VALUES($1,1,'ci/automatic','main','abc123','test','failure') RETURNING id").bind(f.repo_id).fetch_one(&pool).await.unwrap();
    let url = format!("{base}/runs/{run}/retry");
    let first = json_request(
        &app,
        &f.owner_token,
        Method::POST,
        &url,
        json!({}),
        StatusCode::OK,
    )
    .await;
    let second = json_request(
        &app,
        &f.owner_token,
        Method::POST,
        &url,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(first, second);
    let labels: Vec<String> =
        sqlx::query_scalar("SELECT required_labels FROM ci_jobs WHERE run_id=$1")
            .bind(first.as_str().unwrap().parse::<Uuid>().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(labels, vec!["isolated-ci"]);
    let pr:Uuid=sqlx::query_scalar("INSERT INTO pull_requests (repository_id,number,title,source_branch,target_branch,head_sha) VALUES ($1,1,'Fix','patch','main','abc123') RETURNING id")
        .bind(f.repo_id).fetch_one(&pool).await.unwrap();
    sqlx::query("INSERT INTO pull_request_issues(pull_request_id,issue_id) VALUES ($1,$2)")
        .bind(pr)
        .bind(f.issue_id)
        .execute(&pool)
        .await
        .unwrap();
    let url = format!("/api/v1/issues/{}/delivery", f.issue_id);
    let events = json_request(
        &app,
        &f.owner_token,
        Method::GET,
        &url,
        json!({}),
        StatusCode::OK,
    )
    .await;
    let rows = events.as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert!(rows
        .iter()
        .any(|e| e["kind"] == "Check" && e["status"] == "pending"));
    assert!(rows
        .iter()
        .any(|e| e["kind"] == "CI job" && e["status"] == "queued"));
    let other = fixture(&pool, "Owner").await;
    json_request(
        &app,
        &other.token,
        Method::GET,
        &url,
        json!({}),
        StatusCode::NOT_FOUND,
    )
    .await;
}

#[tokio::test]
async fn real_git_pr_replay_is_deduplicated_and_stale_result_is_scoped() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = setup_deploy_fixture(&pool, &app).await;
    let ws: Uuid = sqlx::query_scalar("SELECT workspace_id FROM repositories WHERE id=$1")
        .bind(f.repo_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let path = kanbrix_api::domain::git::engine::repo_disk_path(ws, f.repo_id);
    let work = std::env::temp_dir().join(format!("kanbrix-ci-{}", f.repo_id));
    std::fs::create_dir(&work).unwrap();
    let git = |args: &[&str]| {
        let result = std::process::Command::new("git")
            .current_dir(&work)
            .args([
                "-c",
                "user.name=Tester",
                "-c",
                "user.email=test@example.org",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        String::from_utf8(result.stdout).unwrap().trim().to_owned()
    };
    git(&["init", "-b", "main"]);
    git(&["commit", "--allow-empty", "-m", "base"]);
    git(&["checkout", "-b", "patch"]);
    std::fs::create_dir(work.join("src")).unwrap();
    std::fs::write(work.join("src/test.txt"), "one").unwrap();
    git(&["add", "src"]);
    git(&["commit", "-m", "change"]);
    let old = git(&["rev-parse", "HEAD"]);
    git(&["clone", "--bare", ".", path.to_str().unwrap()]);
    let base = format!("/api/v1/repositories/{}", f.repo_id);
    let runner = json_request(
        &app,
        &f.owner_token,
        Method::POST,
        &format!("/api/v1/workspaces/{ws}/runners"),
        json!({"name":"build-only","labels":["isolated-ci","linux"]}),
        StatusCode::CREATED,
    )
    .await;
    let token = runner["token"].as_str().unwrap();
    json_request(&app,&f.owner_token,Method::PUT,&format!("{base}/automatic-ci"),json!({"enabled":true,"on_push":true,"on_pr":true,"branch_pattern":"pat*","path_prefix":"src"}),StatusCode::OK).await;
    for _ in 0..2 {
        json_request(
            &app,
            &f.owner_token,
            Method::POST,
            &format!("{base}/pulls"),
            json!({"title":"Patch","source_branch":"patch","target_branch":"main"}),
            StatusCode::CREATED,
        )
        .await;
    }
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM ci_workflow_runs WHERE repository_id=$1")
            .bind(f.repo_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(count, 1);
    assert!(runner_poll(&app, &f.runner_token).await.is_null());
    let first = runner_poll(&app, token).await;
    assert_eq!(first["commit_sha"], old);
    std::fs::write(work.join("src/test.txt"), "two").unwrap();
    git(&["commit", "-am", "revision"]);
    git(&["push", path.to_str().unwrap(), "patch"]);
    let new = git(&["rev-parse", "HEAD"]);
    json_request(
        &app,
        &f.owner_token,
        Method::POST,
        &format!("{base}/pulls"),
        json!({"title":"Revision","source_branch":"patch","target_branch":"main"}),
        StatusCode::CREATED,
    )
    .await;
    assert!(runner_poll(&app, token).await.is_null());
    json_request(
        &app,
        token,
        Method::POST,
        &format!(
            "/api/v1/runners/jobs/{}/complete",
            first["id"].as_str().unwrap()
        ),
        json!({"status":"success"}),
        StatusCode::OK,
    )
    .await;
    let status: String = sqlx::query_scalar(
        "SELECT state FROM ci_commit_statuses WHERE repository_id=$1 AND commit_sha=$2",
    )
    .bind(f.repo_id)
    .bind(&new)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(status, "pending");
    assert_eq!(runner_poll(&app, token).await["commit_sha"], new);
    std::fs::remove_dir_all(work).unwrap();
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn installation_history_grouping_and_retests_are_scoped() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let other = fixture(&pool, "Owner").await;
    let base = format!("/api/v1/issues/{}", f.issue_id);
    let org: Uuid = sqlx::query_scalar(
        "INSERT INTO customer_organizations(workspace_id,name) VALUES($1,'Company') RETURNING id",
    )
    .bind(f.workspace_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE issues SET customer_org_id=$1 WHERE id=$2")
        .bind(org)
        .bind(f.issue_id)
        .execute(&pool)
        .await
        .unwrap();
    let installs = format!("{base}/installations");
    let before: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let done:Uuid=sqlx::query_scalar("INSERT INTO issue_statuses(project_id,name,category,position) SELECT project_id,'Verified','Done',5000 FROM issues WHERE id=$1 RETURNING id").bind(f.issue_id).fetch_one(&pool).await.unwrap();
    json_request(
        &app,
        &f.token,
        Method::PUT,
        &format!("{base}/resolution-policy"),
        json!({"enabled":true,"product":"App","release_line":"stable"}),
        StatusCode::OK,
    )
    .await;
    let report = json!({"organization_id":org,"operation_id":Uuid::new_v4(),"product":"App","environment":"production","release_line":"stable","installed":"2","fixed_version":"2","outcome":"verified fixed","source":"manual","observed_at":Utc::now(),"published":true});
    for _ in 0..2 {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &installs,
            report.clone(),
            StatusCode::OK,
        )
        .await;
    }
    let after: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(after, done);
    let mut rollback = report.clone();
    rollback["operation_id"] = json!(Uuid::new_v4());
    rollback["observed_at"] = json!(Utc::now());
    rollback["outcome"] = json!("rolled back");
    rollback["installed"] = json!("1");
    json_request(
        &app,
        &f.token,
        Method::POST,
        &installs,
        rollback,
        StatusCode::OK,
    )
    .await;
    let rows = json_request(
        &app,
        &f.token,
        Method::GET,
        &installs,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert_eq!(rows[0]["current_status"], "rolled back");
    let restored: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(restored, before);
    let mut staging = report;
    staging["environment"] = json!("staging");
    json_request(
        &app,
        &f.token,
        Method::POST,
        &installs,
        staging,
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let candidate:Uuid=sqlx::query_scalar("INSERT INTO issues(project_id,issue_number,title,status_id,reporter_id) SELECT project_id,2,'Endpoint test issue!',status_id,reporter_id FROM issues WHERE id=$1 RETURNING id").bind(f.issue_id).fetch_one(&pool).await.unwrap();
    let matches = format!("{base}/matches");
    let choices = json_request(
        &app,
        &f.token,
        Method::GET,
        &matches,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(choices[0]["score"], 100);
    for decision in ["grouped", "dismissed"] {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &matches,
            json!({"candidate_id":candidate,"decision":decision}),
            StatusCode::OK,
        )
        .await;
    }
    assert_eq!(
        json_request(
            &app,
            &f.token,
            Method::GET,
            &matches,
            json!({}),
            StatusCode::OK
        )
        .await,
        json!([])
    );
    let dismissed = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("{matches}?dismissed=true"),
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(dismissed[0]["id"], json!(candidate));
    for (decision, status) in [
        ("undo_grouped", StatusCode::CONFLICT),
        ("undo_dismissed", StatusCode::OK),
    ] {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &matches,
            json!({"candidate_id":candidate,"decision":decision}),
            status,
        )
        .await;
    }
    let cases = format!("{base}/cases");
    let case = json_request(
        &app,
        &f.token,
        Method::POST,
        &cases,
        json!({"suite":"Smoke","title":"Sign in","expected":"Home"}),
        StatusCode::OK,
    )
    .await;
    let result_url = format!("{cases}/{}/results", case.as_str().unwrap());
    for outcome in ["failed", "passed"] {
        let row = json!({"build":"2.1","outcome":outcome,"operation_id":Uuid::new_v4()});
        for _ in 0..2 {
            json_request(
                &app,
                &f.token,
                Method::POST,
                &result_url,
                row.clone(),
                StatusCode::OK,
            )
            .await;
        }
    }
    let history = json_request(
        &app,
        &f.token,
        Method::GET,
        &cases,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(history[0]["results"].as_array().unwrap().len(), 2);
    assert_eq!(history[0]["results"][0]["outcome"], "passed");
    let url = format!("{cases}/import");
    let mut batch = json!({"build":"2.2","operation_id":Uuid::new_v4(),"tests":[
        {"suite":"Smoke","title":"Checkout","outcome":"passed","notes":""},
        {"suite":"Smoke","title":"Sign in","outcome":"invalid","notes":""}
    ]});
    json_request(
        &app,
        &f.token,
        Method::POST,
        &url,
        batch.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    assert_eq!(
        json_request(
            &app,
            &f.token,
            Method::GET,
            &cases,
            json!({}),
            StatusCode::OK
        )
        .await,
        history
    );
    batch["tests"][1]["outcome"] = json!("failed");
    for _ in 0..2 {
        assert_eq!(
            json_request(
                &app,
                &f.token,
                Method::POST,
                &url,
                batch.clone(),
                StatusCode::OK
            )
            .await,
            json!(2)
        );
    }
    let imported = json_request(
        &app,
        &f.token,
        Method::GET,
        &cases,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(imported[0]["results"].as_array().unwrap().len(), 1);
    assert_eq!(imported[1]["expected"], "Home");
    batch["tests"][1]["outcome"] = json!("passed");
    json_request(
        &app,
        &f.token,
        Method::POST,
        &url,
        batch,
        StatusCode::CONFLICT,
    )
    .await;
    for url in [cases, matches, installs] {
        json_request(
            &app,
            &other.token,
            Method::GET,
            &url,
            json!({}),
            StatusCode::NOT_FOUND,
        )
        .await;
    }
}

#[tokio::test]
async fn preview_is_deterministic_and_does_not_publish() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let base = format!("/api/v1/workspaces/{}/automations", f.workspace_id);
    let rule = json!({"name":"Delayed","enabled":false,"trigger":"issue.created","action_type":"add_label","action_config":{"label":"Urgent"},"conditions":{"priority":"urgent","match":"any","delay_minutes":"30"}});
    let sample = json!({"definition":rule,"sample":{"trigger":"issue.created","priority":"Urgent","at":"2026-01-01T10:00:00Z"}});
    for _ in 0..2 {
        let preview = json_request(
            &app,
            &f.token,
            Method::POST,
            &format!("{base}/preview"),
            sample.clone(),
            StatusCode::OK,
        )
        .await;
        assert_eq!(preview["decision"], "schedule and recheck");
        assert_eq!(preview["due"], "2026-01-01T10:30:00Z");
    }
    assert_eq!(
        json_request(
            &app,
            &f.token,
            Method::GET,
            &base,
            json!({}),
            StatusCode::OK
        )
        .await,
        json!([])
    );
    let created = json_request(&app, &f.token, Method::POST, &base, rule, StatusCode::OK).await;
    let path = format!("{base}/{}", created["id"].as_str().unwrap());
    json_request(
        &app,
        &f.token,
        Method::PATCH,
        &path,
        json!({"enabled":true}),
        StatusCode::OK,
    )
    .await;
    let versions = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("{path}/versions"),
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(versions[1]["definition"]["enabled"], false);
    assert_eq!(versions[0]["definition"]["enabled"], true);
}

#[tokio::test]
async fn proposals_are_revision_bound_and_apply_once() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let ts: chrono::DateTime<Utc> = sqlx::query_scalar("SELECT updated_at FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let base = format!("/api/v1/issues/{}/proposals", f.issue_id);
    for kind in ["developer", "support", "qa", "docs", "devops", "pm"] {
        let declined = json_request(
            &app,
            &f.token,
            Method::POST,
            &base,
            json!({"specialist":kind,"content":"Unverified","issue_version":ts}),
            StatusCode::OK,
        )
        .await;
        let path = format!("{base}/{}", declined.as_str().unwrap());
        for (action, status) in [("reject", StatusCode::OK), ("apply", StatusCode::CONFLICT)] {
            json_request(
                &app,
                &f.token,
                Method::POST,
                &path,
                json!({"action":action,"revision":1}),
                status,
            )
            .await;
        }
        let id = json_request(
            &app,
            &f.token,
            Method::POST,
            &base,
            json!({"specialist":kind,"content":"Working draft","issue_version":ts}),
            StatusCode::OK,
        )
        .await;
        let url = format!("{base}/{}", id.as_str().unwrap());
        for (action, rev, status) in [
            ("approve", 1, StatusCode::OK),
            ("edit", 1, StatusCode::OK),
            ("apply", 1, StatusCode::CONFLICT),
            ("apply", 2, StatusCode::CONFLICT),
            ("approve", 2, StatusCode::OK),
            ("apply", 2, StatusCode::OK),
            ("apply", 2, StatusCode::OK),
        ] {
            json_request(
                &app,
                &f.token,
                Method::POST,
                &url,
                json!({"action":action,"revision":rev,"content":"Reviewed"}),
                status,
            )
            .await;
        }
    }
    let author = fixture(&pool, "Owner").await;
    sqlx::query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES($1,$2,'Admin')")
        .bind(f.workspace_id)
        .bind(author.user_id)
        .execute(&pool)
        .await
        .unwrap();
    let pending = json_request(
        &app,
        &author.token,
        Method::POST,
        &base,
        json!({"specialist":"qa","content":"Permission check","issue_version":ts}),
        StatusCode::OK,
    )
    .await;
    let path = format!("{base}/{}", pending.as_str().unwrap());
    json_request(
        &app,
        &f.token,
        Method::POST,
        &path,
        json!({"action":"approve","revision":1}),
        StatusCode::OK,
    )
    .await;
    sqlx::query("DELETE FROM workspace_members WHERE workspace_id=$1 AND user_id=$2")
        .bind(f.workspace_id)
        .bind(author.user_id)
        .execute(&pool)
        .await
        .unwrap();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &path,
        json!({"action":"apply","revision":1}),
        StatusCode::FORBIDDEN,
    )
    .await;
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM comments WHERE issue_id=$1 AND is_internal")
            .bind(f.issue_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(count, 6);
}
#[tokio::test]
async fn board_conversion_and_planning_conflicts() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    let url = format!("/api/v1/projects/{project}/whiteboard");
    let note = Uuid::new_v4();
    let data = json!({"id":note,"body":"Outline deployment","x":10,"y":20,"revision":0});
    for _ in 0..2 {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &url,
            data.clone(),
            StatusCode::OK,
        )
        .await;
    }
    for _ in 0..2 {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &format!("{url}/{note}/convert"),
            json!({"revision":1}),
            StatusCode::OK,
        )
        .await;
    }
    let rows = json_request(&app, &f.token, Method::GET, &url, json!({}), StatusCode::OK).await;
    assert_eq!(rows[0]["converted"], true);
    let base = format!("/api/v1/workspaces/{}", f.workspace_id);
    let plan = format!("{base}/planning");
    let sprint: Uuid = sqlx::query_scalar(
        "INSERT INTO sprints(project_id,name,status) VALUES($1,'Snapshot','active') RETURNING id",
    )
    .bind(project)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE issues SET sprint_id=$1 WHERE id=$2")
        .bind(sprint)
        .bind(f.issue_id)
        .execute(&pool)
        .await
        .unwrap();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/sprints/{sprint}/complete"),
        json!({}),
        StatusCode::OK,
    )
    .await;
    let successor: Uuid =
        sqlx::query_scalar("SELECT id FROM issues WHERE project_id=$1 AND id<>$2 LIMIT 1")
            .bind(project)
            .bind(f.issue_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    let hidden = fixture(&pool, "Owner").await;
    for target in [successor, hidden.issue_id] {
        sqlx::query("INSERT INTO issue_links(source_issue_id,target_issue_id,link_type) VALUES($1,$2,'blocks')").bind(f.issue_id).bind(target).execute(&pool).await.unwrap();
    }
    let result = json_request(
        &app,
        &f.token,
        Method::GET,
        &plan,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(result[0]["open"], 2);
    assert_eq!(result[0]["velocity"], json!([0]));
    let source = result[0]["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == json!(f.issue_id))
        .unwrap();
    assert_eq!(source["blocks"], json!([successor]));
    let item = &result[0]["items"][0];
    let changes = json!([{"id":item["id"],"updated_at":item["updated_at"],"due_date":Utc::now()+Duration::days(7)}]);
    for status in [StatusCode::OK, StatusCode::CONFLICT] {
        json_request(&app, &f.token, Method::POST, &plan, changes.clone(), status).await;
    }
    let allocations = format!("{base}/allocations");
    let data = json!({"user_id":f.user_id,"project_id":project,"operation_id":Uuid::new_v4(),"work_day":"2027-01-04","kind":"timesheet","percent":60,"rate_cents":4000});
    let key = json_request(
        &app,
        &f.token,
        Method::POST,
        &allocations,
        data,
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("{allocations}/{}/approve", key.as_str().unwrap()),
        json!({}),
        StatusCode::OK,
    )
    .await;
    let rows = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("{allocations}?day=2027-01-04"),
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert!(rows[0]["entries"][0]["approved_at"].is_string());
}

#[tokio::test]
async fn paired_ticket_messages_are_scoped_ordered_and_revocable() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let a = fixture(&pool, "Owner").await;
    let b = fixture(&pool, "Owner").await;
    let left = format!("/api/v1/issues/{}/exchange", a.issue_id);
    let right = format!("/api/v1/issues/{}/exchange", b.issue_id);
    for (user, url) in [(&a, &left), (&b, &right)] {
        json_request(
            &app,
            &user.token,
            Method::POST,
            url,
            json!({"action":"create"}),
            StatusCode::OK,
        )
        .await;
    }
    let x = json_request(
        &app,
        &a.token,
        Method::GET,
        &left,
        json!({}),
        StatusCode::OK,
    )
    .await;
    let y = json_request(
        &app,
        &b.token,
        Method::GET,
        &right,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert!(x[0].get("signing_key").is_none());
    for (user, url, me, peer) in [(&a, &left, &x, &y), (&b, &right, &y, &x)] {
        json_request(
            &app,
            &user.token,
            Method::POST,
            url,
            json!({"action":"pair","channel":me[0]["id"],"peer":peer[0]["public_key"]}),
            StatusCode::OK,
        )
        .await;
    }
    json_request(&app,&a.token,Method::POST,&left,json!({"action":"send","kind":"escalation","text":"Check the release","channel":x[0]["id"],"sequence":1}),StatusCode::OK).await;
    let sent = json_request(
        &app,
        &a.token,
        Method::GET,
        &left,
        json!({}),
        StatusCode::OK,
    )
    .await;
    let m = &sent[0]["messages"][0];
    let packet = json!({"action":"accept","channel":y[0]["id"],"payload":m["payload"],"signature":m["signature"]});
    for _ in 0..2 {
        json_request(
            &app,
            &b.token,
            Method::POST,
            &right,
            packet.clone(),
            StatusCode::OK,
        )
        .await;
    }
    let received = json_request(
        &app,
        &b.token,
        Method::GET,
        &right,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(received[0]["messages"].as_array().unwrap().len(), 1);
    json_request(
        &app,
        &b.token,
        Method::POST,
        &right,
        json!({"action":"revoke","channel":y[0]["id"]}),
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &b.token,
        Method::POST,
        &right,
        packet,
        StatusCode::CONFLICT,
    )
    .await;
}
#[tokio::test]
async fn procurement_and_local_extensions() {
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let base = format!("/api/v1/workspaces/{}/apps", f.workspace_id);
    let mut schema = json!({"slug":"procurement","revision":0,"preview":false,"definition":{"name":"Procurement","receiving":true,"fields":[{"key":"item","label":"Item","kind":"text","required":true,"restricted":false},{"key":"cost","label":"Cost","kind":"number","required":true,"restricted":true}]}});
    json_request(
        &app,
        &f.token,
        Method::POST,
        &base,
        schema.clone(),
        StatusCode::OK,
    )
    .await;
    let url = format!("{base}/procurement/records");
    let id = json_request(
        &app,
        &f.token,
        Method::POST,
        &url,
        json!({"operation_id":Uuid::new_v4(),"revision":1,"fields":{"item":"Router","cost":32}}),
        StatusCode::OK,
    )
    .await;
    for action in ["approve", "receive", "receive"] {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &format!("{url}/{}", id.as_str().unwrap()),
            json!({"action":action}),
            StatusCode::OK,
        )
        .await;
    }
    let rows = json_request(&app, &f.token, Method::GET, &url, json!({}), StatusCode::OK).await;
    assert!(rows[0]["asset_id"].is_string());
    schema["revision"] = json!(1);
    schema["preview"] = json!(true);
    schema["definition"]["fields"][1]["kind"] = json!("date");
    let preview = json_request(&app, &f.token, Method::POST, &base, schema, StatusCode::OK).await;
    assert_eq!(preview["incompatible"], 1);
    let plugins = format!("/api/v1/workspaces/{}/extensions", f.workspace_id);
    let catalog = json_request(
        &app,
        &f.token,
        Method::GET,
        &plugins,
        json!({}),
        StatusCode::OK,
    )
    .await;
    let manifest = &catalog["catalog"][0];
    for (action, status) in [
        ("install", StatusCode::OK),
        ("enable", StatusCode::OK),
        ("run", StatusCode::OK),
        ("disable", StatusCode::OK),
        ("run", StatusCode::UNPROCESSABLE_ENTITY),
    ] {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &plugins,
            json!({"action":action,"slug":"release-health","manifest":manifest}),
            status,
        )
        .await;
    }
    let updated = json_request(
        &app,
        &f.token,
        Method::GET,
        &plugins,
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert_eq!(updated["history"].as_array().unwrap().len(), 4);
    assert_eq!(updated["history"][0]["action"], "disable");
    assert!(updated["history"][0].get("message").is_none());
    json_request(
        &app,
        &f.token,
        Method::POST,
        &plugins,
        json!({"action":"enable","slug":"release-health"}),
        StatusCode::OK,
    )
    .await;
    sqlx::query("INSERT INTO extension_activity(workspace_id,slug,action,version) SELECT $1,'release-health','run',1 FROM generate_series(1,60)").bind(f.workspace_id).execute(&pool).await.unwrap();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &plugins,
        json!({"action":"run","slug":"release-health"}),
        StatusCode::TOO_MANY_REQUESTS,
    )
    .await;
}

#[tokio::test]
async fn deferred_work_survives_reconnect_and_skips_resolved_tickets() {
    use kanbrix_api::domain::workspaces::automations::process_one;
    let pool = test_pool().await;
    let app = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let ws = f.workspace_id;
    let url = format!("/api/v1/workspaces/{ws}/automations");
    let client = reqwest::Client::new();
    sqlx::query("INSERT INTO labels(workspace_id,name) VALUES($1,'Follow up')")
        .bind(ws)
        .execute(&pool)
        .await
        .unwrap();
    json_request(&app,&f.token,Method::POST,&url,json!({"name":"Delayed label","trigger":"issue.created","action_type":"add_label","action_config":{"label":"Follow up"},"conditions":{"delay_minutes":"30"}}),StatusCode::OK).await;
    for resolved in [false, true] {
        sqlx::query("INSERT INTO automation_events(workspace_id,issue_id,trigger) VALUES($1,$2,'issue.created')").bind(ws).bind(f.issue_id).execute(&pool).await.unwrap();
        assert!(process_one(&pool, &client, Some(ws)).await.unwrap());
        assert!(!process_one(&pool, &client, Some(ws)).await.unwrap());
        let reconnected = test_pool().await;
        if resolved {
            sqlx::query("DELETE FROM issue_labels WHERE issue_id=$1")
                .bind(f.issue_id)
                .execute(&pool)
                .await
                .unwrap();
            sqlx::query("UPDATE issue_statuses SET category='Done' WHERE id=(SELECT status_id FROM issues WHERE id=$1)").bind(f.issue_id).execute(&pool).await.unwrap();
        }
        sqlx::query("UPDATE automation_events SET available_at=now() WHERE workspace_id=$1 AND deferred_rule IS NOT NULL").bind(ws).execute(&reconnected).await.unwrap();
        assert!(process_one(&reconnected, &client, Some(ws)).await.unwrap());
        let applied: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM issue_labels WHERE issue_id=$1)")
                .bind(f.issue_id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(applied, !resolved);
    }
}
