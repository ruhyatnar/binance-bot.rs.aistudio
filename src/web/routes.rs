use crate::config::{BotConfig, MarketKind};
use crate::web::dto::{
    ApiErrorEnvelope, CancelOrdersRequest, ClosePositionRequest, ForceEntryRequest, HealthResponse,
    LockPairRequest, SanitizedBotConfigDto, TradingStateRequest, TradingStateResponse,
};
use crate::web::state::{ControlCommand, WebBridge, WsEvent};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Deserialize)]
pub struct CandlesQuery {
    pub symbol: String,
    pub market: MarketKind,
    pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct HistoryQuery {
    pub symbol: Option<String>,
    pub market: Option<MarketKind>,
    pub strategy: Option<String>,
    pub limit: Option<usize>,
}

pub async fn get_health(State(bridge): State<WebBridge>) -> impl IntoResponse {
    let guard = bridge.state.read().await;
    let uptime_secs = (Utc::now() - guard.started_at).num_seconds().max(0) as u64;
    Json(HealthResponse {
        status: "ok".to_string(),
        testnet: guard.config.testnet,
        trading_enabled: guard.trading_enabled,
        uptime_secs,
    })
}

pub async fn get_snapshot(State(bridge): State<WebBridge>) -> impl IntoResponse {
    let guard = bridge.state.read().await;
    Json(guard.snapshot())
}

pub async fn get_candles(
    State(bridge): State<WebBridge>,
    Query(query): Query<CandlesQuery>,
) -> Response {
    let guard = bridge.state.read().await;
    match guard.candles(&query.symbol, query.market, query.limit.unwrap_or(200)) {
        Some(res) => Json(res).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(ApiErrorEnvelope::new(
                "NOT_FOUND",
                format!("no candle history found for {} ({:?})", query.symbol, query.market),
                None,
            )),
        )
            .into_response(),
    }
}

pub async fn get_history(
    State(bridge): State<WebBridge>,
    Query(query): Query<HistoryQuery>,
) -> impl IntoResponse {
    let guard = bridge.state.read().await;
    Json(guard.history(
        query.symbol.as_deref(),
        query.market,
        query.strategy.as_deref(),
        query.limit.unwrap_or(100),
    ))
}

pub async fn get_config(State(bridge): State<WebBridge>) -> impl IntoResponse {
    let guard = bridge.state.read().await;
    Json(guard.config_response())
}

pub async fn put_config(
    State(bridge): State<WebBridge>,
    Json(payload): Json<SanitizedBotConfigDto>,
) -> Response {
    let (active_cfg, config_path) = {
        let guard = bridge.state.read().await;
        (guard.config.clone(), guard.config_path.clone())
    };

    let candidate = BotConfig {
        testnet: active_cfg.testnet,
        api_key: active_cfg.api_key.clone(),
        api_secret: active_cfg.api_secret.clone(),
        private_key_path: active_cfg.private_key_path.clone(),
        private_key_passphrase: active_cfg.private_key_passphrase.clone(),
        futures_api_key: active_cfg.futures_api_key.clone(),
        futures_api_secret: active_cfg.futures_api_secret.clone(),
        static_pairs: payload.static_pairs,
        scanner: payload.scanner,
        risk: payload.risk,
        candle_interval_secs: payload.candle_interval_secs,
        strategies: payload.strategies,
        web: active_cfg.web.clone(),
    };

    let toml_str = match toml::to_string_pretty(&candidate) {
        Ok(s) => s,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(ApiErrorEnvelope::new(
                    "SERIALIZE_ERROR",
                    format!("failed to serialize config: {err}"),
                    None,
                )),
            )
                .into_response();
        }
    };

    let validated = match BotConfig::from_toml_str_with_futures(
        &toml_str,
        active_cfg.api_key,
        active_cfg.api_secret,
        active_cfg.private_key_path,
        active_cfg.private_key_passphrase,
        active_cfg.futures_api_key,
        active_cfg.futures_api_secret,
        active_cfg.testnet,
    ) {
        Ok(cfg) => cfg,
        Err(err) => {
            return (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(ApiErrorEnvelope::new(
                    "INVALID_CONFIG",
                    err.to_string(),
                    None,
                )),
            )
                .into_response();
        }
    };

    if let Some(path) = config_path {
        let tmp_path = path.with_extension("toml.tmp");
        if let Err(err) = std::fs::write(&tmp_path, &toml_str).and_then(|_| std::fs::rename(&tmp_path, &path)) {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ApiErrorEnvelope::new(
                    "CONFIG_WRITE_FAILED",
                    format!("failed to write config atomically: {err}"),
                    None,
                )),
            )
                .into_response();
        }
    }

    let response_dto = {
        let mut guard = bridge.state.write().await;
        guard.config = validated.clone();
        guard.config_response()
    };

    let _ = bridge
        .control_tx
        .send(ControlCommand::ReloadConfig(Box::new(validated)))
        .await;

    (StatusCode::OK, Json(response_dto)).into_response()
}

pub async fn post_trading_state(
    State(bridge): State<WebBridge>,
    Json(req): Json<TradingStateRequest>,
) -> Response {
    if bridge
        .control_tx
        .send(ControlCommand::SetTradingState(req.enabled))
        .await
        .is_err()
    {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiErrorEnvelope::new(
                "ENGINE_UNAVAILABLE",
                "trading engine control channel closed",
                None,
            )),
        )
            .into_response();
    }
    {
        let mut guard = bridge.state.write().await;
        guard.trading_enabled = req.enabled;
    }
    let _ = bridge
        .ws_tx
        .send(WsEvent::TradingStateChanged { enabled: req.enabled });
    (
        StatusCode::OK,
        Json(TradingStateResponse {
            trading_enabled: req.enabled,
        }),
    )
        .into_response()
}

pub async fn post_cancel_orders(
    State(bridge): State<WebBridge>,
    Json(req): Json<CancelOrdersRequest>,
) -> Response {
    if req.scope != "all" && req.scope != "pair" && req.scope != "order" {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiErrorEnvelope::new(
                "INVALID_SCOPE",
                "scope must be 'all', 'pair', or 'order'",
                Some(json!({ "field": "scope" })),
            )),
        )
            .into_response();
    }
    if bridge
        .control_tx
        .send(ControlCommand::CancelOrders {
            scope: req.scope,
            symbol: req.symbol,
            market: req.market,
            order_id: req.order_id,
        })
        .await
        .is_err()
    {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiErrorEnvelope::new(
                "ENGINE_UNAVAILABLE",
                "trading engine control channel closed",
                None,
            )),
        )
            .into_response();
    }
    (StatusCode::ACCEPTED, Json(json!({ "accepted": true }))).into_response()
}

pub async fn post_close_position(
    State(bridge): State<WebBridge>,
    Json(req): Json<ClosePositionRequest>,
) -> Response {
    if !req.confirm {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiErrorEnvelope::new(
                "CONFIRMATION_REQUIRED",
                "close-position requires explicit confirm: true",
                Some(json!({ "field": "confirm" })),
            )),
        )
            .into_response();
    }
    if req.scope != "all" && req.scope != "pair" {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiErrorEnvelope::new(
                "INVALID_SCOPE",
                "scope must be 'all' or 'pair'",
                Some(json!({ "field": "scope" })),
            )),
        )
            .into_response();
    }
    if bridge
        .control_tx
        .send(ControlCommand::ClosePosition {
            scope: req.scope,
            symbol: req.symbol,
            market: req.market,
        })
        .await
        .is_err()
    {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiErrorEnvelope::new(
                "ENGINE_UNAVAILABLE",
                "trading engine control channel closed",
                None,
            )),
        )
            .into_response();
    }
    (StatusCode::ACCEPTED, Json(json!({ "accepted": true }))).into_response()
}

pub async fn post_scan(State(bridge): State<WebBridge>) -> Response {
    if bridge
        .control_tx
        .send(ControlCommand::TriggerScan)
        .await
        .is_err()
    {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiErrorEnvelope::new(
                "ENGINE_UNAVAILABLE",
                "trading engine control channel closed",
                None,
            )),
        )
            .into_response();
    }
    (StatusCode::ACCEPTED, Json(json!({ "accepted": true }))).into_response()
}

pub async fn post_force_entry(
    State(bridge): State<WebBridge>,
    Json(req): Json<ForceEntryRequest>,
) -> Response {
    if req.symbol.trim().is_empty() || !req.stake_usdt.is_finite() || req.stake_usdt <= 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiErrorEnvelope::new(
                "INVALID_BODY",
                "symbol and positive stake_usdt are required",
                None,
            )),
        )
            .into_response();
    }
    if req.side != "long" && req.side != "short" {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiErrorEnvelope::new(
                "INVALID_SIDE",
                "side must be 'long' or 'short'",
                Some(json!({ "field": "side" })),
            )),
        )
            .into_response();
    }
    {
        let guard = bridge.state.read().await;
        if let Some(lock) = guard.is_pair_locked(&req.symbol, req.market, &req.side) {
            return (
                StatusCode::CONFLICT,
                Json(ApiErrorEnvelope::new(
                    "PAIR_LOCKED",
                    format!("{} is locked ({})", req.symbol.to_uppercase(), lock.reason),
                    None,
                )),
            )
                .into_response();
        }
    }
    let order_type = req.order_type.unwrap_or_else(|| "market".to_string());
    if bridge
        .control_tx
        .send(ControlCommand::ForceEntry {
            symbol: req.symbol.to_uppercase(),
            market: req.market,
            side: req.side,
            stake_usdt: req.stake_usdt,
            order_type,
            limit_price: req.limit_price,
        })
        .await
        .is_err()
    {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiErrorEnvelope::new(
                "ENGINE_UNAVAILABLE",
                "trading engine control channel closed",
                None,
            )),
        )
            .into_response();
    }
    (StatusCode::ACCEPTED, Json(json!({ "accepted": true }))).into_response()
}

pub async fn get_protections(State(bridge): State<WebBridge>) -> impl IntoResponse {
    let guard = bridge.state.read().await;
    Json(guard.protections_snapshot())
}

pub async fn post_lock_pair(
    State(bridge): State<WebBridge>,
    Json(req): Json<LockPairRequest>,
) -> Response {
    if req.symbol.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ApiErrorEnvelope::new("INVALID_LOCK", "symbol is required", None)),
        )
            .into_response();
    }
    let mut guard = bridge.state.write().await;
    let lock = guard.lock_pair(
        req.symbol,
        req.market.unwrap_or_else(|| "*".to_string()),
        req.side.unwrap_or_else(|| "*".to_string()),
        req.duration_mins.unwrap_or(30),
        req.reason.unwrap_or_else(|| "Manual operator lock".to_string()),
    );
    let protections = guard.protections_snapshot();
    (StatusCode::CREATED, Json(json!({ "lock": lock, "protections": protections }))).into_response()
}

pub async fn delete_lock_pair(
    State(bridge): State<WebBridge>,
    Path(id): Path<String>,
) -> Response {
    let mut guard = bridge.state.write().await;
    if !guard.unlock_pair(&id) {
        return (
            StatusCode::NOT_FOUND,
            Json(ApiErrorEnvelope::new("NOT_FOUND", format!("lock '{id}' not found"), None)),
        )
            .into_response();
    }
    let protections = guard.protections_snapshot();
    Json(json!({ "removed": true, "protections": protections })).into_response()
}
