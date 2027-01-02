//! Declarative local extensions: built-in catalog + workspace-trusted Ed25519 signed offline manifests,
//! permission-expansion approval checks on upgrade, rate limits, and isolated failure auditing.
use super::integrations::admin;
use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, State},
    Json,
};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use uuid::Uuid;

fn catalog() -> Vec<Value> {
    vec![
        json!({"api":1,"id":"release-health","version":1,"permissions":["releases.read"],"kind":"widget"}),
        json!({"api":1,"id":"release-health","version":2,"permissions":["releases.read"],"kind":"widget"}),
        json!({"api":1,"id":"local-notify","version":1,"permissions":["receiver.write"],"kind":"connector"}),
    ]
}

fn manifest_permissions(manifest: &Value) -> BTreeSet<String> {
    manifest["permissions"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn valid_signed_manifest_shape(manifest: &Value) -> bool {
    let Some(obj) = manifest.as_object() else {
        return false;
    };
    let id_ok = obj.get("id").and_then(Value::as_str).is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 64
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    });
    let api_ok = obj.get("api").and_then(Value::as_i64) == Some(1);
    let ver_ok = obj
        .get("version")
        .and_then(Value::as_i64)
        .is_some_and(|v| (1..=1000).contains(&v));
    let kind_ok = matches!(
        obj.get("kind").and_then(Value::as_str),
        Some("widget" | "connector")
    );
    let perms_ok = obj
        .get("permissions")
        .and_then(Value::as_array)
        .is_some_and(|arr| {
            !arr.is_empty()
                && arr.len() <= 10
                && arr.iter().all(|p| {
                    p.as_str().is_some_and(|s| {
                        matches!(s, "releases.read" | "receiver.write" | "issues.read")
                    })
                })
        });
    id_ok && api_ok && ver_ok && kind_ok && perms_ok
}

pub async fn list(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let installed: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(e) FROM workspace_extensions e WHERE workspace_id=$1 ORDER BY slug",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    let history: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(e) FROM extension_activity e WHERE workspace_id=$1 ORDER BY id DESC LIMIT 100",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    let signing_keys: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id',id,'key_name',key_name,'public_key_hex',public_key_hex,'created_at',created_at) \
         FROM workspace_extension_signing_keys WHERE workspace_id=$1 ORDER BY created_at DESC",
    )
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(
        json!({"catalog":catalog(),"installed":installed,"history":history,"signing_keys":signing_keys}),
    ))
}

#[derive(Deserialize)]
pub struct Action {
    #[serde(default)]
    slug: String,
    action: String,
    manifest: Option<Value>,
    operation_id: Option<Uuid>,
    message: Option<String>,
    #[serde(default)]
    signature_hex: Option<String>,
    #[serde(default)]
    manifest_raw: Option<String>,
    #[serde(default)]
    approve_permission_expansion: bool,
    #[serde(default)]
    key_name: Option<String>,
    #[serde(default)]
    public_key_hex: Option<String>,
}

fn invalid() -> AppError {
    AppError::ValidationError("Unsupported manifest, permission or lifecycle transition".into())
}

async fn verify_signed_manifest(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ws: Uuid,
    raw: &str,
    signature_hex: &str,
) -> Result<bool, AppError> {
    let Ok(sig_bytes) = hex::decode(signature_hex.trim()) else {
        return Ok(false);
    };
    let keys: Vec<String> = sqlx::query_scalar(
        "SELECT public_key_hex FROM workspace_extension_signing_keys WHERE workspace_id=$1",
    )
    .bind(ws)
    .fetch_all(&mut **tx)
    .await?;
    for pk_hex in keys {
        if let Ok(pk_bytes) = hex::decode(&pk_hex) {
            if UnparsedPublicKey::new(&ED25519, &pk_bytes)
                .verify(raw.as_bytes(), &sig_bytes)
                .is_ok()
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

pub async fn action(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(ws): Path<Uuid>,
    Json(a): Json<Action>,
) -> Result<Json<Value>, AppError> {
    admin(&s, ws, u.id).await?;
    let mut tx = s.pool.begin().await?;

    if a.action == "trust_key" {
        let key_name = a.key_name.as_deref().map(str::trim).unwrap_or("");
        let pk_hex = a
            .public_key_hex
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .to_ascii_lowercase();
        let valid_pk = hex::decode(&pk_hex).is_ok_and(|b| b.len() == 32);
        if key_name.is_empty() || key_name.len() > 80 || !valid_pk {
            return Err(AppError::ValidationError(
                "Provide a key_name (1-80 chars) and 32-byte hex Ed25519 public_key_hex".into(),
            ));
        }
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO workspace_extension_signing_keys (workspace_id, key_name, public_key_hex, created_by) \
             VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id, public_key_hex) DO UPDATE SET key_name=EXCLUDED.key_name RETURNING id",
        )
        .bind(ws)
        .bind(key_name)
        .bind(&pk_hex)
        .bind(u.id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(Json(json!({ "key_id": id, "public_key_hex": pk_hex })));
    }

    let mut response = json!(true);
    let mut activity_status = "succeeded".to_string();
    let mut activity_error: Option<String> = None;
    let version;

    if a.action == "install" {
        let manifest = match (&a.manifest, &a.manifest_raw) {
            (Some(m), _) => m.clone(),
            (None, Some(raw)) => serde_json::from_str(raw).map_err(|_| invalid())?,
            _ => return Err(invalid()),
        };
        if manifest["id"] != a.slug {
            return Err(invalid());
        }
        let in_builtin_catalog = catalog().contains(&manifest);
        let signed_ok = if in_builtin_catalog {
            false
        } else if let (Some(sig), Some(raw)) = (&a.signature_hex, &a.manifest_raw) {
            valid_signed_manifest_shape(&manifest)
                && verify_signed_manifest(&mut tx, ws, raw, sig).await?
        } else {
            false
        };
        if !in_builtin_catalog && !signed_ok {
            return Err(invalid());
        }
        // Check for permission expansion on upgrade
        let existing_manifest: Option<Value> = sqlx::query_scalar(
            "SELECT manifest FROM workspace_extensions WHERE workspace_id=$1 AND slug=$2 FOR UPDATE",
        )
        .bind(ws)
        .bind(&a.slug)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(prev_m) = existing_manifest {
            let old_perms = manifest_permissions(&prev_m);
            let new_perms = manifest_permissions(&manifest);
            let added: Vec<String> = new_perms.difference(&old_perms).cloned().collect();
            if !added.is_empty() && !a.approve_permission_expansion {
                return Err(AppError::Conflict(format!(
                    "Upgrade requests new permissions ({}) — explicit approve_permission_expansion required",
                    added.join(", ")
                )));
            }
        }
        version = manifest["version"].as_i64().ok_or_else(invalid)? as i32;
        sqlx::query(
            "INSERT INTO workspace_extensions(workspace_id,slug,manifest) VALUES($1,$2,$3)
             ON CONFLICT(workspace_id,slug) DO UPDATE SET previous=workspace_extensions.manifest,manifest=$3,enabled=false,updated_at=now() WHERE workspace_extensions.manifest<>$3",
        )
        .bind(ws)
        .bind(&a.slug)
        .bind(manifest)
        .execute(&mut *tx)
        .await?;
    } else {
        let (manifest, enabled, previous): (Value, bool, Option<Value>) = sqlx::query_as(
            "SELECT manifest,enabled,previous FROM workspace_extensions WHERE workspace_id=$1 AND slug=$2 FOR UPDATE",
        )
        .bind(ws)
        .bind(&a.slug)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(invalid)?;
        let trusted_manifest = |m: &Value| catalog().contains(m) || valid_signed_manifest_shape(m);
        version = if a.action == "rollback" {
            previous.as_ref().and_then(|v| v["version"].as_i64())
        } else {
            manifest["version"].as_i64()
        }
        .ok_or_else(invalid)? as i32;
        match a.action.as_str() {
            "enable" | "disable" => {
                if a.action == "enable" && !trusted_manifest(&manifest) {
                    return Err(invalid());
                }
                sqlx::query(
                    "UPDATE workspace_extensions SET enabled=$3,updated_at=now() WHERE workspace_id=$1 AND slug=$2",
                )
                .bind(ws)
                .bind(&a.slug)
                .bind(a.action == "enable")
                .execute(&mut *tx)
                .await?;
            }
            "rollback" if previous.is_some_and(|p| trusted_manifest(&p)) => {
                sqlx::query(
                    "UPDATE workspace_extensions SET manifest=previous,previous=manifest,enabled=false,updated_at=now() WHERE workspace_id=$1 AND slug=$2",
                )
                .bind(ws)
                .bind(&a.slug)
                .execute(&mut *tx)
                .await?;
            }
            "uninstall" => {
                sqlx::query("DELETE FROM workspace_extensions WHERE workspace_id=$1 AND slug=$2")
                    .bind(ws)
                    .bind(&a.slug)
                    .execute(&mut *tx)
                    .await?;
            }
            "run" if enabled && trusted_manifest(&manifest) && manifest["id"] == a.slug => {
                let runs: i64 = sqlx::query_scalar(
                    "SELECT count(*) FROM extension_activity WHERE workspace_id=$1 AND slug=$2 AND action='run' AND created_at>clock_timestamp()-interval '1 minute'",
                )
                .bind(ws)
                .bind(&a.slug)
                .fetch_one(&mut *tx)
                .await?;
                if runs >= 60 {
                    return Err(AppError::RateLimited {
                        retry_after_secs: Some(60),
                    });
                }
                let perms = manifest_permissions(&manifest);
                if a.slug == "release-health" || perms.contains("releases.read") {
                    let (total, overdue): (i64, i64) = sqlx::query_as(
                        "SELECT count(*),count(*) FILTER(WHERE r.release_date<now()) FROM project_releases r JOIN projects p ON p.id=r.project_id WHERE p.workspace_id=$1 AND r.status='unreleased'",
                    )
                    .bind(ws)
                    .fetch_one(&mut *tx)
                    .await?;
                    response = json!({"unreleased":total});
                    if manifest["version"].as_i64().unwrap_or(1) >= 2 {
                        response["overdue"] = json!(overdue);
                    }
                } else if a.slug == "local-notify" || perms.contains("receiver.write") {
                    let msg = a.message.as_deref().map(str::trim).unwrap_or("");
                    match a.operation_id {
                        Some(op_id) if !msg.is_empty() && msg.len() <= 500 => {
                            let receipt: Option<Uuid> = sqlx::query_scalar(
                                "INSERT INTO extension_receipts(workspace_id,operation_id,message,actor_id) VALUES($1,$2,$3,$4)
                                 ON CONFLICT(workspace_id,operation_id) DO UPDATE SET operation_id=$2
                                 WHERE extension_receipts.message=$3 AND extension_receipts.actor_id=$4 RETURNING id",
                            )
                            .bind(ws)
                            .bind(op_id)
                            .bind(msg)
                            .bind(u.id)
                            .fetch_optional(&mut *tx)
                            .await?;
                            if let Some(rid) = receipt {
                                response = json!({"local_receipt": rid});
                            } else {
                                activity_status = "failed".to_string();
                                activity_error = Some(
                                    "Operation ID already used for a different message".to_string(),
                                );
                                response = json!({"status": "failed", "error": activity_error});
                            }
                        }
                        _ => {
                            // Record isolated failure in extension_activity without crashing caller
                            activity_status = "failed".to_string();
                            activity_error = Some(
                                "Extension execution failed: message (1-500 chars) and operation_id are required"
                                    .to_string(),
                            );
                            response = json!({"status": "failed", "error": activity_error});
                        }
                    }
                } else {
                    activity_status = "failed".to_string();
                    activity_error =
                        Some("No supported capability handler for extension".to_string());
                    response = json!({"status": "failed", "error": activity_error});
                }
            }
            _ => return Err(invalid()),
        }
    }
    sqlx::query(
        "INSERT INTO extension_activity(workspace_id,slug,actor_id,action,version,status,error_message) VALUES($1,$2,$3,$4,$5,$6,$7)",
    )
    .bind(ws)
    .bind(&a.slug)
    .bind(u.id)
    .bind(&a.action)
    .bind(version)
    .bind(&activity_status)
    .bind(&activity_error)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(response))
}
