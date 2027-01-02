use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use crate::domain::workspaces::configuration::permit;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use uuid::Uuid;

pub(super) async fn access(s: &AppState, id: Uuid, user: Uuid) -> Result<(Uuid, String), AppError> {
    let (ws, role) = super::relations::ensure_issue_access(&s.pool, id, user).await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden("Project editor required".into()));
    }
    permit(&s.pool, ws, &role, "edit_issues").await?;
    Ok((ws, role))
}
fn invalid() -> AppError {
    AppError::ValidationError("Check the required fields, lengths and allowed values".into())
}
fn field(s: &str, n: usize) -> Result<&str, AppError> {
    if s.trim().is_empty() || s.len() > n || s.contains('\0') {
        Err(invalid())
    } else {
        Ok(s.trim())
    }
}

#[derive(Deserialize)]
pub struct Report {
    operation_id: Uuid,
    organization_id: Uuid,
    product: String,
    environment: String,
    release_line: String,
    installed: String,
    fixed_version: String,
    outcome: String,
    source: String,
    observed_at: DateTime<Utc>,
    published: bool,
}

fn effective(outcome: &str, observed: DateTime<Utc>, now: DateTime<Utc>) -> &str {
    if observed < now - chrono::Duration::days(30) {
        "unknown"
    } else {
        outcome
    }
}

pub async fn reports(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, id, user.id).await?;
    let rows=sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('organization',o.name,'actor',u.name,
        'current_status',CASE WHEN r.observed_at < now()-interval '30 days' THEN 'unknown' ELSE r.outcome END)
        FROM installation_reports r JOIN customer_organizations o ON o.id=r.organization_id
        LEFT JOIN users u ON u.id=r.actor_id WHERE r.issue_id=$1 ORDER BY r.observed_at DESC,r.created_at DESC LIMIT 200")
        .bind(id).fetch_all(&s.pool).await?;
    Ok(Json(rows))
}

pub async fn report(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(r): Json<Report>,
) -> Result<Json<Uuid>, AppError> {
    let (ws, role) = access(&s, id, user.id).await?;
    if r.published && !matches!(role.as_str(), "Admin" | "Owner") {
        return Err(AppError::Forbidden(
            "Admin approval required for portal updates".into(),
        ));
    }
    if !matches!(
        r.outcome.as_str(),
        "affected"
            | "fix available"
            | "deployment pending"
            | "verified fixed"
            | "rolled back"
            | "unknown"
    ) || !matches!(r.source.as_str(), "manual" | "import")
        || r.observed_at > Utc::now() + chrono::Duration::minutes(1)
        || (r.outcome == "verified fixed"
            && (r.fixed_version.trim().is_empty() || r.installed.trim() != r.fixed_version.trim()))
        || r.fixed_version.len() > 100
        || r.installed.len() > 100
        || (r.outcome != "unknown" && r.installed.trim().is_empty())
        || (r.published && r.environment.trim() != "production")
    {
        return Err(invalid());
    }
    let mut tx = s.pool.begin().await?;
    sqlx::query("SELECT id FROM issues WHERE id=$1 FOR UPDATE")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let repeat: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM installation_reports WHERE issue_id=$1 AND operation_id=$2)",
    )
    .bind(id)
    .bind(r.operation_id)
    .fetch_one(&mut *tx)
    .await?;
    let saved:Uuid=sqlx::query_scalar("INSERT INTO installation_reports(issue_id,organization_id,operation_id,actor_id,product,environment,release_line,installed,fixed_version,outcome,source,observed_at,published)
        SELECT i.id,o.id,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM issues i JOIN customer_organizations o ON o.id=$2
        WHERE i.id=$1 AND o.workspace_id=$14 AND (NOT $13 OR o.id=i.customer_org_id)
        ON CONFLICT(issue_id,operation_id) DO UPDATE SET operation_id=EXCLUDED.operation_id
        WHERE installation_reports.actor_id=EXCLUDED.actor_id AND installation_reports.organization_id=EXCLUDED.organization_id
        AND installation_reports.product=EXCLUDED.product AND installation_reports.environment=EXCLUDED.environment
        AND installation_reports.release_line=EXCLUDED.release_line AND installation_reports.installed=EXCLUDED.installed
        AND installation_reports.fixed_version=EXCLUDED.fixed_version AND installation_reports.outcome=EXCLUDED.outcome
        AND installation_reports.source=EXCLUDED.source AND installation_reports.observed_at=EXCLUDED.observed_at
        AND installation_reports.published=EXCLUDED.published RETURNING id")
        .bind(id).bind(r.organization_id).bind(r.operation_id).bind(user.id).bind(field(&r.product,100)?).bind(field(&r.environment,64)?)
        .bind(field(&r.release_line,64)?).bind(r.installed.trim()).bind(r.fixed_version.trim()).bind(&r.outcome).bind(&r.source)
        .bind(r.observed_at).bind(r.published).bind(ws).fetch_optional(&mut *tx).await?
        .ok_or_else(||AppError::Conflict("Check the request organization and operation ID".into()))?;
    if !repeat {
        let label = format!(
            "{} {} · {} ({})",
            r.product.trim(),
            r.release_line.trim(),
            if r.installed.trim().is_empty() {
                "unknown"
            } else {
                r.installed.trim()
            },
            r.source
        );
        let event_kind = if r.outcome == "rolled back" {
            "rollback"
        } else if r.outcome == "verified fixed" {
            "verification"
        } else {
            "deployment"
        };
        sqlx::query(
            "INSERT INTO issue_delivery_events \
                (issue_id, event_kind, environment, label, status, actor_id, is_public, occurred_at, metadata) \
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        )
        .bind(id)
        .bind(event_kind)
        .bind(r.environment.trim())
        .bind(label)
        .bind(&r.outcome)
        .bind(user.id)
        .bind(r.published)
        .bind(r.observed_at)
        .bind(json!({
            "installation_report_id": saved,
            "organization_id": r.organization_id,
            "product": r.product.trim(),
            "release_line": r.release_line.trim(),
            "fixed_version": r.fixed_version.trim(),
        }))
        .execute(&mut *tx)
        .await?;
    }
    if !repeat && r.published && effective(&r.outcome, r.observed_at, Utc::now()) != "unknown" {
        apply_evidence(&mut tx, id, saved).await?;
    }
    tx.commit().await?;
    Ok(Json(saved))
}

pub(crate) async fn public_updates(
    pool: &sqlx::PgPool,
    id: Uuid,
    org: Option<Uuid>,
) -> Result<Vec<Value>, AppError> {
    let rows:Vec<(String,String,String,DateTime<Utc>)>=sqlx::query_as("SELECT product,release_line,outcome,observed_at FROM (
        SELECT DISTINCT ON(product,release_line) product,release_line,outcome,observed_at,published FROM installation_reports
        WHERE issue_id=$1 AND organization_id=$2 AND environment='production'
        ORDER BY product,release_line,observed_at DESC,created_at DESC
    ) latest WHERE published ORDER BY observed_at DESC LIMIT 50").bind(id).bind(org).fetch_all(pool).await?;
    let now = Utc::now();
    Ok(rows.into_iter().map(|(product,line,outcome,at)|json!({"product":product,"line":line,"status":effective(&outcome,at,now),"observed_at":at})).collect())
}

fn words(input: &str) -> BTreeSet<String> {
    input
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| {
            w.len() > 1
                && !matches!(
                    *w,
                    "the" | "and" | "in" | "on" | "for" | "to" | "is" | "of" | "my"
                )
        })
        .map(str::to_owned)
        .collect()
}
fn similarity(a: &BTreeSet<String>, b: &BTreeSet<String>) -> usize {
    let common = a.intersection(b).count();
    if common < 2 && (a != b || a.is_empty()) {
        return 0;
    }
    common * 100 / a.union(b).count().max(1)
}
fn error_signatures(input: &str) -> BTreeSet<String> {
    let mut sigs = BTreeSet::new();
    for raw in input.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-') {
        let lower = raw.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "500"
                | "502"
                | "503"
                | "504"
                | "429"
                | "timeout"
                | "oom"
                | "deadlock"
                | "panic"
                | "econnrefused"
                | "econnreset"
                | "nullpointer"
                | "segfault"
                | "sqlstate"
        ) || lower.starts_with("err_")
            || lower.starts_with("err-")
            || lower.starts_with("ora-")
            || lower.starts_with("pg-")
        {
            sigs.insert(lower);
        }
    }
    sigs
}

fn incident_score(
    src_words: &BTreeSet<String>,
    src_sigs: &BTreeSet<String>,
    cand_text: &str,
    same_component: bool,
    same_release: bool,
    hours_apart: i64,
) -> (usize, usize, bool, bool) {
    let cand_words = words(cand_text);
    let cand_sigs = error_signatures(cand_text);
    let overlap = similarity(src_words, &cand_words);
    let sig_match = !src_sigs.is_empty() && src_sigs.intersection(&cand_sigs).next().is_some();
    let recent_proximity = hours_apart <= 24;
    let proximity_bonus = if hours_apart <= 24 {
        10
    } else if hours_apart <= 168 {
        5
    } else {
        0
    };
    let score = (overlap
        + usize::from(sig_match) * 25
        + usize::from(same_component) * 10
        + usize::from(same_release) * 5
        + proximity_bonus)
        .min(100);
    (score, overlap, sig_match, recent_proximity)
}

#[derive(Deserialize, Default)]
pub struct MatchFilter {
    #[serde(default)]
    dismissed: bool,
}
pub async fn matches(
    Query(filter): Query<MatchFilter>,
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    let (_, role) = access(&s, id, user.id).await?;
    let (title, description, created_at): (String, Option<String>, DateTime<Utc>) =
        sqlx::query_as("SELECT title, description, created_at FROM issues WHERE id=$1")
            .bind(id)
            .fetch_one(&s.pool)
            .await?;
    let src_combined = format!("{} {}", title, description.as_deref().unwrap_or(""));
    let source = words(&title);
    let src_sigs = error_signatures(&src_combined);
    use futures_util::TryStreamExt;
    type MatchRow = (
        Uuid,
        String,
        String,
        Option<String>,
        Option<String>,
        bool,
        bool,
        DateTime<Utc>,
    );
    let mut rows = sqlx::query_as::<_, MatchRow>(
        "SELECT i.id,concat(p.project_key,'-',i.issue_number),i.title,i.description,d.decision,
         coalesce(a.component_id=i.component_id,false),coalesce(a.release_id=i.release_id,false),i.created_at
         FROM issues a JOIN issues i ON i.project_id=a.project_id AND i.id<>a.id JOIN projects p ON p.id=i.project_id
         LEFT JOIN issue_match_decisions d ON d.issue_id=least(a.id,i.id) AND d.candidate_id=greatest(a.id,i.id)
         WHERE a.id=$1 AND i.archived_at IS NULL
           AND (i.security_level<>'admins' OR $2 IN ('Admin','Owner'))
           AND (i.security_level<>'members' OR $2<>'Viewer')
           AND (d.decision IS NOT DISTINCT FROM 'dismissed')=$3
         ORDER BY i.updated_at DESC,i.id",
    )
    .bind(id)
    .bind(role)
    .bind(filter.dismissed)
    .fetch(&s.pool);
    let mut ranked = Vec::new();
    while let Some((candidate, key, cand_title, cand_desc, decision, component, release, cand_at)) =
        rows.try_next().await?
    {
        let cand_combined = format!("{} {}", cand_title, cand_desc.as_deref().unwrap_or(""));
        let hours_apart = (created_at - cand_at).num_hours().abs();
        let (score, overlap, sig_match, recent) = incident_score(
            &source,
            &src_sigs,
            &cand_combined,
            component,
            release,
            hours_apart,
        );
        if score < 45 && decision.is_none() {
            continue;
        }
        let mut reasons = Vec::new();
        if overlap > 0 {
            reasons.push(format!("{overlap}% title overlap"));
        }
        if sig_match {
            reasons.push("Matching error signature".into());
        }
        if component {
            reasons.push("Same component".into());
        }
        if release {
            reasons.push("Same release".into());
        }
        if recent {
            reasons.push("Within 24h".into());
        }
        let grouped = decision.as_deref() == Some("grouped");
        let index = ranked.partition_point(|(rank, _)| *rank >= (grouped, score));
        if index < 30 {
            ranked.insert(
                index,
                (
                    (grouped, score),
                    json!({
                        "id": candidate,
                        "key": key,
                        "title": cand_title,
                        "score": score,
                        "overlap": overlap,
                        "component": component,
                        "release": release,
                        "error_signature_match": sig_match,
                        "recent_proximity": recent,
                        "reasons": reasons,
                        "grouped": grouped,
                    }),
                ),
            );
            ranked.truncate(30);
        }
    }
    Ok(Json(ranked.into_iter().map(|(_, row)| row).collect()))
}

#[derive(Deserialize)]
pub struct Decision {
    candidate_id: Uuid,
    decision: String,
}
pub async fn decide(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(d): Json<Decision>,
) -> Result<Json<bool>, AppError> {
    access(&s, id, user.id).await?;
    access(&s, d.candidate_id, user.id).await?;
    if matches!(d.decision.as_str(), "undo_grouped" | "undo_dismissed") {
        let result=sqlx::query("DELETE FROM issue_match_decisions WHERE issue_id=least($1::uuid,$2::uuid) AND candidate_id=greatest($1::uuid,$2::uuid) AND decision=$3")
        .bind(id).bind(d.candidate_id).bind(&d.decision[5..]).execute(&s.pool).await?;
        if result.rows_affected() != 1 {
            return Err(AppError::Conflict(
                "Decision changed. Refresh and retry.".into(),
            ));
        }
        return Ok(Json(true));
    }
    if id == d.candidate_id || !matches!(d.decision.as_str(), "grouped" | "dismissed") {
        return Err(invalid());
    }
    let changed=sqlx::query("INSERT INTO issue_match_decisions(issue_id,candidate_id,actor_id,decision)
        SELECT least(a.id,b.id),greatest(a.id,b.id),$3,$4 FROM issues a JOIN issues b ON b.project_id=a.project_id WHERE a.id=$1 AND b.id=$2
        ON CONFLICT(issue_id,candidate_id) DO UPDATE SET decision=$4,actor_id=$3,updated_at=now()")
        .bind(id).bind(d.candidate_id).bind(user.id).bind(d.decision).execute(&s.pool).await?;
    if changed.rows_affected() != 1 {
        return Err(invalid());
    }
    Ok(Json(true))
}

pub async fn cases(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, id, user.id).await?;
    Ok(Json(sqlx::query_scalar("SELECT to_jsonb(c)||jsonb_build_object('results',coalesce(
       (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC,r.id) FROM case_results r WHERE r.case_id=c.id),'[]'::jsonb))
       FROM requirement_cases c WHERE c.issue_id=$1 ORDER BY c.suite,c.title").bind(id).fetch_all(&s.pool).await?))
}
#[derive(Deserialize)]
pub struct Case {
    suite: String,
    title: String,
    expected: String,
}
pub async fn create_case(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(c): Json<Case>,
) -> Result<Json<Uuid>, AppError> {
    access(&s, id, user.id).await?;
    let key=sqlx::query_scalar("INSERT INTO requirement_cases(issue_id,suite,title,expected,author_id) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(issue_id,suite,title) DO UPDATE SET title=EXCLUDED.title WHERE requirement_cases.expected=EXCLUDED.expected RETURNING id")
        .bind(id).bind(field(&c.suite,100)?).bind(field(&c.title,240)?).bind(field(&c.expected,8000)?).bind(user.id)
        .fetch_optional(&s.pool).await?.ok_or_else(||AppError::Conflict("Test with different expectations already exists".into()))?;
    Ok(Json(key))
}
#[derive(Deserialize)]
pub struct ResultRow {
    operation_id: Uuid,
    build: String,
    outcome: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    runner_id: Option<Uuid>,
    #[serde(default)]
    ci_run_id: Option<Uuid>,
    #[serde(default)]
    provenance: Option<String>,
}
pub async fn record_result(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path((id, case)): Path<(Uuid, Uuid)>,
    Json(r): Json<ResultRow>,
) -> Result<Json<Uuid>, AppError> {
    let (ws, _) = access(&s, id, user.id).await?;
    if !matches!(r.outcome.as_str(), "passed" | "failed" | "skipped") || r.notes.len() > 8000 {
        return Err(invalid());
    }
    let prov =
        r.provenance
            .as_deref()
            .unwrap_or(if r.runner_id.is_some() || r.ci_run_id.is_some() {
                "ci_runner"
            } else {
                "manual"
            });
    if !matches!(prov, "manual" | "ci_runner" | "junit_import") {
        return Err(invalid());
    }
    if let Some(rid) = r.runner_id {
        let valid_runner: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM ci_runners WHERE id=$1 AND workspace_id=$2)",
        )
        .bind(rid)
        .bind(ws)
        .fetch_one(&s.pool)
        .await?;
        if !valid_runner {
            return Err(AppError::Forbidden(
                "Runner does not belong to this workspace".into(),
            ));
        }
    }
    let key=sqlx::query_scalar("INSERT INTO case_results(case_id,operation_id,actor_id,build,outcome,notes,runner_id,ci_run_id,provenance)
        SELECT id,$3,$4,$5,$6,$7,$8,$9,$10 FROM requirement_cases WHERE issue_id=$1 AND id=$2
        ON CONFLICT(case_id,operation_id) DO UPDATE SET operation_id=$3 WHERE case_results.build=$5 AND case_results.outcome=$6 AND case_results.notes=$7 AND case_results.actor_id=$4 RETURNING id")
        .bind(id).bind(case).bind(r.operation_id).bind(user.id).bind(field(&r.build,128)?).bind(r.outcome).bind(r.notes).bind(r.runner_id).bind(r.ci_run_id).bind(prov)
        .fetch_optional(&s.pool).await?.ok_or_else(||AppError::Conflict("Check the test case and operation ID".into()))?;
    Ok(Json(key))
}

#[derive(Deserialize)]
pub struct ReportImport {
    build: String,
    operation_id: Uuid,
    tests: Vec<ReportTest>,
}
#[derive(Deserialize)]
struct ReportTest {
    suite: String,
    title: String,
    outcome: String,
    notes: String,
}

pub async fn import_report(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(mut report): Json<ReportImport>,
) -> Result<Json<usize>, AppError> {
    access(&s, id, user.id).await?;
    let build = field(&report.build, 128)?;
    if report.tests.is_empty() || report.tests.len() > 500 {
        return Err(invalid());
    }
    report
        .tests
        .sort_by(|a, b| (a.suite.trim(), a.title.trim()).cmp(&(b.suite.trim(), b.title.trim())));
    let mut seen = BTreeSet::new();
    let mut tx = s.pool.begin().await?;
    for t in &report.tests {
        let suite = field(&t.suite, 100)?;
        let title = field(&t.title, 240)?;
        if !seen.insert((suite, title))
            || !matches!(t.outcome.as_str(), "passed" | "failed" | "skipped")
            || t.notes.len() > 8000
            || t.notes.contains('\0')
        {
            return Err(invalid());
        }
        let case:Uuid=sqlx::query_scalar("INSERT INTO requirement_cases(issue_id,suite,title,expected,author_id) VALUES($1,$2,$3,'JUnit assertion passes',$4)
        ON CONFLICT(issue_id,suite,title) DO UPDATE SET title=EXCLUDED.title RETURNING id")
        .bind(id).bind(suite).bind(title).bind(user.id).fetch_one(&mut *tx).await?;
        let result=sqlx::query("INSERT INTO case_results(case_id,operation_id,actor_id,build,outcome,notes) VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(case_id,operation_id) DO UPDATE SET operation_id=$2 WHERE case_results.actor_id=$3 AND case_results.build=$4 AND case_results.outcome=$5 AND case_results.notes=$6")
        .bind(case).bind(report.operation_id).bind(user.id).bind(build).bind(&t.outcome).bind(&t.notes).execute(&mut *tx).await?;
        if result.rows_affected() != 1 {
            return Err(AppError::Conflict(
                "Report identifier already used for a different result".into(),
            ));
        }
    }
    tx.commit().await?;
    Ok(Json(seen.len()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn labeled_matches() {
        for (a, b, expected) in [
            ("Export PDF fails", "PDF export fails!", true),
            ("Cannot login mobile", "Cannot login on mobile app", true),
            ("Cannot save invoice", "Cannot login mobile", false),
            ("500 checkout", "500 payment", false),
            ("and the", "the", false),
        ] {
            assert_eq!(similarity(&words(a), &words(b)) >= 45, expected);
        }
    }
    #[test]
    fn stale_verification_is_unknown() {
        let now = Utc::now();
        assert_eq!(
            effective("verified fixed", now - chrono::Duration::days(31), now),
            "unknown"
        );
        assert_eq!(effective("rolled back", now, now), "rolled back");
    }

    #[test]
    fn incident_matching_precision_and_recall() {
        // Labeled synthetic corpus: (src, cand, same_comp, same_rel, hours, expected_match)
        let corpus = [
            (
                "PDF export fails ERR_PDF_42",
                "Export PDF fails with ERR_PDF_42",
                true,
                true,
                2,
                true,
            ),
            (
                "Checkout 503 timeout",
                "Payment gateway 503 timeout on checkout",
                true,
                false,
                4,
                true,
            ),
            (
                "Database deadlock on login",
                "Deadlock SQLSTATE during login",
                true,
                true,
                12,
                true,
            ),
            (
                "Mobile OOM crash on launch",
                "App launch crash OOM mobile",
                false,
                true,
                6,
                true,
            ),
            (
                "Webhook ECONNREFUSED retry",
                "ECONNREFUSED when dispatching webhook",
                true,
                false,
                8,
                true,
            ),
            (
                "Search index panic",
                "Panic in search index rebuild",
                true,
                true,
                1,
                true,
            ),
            (
                "Cannot save invoice",
                "Cannot login mobile",
                false,
                false,
                200,
                false,
            ),
            (
                "Dark mode badge color",
                "Export CSV encoding issue",
                false,
                false,
                500,
                false,
            ),
            (
                "Billing typo on footer",
                "Update onboarding email copy",
                false,
                false,
                400,
                false,
            ),
            (
                "Add keyboard shortcut",
                "Configure SAML SSO certificate",
                false,
                false,
                300,
                false,
            ),
            (
                "Slow dashboard chart",
                "Avatar upload resize crop",
                false,
                false,
                250,
                false,
            ),
            (
                "Calendar holiday list",
                "Git SSH key fingerprint",
                false,
                false,
                180,
                false,
            ),
        ];
        let (mut tp, mut fp, mut fn_count) = (0usize, 0usize, 0usize);
        for (a, b, comp, rel, hrs, expected) in corpus {
            let (score, _, _, _) =
                incident_score(&words(a), &error_signatures(a), b, comp, rel, hrs);
            let predicted = score >= 45;
            match (predicted, expected) {
                (true, true) => tp += 1,
                (true, false) => fp += 1,
                (false, true) => fn_count += 1,
                (false, false) => {}
            }
        }
        let precision = tp as f64 / (tp + fp).max(1) as f64;
        let recall = tp as f64 / (tp + fn_count).max(1) as f64;
        assert!(precision >= 0.85, "precision too low: {precision}");
        assert!(recall >= 0.85, "recall too low: {recall}");
    }
}

#[derive(Deserialize)]
pub struct Policy {
    product: String,
    release_line: String,
    enabled: bool,
    #[serde(default)]
    require_all_installations: bool,
}
pub async fn policy(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    access(&s, id, user.id).await?;
    let value=sqlx::query_scalar("SELECT jsonb_build_object('product',product,'release_line',release_line,'enabled',true,'require_all_installations',require_all_installations) FROM delivery_resolution_policies WHERE issue_id=$1").bind(id).fetch_optional(&s.pool).await?;
    Ok(Json(value.unwrap_or_else(
        || json!({"enabled":false,"require_all_installations":false}),
    )))
}
pub async fn set_policy(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    Json(p): Json<Policy>,
) -> Result<Json<bool>, AppError> {
    let (_, role) = access(&s, id, user.id).await?;
    if !matches!(role.as_str(), "Admin" | "Owner") {
        return Err(AppError::Forbidden("Administrator required".into()));
    }
    let mut tx = s.pool.begin().await?;
    let eligible:bool=sqlx::query_scalar("SELECT customer_org_id IS NOT NULL AND EXISTS (SELECT 1 FROM issue_statuses st WHERE st.project_id=i.project_id AND lower(st.category)='done') FROM issues i WHERE i.id=$1 FOR UPDATE").bind(id).fetch_one(&mut *tx).await?;
    if p.enabled {
        if !eligible {
            return Err(AppError::Conflict(
                "Link a customer organization and configure a Done status first".into(),
            ));
        }
        sqlx::query("INSERT INTO delivery_resolution_policies(issue_id,product,release_line,require_all_installations,changed_by) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(issue_id) DO UPDATE SET product=$2,release_line=$3,require_all_installations=$4,changed_by=$5,updated_at=now(),prior_status_id=NULL,resolved_status_id=NULL
         WHERE delivery_resolution_policies.product<>$2 OR delivery_resolution_policies.release_line<>$3 OR delivery_resolution_policies.require_all_installations<>$4")
         .bind(id).bind(field(&p.product,100)?).bind(field(&p.release_line,64)?).bind(p.require_all_installations).bind(user.id).execute(&mut *tx).await?;
    } else {
        sqlx::query("DELETE FROM delivery_resolution_policies WHERE issue_id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(Json(p.enabled))
}
#[derive(sqlx::FromRow)]
struct Resolution {
    outcome: String,
    current_id: Uuid,
    done: Uuid,
    prior_status_id: Option<Uuid>,
    resolved_status_id: Option<Uuid>,
    closed: bool,
    require_all_installations: bool,
    customer_org_id: Option<Uuid>,
}
async fn apply_evidence(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: Uuid,
    saved: Uuid,
) -> Result<(), AppError> {
    let Some(row)=sqlx::query_as::<_,Resolution>("SELECT r.outcome,i.status_id AS current_id,lower(st.category)='done' AS closed,
        d.prior_status_id,d.resolved_status_id,done.id AS done,d.require_all_installations,i.customer_org_id
        FROM issues i JOIN issue_statuses st ON st.id=i.status_id JOIN delivery_resolution_policies d ON d.issue_id=i.id
        JOIN LATERAL (SELECT id FROM issue_statuses WHERE project_id=i.project_id AND lower(category)='done' ORDER BY position DESC,id LIMIT 1)done ON true
        JOIN LATERAL (SELECT id,outcome FROM installation_reports WHERE issue_id=i.id AND organization_id=i.customer_org_id
        AND (d.require_all_installations OR (product=d.product AND release_line=d.release_line))
        AND environment='production' ORDER BY observed_at DESC,created_at DESC LIMIT 1) r ON true
        WHERE i.id=$1 AND r.id=$2 AND i.archived_at IS NULL").bind(id).bind(saved).fetch_optional(&mut **tx).await? else{return Ok(());};
    let (target, prior, resolved) = match row.outcome.as_str() {
        "verified fixed" if !row.closed => {
            if row.require_all_installations {
                let any_unverified: bool = sqlx::query_scalar(
                    "SELECT EXISTS (
                        SELECT 1 FROM (
                            SELECT DISTINCT ON (product, release_line) outcome, observed_at
                            FROM installation_reports
                            WHERE issue_id=$1 AND organization_id=$2 AND environment='production'
                            ORDER BY product, release_line, observed_at DESC, created_at DESC
                        ) latest
                        WHERE latest.outcome <> 'verified fixed'
                           OR latest.observed_at < now() - interval '30 days'
                    )",
                )
                .bind(id)
                .bind(row.customer_org_id)
                .fetch_one(&mut **tx)
                .await?;
                if any_unverified {
                    return Ok(());
                }
            }
            (row.done, Some(row.current_id), Some(row.done))
        }
        "rolled back" if row.resolved_status_id == Some(row.current_id) && row.closed => {
            let Some(prior) = row.prior_status_id else {
                return Ok(());
            };
            (prior, None, None)
        }
        _ => return Ok(()),
    };
    sqlx::query("UPDATE issues SET status_id=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(target)
        .execute(&mut **tx)
        .await?;
    sqlx::query("UPDATE delivery_resolution_policies SET prior_status_id=$2,resolved_status_id=$3,updated_at=now() WHERE issue_id=$1").bind(id).bind(prior).bind(resolved).execute(&mut **tx).await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Phase 1D: Customer notification preferences & deduplicated approved outbox
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct SaveNotificationPrefs {
    #[serde(default = "default_channel")]
    channel: String,
    enabled: bool,
    #[serde(default = "default_true_flag")]
    notify_on_fix_available: bool,
    #[serde(default = "default_true_flag")]
    notify_on_verified_fixed: bool,
    #[serde(default = "default_true_flag")]
    notify_on_rollback: bool,
    recipient_email: Option<String>,
}

fn default_channel() -> String {
    "email".to_string()
}
fn default_true_flag() -> bool {
    true
}

pub async fn get_notification_preferences(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, org_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, AppError> {
    crate::common::auth::verify_workspace_membership(&s.pool, ws, user.id).await?;
    let org_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM customer_organizations WHERE id=$1 AND workspace_id=$2)",
    )
    .bind(org_id)
    .bind(ws)
    .fetch_one(&s.pool)
    .await?;
    if !org_exists {
        return Err(AppError::NotFound("Customer organization not found".into()));
    }
    let row: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(p) FROM customer_notification_preferences p WHERE organization_id=$1 AND channel='email'",
    )
    .bind(org_id)
    .fetch_optional(&s.pool)
    .await?;
    Ok(Json(row.unwrap_or_else(|| {
        json!({
            "organization_id": org_id,
            "channel": "email",
            "enabled": true,
            "notify_on_fix_available": true,
            "notify_on_verified_fixed": true,
            "notify_on_rollback": true,
            "recipient_email": null
        })
    })))
}

pub async fn save_notification_preferences(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path((ws, org_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<SaveNotificationPrefs>,
) -> Result<Json<Value>, AppError> {
    let role = crate::common::auth::verify_workspace_membership(&s.pool, ws, user.id).await?;
    if !role.can_manage_workspace() {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    let org_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM customer_organizations WHERE id=$1 AND workspace_id=$2)",
    )
    .bind(org_id)
    .bind(ws)
    .fetch_one(&s.pool)
    .await?;
    if !org_exists {
        return Err(AppError::NotFound("Customer organization not found".into()));
    }
    let channel = req.channel.trim().to_ascii_lowercase();
    if channel != "email" {
        return Err(AppError::ValidationError(
            "Only the email notification channel is supported".into(),
        ));
    }
    let recipient = req
        .recipient_email
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty());
    if let Some(em) = recipient {
        if !em.contains('@') || em.len() > 255 {
            return Err(AppError::ValidationError("Invalid recipient email".into()));
        }
    }
    let saved: Value = sqlx::query_scalar(
        "INSERT INTO customer_notification_preferences \
            (organization_id, channel, enabled, notify_on_fix_available, notify_on_verified_fixed, notify_on_rollback, recipient_email, updated_by, updated_at) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) \
         ON CONFLICT (organization_id, channel) DO UPDATE SET \
            enabled=$3, notify_on_fix_available=$4, notify_on_verified_fixed=$5, notify_on_rollback=$6, \
            recipient_email=$7, updated_by=$8, updated_at=now() \
         RETURNING to_jsonb(customer_notification_preferences)",
    )
    .bind(org_id)
    .bind(&channel)
    .bind(req.enabled)
    .bind(req.notify_on_fix_available)
    .bind(req.notify_on_verified_fixed)
    .bind(req.notify_on_rollback)
    .bind(recipient)
    .bind(user.id)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(saved))
}

pub async fn list_customer_notifications(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(issue_id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    access(&s, issue_id, user.id).await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(n) || jsonb_build_object('organization', o.name, 'approved_by_name', u.name) \
         FROM customer_notifications n \
         JOIN customer_organizations o ON o.id = n.organization_id \
         LEFT JOIN users u ON u.id = n.approved_by \
         WHERE n.issue_id = $1 \
         ORDER BY n.created_at DESC LIMIT 100",
    )
    .bind(issue_id)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct SendCustomerNotification {
    pub operation_id: Uuid,
    pub organization_id: Uuid,
    #[serde(default = "default_event_kind")]
    pub event_kind: String,
    pub recipient: Option<String>,
    pub subject: String,
    pub body: String,
    #[serde(default)]
    pub preview: bool,
}

fn default_event_kind() -> String {
    "verified fixed".to_string()
}

pub async fn send_customer_notification(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(issue_id): Path<Uuid>,
    Json(req): Json<SendCustomerNotification>,
) -> Result<Json<Value>, AppError> {
    let (ws, role) = access(&s, issue_id, user.id).await?;
    if !matches!(role.as_str(), "Admin" | "Owner") {
        return Err(AppError::Forbidden(
            "Admin approval required before notifying customers".into(),
        ));
    }
    let subject = field(&req.subject, 240)?;
    let body = field(&req.body, 8000)?;
    let org_row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT o.name, p.recipient_email \
         FROM customer_organizations o \
         LEFT JOIN customer_notification_preferences p ON p.organization_id=o.id AND p.channel='email' \
         WHERE o.id=$1 AND o.workspace_id=$2",
    )
    .bind(req.organization_id)
    .bind(ws)
    .fetch_optional(&s.pool)
    .await?;
    let Some((org_name, pref_email)) = org_row else {
        return Err(AppError::NotFound("Customer organization not found".into()));
    };

    let issue_reporter: Option<String> =
        sqlx::query_scalar("SELECT reporter_email FROM issues WHERE id=$1 AND customer_org_id=$2")
            .bind(issue_id)
            .bind(req.organization_id)
            .fetch_optional(&s.pool)
            .await?
            .flatten();

    let recipient = req
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .map(str::to_owned)
        .or(pref_email)
        .or(issue_reporter)
        .ok_or_else(|| {
            AppError::ValidationError(
                "Specify a recipient email or configure an organization notification email".into(),
            )
        })?;
    if !recipient.contains('@') || recipient.len() > 255 {
        return Err(AppError::ValidationError("Invalid recipient email".into()));
    }

    let pref: Option<(bool, bool, bool, bool)> = sqlx::query_as(
        "SELECT enabled, notify_on_fix_available, notify_on_verified_fixed, notify_on_rollback \
         FROM customer_notification_preferences \
         WHERE organization_id=$1 AND channel='email'",
    )
    .bind(req.organization_id)
    .fetch_optional(&s.pool)
    .await?;

    let opted_in = match pref {
        None => true,
        Some((enabled, on_avail, on_fixed, on_rollback)) => {
            enabled
                && match req.event_kind.as_str() {
                    "fix available" => on_avail,
                    "verified fixed" => on_fixed,
                    "rolled back" => on_rollback,
                    _ => true,
                }
        }
    };

    if req.preview {
        return Ok(Json(json!({
            "preview": true,
            "organization": org_name,
            "recipient": recipient,
            "subject": subject,
            "body": body,
            "will_suppress": !opted_in,
        })));
    }

    // Deduplicate strictly by (workspace_id, operation_id)
    let existing: Option<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(n) FROM customer_notifications n WHERE workspace_id=$1 AND operation_id=$2",
    )
    .bind(ws)
    .bind(req.operation_id)
    .fetch_optional(&s.pool)
    .await?;
    if let Some(prev) = existing {
        return Ok(Json(prev));
    }

    let (status, last_error, sent_at) = if !opted_in {
        (
            "suppressed",
            Some("Suppressed by organization notification preferences".to_string()),
            None,
        )
    } else {
        match crate::domain::workspaces::email::send_workspace_email(
            &s.pool, ws, &recipient, subject, body, false,
        )
        .await
        {
            Ok(true) => ("sent", None, Some(Utc::now())),
            Ok(false) => (
                "failed",
                Some("Workspace email delivery is not configured".to_string()),
                None,
            ),
            Err(err) => ("failed", Some(err.to_string()), None),
        }
    };

    let saved: Value = sqlx::query_scalar(
        "INSERT INTO customer_notifications \
            (workspace_id, issue_id, organization_id, operation_id, channel, recipient, subject, body, status, attempts, last_error, approved_by, sent_at) \
         VALUES ($1,$2,$3,$4,'email',$5,$6,$7,$8,$9,$10,$11,$12) \
         RETURNING to_jsonb(customer_notifications)",
    )
    .bind(ws)
    .bind(issue_id)
    .bind(req.organization_id)
    .bind(req.operation_id)
    .bind(&recipient)
    .bind(subject)
    .bind(body)
    .bind(status)
    .bind(if opted_in { 1 } else { 0 })
    .bind(&last_error)
    .bind(user.id)
    .bind(sent_at)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(saved))
}

pub async fn retry_customer_notification(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path((issue_id, notif_id)): Path<(Uuid, Uuid)>,
) -> Result<Json<Value>, AppError> {
    let (ws, role) = access(&s, issue_id, user.id).await?;
    if !matches!(role.as_str(), "Admin" | "Owner") {
        return Err(AppError::Forbidden("Workspace admin required".into()));
    }
    let row: Option<(String, String, String, String)> = sqlx::query_as(
        "SELECT status, recipient, subject, body FROM customer_notifications \
         WHERE id=$1 AND issue_id=$2 AND workspace_id=$3",
    )
    .bind(notif_id)
    .bind(issue_id)
    .bind(ws)
    .fetch_optional(&s.pool)
    .await?;
    let Some((cur_status, recipient, subject, body)) = row else {
        return Err(AppError::NotFound("Notification not found".into()));
    };
    if cur_status != "failed" {
        return Err(AppError::Conflict(
            "Only failed customer notifications can be retried".into(),
        ));
    }
    let (next_status, last_error, sent_at) =
        match crate::domain::workspaces::email::send_workspace_email(
            &s.pool, ws, &recipient, &subject, &body, false,
        )
        .await
        {
            Ok(true) => ("sent", None, Some(Utc::now())),
            Ok(false) => (
                "failed",
                Some("Workspace email delivery is not configured".to_string()),
                None,
            ),
            Err(err) => ("failed", Some(err.to_string()), None),
        };
    let updated: Value = sqlx::query_scalar(
        "UPDATE customer_notifications \
         SET status=$2, attempts=attempts+1, last_error=$3, sent_at=coalesce($4, sent_at), \
             next_retry_at=now() + make_interval(secs => LEAST(3600, 30 * (attempts + 1) * (attempts + 1))) \
         WHERE id=$1 RETURNING to_jsonb(customer_notifications)",
    )
    .bind(notif_id)
    .bind(next_status)
    .bind(&last_error)
    .bind(sent_at)
    .fetch_one(&s.pool)
    .await?;
    Ok(Json(updated))
}

/// Retries one due failed customer notification (attempts < 5) with exponential backoff.
pub async fn process_one_notification_retry(pool: &sqlx::PgPool) -> Result<bool, AppError> {
    let mut tx = pool.begin().await?;
    let due: Option<(Uuid, Uuid, String, String, String)> = sqlx::query_as(
        "SELECT id, workspace_id, recipient, subject, body \
         FROM customer_notifications \
         WHERE status = 'failed' AND attempts < 5 AND next_retry_at <= now() \
         ORDER BY next_retry_at ASC \
         FOR UPDATE SKIP LOCKED LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some((id, ws, recipient, subject, body)) = due else {
        return Ok(false);
    };
    sqlx::query(
        "UPDATE customer_notifications SET next_retry_at = now() + interval '60 seconds' WHERE id = $1",
    )
    .bind(id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let (next_status, last_error, sent_at) =
        match crate::domain::workspaces::email::send_workspace_email(
            pool, ws, &recipient, &subject, &body, false,
        )
        .await
        {
            Ok(true) => ("sent", None, Some(Utc::now())),
            Ok(false) => (
                "failed",
                Some("Workspace email delivery is not configured".to_string()),
                None,
            ),
            Err(err) => ("failed", Some(err.to_string()), None),
        };
    sqlx::query(
        "UPDATE customer_notifications \
         SET status=$2, attempts=attempts+1, last_error=$3, sent_at=coalesce($4, sent_at), \
             next_retry_at=now() + make_interval(secs => LEAST(3600, 30 * (attempts + 1) * (attempts + 1))) \
         WHERE id=$1",
    )
    .bind(id)
    .bind(next_status)
    .bind(&last_error)
    .bind(sent_at)
    .execute(pool)
    .await?;
    Ok(true)
}

/// Background worker retrying transient failed customer notifications across replicas.
pub async fn run_notification_worker(pool: sqlx::PgPool) {
    let mut tick = tokio::time::interval(std::time::Duration::from_secs(20));
    loop {
        tick.tick().await;
        for _ in 0..10 {
            match process_one_notification_retry(&pool).await {
                Ok(true) => {}
                Ok(false) => break,
                Err(err) => {
                    tracing::warn!("Customer notification retry worker error: {err}");
                    break;
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Phase 4B: Versioned QA Test Plans, Flaky Test Detection & Retest Queue
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct SaveTestPlan {
    pub id: Option<Uuid>,
    pub name: String,
    #[serde(default)]
    pub target_build: String,
    #[serde(default = "default_plan_status")]
    pub status: String,
    #[serde(default)]
    pub case_ids: Vec<Uuid>,
    #[serde(default)]
    pub revision: i32,
}
fn default_plan_status() -> String {
    "active".to_string()
}

pub async fn list_test_plans(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    crate::domain::service_desk::portal::require_project_access(&s.pool, project_id, user.id)
        .await?;
    let rows: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(tp) FROM qa_test_plans tp WHERE project_id=$1 ORDER BY updated_at DESC LIMIT 50",
    )
    .bind(project_id)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

pub async fn save_test_plan(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(project_id): Path<Uuid>,
    Json(req): Json<SaveTestPlan>,
) -> Result<Json<Value>, AppError> {
    let (_, role) =
        crate::domain::service_desk::portal::require_project_access(&s.pool, project_id, user.id)
            .await?;
    if role == "Viewer" {
        return Err(AppError::Forbidden("Project editor required".into()));
    }
    let name = field(&req.name, 160)?;
    if !matches!(
        req.status.as_str(),
        "draft" | "active" | "completed" | "archived"
    ) || req.target_build.len() > 128
    {
        return Err(invalid());
    }
    let valid_cases: Vec<Uuid> = sqlx::query_scalar(
        "SELECT c.id FROM requirement_cases c JOIN issues i ON i.id=c.issue_id \
         WHERE i.project_id=$1 AND c.id = ANY($2)",
    )
    .bind(project_id)
    .bind(&req.case_ids)
    .fetch_all(&s.pool)
    .await?;

    let saved = if let Some(pid) = req.id {
        sqlx::query_scalar(
            "UPDATE qa_test_plans SET name=$3, target_build=$4, status=$5, case_ids=$6, revision=revision+1, updated_at=now() \
             WHERE id=$1 AND project_id=$2 AND revision=$7 RETURNING to_jsonb(qa_test_plans)",
        )
        .bind(pid)
        .bind(project_id)
        .bind(name)
        .bind(req.target_build.trim())
        .bind(&req.status)
        .bind(&valid_cases)
        .bind(req.revision)
        .fetch_optional(&s.pool)
        .await?
        .ok_or_else(|| AppError::Conflict("Test plan changed. Refresh and retry".into()))?
    } else {
        sqlx::query_scalar(
            "INSERT INTO qa_test_plans (project_id, name, target_build, status, case_ids, created_by) \
             VALUES ($1,$2,$3,$4,$5,$6) RETURNING to_jsonb(qa_test_plans)",
        )
        .bind(project_id)
        .bind(name)
        .bind(req.target_build.trim())
        .bind(&req.status)
        .bind(&valid_cases)
        .bind(user.id)
        .fetch_one(&s.pool)
        .await?
    };
    Ok(Json(saved))
}

pub async fn retest_queue(
    user: AuthenticatedUser,
    State(s): State<AppState>,
    Path(project_id): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    crate::domain::service_desk::portal::require_project_access(&s.pool, project_id, user.id)
        .await?;
    type CaseHistoryRow = (Uuid, Uuid, String, String, Vec<String>, Option<String>);
    let rows: Vec<CaseHistoryRow> = sqlx::query_as(
        "SELECT c.id, c.issue_id, c.suite, c.title,
                coalesce((
                    SELECT array_agg(r.outcome ORDER BY r.created_at DESC, r.id DESC)
                    FROM (SELECT outcome, created_at, id FROM case_results WHERE case_id=c.id ORDER BY created_at DESC, id DESC LIMIT 6) r
                ), ARRAY[]::text[]) AS recent_outcomes,
                (SELECT build FROM case_results WHERE case_id=c.id ORDER BY created_at DESC, id DESC LIMIT 1) AS latest_build
         FROM requirement_cases c
         JOIN issues i ON i.id=c.issue_id
         WHERE i.project_id=$1 AND i.archived_at IS NULL
         ORDER BY c.suite, c.title",
    )
    .bind(project_id)
    .fetch_all(&s.pool)
    .await?;

    let mut queue = Vec::new();
    for (case_id, issue_id, suite, title, outcomes, latest_build) in rows {
        let latest = outcomes.first().map(String::as_str);
        let has_pass = outcomes.iter().any(|o| o == "passed");
        let has_fail = outcomes.iter().any(|o| o == "failed");
        let transitions = outcomes
            .windows(2)
            .filter(|w| w[0] != w[1] && (w[0] == "failed" || w[1] == "failed"))
            .count();
        let flaky = has_pass && has_fail && transitions >= 2;
        let needs_retest = latest == Some("failed") || flaky;
        if needs_retest {
            queue.push(json!({
                "case_id": case_id,
                "issue_id": issue_id,
                "suite": suite,
                "title": title,
                "latest_outcome": latest,
                "latest_build": latest_build,
                "flaky": flaky,
                "recent_outcomes": outcomes,
            }));
        }
    }
    Ok(Json(queue))
}
