pub mod auth;
pub mod dto;
pub mod routes;
pub mod state;
pub mod ws;

use anyhow::Result;
use axum::{
    Router,
    http::{HeaderValue, Method, StatusCode, Uri, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use rust_embed::Embed;
use std::net::SocketAddr;
use tower_http::cors::CorsLayer;
use tracing::info;

#[derive(Embed)]
#[folder = "web/dist"]
struct WebAssets;

async fn serve_spa(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let asset_path = if path.is_empty() { "index.html" } else { path };

    if let Some(file) = WebAssets::get(asset_path) {
        let mime = mime_guess::from_path(asset_path).first_or_octet_stream();
        return (
            [(header::CONTENT_TYPE, mime.as_ref().to_string())],
            file.data,
        )
            .into_response();
    }

    if let Some(index) = WebAssets::get("index.html") {
        return (
            [(header::CONTENT_TYPE, "text/html; charset=utf-8".to_string())],
            index.data,
        )
            .into_response();
    }

    (
        StatusCode::NOT_FOUND,
        "Web UI assets not built. Run `npm run build` to populate web/dist.",
    )
        .into_response()
}

pub fn build_router(bridge: state::WebBridge, auth_cfg: auth::AuthConfig) -> Router {
    let api_routes = Router::new()
        .route("/api/health", get(routes::get_health))
        .route("/api/snapshot", get(routes::get_snapshot))
        .route("/api/candles", get(routes::get_candles))
        .route("/api/history", get(routes::get_history))
        .route("/api/config", get(routes::get_config).put(routes::put_config))
        .route("/api/control/trading-state", post(routes::post_trading_state))
        .route("/api/control/cancel-orders", post(routes::post_cancel_orders))
        .route("/api/control/close-position", post(routes::post_close_position))
        .route("/api/control/force-entry", post(routes::post_force_entry))
        .route("/api/control/scan", post(routes::post_scan))
        .route("/api/protections", get(routes::get_protections))
        .route("/api/protections/lock", post(routes::post_lock_pair))
        .route("/api/protections/lock/{id}", delete(routes::delete_lock_pair))
        .route("/api/ws", get(ws::ws_handler))
        .layer(middleware::from_fn_with_state(auth_cfg, auth::require_auth))
        .with_state(bridge);

    let router = api_routes.fallback(serve_spa);

    #[cfg(debug_assertions)]
    let router = {
        let cors = CorsLayer::new()
            .allow_origin([
                HeaderValue::from_static("http://127.0.0.1:5173"),
                HeaderValue::from_static("http://localhost:5173"),
                HeaderValue::from_static("http://127.0.0.1:3000"),
                HeaderValue::from_static("http://localhost:3000"),
            ])
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);
        router.layer(cors)
    };

    router
}

pub async fn start_web_server(
    listen_addr: &str,
    auth_token: Option<String>,
    bridge: state::WebBridge,
) -> Result<tokio::task::JoinHandle<()>> {
    let addr: SocketAddr = listen_addr.parse()?;
    let auth_cfg = auth::AuthConfig::validate_bind(addr, auth_token)?;
    let _coalescer = bridge.spawn_tick_coalescer();
    let app = build_router(bridge, auth_cfg);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!(%addr, "Axum execution desk server listening");

    let handle = tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, app).await {
            tracing::error!(?err, "Axum web server exited with error");
        }
    });
    Ok(handle)
}
