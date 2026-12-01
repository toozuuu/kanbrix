use axum::{extract::State, http::StatusCode, Json};
use chrono::Utc;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::common::{
    auth::{hash_token, password_work, verify_password, AuthenticatedUser},
    error::AppError,
    state::AppState,
};

const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

#[derive(Debug, Serialize, ToSchema)]
pub struct MfaStatusResponse {
    pub enabled: bool,
    pub recovery_codes_remaining: usize,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MfaSetupResponse {
    pub secret: String,
    pub otpauth_uri: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct MfaCodeRequest {
    pub code: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MfaConfirmResponse {
    pub enabled: bool,
    pub recovery_codes: Vec<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct MfaDisableRequest {
    pub password: String,
    pub code: String,
}

fn base32_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() * 8).div_ceil(5));
    let mut buffer: u32 = 0;
    let mut bits: u8 = 0;
    for &b in data {
        buffer = (buffer << 8) | u32::from(b);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32_ALPHABET[((buffer >> bits) & 0x1F) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(BASE32_ALPHABET[((buffer << (5 - bits)) & 0x1F) as usize] as char);
    }
    out
}

fn base32_decode(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits: u8 = 0;
    for ch in input.bytes() {
        if ch == b'=' || ch == b' ' || ch == b'-' {
            continue;
        }
        let val = match ch.to_ascii_uppercase() {
            b'A'..=b'Z' => ch.to_ascii_uppercase() - b'A',
            b'2'..=b'7' => ch - b'2' + 26,
            _ => return None,
        };
        buffer = (buffer << 5) | u32::from(val);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, &word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        let digest = sha1(key);
        k[..20].copy_from_slice(&digest);
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5Cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(msg);
    let inner_hash = sha1(&inner);

    let mut outer = Vec::with_capacity(64 + 20);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    sha1(&outer)
}

fn hotp(secret: &[u8], counter: u64) -> u32 {
    let mac = hmac_sha1(secret, &counter.to_be_bytes());
    let offset = (mac[19] & 0x0F) as usize;
    let bin_code = ((u32::from(mac[offset]) & 0x7F) << 24)
        | (u32::from(mac[offset + 1]) << 16)
        | (u32::from(mac[offset + 2]) << 8)
        | u32::from(mac[offset + 3]);
    bin_code % 1_000_000
}

pub fn verify_totp(secret_b32: &str, code: &str, unix_secs: i64) -> bool {
    let trimmed = code.trim().replace(' ', "");
    if trimmed.len() != 6 || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let Ok(provided) = trimmed.parse::<u32>() else {
        return false;
    };
    let Some(secret) = base32_decode(secret_b32) else {
        return false;
    };
    let step = (unix_secs.max(0) as u64) / 30;
    for delta in [-1i64, 0, 1] {
        let candidate = step.saturating_add_signed(delta);
        if hotp(&secret, candidate) == provided {
            return true;
        }
    }
    false
}

fn generate_recovery_codes() -> (Vec<String>, Vec<String>) {
    let mut raw = Vec::with_capacity(8);
    let mut hashes = Vec::with_capacity(8);
    let mut rng = rand::thread_rng();
    for _ in 0..8 {
        let mut bytes = [0u8; 5];
        rng.fill_bytes(&mut bytes);
        let hex_code = hex::encode_upper(bytes);
        let formatted = format!("{}-{}", &hex_code[..5], &hex_code[5..]);
        hashes.push(hash_token(&formatted));
        raw.push(formatted);
    }
    (raw, hashes)
}

pub async fn status(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<MfaStatusResponse>, AppError> {
    let (enabled, recovery_hashes): (bool, Vec<String>) =
        sqlx::query_as("SELECT totp_enabled, totp_recovery_hashes FROM users WHERE id = $1")
            .bind(user.id)
            .fetch_one(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?;
    Ok(Json(MfaStatusResponse {
        enabled,
        recovery_codes_remaining: recovery_hashes.len(),
    }))
}

pub async fn setup(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<MfaSetupResponse>, AppError> {
    let (email, enabled): (String, bool) =
        sqlx::query_as("SELECT email, totp_enabled FROM users WHERE id = $1")
            .bind(user.id)
            .fetch_one(&state.pool)
            .await
            .map_err(AppError::DatabaseError)?;
    if enabled {
        return Err(AppError::BadRequest(
            "Two-factor authentication is already enabled".into(),
        ));
    }

    let mut raw = [0u8; 20];
    rand::thread_rng().fill_bytes(&mut raw);
    let secret = base32_encode(&raw);

    sqlx::query("UPDATE users SET totp_secret = $1, updated_at = NOW() WHERE id = $2")
        .bind(&secret)
        .bind(user.id)
        .execute(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;

    let encoded_email: String = email
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let otpauth_uri = format!(
        "otpauth://totp/Kanbrix:{encoded_email}?secret={secret}&issuer=Kanbrix&digits=6&period=30"
    );

    Ok(Json(MfaSetupResponse {
        secret,
        otpauth_uri,
    }))
}

pub async fn confirm(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(req): Json<MfaCodeRequest>,
) -> Result<Json<MfaConfirmResponse>, AppError> {
    let secret: Option<String> = sqlx::query_scalar("SELECT totp_secret FROM users WHERE id = $1")
        .bind(user.id)
        .fetch_one(&state.pool)
        .await
        .map_err(AppError::DatabaseError)?;
    let Some(secret) = secret.filter(|s| !s.is_empty()) else {
        return Err(AppError::BadRequest(
            "Start two-factor setup before confirming".into(),
        ));
    };

    if !verify_totp(&secret, &req.code, Utc::now().timestamp()) {
        return Err(AppError::BadRequest(
            "Invalid verification code. Check your authenticator app and try again.".into(),
        ));
    }

    let (recovery_codes, recovery_hashes) = generate_recovery_codes();
    sqlx::query(
        "UPDATE users SET totp_enabled = TRUE, totp_recovery_hashes = $1, updated_at = NOW() WHERE id = $2",
    )
    .bind(&recovery_hashes)
    .bind(user.id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(MfaConfirmResponse {
        enabled: true,
        recovery_codes,
    }))
}

pub async fn disable(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(req): Json<MfaDisableRequest>,
) -> Result<StatusCode, AppError> {
    let (password_hash, totp_secret, totp_enabled, recovery_hashes): (
        Option<String>,
        Option<String>,
        bool,
        Vec<String>,
    ) = sqlx::query_as(
        "SELECT password_hash, totp_secret, totp_enabled, totp_recovery_hashes FROM users WHERE id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if !totp_enabled {
        return Err(AppError::BadRequest(
            "Two-factor authentication is not enabled".into(),
        ));
    }

    if let Some(hash) = password_hash {
        let password = req.password.clone();
        let ok = password_work(move || verify_password(&password, &hash)).await?;
        if !ok {
            return Err(AppError::Unauthorized("Invalid password".into()));
        }
    }

    let code_valid = totp_secret
        .as_deref()
        .is_some_and(|s| verify_totp(s, &req.code, Utc::now().timestamp()))
        || recovery_hashes.contains(&hash_token(&req.code.trim().to_ascii_uppercase()));
    if !code_valid {
        return Err(AppError::BadRequest(
            "Invalid authenticator or recovery code".into(),
        ));
    }

    sqlx::query(
        "UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_recovery_hashes = '{}', updated_at = NOW() WHERE id = $1",
    )
    .bind(user.id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::{base32_encode, hotp, verify_totp};

    #[test]
    fn rfc6238_sha1_test_vector() {
        // RFC 6238 Appendix B: ASCII seed "12345678901234567890", T=59s -> step 1 -> 287082
        let secret = b"12345678901234567890";
        assert_eq!(hotp(secret, 1), 287082);
        let b32 = base32_encode(secret);
        assert!(verify_totp(&b32, "287082", 59));
        assert!(!verify_totp(&b32, "000000", 59));
    }
}
