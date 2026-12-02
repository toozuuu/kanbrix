use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use base64::{
    engine::general_purpose::STANDARD as BASE64_STD, engine::general_purpose::URL_SAFE_NO_PAD,
    Engine,
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::common::{
    auth::{
        generate_prefixed_token, hash_token, AuthenticatedUser, OAUTH_ACCESS_TOKEN_PREFIX,
        OAUTH_REFRESH_TOKEN_PREFIX,
    },
    error::AppError,
    state::AppState,
};

const OAUTH_CLIENT_ID_PREFIX: &str = "kbx_client_";
const OAUTH_CLIENT_SECRET_PREFIX: &str = "kbx_secret_";
const OAUTH_AUTH_CODE_PREFIX: &str = "kbx_code_";

const SCOPE_READ: &str = "kanbrix.read";
const SCOPE_WRITE: &str = "kanbrix.write";

const AUTH_CODE_TTL_SECS: i64 = 300;
const ACCESS_TOKEN_TTL_SECS: i64 = 3600;
const REFRESH_TOKEN_TTL_DAYS: i64 = 30;

pub fn protocol_routes() -> Router<AppState> {
    Router::new()
        .route("/register", post(register_client))
        .route("/token", post(token_exchange))
        .route("/revoke", post(revoke_token))
}

pub fn session_routes() -> Router<AppState> {
    Router::new()
        .route("/token-info", get(token_info))
        .route("/authorize/info", get(authorize_info))
        .route("/authorize/approve", post(authorize_approve))
}

pub fn user_app_routes() -> Router<AppState> {
    Router::new()
        .route("/apps", get(list_connected_apps))
        .route("/apps/{client_id}", delete(revoke_connected_app))
}

fn canonical_issuer(state: &AppState) -> String {
    state
        .config
        .client_origin
        .split(',')
        .map(|s| s.trim().trim_end_matches('/'))
        .find(|s| !s.is_empty())
        .unwrap_or("http://localhost:5173")
        .to_owned()
}

fn oauth_error(status: StatusCode, code: &str, description: &str) -> Response {
    let mut response = (
        status,
        Json(json!({
            "error": code,
            "error_description": description,
        })),
    )
        .into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
        .headers_mut()
        .insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    response
}

fn is_valid_redirect_uri(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return false;
    }
    let Ok(url) = reqwest::Url::parse(trimmed) else {
        return false;
    };
    if url.fragment().is_some() {
        return false;
    }
    match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        "javascript" | "data" | "vbscript" | "file" | "blob" | "about" => false,
        // RFC 8252 native desktop app custom URI schemes (e.g. cursor://, vscode://, claude://)
        scheme => {
            scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'-' | b'.'))
                && url.host_str().is_some()
        }
    }
}

fn is_valid_resource_uri(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return false;
    }
    let Ok(url) = reqwest::Url::parse(trimmed) else {
        return false;
    };
    if url.fragment().is_some() || url.query().is_some() {
        return false;
    }
    match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        _ => false,
    }
}

fn normalize_oauth_scopes(raw: Option<&str>) -> Vec<String> {
    let mut scopes = Vec::new();
    if let Some(value) = raw {
        for part in value.split_whitespace() {
            match part {
                SCOPE_READ => {
                    if !scopes.iter().any(|s| s == SCOPE_READ) {
                        scopes.push(SCOPE_READ.to_owned());
                    }
                }
                SCOPE_WRITE => {
                    if !scopes.iter().any(|s| s == SCOPE_WRITE) {
                        scopes.push(SCOPE_WRITE.to_owned());
                    }
                }
                _ => {}
            }
        }
    }
    if scopes.is_empty() {
        scopes.push(SCOPE_READ.to_owned());
        scopes.push(SCOPE_WRITE.to_owned());
    } else if scopes.iter().any(|s| s == SCOPE_WRITE) && !scopes.iter().any(|s| s == SCOPE_READ) {
        scopes.insert(0, SCOPE_READ.to_owned());
    }
    scopes
}

fn verify_pkce_s256(verifier: &str, challenge: &str) -> bool {
    if verifier.len() < 43 || verifier.len() > 128 {
        return false;
    }
    let digest = Sha256::digest(verifier.as_bytes());
    let computed = URL_SAFE_NO_PAD.encode(digest);
    constant_time_eq(computed.as_bytes(), challenge.as_bytes())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_basic_auth(headers: &HeaderMap) -> Option<(String, String)> {
    let header_val = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let encoded = header_val.strip_prefix("Basic ")?;
    let decoded = BASE64_STD.decode(encoded.trim()).ok()?;
    let decoded_str = String::from_utf8(decoded).ok()?;
    let (id, secret) = decoded_str.split_once(':')?;
    Some((id.to_owned(), secret.to_owned()))
}

fn append_query_params(base_uri: &str, params: &[(&str, &str)]) -> Result<String, AppError> {
    let mut url = reqwest::Url::parse(base_uri)
        .map_err(|_| AppError::ValidationError("Invalid redirect_uri".into()))?;
    {
        let mut pairs = url.query_pairs_mut();
        for (k, v) in params {
            pairs.append_pair(k, v);
        }
    }
    Ok(url.to_string())
}

/// RFC 8414 OAuth 2.0 Authorization Server Metadata
pub async fn authorization_server_metadata(State(state): State<AppState>) -> impl IntoResponse {
    let issuer = canonical_issuer(&state);
    (
        StatusCode::OK,
        [(header::CACHE_CONTROL, "public, max-age=300")],
        Json(json!({
            "issuer": issuer,
            "authorization_endpoint": format!("{issuer}/oauth/authorize"),
            "token_endpoint": format!("{issuer}/api/v1/oauth/token"),
            "registration_endpoint": format!("{issuer}/api/v1/oauth/register"),
            "revocation_endpoint": format!("{issuer}/api/v1/oauth/revoke"),
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
            "scopes_supported": [SCOPE_READ, SCOPE_WRITE],
        })),
    )
}

#[derive(Debug, Deserialize)]
pub struct DynamicClientRegistrationRequest {
    #[serde(default)]
    pub client_name: Option<String>,
    #[serde(default)]
    pub client_uri: Option<String>,
    pub redirect_uris: Vec<String>,
    #[serde(default)]
    pub grant_types: Option<Vec<String>>,
    #[serde(default)]
    pub response_types: Option<Vec<String>>,
    #[serde(default)]
    pub token_endpoint_auth_method: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
}

/// RFC 7591 Dynamic Client Registration
pub async fn register_client(
    State(state): State<AppState>,
    Json(payload): Json<DynamicClientRegistrationRequest>,
) -> Response {
    if payload.redirect_uris.is_empty() || payload.redirect_uris.len() > 10 {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_redirect_uri",
            "redirect_uris must contain between 1 and 10 URIs.",
        );
    }
    let mut redirect_uris = Vec::with_capacity(payload.redirect_uris.len());
    for uri in &payload.redirect_uris {
        let trimmed = uri.trim();
        if !is_valid_redirect_uri(trimmed) {
            return oauth_error(
                StatusCode::BAD_REQUEST,
                "invalid_redirect_uri",
                "Each redirect_uri must be a valid HTTPS, loopback HTTP, or native app URI without fragments.",
            );
        }
        if !redirect_uris
            .iter()
            .any(|existing: &String| existing == trimmed)
        {
            redirect_uris.push(trimmed.to_owned());
        }
    }

    let auth_method = payload
        .token_endpoint_auth_method
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("none");
    if !matches!(
        auth_method,
        "none" | "client_secret_post" | "client_secret_basic"
    ) {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_client_metadata",
            "Unsupported token_endpoint_auth_method.",
        );
    }

    let grant_types = payload
        .grant_types
        .unwrap_or_else(|| vec!["authorization_code".into(), "refresh_token".into()]);
    if grant_types.is_empty()
        || !grant_types
            .iter()
            .all(|g| matches!(g.as_str(), "authorization_code" | "refresh_token"))
    {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_client_metadata",
            "Only authorization_code and refresh_token grant_types are supported.",
        );
    }

    let response_types = payload
        .response_types
        .unwrap_or_else(|| vec!["code".into()]);
    if response_types.is_empty() || !response_types.iter().all(|r| r == "code") {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_client_metadata",
            "Only response_type 'code' is supported.",
        );
    }

    let client_name = payload
        .client_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(120).collect::<String>())
        .unwrap_or_else(|| "MCP Client".to_owned());

    let client_uri = payload
        .client_uri
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && is_valid_resource_uri(s))
        .map(str::to_owned);

    let scopes = normalize_oauth_scopes(payload.scope.as_deref());
    let scope_str = scopes.join(" ");

    let (client_id, _) = generate_prefixed_token(OAUTH_CLIENT_ID_PREFIX, 16);
    let (client_secret, client_secret_hash) = if auth_method == "none" {
        (None, None)
    } else {
        let (secret, hash) = generate_prefixed_token(OAUTH_CLIENT_SECRET_PREFIX, 32);
        (Some(secret), Some(hash))
    };

    let inserted = sqlx::query(
        r#"
        INSERT INTO oauth_clients (
            client_id, client_secret_hash, client_name, client_uri,
            redirect_uris, grant_types, response_types, token_endpoint_auth_method, scope
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        "#,
    )
    .bind(&client_id)
    .bind(&client_secret_hash)
    .bind(&client_name)
    .bind(&client_uri)
    .bind(&redirect_uris)
    .bind(&grant_types)
    .bind(&response_types)
    .bind(auth_method)
    .bind(&scope_str)
    .execute(&state.pool)
    .await;

    if let Err(err) = inserted {
        tracing::error!("Failed to register OAuth client: {err}");
        return oauth_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "server_error",
            "Could not register OAuth client.",
        );
    }

    let issued_at = Utc::now().timestamp();
    let mut body = json!({
        "client_id": client_id,
        "client_id_issued_at": issued_at,
        "client_name": client_name,
        "redirect_uris": redirect_uris,
        "grant_types": grant_types,
        "response_types": response_types,
        "token_endpoint_auth_method": auth_method,
        "scope": scope_str,
    });
    if let Some(uri) = client_uri {
        body["client_uri"] = json!(uri);
    }
    if let Some(secret) = client_secret {
        body["client_secret"] = json!(secret);
        body["client_secret_expires_at"] = json!(0);
    }

    let mut response = (StatusCode::CREATED, Json(body)).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[derive(Debug, Deserialize)]
pub struct AuthorizeQuery {
    pub client_id: String,
    pub redirect_uri: String,
    pub response_type: String,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub state: Option<String>,
    pub code_challenge: String,
    #[serde(default)]
    pub code_challenge_method: Option<String>,
    #[serde(default)]
    pub resource: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AuthorizeInfoResponse {
    pub client_id: String,
    pub client_name: String,
    pub client_uri: Option<String>,
    pub redirect_uri: String,
    pub scopes: Vec<String>,
    pub resource: Option<String>,
    pub state: Option<String>,
}

#[derive(sqlx::FromRow)]
struct OAuthClientRow {
    client_id: String,
    client_secret_hash: Option<String>,
    client_name: String,
    client_uri: Option<String>,
    redirect_uris: Vec<String>,
    token_endpoint_auth_method: String,
}

struct AuthorizeParams<'a> {
    client_id: &'a str,
    redirect_uri: &'a str,
    response_type: &'a str,
    code_challenge: &'a str,
    code_challenge_method: Option<&'a str>,
    resource: Option<&'a str>,
    scope: Option<&'a str>,
}

async fn validate_authorize_params(
    state: &AppState,
    params: AuthorizeParams<'_>,
) -> Result<(OAuthClientRow, Vec<String>, Option<String>), AppError> {
    if params.response_type != "code" {
        return Err(AppError::ValidationError(
            "Only response_type=code is supported".into(),
        ));
    }
    let method = params.code_challenge_method.unwrap_or("");
    if method != "S256" {
        return Err(AppError::ValidationError(
            "PKCE code_challenge_method must be S256".into(),
        ));
    }
    if params.code_challenge.len() < 43 || params.code_challenge.len() > 128 {
        return Err(AppError::ValidationError(
            "Invalid PKCE code_challenge".into(),
        ));
    }
    let normalized_resource = match params.resource.map(str::trim).filter(|s| !s.is_empty()) {
        Some(r) => {
            if !is_valid_resource_uri(r) {
                return Err(AppError::ValidationError("Invalid resource URI".into()));
            }
            Some(r.to_owned())
        }
        None => None,
    };

    let client = sqlx::query_as::<_, OAuthClientRow>(
        r#"
        SELECT client_id, client_secret_hash, client_name, client_uri,
               redirect_uris, token_endpoint_auth_method
        FROM oauth_clients
        WHERE client_id = $1
        "#,
    )
    .bind(params.client_id.trim())
    .fetch_optional(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?
    .ok_or_else(|| AppError::NotFound("Unknown OAuth client_id".into()))?;

    if !client
        .redirect_uris
        .iter()
        .any(|u| u == params.redirect_uri.trim())
    {
        return Err(AppError::ValidationError(
            "redirect_uri does not match registered client redirect URIs".into(),
        ));
    }

    let scopes = normalize_oauth_scopes(params.scope);
    Ok((client, scopes, normalized_resource))
}

pub async fn authorize_info(
    _user: AuthenticatedUser,
    State(state): State<AppState>,
    Query(query): Query<AuthorizeQuery>,
) -> Result<Json<AuthorizeInfoResponse>, AppError> {
    let (client, scopes, resource) = validate_authorize_params(
        &state,
        AuthorizeParams {
            client_id: &query.client_id,
            redirect_uri: &query.redirect_uri,
            response_type: &query.response_type,
            code_challenge: &query.code_challenge,
            code_challenge_method: query.code_challenge_method.as_deref(),
            resource: query.resource.as_deref(),
            scope: query.scope.as_deref(),
        },
    )
    .await?;

    Ok(Json(AuthorizeInfoResponse {
        client_id: client.client_id,
        client_name: client.client_name,
        client_uri: client.client_uri,
        redirect_uri: query.redirect_uri.trim().to_owned(),
        scopes,
        resource,
        state: query.state,
    }))
}

#[derive(Debug, Deserialize)]
pub struct AuthorizeApproveRequest {
    pub client_id: String,
    pub redirect_uri: String,
    pub response_type: String,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub state: Option<String>,
    pub code_challenge: String,
    #[serde(default)]
    pub code_challenge_method: Option<String>,
    #[serde(default)]
    pub resource: Option<String>,
    pub approved: bool,
}

#[derive(Debug, Serialize)]
pub struct AuthorizeApproveResponse {
    pub redirect_to: String,
}

pub async fn authorize_approve(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Json(payload): Json<AuthorizeApproveRequest>,
) -> Result<Json<AuthorizeApproveResponse>, AppError> {
    let (client, scopes, resource) = validate_authorize_params(
        &state,
        AuthorizeParams {
            client_id: &payload.client_id,
            redirect_uri: &payload.redirect_uri,
            response_type: &payload.response_type,
            code_challenge: &payload.code_challenge,
            code_challenge_method: payload.code_challenge_method.as_deref(),
            resource: payload.resource.as_deref(),
            scope: payload.scope.as_deref(),
        },
    )
    .await?;

    let redirect_uri = payload.redirect_uri.trim();
    if !payload.approved {
        let mut params = vec![
            ("error", "access_denied"),
            (
                "error_description",
                "The user denied the authorization request.",
            ),
        ];
        let state_val = payload.state.as_deref();
        if let Some(s) = state_val {
            params.push(("state", s));
        }
        let redirect_to = append_query_params(redirect_uri, &params)?;
        return Ok(Json(AuthorizeApproveResponse { redirect_to }));
    }

    let (code, code_hash) = generate_prefixed_token(OAUTH_AUTH_CODE_PREFIX, 32);
    let expires_at = Utc::now() + Duration::seconds(AUTH_CODE_TTL_SECS);

    sqlx::query(
        r#"
        INSERT INTO oauth_authorization_codes (
            code_hash, client_id, user_id, redirect_uri, scopes, resource,
            code_challenge, code_challenge_method, expires_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'S256', $8)
        "#,
    )
    .bind(&code_hash)
    .bind(&client.client_id)
    .bind(user.id)
    .bind(redirect_uri)
    .bind(&scopes)
    .bind(&resource)
    .bind(payload.code_challenge.trim())
    .bind(expires_at)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let mut params = vec![("code", code.as_str())];
    if let Some(s) = payload.state.as_deref() {
        params.push(("state", s));
    }
    let redirect_to = append_query_params(redirect_uri, &params)?;

    Ok(Json(AuthorizeApproveResponse { redirect_to }))
}

#[derive(Debug, Deserialize, Default)]
struct TokenRequestBody {
    #[serde(default)]
    grant_type: String,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    redirect_uri: Option<String>,
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    client_secret: Option<String>,
    #[serde(default)]
    code_verifier: Option<String>,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    resource: Option<String>,
}

fn parse_form_or_json<T: for<'de> Deserialize<'de>>(
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<T, ()> {
    let ct = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    if ct == "application/json" {
        serde_json::from_slice(body).map_err(|_| ())
    } else {
        let query = std::str::from_utf8(body).map_err(|_| ())?;
        let parsed_url =
            reqwest::Url::parse(&format!("http://localhost/?{query}")).map_err(|_| ())?;
        let mut map = serde_json::Map::new();
        for (k, v) in parsed_url.query_pairs() {
            map.insert(k.into_owned(), serde_json::Value::String(v.into_owned()));
        }
        serde_json::from_value(serde_json::Value::Object(map)).map_err(|_| ())
    }
}

async fn authenticate_oauth_client(
    state: &AppState,
    client_id: &str,
    client_secret: Option<&str>,
) -> Result<OAuthClientRow, Response> {
    let client = sqlx::query_as::<_, OAuthClientRow>(
        r#"
        SELECT client_id, client_secret_hash, client_name, client_uri,
               redirect_uris, token_endpoint_auth_method
        FROM oauth_clients
        WHERE client_id = $1
        "#,
    )
    .bind(client_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|_| {
        oauth_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "server_error",
            "Database error while verifying client.",
        )
    })?
    .ok_or_else(|| {
        oauth_error(
            StatusCode::UNAUTHORIZED,
            "invalid_client",
            "Unknown client_id.",
        )
    })?;

    if client.token_endpoint_auth_method != "none" {
        let Some(expected_hash) = client.client_secret_hash.as_deref() else {
            return Err(oauth_error(
                StatusCode::UNAUTHORIZED,
                "invalid_client",
                "Client authentication failed.",
            ));
        };
        let Some(presented) = client_secret else {
            return Err(oauth_error(
                StatusCode::UNAUTHORIZED,
                "invalid_client",
                "Missing client_secret.",
            ));
        };
        let presented_hash = hash_token(presented);
        if !constant_time_eq(expected_hash.as_bytes(), presented_hash.as_bytes()) {
            return Err(oauth_error(
                StatusCode::UNAUTHORIZED,
                "invalid_client",
                "Invalid client_secret.",
            ));
        }
    }

    Ok(client)
}

#[derive(sqlx::FromRow)]
struct AuthCodeRow {
    client_id: String,
    user_id: Uuid,
    redirect_uri: String,
    scopes: Vec<String>,
    resource: Option<String>,
    code_challenge: String,
}

#[derive(sqlx::FromRow)]
struct RefreshTokenRow {
    access_token_id: Option<Uuid>,
    client_id: String,
    user_id: Uuid,
    scopes: Vec<String>,
    resource: Option<String>,
}

async fn issue_token_pair(
    state: &AppState,
    client_id: &str,
    user_id: Uuid,
    scopes: &[String],
    resource: Option<&str>,
) -> Response {
    let (access_token, access_hash) = generate_prefixed_token(OAUTH_ACCESS_TOKEN_PREFIX, 32);
    let (refresh_token, refresh_hash) = generate_prefixed_token(OAUTH_REFRESH_TOKEN_PREFIX, 32);
    let access_expires_at = Utc::now() + Duration::seconds(ACCESS_TOKEN_TTL_SECS);
    let refresh_expires_at = Utc::now() + Duration::days(REFRESH_TOKEN_TTL_DAYS);

    let access_id: Result<Uuid, _> = sqlx::query_scalar(
        r#"
        INSERT INTO oauth_access_tokens (token_hash, client_id, user_id, scopes, resource, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id
        "#,
    )
    .bind(&access_hash)
    .bind(client_id)
    .bind(user_id)
    .bind(scopes)
    .bind(resource)
    .bind(access_expires_at)
    .fetch_one(&state.pool)
    .await;

    let access_id = match access_id {
        Ok(id) => id,
        Err(err) => {
            tracing::error!("Failed to store OAuth access token: {err}");
            return oauth_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "server_error",
                "Could not issue access token.",
            );
        }
    };

    let refresh_insert = sqlx::query(
        r#"
        INSERT INTO oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id, scopes, resource, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&refresh_hash)
    .bind(access_id)
    .bind(client_id)
    .bind(user_id)
    .bind(scopes)
    .bind(resource)
    .bind(refresh_expires_at)
    .execute(&state.pool)
    .await;

    if let Err(err) = refresh_insert {
        tracing::error!("Failed to store OAuth refresh token: {err}");
        return oauth_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "server_error",
            "Could not issue refresh token.",
        );
    }

    let mut response = (
        StatusCode::OK,
        Json(json!({
            "access_token": access_token,
            "token_type": "Bearer",
            "expires_in": ACCESS_TOKEN_TTL_SECS,
            "refresh_token": refresh_token,
            "scope": scopes.join(" "),
        })),
    )
        .into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
        .headers_mut()
        .insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    response
}

pub async fn token_exchange(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Ok(req) = parse_form_or_json::<TokenRequestBody>(&headers, &body) else {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Could not parse token request body.",
        );
    };

    let basic = extract_basic_auth(&headers);
    let client_id = req
        .client_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| basic.as_ref().map(|(id, _)| id.as_str()));
    let client_secret = req
        .client_secret
        .as_deref()
        .filter(|s| !s.is_empty())
        .or_else(|| basic.as_ref().map(|(_, secret)| secret.as_str()));

    let Some(client_id) = client_id else {
        return oauth_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Missing client_id.",
        );
    };

    let client = match authenticate_oauth_client(&state, client_id, client_secret).await {
        Ok(c) => c,
        Err(resp) => return resp,
    };

    match req.grant_type.as_str() {
        "authorization_code" => {
            let Some(code) = req.code.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
                return oauth_error(StatusCode::BAD_REQUEST, "invalid_request", "Missing code.");
            };
            let Some(redirect_uri) = req
                .redirect_uri
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_request",
                    "Missing redirect_uri.",
                );
            };
            let Some(code_verifier) = req
                .code_verifier
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_request",
                    "Missing PKCE code_verifier.",
                );
            };

            let code_hash = hash_token(code);
            let row = sqlx::query_as::<_, AuthCodeRow>(
                r#"
                UPDATE oauth_authorization_codes
                SET used_at = NOW()
                WHERE code_hash = $1
                  AND used_at IS NULL
                  AND expires_at > NOW()
                RETURNING client_id, user_id, redirect_uri, scopes, resource, code_challenge
                "#,
            )
            .bind(&code_hash)
            .fetch_optional(&state.pool)
            .await;

            let row = match row {
                Ok(Some(r)) => r,
                Ok(None) => {
                    return oauth_error(
                        StatusCode::BAD_REQUEST,
                        "invalid_grant",
                        "Authorization code is invalid, expired, or already used.",
                    );
                }
                Err(_) => {
                    return oauth_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "server_error",
                        "Database error verifying authorization code.",
                    );
                }
            };

            if row.client_id != client.client_id || row.redirect_uri != redirect_uri {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_grant",
                    "Authorization code does not match client_id or redirect_uri.",
                );
            }
            if !verify_pkce_s256(code_verifier, &row.code_challenge) {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_grant",
                    "PKCE code_verifier verification failed.",
                );
            }

            let effective_resource = match (
                row.resource.as_deref(),
                req.resource
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
            ) {
                (Some(a), Some(b)) if a.trim_end_matches('/') != b.trim_end_matches('/') => {
                    return oauth_error(
                        StatusCode::BAD_REQUEST,
                        "invalid_target",
                        "Resource parameter does not match the authorized resource.",
                    );
                }
                (Some(a), _) => Some(a),
                (None, Some(b)) if is_valid_resource_uri(b) => Some(b),
                _ => None,
            };

            issue_token_pair(
                &state,
                &client.client_id,
                row.user_id,
                &row.scopes,
                effective_resource,
            )
            .await
        }
        "refresh_token" => {
            let Some(refresh_token) = req
                .refresh_token
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return oauth_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_request",
                    "Missing refresh_token.",
                );
            };

            let refresh_hash = hash_token(refresh_token);
            let row = sqlx::query_as::<_, RefreshTokenRow>(
                r#"
                UPDATE oauth_refresh_tokens
                SET revoked_at = NOW()
                WHERE token_hash = $1
                  AND client_id = $2
                  AND revoked_at IS NULL
                  AND expires_at > NOW()
                RETURNING access_token_id, client_id, user_id, scopes, resource
                "#,
            )
            .bind(&refresh_hash)
            .bind(&client.client_id)
            .fetch_optional(&state.pool)
            .await;

            let row = match row {
                Ok(Some(r)) => r,
                Ok(None) => {
                    return oauth_error(
                        StatusCode::BAD_REQUEST,
                        "invalid_grant",
                        "Refresh token is invalid, expired, or revoked.",
                    );
                }
                Err(_) => {
                    return oauth_error(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "server_error",
                        "Database error verifying refresh token.",
                    );
                }
            };

            if let Some(old_access_id) = row.access_token_id {
                let _ = sqlx::query(
                    "UPDATE oauth_access_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
                )
                .bind(old_access_id)
                .execute(&state.pool)
                .await;
            }

            issue_token_pair(
                &state,
                &row.client_id,
                row.user_id,
                &row.scopes,
                row.resource.as_deref(),
            )
            .await
        }
        _ => oauth_error(
            StatusCode::BAD_REQUEST,
            "unsupported_grant_type",
            "Only authorization_code and refresh_token grant types are supported.",
        ),
    }
}

#[derive(Debug, Deserialize, Default)]
struct RevokeRequestBody {
    #[serde(default)]
    token: String,
}

/// RFC 7009 Token Revocation
pub async fn revoke_token(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Ok(req) = parse_form_or_json::<RevokeRequestBody>(&headers, &body) {
        let token = req.token.trim();
        if !token.is_empty() {
            let token_hash = hash_token(token);
            if token.starts_with(OAUTH_ACCESS_TOKEN_PREFIX) {
                let _ = sqlx::query(
                    "UPDATE oauth_access_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL",
                )
                .bind(&token_hash)
                .execute(&state.pool)
                .await;
            } else if token.starts_with(OAUTH_REFRESH_TOKEN_PREFIX) {
                let old_access: Result<Option<Option<Uuid>>, _> = sqlx::query_scalar(
                    "UPDATE oauth_refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING access_token_id",
                )
                .bind(&token_hash)
                .fetch_optional(&state.pool)
                .await;
                if let Ok(Some(Some(access_id))) = old_access {
                    let _ = sqlx::query(
                        "UPDATE oauth_access_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
                    )
                    .bind(access_id)
                    .execute(&state.pool)
                    .await;
                }
            }
        }
    }

    StatusCode::OK.into_response()
}

#[derive(sqlx::FromRow)]
struct TokenInfoRow {
    user_id: Uuid,
    client_id: String,
    scopes: Vec<String>,
    resource: Option<String>,
    expires_at: DateTime<Utc>,
}

/// Introspection endpoint used by apps/mcp in native SaaS OAuth mode.
pub async fn token_info(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            let (scheme, token) = v.split_once(' ')?;
            (scheme.eq_ignore_ascii_case("Bearer") && !token.is_empty()).then_some(token)
        });

    let Some(token) = bearer.filter(|t| t.starts_with(OAUTH_ACCESS_TOKEN_PREFIX)) else {
        return oauth_error(
            StatusCode::UNAUTHORIZED,
            "invalid_token",
            "Missing or invalid OAuth access token.",
        );
    };

    let token_hash = hash_token(token);
    let row = sqlx::query_as::<_, TokenInfoRow>(
        r#"
        SELECT user_id, client_id, scopes, resource, expires_at
        FROM oauth_access_tokens
        WHERE token_hash = $1
          AND revoked_at IS NULL
          AND expires_at > NOW()
        "#,
    )
    .bind(&token_hash)
    .fetch_optional(&state.pool)
    .await;

    let Ok(Some(row)) = row else {
        return oauth_error(
            StatusCode::UNAUTHORIZED,
            "invalid_token",
            "OAuth access token is invalid, expired, or revoked.",
        );
    };

    let mut response = (
        StatusCode::OK,
        Json(json!({
            "active": true,
            "sub": row.user_id.to_string(),
            "client_id": row.client_id,
            "scopes": row.scopes,
            "resource": row.resource,
            "exp": row.expires_at.timestamp(),
        })),
    )
        .into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ConnectedOAuthApp {
    pub client_id: String,
    pub client_name: String,
    pub client_uri: Option<String>,
    pub scopes: Vec<String>,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
}

pub async fn list_connected_apps(
    user: AuthenticatedUser,
    State(state): State<AppState>,
) -> Result<Json<Vec<ConnectedOAuthApp>>, AppError> {
    let rows = sqlx::query_as::<_, ConnectedOAuthApp>(
        r#"
        SELECT
            c.client_id,
            c.client_name,
            c.client_uri,
            COALESCE(
                (
                    SELECT t2.scopes
                    FROM oauth_access_tokens t2
                    WHERE t2.client_id = c.client_id
                      AND t2.user_id = $1
                      AND t2.revoked_at IS NULL
                    ORDER BY t2.created_at DESC
                    LIMIT 1
                ),
                (
                    SELECT r2.scopes
                    FROM oauth_refresh_tokens r2
                    WHERE r2.client_id = c.client_id
                      AND r2.user_id = $1
                      AND r2.revoked_at IS NULL
                    ORDER BY r2.created_at DESC
                    LIMIT 1
                ),
                ARRAY['kanbrix.read']::TEXT[]
            ) AS scopes,
            MIN(COALESCE(at.created_at, rt.created_at)) AS created_at,
            MAX(at.last_used_at) AS last_used_at
        FROM oauth_clients c
        LEFT JOIN oauth_access_tokens at
            ON at.client_id = c.client_id
           AND at.user_id = $1
           AND at.revoked_at IS NULL
           AND at.expires_at > NOW()
        LEFT JOIN oauth_refresh_tokens rt
            ON rt.client_id = c.client_id
           AND rt.user_id = $1
           AND rt.revoked_at IS NULL
           AND rt.expires_at > NOW()
        WHERE at.id IS NOT NULL OR rt.id IS NOT NULL
        GROUP BY c.client_id, c.client_name, c.client_uri
        ORDER BY MAX(COALESCE(at.last_used_at, at.created_at, rt.created_at)) DESC
        "#,
    )
    .bind(user.id)
    .fetch_all(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    Ok(Json(rows))
}

pub async fn revoke_connected_app(
    user: AuthenticatedUser,
    State(state): State<AppState>,
    Path(client_id): Path<String>,
) -> Result<StatusCode, AppError> {
    let at_res = sqlx::query(
        r#"
        UPDATE oauth_access_tokens
        SET revoked_at = NOW()
        WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL
        "#,
    )
    .bind(user.id)
    .bind(&client_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    let rt_res = sqlx::query(
        r#"
        UPDATE oauth_refresh_tokens
        SET revoked_at = NOW()
        WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL
        "#,
    )
    .bind(user.id)
    .bind(&client_id)
    .execute(&state.pool)
    .await
    .map_err(AppError::DatabaseError)?;

    if at_res.rows_affected() == 0 && rt_res.rows_affected() == 0 {
        return Err(AppError::NotFound("Connected application not found".into()));
    }

    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirect_uri_validation_allows_https_loopback_and_native_schemes() {
        assert!(is_valid_redirect_uri(
            "https://chatgpt.com/connector_platform_oauth_redirect"
        ));
        assert!(is_valid_redirect_uri(
            "https://claude.ai/api/mcp/auth_callback"
        ));
        assert!(is_valid_redirect_uri(
            "http://localhost:6274/oauth/callback"
        ));
        assert!(is_valid_redirect_uri("http://127.0.0.1:8080/cb"));
        assert!(is_valid_redirect_uri(
            "cursor://anysphere.cursor-retrieval/oauth"
        ));

        assert!(!is_valid_redirect_uri("http://evil.example/cb"));
        assert!(!is_valid_redirect_uri("javascript:alert(1)"));
        assert!(!is_valid_redirect_uri("data:text/html,hi"));
        assert!(!is_valid_redirect_uri("https://chatgpt.com/cb#frag"));
    }

    #[test]
    fn pkce_s256_verification_matches_rfc7636_vector() {
        // RFC 7636 Appendix B test vector
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert!(verify_pkce_s256(verifier, challenge));
        assert!(!verify_pkce_s256(
            "wrong-verifier-with-sufficient-length-1234567890",
            challenge
        ));
        assert!(!verify_pkce_s256("too-short", challenge));
    }

    #[test]
    fn scope_normalization_handles_unknown_and_write_implies_read() {
        assert_eq!(
            normalize_oauth_scopes(None),
            vec!["kanbrix.read", "kanbrix.write"]
        );
        assert_eq!(
            normalize_oauth_scopes(Some("openid offline_access")),
            vec!["kanbrix.read", "kanbrix.write"]
        );
        assert_eq!(
            normalize_oauth_scopes(Some("kanbrix.read")),
            vec!["kanbrix.read"]
        );
        assert_eq!(
            normalize_oauth_scopes(Some("kanbrix.write")),
            vec!["kanbrix.read", "kanbrix.write"]
        );
    }
}
