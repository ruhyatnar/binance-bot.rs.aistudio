use crate::web::dto::ApiErrorEnvelope;
use anyhow::Result;
use axum::{
    Json,
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::net::SocketAddr;

#[derive(Debug, Clone)]
pub struct AuthConfig {
    pub bearer_token: Option<String>,
}

impl AuthConfig {
    pub fn validate_bind(addr: SocketAddr, token: Option<String>) -> Result<Self> {
        let cleaned = token.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        if !addr.ip().is_loopback() && cleaned.is_none() {
            anyhow::bail!(
                "refusing to bind web server on non-loopback address {addr} without WEB_AUTH_TOKEN set"
            );
        }
        Ok(Self {
            bearer_token: cleaned,
        })
    }

    pub fn is_authorized(&self, headers: &HeaderMap) -> bool {
        let Some(expected) = &self.bearer_token else {
            return true;
        };

        if let Some(auth_val) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok())
            && let Some(token) = auth_val.strip_prefix("Bearer ")
            && constant_time_eq(token.trim().as_bytes(), expected.as_bytes())
        {
            return true;
        }

        if let Some(proto_val) = headers
            .get(header::SEC_WEBSOCKET_PROTOCOL)
            .and_then(|v| v.to_str().ok())
        {
            for part in proto_val.split(',').map(str::trim) {
                if let Some(token) = part.strip_prefix("bearer.")
                    && constant_time_eq(token.as_bytes(), expected.as_bytes())
                {
                    return true;
                }
            }
        }

        false
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub async fn require_auth(
    State(auth): State<AuthConfig>,
    req: Request,
    next: Next,
) -> Response {
    if req.uri().path() == "/api/health" {
        return next.run(req).await;
    }
    if auth.is_authorized(req.headers()) {
        next.run(req).await
    } else {
        (
            StatusCode::UNAUTHORIZED,
            Json(ApiErrorEnvelope::new(
                "UNAUTHORIZED",
                "missing or invalid Bearer token",
                None,
            )),
        )
            .into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_non_loopback_requires_token() {
        let addr: SocketAddr = "0.0.0.0:8080".parse().unwrap();
        assert!(AuthConfig::validate_bind(addr, None).is_err());
        assert!(AuthConfig::validate_bind(addr, Some("  ".into())).is_err());
        assert!(AuthConfig::validate_bind(addr, Some("secret-token".into())).is_ok());

        let local: SocketAddr = "127.0.0.1:8080".parse().unwrap();
        assert!(AuthConfig::validate_bind(local, None).is_ok());
    }
}
