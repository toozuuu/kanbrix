use axum::{
    http::{Method, StatusCode},
    Router,
};
use chrono::Utc;
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::support::{add_session, fixture, json_request, test_pool, test_router};

async fn add_member_session(pool: &sqlx::PgPool, workspace_id: Uuid, role: &str) -> (Uuid, String) {
    let uid = Uuid::new_v4();
    let email = format!("member-{}@test.local", uid.simple());
    sqlx::query(
        "INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,'Test Member','hash')",
    )
    .bind(uid)
    .bind(&email)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,$3)")
        .bind(workspace_id)
        .bind(uid)
        .bind(role)
        .execute(pool)
        .await
        .unwrap();
    let tok = format!("tok-{}", uid.simple());
    add_session(pool, uid, &tok).await;
    (uid, tok)
}

#[tokio::test]
async fn phase2_automation_dag_validation_simulation_and_incident_matching() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();

    // Built-in Urgent Support Escalation template is available
    let templates = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!(
            "/api/v1/workspaces/{}/automations/templates",
            f.workspace_id
        ),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(templates[0]["id"], "urgent-support-escalation");

    // Cyclic workflow graph is rejected with 400
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/automations", f.workspace_id),
        json!({
            "name": "Cyclic rule",
            "enabled": false,
            "trigger": "issue.created",
            "action_type": "add_label",
            "action_config": { "label": "escalated" },
            "steps": [
                { "id": "a", "kind": "delay", "next_step_id": "b", "config": { "minutes": 5 } },
                { "id": "b", "kind": "delay", "next_step_id": "a", "config": { "minutes": 5 } }
            ]
        }),
        StatusCode::BAD_REQUEST,
    )
    .await;

    // Valid multi-step DAG from template saves cleanly
    let tpl_def = templates[0]["definition"].clone();
    let created = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/automations", f.workspace_id),
        tpl_def.clone(),
        StatusCode::OK,
    )
    .await;
    assert!(created["steps"].as_array().unwrap().len() == 4);

    // Phase 2B: Simulate & compare active vs draft with business hours & zero side effects
    let cmp = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/automations/compare", f.workspace_id),
        json!({
            "active": {
                "name": "Active",
                "enabled": true,
                "trigger": "issue.created",
                "action_type": "add_label",
                "action_config": { "label": "escalated" },
                "conditions": { "priority": "low" }
            },
            "draft": tpl_def,
            "samples": [{
                "trigger": "issue.created",
                "at": "2027-01-04T22:00:00Z",
                "priority": "urgent",
                "type": "bug",
                "labels": [],
                "resolved": false,
                "timezone": "UTC",
                "business_hours_start": 9,
                "business_hours_end": 17
            }]
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(cmp["changed_count"], 1);
    assert!(cmp["csv_export"]
        .as_str()
        .unwrap()
        .contains("within_business_hours"));
    let draft_trace = cmp["comparisons"][0]["draft"]["step_trace"]
        .as_array()
        .unwrap();
    assert!(draft_trace
        .iter()
        .any(|st| st["outcome"] == "awaits_human_approval"));

    // Phase 2C: Error-signature incident matching & security-level isolation
    let status_id: Uuid = sqlx::query_scalar("SELECT status_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE issues SET title='Checkout 503 timeout ERR_PAY_9', description='Gateway 503 timeout' WHERE id=$1")
        .bind(f.issue_id)
        .execute(&pool)
        .await
        .unwrap();
    let similar_id = Uuid::new_v4();
    let restricted_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO issues (id, project_id, status_id, issue_number, title, description, type, priority, position, reporter_id, security_level)
         VALUES ($1,$2,$3,901,'Checkout 503 timeout on retry','ERR_PAY_9','Bug','High',1000,$4,'public'),
                ($5,$2,$3,902,'Checkout 503 timeout admin secret','ERR_PAY_9','Bug','High',2000,$4,'admins')",
    )
    .bind(similar_id)
    .bind(project_id)
    .bind(status_id)
    .bind(f.user_id)
    .bind(restricted_id)
    .execute(&pool)
    .await
    .unwrap();

    // Non-admin member sees public match with error_signature_match=true, never sees 'admins' issue
    let (_, member_token) = add_member_session(&pool, f.workspace_id, "Member").await;
    let matched = json_request(
        &app,
        &member_token,
        Method::GET,
        &format!("/api/v1/issues/{}/matches", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let arr = matched.as_array().unwrap();
    assert!(arr
        .iter()
        .any(|m| m["id"] == similar_id.to_string() && m["error_signature_match"] == true));
    assert!(!arr.iter().any(|m| m["id"] == restricted_id.to_string()));
}

#[tokio::test]
async fn phase3_ai_governance_citations_and_specialist_apply() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;

    // Save AI governance controls (budget, allowed_roles excluding Member, retention_days)
    let saved = json_request(
        &app,
        &f.token,
        Method::PUT,
        &format!("/api/v1/workspaces/{}/ai-bot", f.workspace_id),
        json!({
            "enabled": true,
            "provider": "ollama",
            "bot_name": "Local AI",
            "bot_handle": "local",
            "api_base_url": "http://127.0.0.1:11434/v1",
            "model": "llama3.1",
            "auto_reply_mentions": false,
            "daily_request_budget": 10,
            "allowed_roles": ["Owner", "Admin"],
            "retention_days": 30
        }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(saved["daily_request_budget"], 10);
    assert_eq!(saved["retention_days"], 30);

    // Member is blocked by allowed_roles matrix (403 Forbidden)
    let (_, member_token) = add_member_session(&pool, f.workspace_id, "Member").await;
    json_request(
        &app,
        &member_token,
        Method::POST,
        &format!(
            "/api/v1/workspaces/{}/ai-bot/issues/{}/assist",
            f.workspace_id, f.issue_id
        ),
        json!({ "action": "qa", "post_comment": false }),
        StatusCode::FORBIDDEN,
    )
    .await;

    // Phase 3B: Citation validation flags invented [C99], and QA specialist apply creates requirement_cases idempotently
    let issue_version: chrono::DateTime<Utc> =
        sqlx::query_scalar("SELECT updated_at FROM issues WHERE id=$1")
            .bind(f.issue_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    let prop_id: Value = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/proposals", f.issue_id),
        json!({
            "specialist": "qa",
            "content": "- Verify login rejects expired token [C99]\n- Verify logout clears session cookie",
            "issue_version": issue_version
        }),
        StatusCode::OK,
    )
    .await;
    let prop_uuid = prop_id.as_str().unwrap();

    let props = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/issues/{}/proposals", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let warnings = props[0]["citation_warnings"].as_array().unwrap();
    assert!(
        !warnings.is_empty(),
        "Invented [C99] citation must produce a warning"
    );

    // Approve & apply as QA test cases
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/proposals/{prop_uuid}", f.issue_id),
        json!({ "revision": 1, "action": "approve" }),
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/proposals/{prop_uuid}", f.issue_id),
        json!({ "revision": 1, "action": "apply", "apply_mode": "qa_cases" }),
        StatusCode::OK,
    )
    .await;
    // Retry apply is idempotent
    let retry = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/proposals/{prop_uuid}", f.issue_id),
        json!({ "revision": 1, "action": "apply", "apply_mode": "qa_cases" }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(retry, "applied");

    let cases = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/issues/{}/cases", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(cases.as_array().unwrap().len(), 2);

    // Retention purge endpoint runs cleanly
    let purged = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/ai-bot/purge", f.workspace_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(purged["retention_days"], 30);
}

#[tokio::test]
async fn phase4_shared_releases_qa_flaky_retest_and_currency_budgets() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();

    // Private project hidden from member in shared release
    let priv_proj = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO projects (id, workspace_id, name, project_key, is_private)
         VALUES ($1,$2,'Secret Project','SEC',true)",
    )
    .bind(priv_proj)
    .bind(f.workspace_id)
    .execute(&pool)
    .await
    .unwrap();

    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!(
            "/api/v1/workspaces/{}/planning/shared-releases",
            f.workspace_id
        ),
        json!({
            "name": "Q1 Platform Release",
            "target_date": "2027-03-31",
            "project_ids": [project_id, priv_proj]
        }),
        StatusCode::OK,
    )
    .await;

    let (_, member_token) = add_member_session(&pool, f.workspace_id, "Member").await;
    let member_releases = json_request(
        &app,
        &member_token,
        Method::GET,
        &format!(
            "/api/v1/workspaces/{}/planning/shared-releases",
            f.workspace_id
        ),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(
        member_releases[0]["project_ids"].as_array().unwrap().len(),
        1
    );
    assert_eq!(member_releases[0]["redacted_project_count"], 1);

    // Collaborative scenario optimistic concurrency check
    let sc = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/planning/scenarios", f.workspace_id),
        json!({ "name": "Delay Beta", "changes": [] }),
        StatusCode::OK,
    )
    .await;
    let sc_id = sc["id"].as_str().unwrap();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/planning/scenarios", f.workspace_id),
        json!({ "id": sc_id, "name": "Stale edit", "changes": [], "revision": 99 }),
        StatusCode::CONFLICT,
    )
    .await;

    // Phase 4B: Flaky test detection & retest queue + test plan
    let cid: Value = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/cases", f.issue_id),
        json!({ "suite": "E2E", "title": "Flaky checkout", "expected": "200 OK" }),
        StatusCode::OK,
    )
    .await;
    let case_id = cid.as_str().unwrap();
    for (idx, outcome) in ["passed", "failed", "passed", "failed"].iter().enumerate() {
        json_request(
            &app,
            &f.token,
            Method::POST,
            &format!("/api/v1/issues/{}/cases/{case_id}/results", f.issue_id),
            json!({
                "operation_id": Uuid::new_v4(),
                "build": format!("build-{idx}"),
                "outcome": outcome,
                "provenance": "ci_runner"
            }),
            StatusCode::OK,
        )
        .await;
    }
    let queue = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/qa/retest-queue"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(queue[0]["flaky"], true);

    let plan = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/qa/test-plans"),
        json!({ "name": "Release 1.4 Plan", "target_build": "build-3", "case_ids": [case_id] }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(plan["revision"], 1);

    // Phase 4C: Explicit currency, missing exchange rate detection, then FX conversion + budget alert + immutable correction
    let ts_id: Value = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/allocations", f.workspace_id),
        json!({
            "user_id": f.user_id,
            "project_id": project_id,
            "work_day": "2027-01-05",
            "kind": "timesheet",
            "percent": 100,
            "rate_cents": 10000,
            "currency": "EUR",
            "operation_id": Uuid::new_v4()
        }),
        StatusCode::OK,
    )
    .await;
    let ts_uuid = ts_id.as_str().unwrap();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!(
            "/api/v1/workspaces/{}/allocations/{ts_uuid}/approve",
            f.workspace_id
        ),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/budgets", f.workspace_id),
        json!({ "project_id": project_id, "currency": "USD", "budget_cents": 100000, "alert_threshold_pct": 80 }),
        StatusCode::OK,
    )
    .await;

    // Missing EUR->USD exchange rate refuses to combine silently
    let before_fx = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/workspaces/{}/budgets", f.workspace_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(before_fx[0]["spent_cents"].is_null());
    assert_eq!(before_fx[0]["missing_exchange_rates"][0], "EUR->USD");

    // Add explicit EUR->USD rate 1.10 -> 8h * 10000 cents * 1.10 = 88000 cents (88% >= 80% threshold!)
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/exchange-rates", f.workspace_id),
        json!({ "from_currency": "EUR", "to_currency": "USD", "rate": 1.10 }),
        StatusCode::OK,
    )
    .await;
    let after_fx = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/workspaces/{}/budgets", f.workspace_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(after_fx[0]["spent_cents"], 88000);
    assert_eq!(after_fx[0]["threshold_exceeded"], true);

    // Immutable negative correction locks original rate & currency
    let corr_id: Value = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/allocations", f.workspace_id),
        json!({
            "user_id": f.user_id,
            "project_id": project_id,
            "work_day": "2027-01-05",
            "kind": "timesheet",
            "percent": -25,
            "rate_cents": 99999,
            "currency": "GBP",
            "correction_of": ts_uuid,
            "note": "Correction -2h",
            "operation_id": Uuid::new_v4()
        }),
        StatusCode::OK,
    )
    .await;
    let (corr_rate, corr_curr): (i32, String) =
        sqlx::query_as("SELECT rate_cents, currency FROM workspace_allocations WHERE id=$1")
            .bind(Uuid::parse_str(corr_id.as_str().unwrap()).unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(corr_rate, 10000, "Correction must preserve historical rate");
    assert_eq!(
        corr_curr, "EUR",
        "Correction must preserve original currency"
    );
}

#[tokio::test]
async fn phase5_and_6_whiteboard_exchange_offline_apps_and_signed_extensions() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();

    // Phase 5A: Whiteboard frame/shape, snapshot & restore, presence heartbeat
    let note_id = Uuid::new_v4();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/whiteboard"),
        json!({
            "id": note_id,
            "body": "Architecture frame",
            "x": 40,
            "y": 60,
            "revision": 0,
            "kind": "frame",
            "width": 400,
            "height": 300,
            "meta": { "color": "blue" }
        }),
        StatusCode::OK,
    )
    .await;
    let snap = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/whiteboard/snapshots"),
        json!({ "name": "v1 baseline" }),
        StatusCode::OK,
    )
    .await;
    let snap_id = snap["id"].as_str().unwrap();
    let restored = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/whiteboard/snapshots/{snap_id}/restore"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(restored, 1);

    let pres = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/projects/{project_id}/whiteboard/presence"),
        json!({ "cursor_x": 120, "cursor_y": 240 }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(pres.as_array().unwrap().len(), 1);

    // Phase 5B: Partner exchange signed packet receiver + field mapping
    let ch_a = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/exchange", f.issue_id),
        json!({ "action": "create" }),
        StatusCode::OK,
    )
    .await;
    let ch_b = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/exchange", f.issue_id),
        json!({ "action": "create" }),
        StatusCode::OK,
    )
    .await;
    let ch_a_id = ch_a.as_str().unwrap();
    let ch_b_id = ch_b.as_str().unwrap();
    let channels = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/issues/{}/exchange", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let pub_a = channels
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == ch_a_id)
        .unwrap()["public_key"]
        .as_str()
        .unwrap()
        .to_string();
    let pub_b = channels
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == ch_b_id)
        .unwrap()["public_key"]
        .as_str()
        .unwrap()
        .to_string();
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/exchange", f.issue_id),
        json!({ "action": "pair", "channel": ch_a_id, "peer": pub_b }),
        StatusCode::OK,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/issues/{}/exchange", f.issue_id),
        json!({ "action": "pair", "channel": ch_b_id, "peer": pub_a }),
        StatusCode::OK,
    )
    .await;
    json_request(&app, &f.token, Method::POST, &format!("/api/v1/issues/{}/exchange", f.issue_id), json!({ "action": "configure", "channel": ch_a_id, "field_mapping": { "priority": "sev1" } }), StatusCode::OK).await;
    json_request(&app, &f.token, Method::POST, &format!("/api/v1/issues/{}/exchange", f.issue_id), json!({ "action": "send", "channel": ch_a_id, "sequence": 1, "kind": "escalation", "text": "Escalating with mapping" }), StatusCode::OK).await;
    let updated_chs = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/issues/{}/exchange", f.issue_id),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let msg = &updated_chs
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == ch_a_id)
        .unwrap()["messages"][0];
    // Deliver signed packet directly to public signed receiver endpoint of channel B
    let recv = json_request(
        &app,
        "",
        Method::POST,
        &format!("/api/v1/exchange/receive/{ch_b_id}"),
        json!({ "payload": msg["payload"], "signature": msg["signature"] }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(recv["accepted"], true);

    // Phase 5C: Incremental offline sync endpoint returns issues, docs, tombstones
    let sync = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/offline-sync"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert!(!sync["issues"].as_array().unwrap().is_empty());
    assert!(sync["docs"].is_array());
    assert!(sync["tombstones"].is_array());

    // Phase 6A: Declarative app with custom workflow + persisted calculated field
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/apps", f.workspace_id),
        json!({
            "slug": "budget_calc",
            "revision": 0,
            "preview": false,
            "definition": {
                "name": "Budget Calc",
                "receiving": false,
                "fields": [
                    { "key": "units", "label": "Units", "kind": "number", "required": true, "restricted": false },
                    { "key": "unit_price", "label": "Unit price", "kind": "number", "required": true, "restricted": false }
                ],
                "calculated_fields": [
                    { "key": "total_cost", "label": "Total cost", "left_field": "units", "operator": "*", "right_field": "unit_price" }
                ],
                "transitions": [
                    { "from": "submitted", "action": "fast_track", "to": "approved", "allowed_roles": ["Owner", "Admin"] }
                ]
            }
        }),
        StatusCode::OK,
    )
    .await;
    let rec_id = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/apps/budget_calc/records", f.workspace_id),
        json!({ "revision": 1, "fields": { "units": 4, "unit_price": 25.5 }, "operation_id": Uuid::new_v4() }),
        StatusCode::OK,
    )
    .await;
    let recs = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!(
            "/api/v1/workspaces/{}/apps/budget_calc/records",
            f.workspace_id
        ),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    assert_eq!(recs[0]["computed_fields"]["total_cost"], 102.0);
    let tr = json_request(
        &app,
        &f.token,
        Method::POST,
        &format!(
            "/api/v1/workspaces/{}/apps/budget_calc/records/{}",
            f.workspace_id,
            rec_id.as_str().unwrap()
        ),
        json!({ "action": "fast_track" }),
        StatusCode::OK,
    )
    .await;
    assert_eq!(tr, "approved");

    // Phase 6B: Signed Ed25519 offline extension + permission-expansion guard + isolated failure audit
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
    let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
    let pk_hex = hex::encode(kp.public_key().as_ref());
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/extensions", f.workspace_id),
        json!({ "action": "trust_key", "key_name": "Build Signer", "public_key_hex": pk_hex }),
        StatusCode::OK,
    )
    .await;

    let m1_raw = r#"{"api":1,"id":"signed-widget","version":1,"permissions":["releases.read"],"kind":"widget"}"#;
    let m1_sig = hex::encode(kp.sign(m1_raw.as_bytes()).as_ref());
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/extensions", f.workspace_id),
        json!({ "slug": "signed-widget", "action": "install", "manifest_raw": m1_raw, "signature_hex": m1_sig }),
        StatusCode::OK,
    )
    .await;

    // Upgrade adding receiver.write MUST fail with 409 unless approve_permission_expansion=true
    let m2_raw = r#"{"api":1,"id":"signed-widget","version":2,"permissions":["releases.read","receiver.write"],"kind":"connector"}"#;
    let m2_sig = hex::encode(kp.sign(m2_raw.as_bytes()).as_ref());
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/extensions", f.workspace_id),
        json!({ "slug": "signed-widget", "action": "install", "manifest_raw": m2_raw, "signature_hex": m2_sig }),
        StatusCode::CONFLICT,
    )
    .await;
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/extensions", f.workspace_id),
        json!({
            "slug": "signed-widget",
            "action": "install",
            "manifest_raw": m2_raw,
            "signature_hex": m2_sig,
            "approve_permission_expansion": true
        }),
        StatusCode::OK,
    )
    .await;
}

#[tokio::test]
async fn live_automation_dag_approval_tombstones_and_retry_workers() {
    let pool = test_pool().await;
    let app: Router = test_router(pool.clone());
    let f = fixture(&pool, "Owner").await;
    let project_id: Uuid = sqlx::query_scalar("SELECT project_id FROM issues WHERE id=$1")
        .bind(f.issue_id)
        .fetch_one(&pool)
        .await
        .unwrap();

    // 1. Live multi-step automation DAG: approval -> add_label("escalated")
    let label_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO labels (id, workspace_id, name, color) VALUES ($1,$2,'escalated','#ef4444')",
    )
    .bind(label_id)
    .bind(f.workspace_id)
    .execute(&pool)
    .await
    .unwrap();

    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!("/api/v1/workspaces/{}/automations", f.workspace_id),
        json!({
            "name": "Live Approval Escalation",
            "enabled": true,
            "trigger": "issue.created",
            "action_type": "add_label",
            "action_config": { "label": "escalated" },
            "conditions": {},
            "steps": [
                {
                    "id": "gate",
                    "kind": "approval",
                    "next_step_id": "apply_tag",
                    "config": { "reason": "Approve urgent tag" }
                },
                {
                    "id": "apply_tag",
                    "kind": "action",
                    "config": { "action_type": "add_label", "label": "escalated" }
                }
            ]
        }),
        StatusCode::OK,
    )
    .await;

    // Enqueue an issue.created event and process it via worker
    sqlx::query(
        "INSERT INTO automation_events (workspace_id, issue_id, trigger, depth, available_at) \
         VALUES ($1,$2,'issue.created',0,now())",
    )
    .bind(f.workspace_id)
    .bind(f.issue_id)
    .execute(&pool)
    .await
    .unwrap();
    let client = reqwest::Client::new();
    assert!(kanbrix_api::domain::workspaces::automations::process_one(
        &pool,
        &client,
        Some(f.workspace_id)
    )
    .await
    .unwrap());

    // Step should be paused at waiting_approval and label NOT yet attached
    let steps = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!(
            "/api/v1/workspaces/{}/automations/step-executions",
            f.workspace_id
        ),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let gate = steps
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["step_id"] == "gate" && s["status"] == "waiting_approval")
        .expect("Approval step should be waiting_approval");
    let gate_id = gate["id"].as_i64().unwrap();
    let has_label_before: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM issue_labels WHERE issue_id=$1 AND label_id=$2)",
    )
    .bind(f.issue_id)
    .bind(label_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(
        !has_label_before,
        "Label must not apply before step approval"
    );

    // Approve the step -> downstream apply_tag step executes immediately and attaches label!
    json_request(
        &app,
        &f.token,
        Method::POST,
        &format!(
            "/api/v1/workspaces/{}/automations/step-executions/{gate_id}/approve",
            f.workspace_id
        ),
        json!({ "approved": true, "note": "Looks good" }),
        StatusCode::OK,
    )
    .await;
    let has_label_after: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM issue_labels WHERE issue_id=$1 AND label_id=$2)",
    )
    .bind(f.issue_id)
    .bind(label_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(
        has_label_after,
        "Downstream action must run after step approval"
    );

    // 2. Automatic offline-sync tombstones on doc delete & issue archive
    let doc_id = Uuid::new_v4();
    sqlx::query("INSERT INTO project_docs (id, project_id, title, content, created_by, updated_by) VALUES ($1,$2,'Temp Doc','hi',$3,$3)")
        .bind(doc_id)
        .bind(project_id)
        .bind(f.user_id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM project_docs WHERE id=$1")
        .bind(doc_id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE issues SET archived_at=now() WHERE id=$1")
        .bind(f.issue_id)
        .execute(&pool)
        .await
        .unwrap();

    let sync = json_request(
        &app,
        &f.token,
        Method::GET,
        &format!("/api/v1/projects/{project_id}/offline-sync"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let tombstones = sync["tombstones"].as_array().unwrap();
    assert!(tombstones
        .iter()
        .any(|t| t["entity_type"] == "doc" && t["entity_id"] == doc_id.to_string()));
    assert!(tombstones
        .iter()
        .any(|t| t["entity_type"] == "issue" && t["entity_id"] == f.issue_id.to_string()));

    // 3. Notification retry worker processes due failed notification cleanly
    let org_id = Uuid::new_v4();
    sqlx::query("INSERT INTO customer_organizations (id, workspace_id, name, domains) VALUES ($1,$2,'Retry Org',ARRAY['retry.test'])")
        .bind(org_id)
        .bind(f.workspace_id)
        .execute(&pool)
        .await
        .unwrap();
    let notif_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO customer_notifications (id, workspace_id, issue_id, organization_id, operation_id, recipient, subject, body, status, attempts, next_retry_at) \
         VALUES ($1,$2,$3,$4,$5,'ops@retry.test','Subject','Body','failed',1,now() - interval '1 minute')",
    )
    .bind(notif_id)
    .bind(f.workspace_id)
    .bind(f.issue_id)
    .bind(org_id)
    .bind(Uuid::new_v4())
    .execute(&pool)
    .await
    .unwrap();
    assert!(
        kanbrix_api::domain::issues::evidence::process_one_notification_retry(&pool)
            .await
            .unwrap()
    );
    let attempts: i32 =
        sqlx::query_scalar("SELECT attempts FROM customer_notifications WHERE id=$1")
            .bind(notif_id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(attempts, 2);
}
