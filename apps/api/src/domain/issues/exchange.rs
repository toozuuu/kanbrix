//! Partner ticket exchange: signed offline packets + opt-in automatic signed HTTP transport,
//! field mappings, bounded retry queue, and approved attachment manifests.
use crate::common::{auth::AuthenticatedUser, error::AppError, state::AppState};
use axum::{
    extract::{Path, State},
    Json,
};
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use uuid::Uuid;

async fn access(s: &AppState, id: Uuid, user: Uuid) -> Result<Uuid, AppError> {
    let (ws, role) = super::evidence::access(s, id, user).await?;
    if !matches!(role.as_str(), "Admin" | "Owner") {
        return Err(AppError::Forbidden("Administrator access required".into()));
    }
    crate::domain::workspaces::configuration::permit(&s.pool, ws, &role, "manage_integrations")
        .await?;
    Ok(ws)
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct AttachmentManifest {
    id: Uuid,
    filename: String,
    size: i64,
    content_type: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    protocol: String,
    sender: String,
    recipient: String,
    sequence: i32,
    kind: String,
    text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    attachments: Vec<AttachmentManifest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    mapped_fields: Option<Value>,
}

#[derive(Deserialize)]
pub struct Command {
    action: String,
    channel: Option<Uuid>,
    peer: Option<String>,
    kind: Option<String>,
    text: Option<String>,
    payload: Option<String>,
    signature: Option<String>,
    sequence: Option<i32>,
    #[serde(default)]
    attachment_ids: Vec<Uuid>,
    #[serde(default)]
    field_mapping: Option<Value>,
    #[serde(default)]
    peer_endpoint: Option<String>,
    #[serde(default)]
    delivery_id: Option<Uuid>,
}

fn invalid() -> AppError {
    AppError::ValidationError("Invalid pairing, sequence or signed event".into())
}

fn valid(e: &Event) -> bool {
    e.protocol == "kanbrix-ticket-v1"
        && matches!(
            e.kind.as_str(),
            "escalation" | "reply" | "status" | "acknowledgment" | "declined"
        )
        && !e.text.trim().is_empty()
        && e.text.len() <= 4000
        && e.sequence > 0
        && e.attachments.len() <= 20
}

pub async fn list(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(issue): Path<Uuid>,
) -> Result<Json<Vec<Value>>, AppError> {
    let ws = access(&s, issue, u.id).await?;
    let rows = sqlx::query_scalar(
        "SELECT jsonb_build_object(
            'id',c.id,
            'public_key',c.public_key,
            'peer_key',c.peer_key,
            'peer_endpoint',c.peer_endpoint,
            'field_mapping',c.field_mapping,
            'revoked',c.revoked_at IS NOT NULL,
            'messages',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at) FROM exchange_messages m WHERE m.channel_id=c.id),'[]'::jsonb),
            'deliveries',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC) FROM exchange_deliveries d WHERE d.channel_id=c.id),'[]'::jsonb)
         )
         FROM exchange_channels c WHERE c.issue_id=$1 AND c.workspace_id=$2 ORDER BY c.created_at DESC",
    )
    .bind(issue)
    .bind(ws)
    .fetch_all(&s.pool)
    .await?;
    Ok(Json(rows))
}

#[derive(sqlx::FromRow)]
struct Channel {
    public_key: String,
    peer_key: Option<String>,
    signing_key: Vec<u8>,
    peer_endpoint: Option<String>,
    field_mapping: Value,
}

async fn attempt_http_delivery(
    pool: &sqlx::PgPool,
    delivery_id: Uuid,
    target_url: &str,
    payload: &str,
    signature: &str,
) -> Result<Value, AppError> {
    let parsed = reqwest::Url::parse(target_url)
        .map_err(|_| AppError::ValidationError("Invalid peer endpoint URL".into()))?;
    let allow_loopback = matches!(
        std::env::var("KANBRIX_ALLOW_LOOPBACK_EXCHANGE").as_deref(),
        Ok("1" | "true" | "yes")
    );
    let client = if allow_loopback {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| AppError::Internal("Cannot initialize exchange client".into()))?
    } else {
        crate::common::outbound::pin_public_destination(
            &parsed,
            reqwest::Client::builder().timeout(Duration::from_secs(10)),
        )
        .await?
    };

    let res = client
        .post(target_url)
        .json(&json!({ "payload": payload, "signature": signature }))
        .send()
        .await;

    let (status, http_status, last_error, delivered_at) = match res {
        Ok(resp) if resp.status().is_success() => (
            "delivered",
            Some(resp.status().as_u16() as i32),
            None,
            Some(chrono::Utc::now()),
        ),
        Ok(resp) => (
            "failed",
            Some(resp.status().as_u16() as i32),
            Some(format!("Peer responded HTTP {}", resp.status().as_u16())),
            None,
        ),
        Err(err) => ("failed", None, Some(err.to_string()), None),
    };

    let updated: Value = sqlx::query_scalar(
        "UPDATE exchange_deliveries \
         SET status=$2, attempts=attempts+1, http_status=$3, last_error=$4, \
             delivered_at=coalesce($5, delivered_at), \
             next_retry_at=now() + make_interval(secs => LEAST(3600, 30 * (attempts + 1) * (attempts + 1))) \
         WHERE id=$1 RETURNING to_jsonb(exchange_deliveries)",
    )
    .bind(delivery_id)
    .bind(status)
    .bind(http_status)
    .bind(&last_error)
    .bind(delivered_at)
    .fetch_one(pool)
    .await?;
    Ok(updated)
}

/// Retries one due failed exchange delivery (attempts < 5) with bounded exponential backoff.
pub async fn process_one_delivery_retry(pool: &sqlx::PgPool) -> Result<bool, AppError> {
    let mut tx = pool.begin().await?;
    let due: Option<(Uuid, String, String, String)> = sqlx::query_as(
        "SELECT d.id, d.target_url, m.payload, m.signature \
         FROM exchange_deliveries d \
         JOIN exchange_messages m ON m.id = d.message_id \
         JOIN exchange_channels c ON c.id = d.channel_id \
         WHERE d.status = 'failed' AND d.attempts < 5 AND d.next_retry_at <= now() \
           AND c.revoked_at IS NULL \
         ORDER BY d.next_retry_at ASC \
         FOR UPDATE OF d SKIP LOCKED LIMIT 1",
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some((did, url, payload, signature)) = due else {
        return Ok(false);
    };
    // Claim lease before network call
    sqlx::query(
        "UPDATE exchange_deliveries SET next_retry_at = now() + interval '60 seconds' WHERE id = $1",
    )
    .bind(did)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    let _ = attempt_http_delivery(pool, did, &url, &payload, &signature).await;
    Ok(true)
}

/// Background worker retrying transient failed partner exchange deliveries across replicas.
pub async fn run_delivery_worker(pool: sqlx::PgPool) {
    let mut tick = tokio::time::interval(Duration::from_secs(15));
    loop {
        tick.tick().await;
        for _ in 0..10 {
            match process_one_delivery_retry(&pool).await {
                Ok(true) => {}
                Ok(false) => break,
                Err(err) => {
                    tracing::warn!("Exchange delivery retry worker error: {err}");
                    break;
                }
            }
        }
    }
}

pub async fn act(
    u: AuthenticatedUser,
    State(s): State<AppState>,
    Path(issue): Path<Uuid>,
    Json(cmd): Json<Command>,
) -> Result<Json<Value>, AppError> {
    let ws = access(&s, issue, u.id).await?;
    if cmd.action == "create" {
        let key = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new())
            .map_err(|_| invalid())?;
        let pair = Ed25519KeyPair::from_pkcs8(key.as_ref()).map_err(|_| invalid())?;
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO exchange_channels(workspace_id,issue_id,signing_key,public_key) VALUES($1,$2,$3,$4) RETURNING id",
        )
        .bind(ws)
        .bind(issue)
        .bind(key.as_ref())
        .bind(hex::encode(pair.public_key().as_ref()))
        .fetch_one(&s.pool)
        .await?;
        return Ok(Json(json!(id)));
    }
    let id = cmd.channel.ok_or_else(invalid)?;
    let mut tx = s.pool.begin().await?;
    let channel = sqlx::query_as::<_, Channel>(
        "SELECT public_key,peer_key,signing_key,peer_endpoint,field_mapping \
         FROM exchange_channels WHERE id=$1 AND issue_id=$2 AND workspace_id=$3 AND revoked_at IS NULL FOR UPDATE",
    )
    .bind(id)
    .bind(issue)
    .bind(ws)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::Conflict("Channel unavailable or revoked".into()))?;

    let mut auto_deliver: Option<(Uuid, String, String, String)> = None;
    match cmd.action.as_str() {
        "revoke" => {
            sqlx::query(
                "UPDATE exchange_channels SET revoked_at=now(),signing_key=''::bytea WHERE id=$1",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        "configure" => {
            let endpoint = cmd
                .peer_endpoint
                .as_deref()
                .map(str::trim)
                .filter(|u| !u.is_empty());
            if let Some(ep) = endpoint {
                if ep.len() > 500 || (!ep.starts_with("https://") && !ep.starts_with("http://")) {
                    return Err(AppError::ValidationError(
                        "Peer endpoint must be a valid http(s) URL <= 500 chars".into(),
                    ));
                }
            }
            let mapping = cmd.field_mapping.unwrap_or(channel.field_mapping);
            if !mapping.is_object() {
                return Err(AppError::ValidationError(
                    "field_mapping must be a JSON object".into(),
                ));
            }
            sqlx::query(
                "UPDATE exchange_channels SET peer_endpoint=$2, field_mapping=$3 WHERE id=$1",
            )
            .bind(id)
            .bind(endpoint)
            .bind(mapping)
            .execute(&mut *tx)
            .await?;
        }
        "pair" => {
            let peer = cmd.peer.ok_or_else(invalid)?.trim().to_lowercase();
            if peer == channel.public_key
                || channel.peer_key.is_some()
                || hex::decode(&peer).map_err(|_| invalid())?.len() != 32
            {
                return Err(invalid());
            }
            sqlx::query("UPDATE exchange_channels SET peer_key=$2 WHERE id=$1")
                .bind(id)
                .bind(peer)
                .execute(&mut *tx)
                .await?;
        }
        "retry_delivery" => {
            let did = cmd.delivery_id.ok_or_else(invalid)?;
            let row: Option<(String, String, String)> = sqlx::query_as(
                "SELECT d.target_url, m.payload, m.signature \
                 FROM exchange_deliveries d JOIN exchange_messages m ON m.id=d.message_id \
                 WHERE d.id=$1 AND d.channel_id=$2 AND d.status='failed' AND d.attempts < 5",
            )
            .bind(did)
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
            let Some((url, payload, signature)) = row else {
                return Err(AppError::Conflict(
                    "Delivery is not retryable or retry limit (5) reached".into(),
                ));
            };
            auto_deliver = Some((did, url, payload, signature));
        }
        "send" | "accept" => {
            let peer = channel.peer_key.ok_or_else(invalid)?;
            let incoming = cmd.action == "accept";
            let next: i32 = sqlx::query_scalar(
                "SELECT coalesce(max(sequence_number),0)+1 FROM exchange_messages WHERE channel_id=$1 AND incoming=$2",
            )
            .bind(id)
            .bind(incoming)
            .fetch_one(&mut *tx)
            .await?;
            let (payload, signature, event) = if incoming {
                let payload = cmd.payload.ok_or_else(invalid)?;
                let signature = cmd.signature.ok_or_else(invalid)?;
                if payload.len() > 30000 {
                    return Err(invalid());
                }
                UnparsedPublicKey::new(&ED25519, hex::decode(&peer).map_err(|_| invalid())?)
                    .verify(
                        payload.as_bytes(),
                        &hex::decode(&signature).map_err(|_| invalid())?,
                    )
                    .map_err(|_| invalid())?;
                let event: Event = serde_json::from_str(&payload).map_err(|_| invalid())?;
                if event.sender != peer || event.recipient != channel.public_key {
                    return Err(invalid());
                }
                (payload, signature, event)
            } else {
                let attachments: Vec<AttachmentManifest> = if cmd.attachment_ids.is_empty() {
                    Vec::new()
                } else {
                    if cmd.attachment_ids.len() > 20 {
                        return Err(invalid());
                    }
                    let rows: Vec<(Uuid, String, i64, Option<String>)> = sqlx::query_as(
                        "SELECT id, filename, size, content_type FROM attachments WHERE issue_id=$1 AND id = ANY($2)",
                    )
                    .bind(issue)
                    .bind(&cmd.attachment_ids)
                    .fetch_all(&mut *tx)
                    .await?;
                    if rows.len() != cmd.attachment_ids.len() {
                        return Err(AppError::Forbidden(
                            "Only attachments belonging to this issue can be shared".into(),
                        ));
                    }
                    rows.into_iter()
                        .map(|(aid, filename, size, content_type)| AttachmentManifest {
                            id: aid,
                            filename,
                            size,
                            content_type,
                        })
                        .collect()
                };
                let mapped_fields = if channel
                    .field_mapping
                    .as_object()
                    .is_some_and(|m| !m.is_empty())
                {
                    Some(channel.field_mapping.clone())
                } else {
                    None
                };
                let event = Event {
                    protocol: "kanbrix-ticket-v1".into(),
                    sender: channel.public_key,
                    recipient: peer,
                    sequence: cmd.sequence.ok_or_else(invalid)?,
                    kind: cmd.kind.ok_or_else(invalid)?,
                    text: cmd.text.ok_or_else(invalid)?,
                    attachments,
                    mapped_fields,
                };
                let payload = serde_json::to_string(&event).map_err(|_| invalid())?;
                let pair =
                    Ed25519KeyPair::from_pkcs8(&channel.signing_key).map_err(|_| invalid())?;
                let signature = hex::encode(pair.sign(payload.as_bytes()).as_ref());
                (payload, signature, event)
            };
            if !valid(&event) || event.sequence > next {
                return Err(invalid());
            }
            let msg_id: Option<Uuid> = sqlx::query_scalar(
                "INSERT INTO exchange_messages(channel_id,incoming,sequence_number,payload,signature,actor_id) VALUES($1,$2,$3,$4,$5,$6)
                 ON CONFLICT(channel_id,incoming,sequence_number) DO UPDATE SET payload=$4
                 WHERE exchange_messages.payload=$4 AND exchange_messages.signature=$5 RETURNING id",
            )
            .bind(id)
            .bind(incoming)
            .bind(event.sequence)
            .bind(&payload)
            .bind(&signature)
            .bind(u.id)
            .fetch_optional(&mut *tx)
            .await?;
            let Some(msg_id) = msg_id else {
                return Err(AppError::Conflict(
                    "Sequence already used by another event".into(),
                ));
            };
            if !incoming {
                if let Some(ep) = channel.peer_endpoint.filter(|e| !e.is_empty()) {
                    let did: Uuid = sqlx::query_scalar(
                        "INSERT INTO exchange_deliveries (channel_id, message_id, target_url, status) \
                         VALUES ($1,$2,$3,'queued') ON CONFLICT (message_id) DO UPDATE SET target_url=EXCLUDED.target_url RETURNING id",
                    )
                    .bind(id)
                    .bind(msg_id)
                    .bind(&ep)
                    .fetch_one(&mut *tx)
                    .await?;
                    auto_deliver = Some((did, ep, payload, signature));
                }
            }
        }
        _ => return Err(invalid()),
    }
    tx.commit().await?;

    if let Some((did, url, payload, signature)) = auto_deliver {
        let receipt = attempt_http_delivery(&s.pool, did, &url, &payload, &signature).await?;
        return Ok(Json(receipt));
    }
    Ok(Json(json!(true)))
}

#[derive(Deserialize)]
pub struct SignedPacket {
    pub payload: String,
    pub signature: String,
}

/// Public signed receiver endpoint for automatic partner-to-partner HTTP delivery.
/// Authenticates exclusively via Ed25519 signature against the channel's paired `peer_key`.
pub async fn receive_signed_packet(
    State(s): State<AppState>,
    Path(channel_id): Path<Uuid>,
    Json(pkt): Json<SignedPacket>,
) -> Result<Json<Value>, AppError> {
    if pkt.payload.len() > 30000 {
        return Err(invalid());
    }
    let mut tx = s.pool.begin().await?;
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT public_key, peer_key FROM exchange_channels WHERE id=$1 AND revoked_at IS NULL FOR UPDATE",
    )
    .bind(channel_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((my_pub, Some(peer))) = row else {
        return Err(AppError::NotFound(
            "Channel unavailable or not paired".into(),
        ));
    };
    UnparsedPublicKey::new(&ED25519, hex::decode(&peer).map_err(|_| invalid())?)
        .verify(
            pkt.payload.as_bytes(),
            &hex::decode(&pkt.signature).map_err(|_| invalid())?,
        )
        .map_err(|_| AppError::Unauthorized("Invalid Ed25519 packet signature".into()))?;
    let event: Event = serde_json::from_str(&pkt.payload).map_err(|_| invalid())?;
    if !valid(&event) || event.sender != peer || event.recipient != my_pub {
        return Err(invalid());
    }
    let next: i32 = sqlx::query_scalar(
        "SELECT coalesce(max(sequence_number),0)+1 FROM exchange_messages WHERE channel_id=$1 AND incoming=true",
    )
    .bind(channel_id)
    .fetch_one(&mut *tx)
    .await?;
    if event.sequence > next {
        return Err(invalid());
    }
    let res = sqlx::query(
        "INSERT INTO exchange_messages(channel_id,incoming,sequence_number,payload,signature) VALUES($1,true,$2,$3,$4) \
         ON CONFLICT(channel_id,incoming,sequence_number) DO UPDATE SET payload=$3 \
         WHERE exchange_messages.payload=$3 AND exchange_messages.signature=$4",
    )
    .bind(channel_id)
    .bind(event.sequence)
    .bind(&pkt.payload)
    .bind(&pkt.signature)
    .execute(&mut *tx)
    .await?;
    if res.rows_affected() != 1 {
        return Err(AppError::Conflict(
            "Sequence already used by another event".into(),
        ));
    }
    tx.commit().await?;
    Ok(Json(
        json!({ "accepted": true, "sequence": event.sequence }),
    ))
}
