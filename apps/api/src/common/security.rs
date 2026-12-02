use crate::{common::error::AppError, common::state::AppState};
use axum::{
    extract::{Request, State},
    http::{header, Method},
    middleware::Next,
    response::Response,
};
use std::{
    collections::{HashMap, VecDeque},
    net::SocketAddr,
    sync::Mutex,
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct RateLimiter {
    inner: Mutex<HashMap<String, VecDeque<Instant>>>,
}

impl RateLimiter {
    pub fn check(&self, key: &str, limit: u32, window: Duration) -> bool {
        let now = Instant::now();
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        // Cap map growth for long-lived processes by evicting expired entries across all keys.
        if map.len() > 50_000 {
            map.retain(|_, queue| {
                while queue
                    .front()
                    .is_some_and(|at| now.duration_since(*at) > window)
                {
                    queue.pop_front();
                }
                !queue.is_empty()
            });
            // Hard cap against unique-key flooding within a single window.
            if map.len() > 50_000 && !map.contains_key(key) {
                return false;
            }
        }
        let entries = map.entry(key.to_owned()).or_default();
        while entries
            .front()
            .is_some_and(|at| now.duration_since(*at) > window)
        {
            entries.pop_front();
        }
        if entries.len() as u32 >= limit {
            return false;
        }
        entries.push_back(now);
        true
    }
}

fn client_ip(request: &Request, trust_proxy: bool) -> String {
    if trust_proxy {
        if let Some(ip) = request
            .headers()
            .get("x-real-ip")
            .and_then(|value| value.to_str().ok())
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            return ip.to_owned();
        }
        if let Some(ip) = request
            .headers()
            .get("x-forwarded-for")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.rsplit(',').next())
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            return ip.to_owned();
        }
    }
    request
        .extensions()
        .get::<axum::extract::ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip().to_string())
        .unwrap_or_else(|| "unknown".into())
}

fn has_bearer(request: &Request) -> bool {
    request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| {
            let (scheme, token) = value.split_once(' ').unwrap_or(("", ""));
            scheme.eq_ignore_ascii_case("Bearer") && !token.is_empty()
        })
}

fn normalize_origin(value: &str) -> &str {
    value.trim().trim_end_matches('/')
}

fn is_loopback_origin(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    matches!(url.scheme(), "http" | "https")
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

/// Browser origins permitted by the configured client allowlist. Development
/// additionally accepts loopback hosts, so Vite may use another local port.
pub fn is_allowed_browser_origin(origin: &str, client_origin: &str, development: bool) -> bool {
    let origin = normalize_origin(origin);
    let configured = client_origin
        .split(',')
        .map(normalize_origin)
        .filter(|value| !value.is_empty());

    configured.clone().any(|value| origin == value) || (development && is_loopback_origin(origin))
}

fn origin_matches_host(request: &Request, candidate: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(candidate) else {
        return false;
    };
    let Some(origin_host) = url.host_str() else {
        return false;
    };
    let origin_authority = match url.port() {
        Some(port) => format!("{origin_host}:{port}"),
        None => origin_host.to_owned(),
    };
    let request_host = request
        .headers()
        .get("x-forwarded-host")
        .or_else(|| request.headers().get(header::HOST))
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|v| !v.is_empty());
    let Some(host) = request_host else {
        return false;
    };
    if !origin_authority.eq_ignore_ascii_case(host) {
        // Also compare host without default ports (80/443)
        let default_port = match url.scheme() {
            "https" => Some(443),
            "http" => Some(80),
            _ => None,
        };
        let normalized_host = match default_port {
            Some(p) => host.strip_suffix(&format!(":{p}")).unwrap_or(host),
            None => host,
        };
        if !origin_host.eq_ignore_ascii_case(normalized_host) {
            return false;
        }
    }
    if let Some(proto) = request
        .headers()
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        return url.scheme().eq_ignore_ascii_case(proto);
    }
    true
}

#[cfg(test)]
fn origin_matches(request: &Request, client_origin: &str) -> bool {
    origin_matches_env(request, client_origin, false)
}

fn origin_matches_env(request: &Request, client_origin: &str, development: bool) -> bool {
    let matches_allowed = |candidate: &str| {
        if is_allowed_browser_origin(candidate, client_origin, development) {
            return true;
        }
        origin_matches_host(request, candidate)
    };

    if let Some(origin) = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        return matches_allowed(origin);
    }
    if let Some(referer) = request
        .headers()
        .get(header::REFERER)
        .and_then(|value| value.to_str().ok())
    {
        if let Ok(url) = reqwest::Url::parse(referer) {
            let ref_origin = url.origin().ascii_serialization();
            if ref_origin != "null" && matches_allowed(&ref_origin) {
                return true;
            }
        }
        return client_origin.split(',').map(normalize_origin).any(|a| {
            referer == a
                || referer
                    .strip_prefix(a)
                    .is_some_and(|rest| rest.starts_with('/'))
        });
    }
    // Non-browser clients (CLI tools, scripts, API tests) omit both Origin and Referer.
    true
}

fn is_auth_path(path: &str) -> bool {
    matches!(
        path,
        "/api/v1/auth/login"
            | "/api/v1/auth/register"
            | "/api/v1/auth/password-reset"
            | "/api/v1/auth/password-reset/confirm"
            | "/api/v1/oauth/register"
            | "/api/v1/oauth/token"
            | "/api/v1/oauth/revoke"
    ) || (path.starts_with("/api/v1/auth/oidc/") && path != "/api/v1/auth/oidc/config")
}

fn is_public_oauth_protocol_path(path: &str) -> bool {
    matches!(
        path,
        "/api/v1/oauth/register" | "/api/v1/oauth/token" | "/api/v1/oauth/revoke"
    )
}

pub async fn protect(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Result<Response, AppError> {
    let path = request.uri().path().to_owned();
    let method = request.method().clone();
    let ip = client_ip(&request, state.config.trust_proxy);
    let window = Duration::from_secs(60);

    let auth_path = is_auth_path(&path);
    let limit = if auth_path {
        state.config.auth_rate_limit_per_minute
    } else {
        state.config.rate_limit_per_minute
    };
    let bucket = if auth_path {
        format!("auth:{ip}")
    } else {
        format!("api:{ip}")
    };
    if !state.rate_limiter.check(&bucket, limit, window) {
        return Err(AppError::AuthBusy);
    }

    let mutating = matches!(
        method,
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    );
    if mutating
        && !state.config.is_test()
        && !has_bearer(&request)
        && !is_public_oauth_protocol_path(&path)
        && !origin_matches_env(
            &request,
            &state.config.client_origin,
            state.config.app_env.eq_ignore_ascii_case("development"),
        )
    {
        return Err(AppError::Forbidden("Cross-site request blocked".into()));
    }

    Ok(next.run(request).await)
}

#[cfg(test)]
mod tests {
    use super::{origin_matches, RateLimiter};
    use axum::{body::Body, extract::Request, http::header};
    use std::time::Duration;

    fn post_with_header(name: Option<header::HeaderName>, value: Option<&str>) -> Request {
        let mut builder = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/register");
        if let (Some(name), Some(value)) = (name, value) {
            builder = builder.header(name, value);
        }
        builder.body(Body::empty()).unwrap()
    }

    #[test]
    fn rate_limiter_blocks_after_limit() {
        let limiter = RateLimiter::default();
        assert!(limiter.check("ip", 2, Duration::from_secs(60)));
        assert!(limiter.check("ip", 2, Duration::from_secs(60)));
        assert!(!limiter.check("ip", 2, Duration::from_secs(60)));
    }

    #[test]
    fn origin_matches_checks_origin_and_referer_headers() {
        let client = "http://localhost:5173";
        assert!(origin_matches(&post_with_header(None, None), client));
        assert!(origin_matches(
            &post_with_header(Some(header::ORIGIN), Some(client)),
            client
        ));
        assert!(!origin_matches(
            &post_with_header(Some(header::ORIGIN), Some("https://evil.example")),
            client
        ));
        assert!(!origin_matches(
            &post_with_header(Some(header::ORIGIN), Some("null")),
            client
        ));
        assert!(origin_matches(
            &post_with_header(Some(header::REFERER), Some("http://localhost:5173/login")),
            client
        ));
        assert!(!origin_matches(
            &post_with_header(
                Some(header::REFERER),
                Some("http://localhost:5173.evil.test/")
            ),
            client
        ));
    }

    #[test]
    fn origin_matches_allows_loopback_in_dev_and_same_host() {
        assert!(super::origin_matches_env(
            &post_with_header(Some(header::ORIGIN), Some("http://127.0.0.1:4173")),
            "http://localhost:5173/",
            true
        ));
        assert!(!super::origin_matches_env(
            &post_with_header(Some(header::ORIGIN), Some("http://127.0.0.1:4173")),
            "http://localhost:5173/",
            false
        ));
        let same_host = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/login")
            .header(header::ORIGIN, "https://board.example.com")
            .header(header::HOST, "board.example.com")
            .header("x-forwarded-proto", "https")
            .body(Body::empty())
            .unwrap();
        assert!(super::origin_matches_env(
            &same_host,
            "http://localhost:5173",
            false
        ));
    }

    #[test]
    fn browser_origin_allowlist_preserves_production_boundaries() {
        assert!(super::is_allowed_browser_origin(
            "http://localhost:4173",
            "http://localhost:5173",
            true
        ));
        assert!(!super::is_allowed_browser_origin(
            "http://localhost:4173",
            "http://localhost:5173",
            false
        ));
        assert!(!super::is_allowed_browser_origin(
            "https://evil.example",
            "http://localhost:5173",
            true
        ));
    }
}
