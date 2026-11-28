use crate::config::{BotConfig, MarketKind, PairEntry, RiskConfig, ScannerConfig, StrategyParamsConfig};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiErrorEnvelope {
    pub error: ApiErrorBody,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl ApiErrorEnvelope {
    pub fn new(code: impl Into<String>, message: impl Into<String>, details: Option<Value>) -> Self {
        Self {
            error: ApiErrorBody {
                code: code.into(),
                message: message.into(),
                details,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthResponse {
    pub status: String,
    pub testnet: bool,
    pub trading_enabled: bool,
    pub uptime_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectionStatusDto {
    pub spot_ws: String,
    pub futures_ws: String,
    pub futures_one_way_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionDto {
    pub testnet: bool,
    pub dry_run: bool,
    pub trading_enabled: bool,
    pub started_at: String,
    pub next_scan_at: Option<String>,
    pub connections: ConnectionStatusDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairLockDto {
    pub id: String,
    pub symbol: String,
    pub market: String,
    pub side: String,
    pub reason: String,
    pub locked_at: String,
    pub lock_until: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProtectionGuardStatusDto {
    pub name: String,
    pub enabled: bool,
    pub triggered: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProtectionsSnapshotDto {
    pub enabled: bool,
    pub guards: Vec<ProtectionGuardStatusDto>,
    pub locks: Vec<PairLockDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HorizonDto {
    pub net_equity_usdt: String,
    pub session_pnl_usdt: String,
    pub session_pnl_pct: String,
    pub daily_drawdown_pct: String,
    pub max_daily_drawdown_pct: String,
    pub drawdown_breached: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskSnapshotDto {
    pub max_order_notional_usdt: String,
    pub position_notional_used_usdt: String,
    pub max_position_notional_usdt: String,
    pub open_positions_count: usize,
    pub max_open_positions: usize,
    pub futures_leverage: u32,
    pub futures_isolated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PositionDto {
    pub side: String,
    pub qty: String,
    pub entry_price: String,
    pub unrealized_pnl: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenOrderDto {
    pub order_id: String,
    pub client_order_id: String,
    pub cid_label: String,
    pub side: String,
    pub price: String,
    pub qty: String,
    pub status: String,
    pub reduce_only: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StrategyTelemetryDto {
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fast_ema: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slow_ema: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rsi: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dca_step: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dca_max_steps: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dca_cooldown_remaining_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UniverseItemDto {
    pub symbol: String,
    pub market: MarketKind,
    pub source: String,
    pub strategies: Vec<String>,
    pub last_price: String,
    pub position: Option<PositionDto>,
    pub strategy_telemetry: StrategyTelemetryDto,
    pub open_orders: Vec<OpenOrderDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TapeEventDto {
    pub id: String,
    pub ts: String,
    pub category: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub market: Option<MarketKind>,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotResponse {
    pub session: SessionDto,
    pub horizon: HorizonDto,
    pub risk: RiskSnapshotDto,
    pub protections: ProtectionsSnapshotDto,
    pub universe: Vec<UniverseItemDto>,
    pub tape: Vec<TapeEventDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandleBarDto {
    pub time: i64,
    pub open: String,
    pub high: String,
    pub low: String,
    pub close: String,
    pub volume: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinePointDto {
    pub time: i64,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GridLevelDto {
    pub price: f64,
    pub side: String,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrendOverlayDto {
    pub fast_ema: Vec<LinePointDto>,
    pub slow_ema: Vec<LinePointDto>,
    pub rsi: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GridOverlayDto {
    pub levels: Vec<GridLevelDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmartDcaOverlayDto {
    pub avg_entry: Option<f64>,
    pub next_dip_price: Option<f64>,
    pub take_profit_price: Option<f64>,
    pub step: usize,
    pub max_steps: usize,
    pub cooldown_remaining_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CandleOverlaysDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trend_momentum: Option<TrendOverlayDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grid: Option<GridOverlayDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smart_dca: Option<SmartDcaOverlayDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CandlesResponse {
    pub symbol: String,
    pub market: MarketKind,
    pub interval_secs: u64,
    pub candles: Vec<CandleBarDto>,
    pub overlays: CandleOverlaysDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TearSheetDto {
    pub total_trades: usize,
    pub win_rate: f64,
    pub profit_factor: f64,
    pub sharpe_ratio: f64,
    pub sortino_ratio: f64,
    pub max_drawdown_pct: f64,
    pub realized_pnl_usdt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FillRecordDto {
    pub id: String,
    pub order_id: String,
    pub client_order_id: String,
    pub cid_label: String,
    pub ts: String,
    pub symbol: String,
    pub market: MarketKind,
    pub strategy: String,
    pub side: String,
    pub price: String,
    pub qty: String,
    pub notional_usdt: String,
    pub fee_usdt: String,
    pub realized_pnl_usdt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryResponse {
    pub tear_sheet: TearSheetDto,
    pub fills: Vec<FillRecordDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CredentialsStatusDto {
    pub spot_auth_mode: String,
    pub futures_auth_mode: String,
    pub key_configured: bool,
    pub futures_key_configured: bool,
    pub testnet: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SanitizedBotConfigDto {
    pub candle_interval_secs: u64,
    pub static_pairs: Vec<PairEntry>,
    pub scanner: ScannerConfig,
    pub risk: RiskConfig,
    pub strategies: StrategyParamsConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigResponse {
    pub config: SanitizedBotConfigDto,
    pub credentials_status: CredentialsStatusDto,
}

impl ConfigResponse {
    pub fn from_bot_config(cfg: &BotConfig) -> Self {
        let spot_auth_mode = if cfg.private_key_path.is_some() {
            "Ed25519 PEM".to_string()
        } else if cfg.api_secret.is_some() {
            "HMAC-SHA256".to_string()
        } else {
            "Unconfigured".to_string()
        };

        let futures_auth_mode = if cfg.futures_api_secret.is_some() {
            "Dedicated HMAC-SHA256".to_string()
        } else if cfg.private_key_path.is_some() {
            "Shared Ed25519 PEM".to_string()
        } else if cfg.api_secret.is_some() {
            "Shared HMAC-SHA256".to_string()
        } else {
            "Unconfigured".to_string()
        };

        Self {
            config: SanitizedBotConfigDto {
                candle_interval_secs: cfg.candle_interval_secs,
                static_pairs: cfg.static_pairs.clone(),
                scanner: cfg.scanner.clone(),
                risk: cfg.risk.clone(),
                strategies: cfg.strategies.clone(),
            },
            credentials_status: CredentialsStatusDto {
                spot_auth_mode,
                futures_auth_mode,
                key_configured: cfg.api_key.is_some()
                    && (cfg.api_secret.is_some() || cfg.private_key_path.is_some()),
                futures_key_configured: (cfg.futures_api_key.is_some()
                    && cfg.futures_api_secret.is_some())
                    || (cfg.api_key.is_some()
                        && (cfg.api_secret.is_some() || cfg.private_key_path.is_some())),
                testnet: cfg.testnet,
            },
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct TradingStateRequest {
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct TradingStateResponse {
    pub trading_enabled: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CancelOrdersRequest {
    pub scope: String,
    pub symbol: Option<String>,
    pub market: Option<MarketKind>,
    pub order_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ClosePositionRequest {
    pub scope: String,
    pub symbol: Option<String>,
    pub market: Option<MarketKind>,
    pub confirm: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ForceEntryRequest {
    pub symbol: String,
    pub market: MarketKind,
    pub side: String,
    pub stake_usdt: f64,
    pub order_type: Option<String>,
    pub limit_price: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LockPairRequest {
    pub symbol: String,
    pub market: Option<String>,
    pub side: Option<String>,
    pub duration_mins: Option<i64>,
    pub reason: Option<String>,
}

pub fn humanize_client_order_id(cid: &str) -> String {
    if cid.starts_with("grid_") {
        "Grid".to_string()
    } else if cid.starts_with("dca_ro_") {
        "DCA take-profit (reduce-only)".to_string()
    } else if cid.starts_with("dca_") {
        "Smart DCA".to_string()
    } else if cid.starts_with("trd_ro_") {
        "Trend exit (reduce-only)".to_string()
    } else if cid.starts_with("trd_") {
        "Trend momentum".to_string()
    } else if cid.starts_with("force_") {
        "Force entry".to_string()
    } else if cid.starts_with("cls_") {
        "Manual close".to_string()
    } else {
        "Execution order".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_decimal_macros::dec;

    #[test]
    fn test_config_response_redacts_all_secrets() {
        let cfg = BotConfig {
            testnet: true,
            api_key: Some("SUPER_SECRET_KEY_12345".into()),
            api_secret: Some("SUPER_SECRET_HMAC_99999".into()),
            private_key_path: None,
            private_key_passphrase: Some("PASSPHRASE_XYZ".into()),
            futures_api_key: Some("FUT_KEY_ABC".into()),
            futures_api_secret: Some("FUT_SECRET_DEF".into()),
            static_pairs: vec![],
            scanner: ScannerConfig {
                enabled: false,
                interval_secs: 300,
                min_quote_volume_usdt: dec!(5000000),
                min_abs_price_change_pct: dec!(2.5),
                max_dynamic_pairs: 5,
                markets: vec![MarketKind::Spot],
                dynamic_strategies: vec!["trend_momentum".into()],
            },
            risk: RiskConfig {
                max_order_notional_usdt: dec!(100),
                max_position_notional_usdt: dec!(500),
                max_open_positions: 5,
                max_daily_drawdown_pct: dec!(5),
                futures_leverage: 3,
                futures_isolated: true,
            },
            candle_interval_secs: 60,
            strategies: StrategyParamsConfig::default(),
            web: Default::default(),
        };

        let json = serde_json::to_string(&ConfigResponse::from_bot_config(&cfg)).unwrap();
        assert!(!json.contains("SUPER_SECRET_KEY_12345"));
        assert!(!json.contains("SUPER_SECRET_HMAC_99999"));
        assert!(!json.contains("PASSPHRASE_XYZ"));
        assert!(!json.contains("FUT_KEY_ABC"));
        assert!(!json.contains("FUT_SECRET_DEF"));
    }

    #[test]
    fn test_humanize_client_order_id() {
        assert_eq!(humanize_client_order_id("grid_123"), "Grid");
        assert_eq!(humanize_client_order_id("dca_ro_456"), "DCA take-profit (reduce-only)");
        assert_eq!(humanize_client_order_id("trd_ro_789"), "Trend exit (reduce-only)");
        assert_eq!(humanize_client_order_id("cls_001"), "Manual close");
    }
}
