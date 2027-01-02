use crate::common::{
    auth::{verify_workspace_membership, AuthenticatedUser},
    error::AppError,
    state::AppState,
};
use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

async fn admin(s: &AppState, ws: Uuid, user: Uuid) -> Result<(), AppError> {
    let role = verify_workspace_membership(&s.pool, ws, user).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden(
            "Administrator access required for allocations".into(),
        ));
    }
    super::configuration::permit(&s.pool, ws, role.to_str(), "manage_settings").await
}

fn valid_currency(c: &str) -> Result<String, AppError> {
    let up = c.trim().to_ascii_uppercase();
    if up.len() == 3 && up.bytes().all(|b| b.is_ascii_uppercase()) {
        Ok(up)
    } else {
        Err(AppError::ValidationError(
            "Currency must be a 3-letter ISO code (e.g. USD, EUR)".into(),
        ))
    }
}

// ---------------------------------------------------------------------------
// Phase 3C: Calibrated delivery forecasting (P50 / P80, risks, backtest)
// ---------------------------------------------------------------------------

pub fn compute_forecast_metrics(
    open: usize,
    velocity_newest_first: &[i64],
    blocked_count: usize,
) -> Value {
    if open == 0 {
        return json!({
            "status": "complete",
            "open": 0,
            "p50_sprints": 0,
            "p80_sprints": 0,
            "optimistic_sprints": 0,
            "median_throughput": 0.0,
            "mae": null,
            "interval_coverage_pct": null,
            "risk_factors": [],
        });
    }
    if velocity_newest_first.len() < 3 {
        let mut risks = vec!["Fewer than 3 completed sprints of throughput history".to_string()];
        if blocked_count > 0 {
            risks.push(format!(
                "{blocked_count} open item(s) have active blocking dependencies"
            ));
        }
        return json!({
            "status": "insufficient_history",
            "open": open,
            "p50_sprints": null,
            "p80_sprints": null,
            "optimistic_sprints": null,
            "median_throughput": null,
            "mae": null,
            "interval_coverage_pct": null,
            "risk_factors": risks,
        });
    }
    let mut sorted = velocity_newest_first.to_vec();
    sorted.sort_unstable();
    let n = sorted.len();
    let median = if n % 2 == 1 {
        sorted[n / 2] as f64
    } else {
        (sorted[n / 2 - 1] + sorted[n / 2]) as f64 / 2.0
    };
    let p20_idx = ((n - 1) as f64 * 0.20).floor() as usize;
    let p80_idx = ((n - 1) as f64 * 0.80).ceil() as usize;
    let conservative_vel = sorted[p20_idx] as f64;
    let optimistic_vel = sorted[p80_idx] as f64;

    let p50_sprints = if median > 0.0 {
        Some((open as f64 / median).ceil() as i64)
    } else {
        None
    };
    let p80_sprints = if conservative_vel > 0.0 {
        Some((open as f64 / conservative_vel).ceil() as i64)
    } else {
        None
    };
    let optimistic_sprints = if optimistic_vel > 0.0 {
        Some((open as f64 / optimistic_vel).ceil() as i64)
    } else {
        None
    };

    // Held-out rolling backtest: predict each newer sprint from older sprints only
    let mut abs_errors = Vec::new();
    let mut covered = 0usize;
    for i in 0..velocity_newest_first.len().saturating_sub(3) {
        let actual = velocity_newest_first[i] as f64;
        let mut prior = velocity_newest_first[i + 1..].to_vec();
        prior.sort_unstable();
        let pn = prior.len();
        let pred_med = if pn % 2 == 1 {
            prior[pn / 2] as f64
        } else {
            (prior[pn / 2 - 1] + prior[pn / 2]) as f64 / 2.0
        };
        let lo = prior[0] as f64;
        let hi = prior[pn - 1] as f64;
        abs_errors.push((actual - pred_med).abs());
        if actual >= lo && actual <= hi {
            covered += 1;
        }
    }
    let mae = if abs_errors.is_empty() {
        None
    } else {
        Some((abs_errors.iter().sum::<f64>() / abs_errors.len() as f64 * 10.0).round() / 10.0)
    };
    let coverage_pct = if abs_errors.is_empty() {
        None
    } else {
        Some((covered as f64 / abs_errors.len() as f64 * 100.0).round())
    };

    let mut risks = Vec::new();
    if blocked_count > 0 {
        risks.push(format!(
            "{blocked_count} open item(s) have active blocking dependencies"
        ));
    }
    if sorted[0] == 0 {
        risks.push("At least one recent sprint completed 0 visible items".to_string());
    } else if sorted[n - 1] > sorted[0] * 2 {
        risks.push("High sprint-to-sprint throughput variance (>2x spread)".to_string());
    }
    if let Some(m) = mae {
        if median > 0.0 && m / median > 0.35 {
            risks.push(format!(
                "Elevated historical forecast error (MAE {m:.1} items)"
            ));
        }
    }

    json!({
        "status": "calibrated",
        "open": open,
        "p50_sprints": p50_sprints,
        "p80_sprints": p80_sprints,
        "optimistic_sprints": optimistic_sprints,
        "median_throughput": median,
        "mae": mae,
        "backtest_samples": abs_errors.len(),
        "interval_coverage_pct": coverage_pct,
        "risk_factors": risks,
    })
}

pub async fn record_forecast_snapshots(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    let role = verify_workspace_membership(&s.pool, ws, u.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden("Editor access required".into()));
    }
    let Json(projects) = plan(u, State(s.clone()), Path(ws)).await?;
    let mut created = Vec::new();
    for p in projects {
        let Some(pid) = p["project_id"]
            .as_str()
            .and_then(|v| Uuid::parse_str(v).ok())
        else {
            continue;
        };
        let open = p["open"].as_i64().unwrap_or(0) as i32;
        let f = &p["forecast"];
        let p50 = f["p50_sprints"].as_i64().map(|v| v as i32);
        let p80 = f["p80_sprints"].as_i64().map(|v| v as i32);
        let med = f["median_throughput"].as_f64();
        let risks = f["risk_factors"].clone();
        let snap: Value = sqlx::query_scalar(
            "INSERT INTO forecast_snapshots (workspace_id, project_id, open_count, p50_sprints, p80_sprints, median_throughput, risk_factors) \
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING to_jsonb(forecast_snapshots)",
        )
        .bind(ws)
        .bind(pid)
        .bind(open)
        .bind(p50)
        .bind(p80)
        .bind(med)
        .bind(risks)
        .fetch_one(&s.pool)
        .await?;
        created.push(snap);
    }
    Ok(Json(created))
}

// ---------------------------------------------------------------------------
// Phase 4C: Resource allocations, calendars, exchange rates, budgets & corrections
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct Day {
    day: NaiveDate,
}
pub async fn allocations(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Query(q): Query<Day>,
) -> Result<Json<Vec<Value>>, AppError> {
    admin(&s, ws, u.id).await?;
    Ok(Json(sqlx::query_scalar("SELECT jsonb_build_object('user_id',m.user_id,'name',u.name,'entries',coalesce(
 (SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object('project',p.name) ORDER BY a.id) FROM workspace_allocations a LEFT JOIN projects p ON p.id=a.project_id
 WHERE a.workspace_id=m.workspace_id AND a.user_id=m.user_id AND a.work_day=$2),'[]'::jsonb)) FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.name,m.user_id")
 .bind(ws).bind(q.day).fetch_all(&s.pool).await?))
}

#[derive(Deserialize)]
pub struct Allocation {
    user_id: Uuid,
    project_id: Option<Uuid>,
    work_day: NaiveDate,
    kind: String,
    percent: i32,
    rate_cents: i32,
    operation_id: Uuid,
    #[serde(default)]
    currency: Option<String>,
    #[serde(default)]
    correction_of: Option<Uuid>,
    #[serde(default)]
    note: Option<String>,
}

pub async fn allocate(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(a): Json<Allocation>,
) -> Result<Json<Uuid>, AppError> {
    admin(&s, ws, u.id).await?;
    let currency = match a.currency.as_deref() {
        Some(c) if !c.trim().is_empty() => valid_currency(c)?,
        _ => "USD".to_string(),
    };
    let note = a.note.as_deref().unwrap_or("").trim();
    if note.len() > 500 {
        return Err(AppError::ValidationError(
            "Note must be <= 500 characters".into(),
        ));
    }
    let valid_percent = if a.correction_of.is_some() {
        (-100..=100).contains(&a.percent) && a.percent != 0
    } else {
        (1..=100).contains(&a.percent)
    };
    if !valid_percent
        || !(0..=100_000_000).contains(&a.rate_cents)
        || !matches!(a.kind.as_str(), "leave" | "allocation" | "timesheet")
        || (a.kind == "leave") != a.project_id.is_none()
        || (a.kind == "leave" && a.rate_cents != 0)
    {
        return Err(AppError::ValidationError("Invalid resource entry".into()));
    }

    // If creating an immutable correction entry, lock original's historical rate_cents & currency
    let (effective_rate, effective_currency) = if let Some(orig_id) = a.correction_of {
        if a.kind != "timesheet" {
            return Err(AppError::ValidationError(
                "Corrections only apply to approved timesheet entries".into(),
            ));
        }
        let orig: Option<(i32, String)> = sqlx::query_as(
            "SELECT rate_cents, currency FROM workspace_allocations \
             WHERE id=$1 AND workspace_id=$2 AND kind='timesheet' AND approved_at IS NOT NULL",
        )
        .bind(orig_id)
        .bind(ws)
        .fetch_optional(&s.pool)
        .await?;
        let Some((orig_rate, orig_curr)) = orig else {
            return Err(AppError::Conflict(
                "Correction must reference an existing approved timesheet entry".into(),
            ));
        };
        (orig_rate, orig_curr)
    } else {
        (a.rate_cents, currency)
    };

    let id = sqlx::query_scalar(
        "INSERT INTO workspace_allocations(workspace_id,project_id,user_id,work_day,kind,percent,rate_cents,operation_id,currency,correction_of,note)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
         WHERE EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$3)
           AND ($2::uuid IS NULL OR EXISTS(SELECT 1 FROM projects WHERE workspace_id=$1 AND id=$2))
         ON CONFLICT(workspace_id,operation_id) DO UPDATE SET operation_id=$8
         WHERE workspace_allocations.user_id=$3 AND workspace_allocations.project_id IS NOT DISTINCT FROM $2
           AND workspace_allocations.work_day=$4 AND workspace_allocations.kind=$5
           AND workspace_allocations.percent=$6 AND workspace_allocations.rate_cents=$7
         RETURNING id",
    )
    .bind(ws)
    .bind(a.project_id)
    .bind(a.user_id)
    .bind(a.work_day)
    .bind(a.kind)
    .bind(a.percent)
    .bind(effective_rate)
    .bind(a.operation_id)
    .bind(&effective_currency)
    .bind(a.correction_of)
    .bind(note)
    .fetch_optional(&s.pool)
    .await?
    .ok_or_else(|| AppError::Conflict("Invalid project, member or repeated operation".into()))?;
    Ok(Json(id))
}

pub async fn approve(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, id)): Path<(Uuid, Uuid)>,
) -> Result<Json<bool>, AppError> {
    admin(&s, ws, u.id).await?;
    let count = sqlx::query(
        "UPDATE workspace_allocations SET approved_at=coalesce(approved_at,now()) WHERE workspace_id=$1 AND id=$2 AND kind='timesheet'",
    )
    .bind(ws)
    .bind(id)
    .execute(&s.pool)
    .await?;
    Ok(Json(count.rows_affected() == 1))
}

#[derive(Deserialize)]
pub struct SaveWorkCalendar {
    pub name: String,
    pub timezone: String,
    pub work_days: Vec<i32>,
    pub hours_per_day: i32,
    #[serde(default)]
    pub holidays: Vec<String>,
}

pub async fn get_work_calendar(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    verify_workspace_membership(&s.pool, ws, u.id).await?;
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(c) FROM workspace_work_calendars c WHERE workspace_id=$1",
    )
    .bind(ws)
    .fetch_optional(&s.pool)
    .await?;
    Ok(Json(row.unwrap_or_else(|| {
        json!({
            "workspace_id": ws,
            "name": "Standard",
            "timezone": "UTC",
            "work_days": [1, 2, 3, 4, 5],
            "hours_per_day": 8,
            "holidays": []
        })
    })))
}

pub async fn save_work_calendar(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<SaveWorkCalendar>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let name = req.name.trim();
    let tz = req.timezone.trim();
    if name.is_empty()
        || name.len() > 80
        || tz.is_empty()
        || tz.len() > 64
        || !(1..=24).contains(&req.hours_per_day)
        || req.work_days.is_empty()
        || req.work_days.iter().any(|d| !(0..=6).contains(d))
    {
        return Err(AppError::ValidationError(
            "Invalid work calendar configuration".into(),
        ));
    }
    let saved: Value = sqlx::query_scalar(
        "INSERT INTO workspace_work_calendars (workspace_id, name, timezone, work_days, hours_per_day, holidays, updated_at) \
         VALUES ($1,$2,$3,$4,$5,$6,now()) \
         ON CONFLICT (workspace_id) DO UPDATE SET name=$2, timezone=$3, work_days=$4, hours_per_day=$5, holidays=$6, updated_at=now() \
         RETURNING to_jsonb(workspace_work_calendars)",
    )
    .bind(ws)
    .bind(name)
    .bind(tz)
    .bind(&req.work_days)
    .bind(req.hours_per_day)
    .bind(&req.holidays)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(saved))
}

#[derive(Deserialize)]
pub struct UpsertExchangeRate {
    pub from_currency: String,
    pub to_currency: String,
    pub rate: f64,
    pub effective_date: Option<NaiveDate>,
}

pub async fn list_exchange_rates(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    admin(&s, ws, u.id).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(r) FROM workspace_exchange_rates r WHERE workspace_id=$1 ORDER BY from_currency, to_currency",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn upsert_exchange_rate(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<UpsertExchangeRate>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let from = valid_currency(&req.from_currency)?;
    let to = valid_currency(&req.to_currency)?;
    if from == to || !req.rate.is_finite() || req.rate <= 0.0 {
        return Err(AppError::ValidationError(
            "Provide two distinct ISO currencies and a positive exchange rate".into(),
        ));
    }
    let eff = req
        .effective_date
        .unwrap_or_else(|| Utc::now().date_naive());
    let saved: Value = sqlx::query_scalar(
        "INSERT INTO workspace_exchange_rates (workspace_id, from_currency, to_currency, rate, effective_date, updated_at) \
         VALUES ($1,$2,$3,$4,$5,now()) \
         ON CONFLICT (workspace_id, from_currency, to_currency) DO UPDATE SET rate=$4, effective_date=$5, updated_at=now() \
         RETURNING to_jsonb(workspace_exchange_rates)",
    )
    .bind(ws)
    .bind(&from)
    .bind(&to)
    .bind(req.rate)
    .bind(eff)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(saved))
}

#[derive(Deserialize)]
pub struct UpsertProjectBudget {
    pub project_id: Uuid,
    pub currency: String,
    pub budget_cents: i64,
    #[serde(default = "default_alert_threshold")]
    pub alert_threshold_pct: i32,
}
fn default_alert_threshold() -> i32 {
    80
}

pub async fn upsert_project_budget(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<UpsertProjectBudget>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let curr = valid_currency(&req.currency)?;
    if req.budget_cents < 0 || !(1..=100).contains(&req.alert_threshold_pct) {
        return Err(AppError::ValidationError(
            "Invalid budget or alert threshold".into(),
        ));
    }
    let saved: Option<Value> = sqlx::query_scalar(
        "INSERT INTO project_budgets (project_id, workspace_id, currency, budget_cents, alert_threshold_pct, updated_at) \
         SELECT p.id, $2, $3, $4, $5, now() FROM projects p WHERE p.id=$1 AND p.workspace_id=$2 \
         ON CONFLICT (project_id) DO UPDATE SET currency=$3, budget_cents=$4, alert_threshold_pct=$5, updated_at=now() \
         RETURNING to_jsonb(project_budgets)",
    )
    .bind(req.project_id)
    .bind(ws)
    .bind(&curr)
    .bind(req.budget_cents)
    .bind(req.alert_threshold_pct)
    .fetch_optional(&s.pool)
    .await?;
    let row = saved.ok_or_else(|| AppError::NotFound("Project not found in workspace".into()))?;
    Ok(Json(row))
}

pub async fn budget_summary(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    admin(&s, ws, u.id).await?;
    let hours_per_day: i32 = sqlx::query_scalar(
        "SELECT hours_per_day FROM workspace_work_calendars WHERE workspace_id=$1",
    )
    .bind(ws)
    .fetch_optional(&s.pool)
    .await?
    .unwrap_or(8);

    let rates: Vec<(String, String, f64)> = sqlx::query_as(
        "SELECT from_currency, to_currency, rate FROM workspace_exchange_rates WHERE workspace_id=$1",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    let rate_map: HashMap<(String, String), f64> =
        rates.into_iter().map(|(f, t, r)| ((f, t), r)).collect();

    let budgets: Vec<(Uuid, String, String, i64, i32)> = sqlx::query_as(
        "SELECT b.project_id, p.name, b.currency, b.budget_cents, b.alert_threshold_pct \
         FROM project_budgets b JOIN projects p ON p.id=b.project_id \
         WHERE b.workspace_id=$1 ORDER BY p.name",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;

    let entries: Vec<(Uuid, i32, i32, String)> = sqlx::query_as(
        "SELECT project_id, percent, rate_cents, currency FROM workspace_allocations \
         WHERE workspace_id=$1 AND project_id IS NOT NULL AND kind='timesheet' AND approved_at IS NOT NULL",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;

    let mut out = Vec::with_capacity(budgets.len());
    for (pid, pname, target_curr, budget_cents, threshold_pct) in budgets {
        let mut total_cents: i64 = 0;
        let mut missing_rates: Vec<String> = Vec::new();
        for (epid, pct, rate_cents, entry_curr) in entries.iter().filter(|e| e.0 == pid) {
            let _ = epid;
            let raw_cents =
                ((*rate_cents as f64) * (hours_per_day as f64) * (*pct as f64) / 100.0).round();
            if entry_curr == &target_curr {
                total_cents += raw_cents as i64;
            } else if let Some(&fx) = rate_map.get(&(entry_curr.clone(), target_curr.clone())) {
                total_cents += (raw_cents * fx).round() as i64;
            } else {
                let pair = format!("{entry_curr}->{target_curr}");
                if !missing_rates.contains(&pair) {
                    missing_rates.push(pair);
                }
            }
        }
        let util_pct = if budget_cents > 0 && missing_rates.is_empty() {
            Some(((total_cents as f64 / budget_cents as f64) * 100.0).round() as i64)
        } else {
            None
        };
        let threshold_exceeded = util_pct.is_some_and(|u| u >= i64::from(threshold_pct));
        out.push(json!({
            "project_id": pid,
            "project_name": pname,
            "currency": target_curr,
            "budget_cents": budget_cents,
            "spent_cents": if missing_rates.is_empty() { Some(total_cents) } else { None },
            "utilization_pct": util_pct,
            "alert_threshold_pct": threshold_pct,
            "threshold_exceeded": threshold_exceeded,
            "missing_exchange_rates": missing_rates,
        }));
    }
    Ok(Json(out))
}

// ---------------------------------------------------------------------------
// Phase 4A: Cross-project planning, shared releases & collaborative scenarios
// ---------------------------------------------------------------------------

pub async fn plan(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    verify_workspace_membership(&s.pool, ws, u.id).await?;
    let mut rows: Vec<Value> = sqlx::query_scalar("WITH visible AS (
    SELECT i.id,i.project_id,i.title,i.updated_at,i.due_date,i.sprint_id,i.issue_number,lower(st.category)='done' AS done,p.project_key
    FROM projects p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=$2
    JOIN issues i ON i.project_id=p.id JOIN issue_statuses st ON st.id=i.status_id WHERE p.workspace_id=$1 AND i.archived_at IS NULL
    AND (NOT p.is_private OR m.role IN ('Admin','Owner') OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=$2))
    AND (i.security_level<>'admins' OR m.role IN ('Admin','Owner')) AND (i.security_level<>'members' OR m.role<>'Viewer')
 ), edges AS (
    SELECT source_issue_id AS predecessor,target_issue_id AS successor FROM issue_links WHERE link_type='blocks'
    UNION ALL SELECT target_issue_id,source_issue_id FROM issue_links WHERE link_type='is_blocked_by'
 ), dependencies AS (
    SELECT e.predecessor,jsonb_agg(DISTINCT e.successor) AS targets FROM edges e
    JOIN visible next_issue ON next_issue.id=e.successor AND NOT next_issue.done GROUP BY e.predecessor
 ), history AS (
    SELECT x.project_id,sp.id,sp.end_date AS ending,count(*) FILTER(WHERE snap.completed) AS completed
    FROM sprint_completion_items snap JOIN sprints sp ON sp.id=snap.sprint_id
    JOIN visible x ON x.id=snap.issue_id AND x.project_id=sp.project_id
    WHERE sp.status='completed' AND sp.end_date IS NOT NULL GROUP BY x.project_id,sp.id,sp.end_date
    UNION ALL
    SELECT x.project_id,sp.id,sp.end_date,count(*) FILTER(WHERE x.done)
    FROM visible x JOIN sprints sp ON sp.id=x.sprint_id AND sp.project_id=x.project_id
    WHERE sp.status='completed' AND sp.end_date IS NOT NULL AND sp.snapshot_at IS NULL GROUP BY x.project_id,sp.id,sp.end_date
 ) SELECT jsonb_build_object('project_id',v.project_id,'key',v.project_key,
 'open',count(*) FILTER(WHERE NOT v.done),'items',coalesce(jsonb_agg(to_jsonb(v)||jsonb_build_object('blocks',coalesce(d.targets,'[]'::jsonb)) ORDER BY v.due_date,v.id) FILTER(WHERE NOT v.done),'[]'::jsonb),
 'velocity',coalesce((SELECT jsonb_agg(a.completed ORDER BY a.ending DESC,a.id) FROM
 (SELECT * FROM history h WHERE h.project_id=v.project_id ORDER BY h.ending DESC,h.id LIMIT 8)a),'[]'::jsonb))
 FROM visible v LEFT JOIN dependencies d ON d.predecessor=v.id GROUP BY v.project_id,v.project_key ORDER BY v.project_key")
 .bind(ws).bind(u.id).fetch_all(&s.pool).await?;

    // Batch-fetch the latest forecast snapshot per project in a single query (no N+1)
    type ProjectSnapshotRow = (Uuid, Option<i32>, Option<i32>, DateTime<Utc>);
    type ForecastSnap = (Option<i32>, Option<i32>, DateTime<Utc>);
    let latest_snapshots: Vec<ProjectSnapshotRow> = sqlx::query_as(
        "SELECT DISTINCT ON (project_id) project_id, p50_sprints, p80_sprints, created_at \
         FROM forecast_snapshots \
         WHERE workspace_id=$1 \
         ORDER BY project_id, created_at DESC",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    let snap_map: HashMap<Uuid, ForecastSnap> = latest_snapshots
        .into_iter()
        .map(|(pid, p50, p80, at)| (pid, (p50, p80, at)))
        .collect();

    for row in &mut rows {
        let open = row["open"].as_u64().unwrap_or(0) as usize;
        let vel: Vec<i64> = row["velocity"]
            .as_array()
            .map(|a| a.iter().filter_map(Value::as_i64).collect())
            .unwrap_or_default();
        let blocked_count = row["items"]
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter(|it| it["blocks"].as_array().is_some_and(|b| !b.is_empty()))
                    .count()
            })
            .unwrap_or(0);
        let forecast = compute_forecast_metrics(open, &vel, blocked_count);
        if let Some(pid) = row["project_id"]
            .as_str()
            .and_then(|v| Uuid::parse_str(v).ok())
        {
            let prev = snap_map.get(&pid).copied();
            if let Some(obj) = row.as_object_mut() {
                let delta = prev.map(|(prev_p50, prev_p80, at)| {
                    json!({
                        "previous_p50_sprints": prev_p50,
                        "previous_p80_sprints": prev_p80,
                        "p50_delta": forecast["p50_sprints"].as_i64().zip(prev_p50).map(|(c, p)| c - i64::from(p)),
                        "captured_at": at,
                    })
                });
                obj.insert("forecast".into(), forecast);
                obj.insert("previous_snapshot".into(), delta.unwrap_or(Value::Null));
            }
        }
    }
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct Move {
    id: Uuid,
    updated_at: DateTime<Utc>,
    due_date: DateTime<Utc>,
}

pub async fn apply(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(mut changes): Json<Vec<Move>>,
) -> Result<Json<usize>, AppError> {
    if changes.is_empty() || changes.len() > 100 {
        return Err(AppError::ValidationError("Choose 1 to 100 issues".into()));
    }
    let role = verify_workspace_membership(&s.pool, ws, u.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden("Editor required".into()));
    }
    super::configuration::permit(&s.pool, ws, role.to_str(), "edit_issues").await?;
    changes.sort_by_key(|r| r.id);
    let mut tx = s.pool.begin().await?;
    for item in &changes {
        let changed=sqlx::query("UPDATE issues i SET due_date=$1,updated_at=now() FROM projects p JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=$5
    WHERE p.id=i.project_id AND p.workspace_id=$2 AND i.id=$3 AND i.updated_at=$4 AND i.archived_at IS NULL AND m.role<>'Viewer'
    AND (NOT p.is_private OR m.role IN ('Admin','Owner') OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=$5))
    AND (i.security_level<>'admins' OR m.role IN ('Admin','Owner')) AND (i.start_date IS NULL OR i.start_date<=$1)")
   .bind(item.due_date).bind(ws).bind(item.id).bind(item.updated_at).bind(u.id).execute(&mut *tx).await?;
        if changed.rows_affected() != 1 {
            return Err(AppError::Conflict(
                "Dates, issue version or permissions changed. No moves were applied".into(),
            ));
        }
    }
    tx.commit().await?;
    Ok(Json(changes.len()))
}

#[derive(Deserialize)]
pub struct UpsertSharedRelease {
    pub name: String,
    pub target_date: Option<NaiveDate>,
    #[serde(default = "default_release_status")]
    pub status: String,
    #[serde(default)]
    pub project_ids: Vec<Uuid>,
    #[serde(default)]
    pub notes: String,
}
fn default_release_status() -> String {
    "planned".to_string()
}

pub async fn list_shared_releases(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    verify_workspace_membership(&s.pool, ws, u.id).await?;
    // Filter project_ids to only projects the caller can see (private project redaction!)
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id', r.id,
            'name', r.name,
            'target_date', r.target_date,
            'status', r.status,
            'notes', r.notes,
            'updated_at', r.updated_at,
            'project_ids', coalesce((
                SELECT jsonb_agg(p.id)
                FROM projects p
                JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=$2
                WHERE p.id = ANY(r.project_ids) AND p.workspace_id=$1
                  AND (NOT p.is_private OR m.role IN ('Admin','Owner')
                       OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=$2))
            ), '[]'::jsonb),
            'redacted_project_count', (
                SELECT count(*) FROM unnest(r.project_ids) pid
                WHERE NOT EXISTS (
                    SELECT 1 FROM projects p
                    JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=$2
                    WHERE p.id = pid AND p.workspace_id=$1
                      AND (NOT p.is_private OR m.role IN ('Admin','Owner')
                           OR EXISTS(SELECT 1 FROM project_members pm WHERE pm.project_id=p.id AND pm.user_id=$2))
                )
            )
         )
         FROM workspace_shared_releases r
         WHERE r.workspace_id=$1
         ORDER BY r.target_date NULLS LAST, r.updated_at DESC",
    )
    .bind(ws)
    .bind(u.id)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn create_shared_release(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<UpsertSharedRelease>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let name = req.name.trim();
    if name.is_empty()
        || name.len() > 120
        || !matches!(
            req.status.as_str(),
            "planned" | "in_progress" | "released" | "cancelled"
        )
    {
        return Err(AppError::ValidationError("Invalid shared release".into()));
    }
    let valid_projects: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM projects WHERE workspace_id=$1 AND id = ANY($2)")
            .bind(ws)
            .bind(&req.project_ids)
            .fetch_all(&s.pool)
            .await?;
    let saved: Value = sqlx::query_scalar(
        "INSERT INTO workspace_shared_releases (workspace_id, name, target_date, status, project_ids, notes, created_by) \
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING to_jsonb(workspace_shared_releases)",
    )
    .bind(ws)
    .bind(name)
    .bind(req.target_date)
    .bind(&req.status)
    .bind(&valid_projects)
    .bind(req.notes.trim())
    .bind(u.id)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(saved))
}

#[derive(Deserialize)]
pub struct SaveScenario {
    pub id: Option<Uuid>,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub changes: Value,
    #[serde(default)]
    pub revision: i32,
}

pub async fn list_scenarios(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    verify_workspace_membership(&s.pool, ws, u.id).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(sc) FROM planning_scenarios sc WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 50",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn save_scenario(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(req): Json<SaveScenario>,
) -> Result<Json<Value>, AppError> {
    let role = verify_workspace_membership(&s.pool, ws, u.id).await?;
    if !role.can_edit_project() {
        return Err(AppError::Forbidden("Editor access required".into()));
    }
    let name = req.name.trim();
    if name.is_empty() || name.len() > 120 || !req.changes.is_array() {
        return Err(AppError::ValidationError(
            "Invalid scenario name or changes array".into(),
        ));
    }
    let saved = if let Some(sid) = req.id {
        sqlx::query_scalar(
            "UPDATE planning_scenarios \
             SET name=$3, description=$4, changes_json=$5, revision=revision+1, updated_by=$6, updated_at=now() \
             WHERE id=$1 AND workspace_id=$2 AND revision=$7 \
             RETURNING to_jsonb(planning_scenarios)",
        )
        .bind(sid)
        .bind(ws)
        .bind(name)
        .bind(req.description.trim())
        .bind(&req.changes)
        .bind(u.id)
        .bind(req.revision)
        .fetch_optional(&s.pool)
        .await?
        .ok_or_else(|| {
            AppError::Conflict("Scenario was updated by another user. Refresh before saving".into())
        })?
    } else {
        sqlx::query_scalar(
            "INSERT INTO planning_scenarios (workspace_id, name, description, changes_json, created_by, updated_by) \
             VALUES ($1,$2,$3,$4,$5,$5) RETURNING to_jsonb(planning_scenarios)",
        )
        .bind(ws)
        .bind(name)
        .bind(req.description.trim())
        .bind(&req.changes)
        .bind(u.id)
        .fetch_one(&s.pool)
        .await?
    };
    Ok(Json(saved))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calibrated_forecast_backtest_produces_p50_p80_and_coverage() {
        // 6 completed sprints newest-first
        let res = compute_forecast_metrics(20, &[6, 5, 7, 4, 6, 5], 2);
        assert_eq!(res["status"], "calibrated");
        assert!(res["p50_sprints"].as_i64().unwrap() >= 3);
        assert!(res["p80_sprints"].as_i64().unwrap() >= res["p50_sprints"].as_i64().unwrap());
        assert_eq!(res["backtest_samples"], 3);
        assert!(res["interval_coverage_pct"].as_f64().is_some());
        assert!(!res["risk_factors"].as_array().unwrap().is_empty());
    }
}
