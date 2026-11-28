use crate::config::{BotConfig, MarketKind};
use crate::web::dto::{
    CandleBarDto, CandleOverlaysDto, CandlesResponse, ConfigResponse, ConnectionStatusDto,
    FillRecordDto, HistoryResponse, HorizonDto, OpenOrderDto, PairLockDto, PositionDto,
    ProtectionGuardStatusDto, ProtectionsSnapshotDto, RiskSnapshotDto, SessionDto,
    SnapshotResponse, TapeEventDto, TearSheetDto, UniverseItemDto,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{RwLock, broadcast, mpsc};

pub const MAX_TAPE_EVENTS: usize = 200;
pub const MAX_CANDLES_CACHE: usize = 200;

#[derive(Debug, Clone)]
pub enum ControlCommand {
    SetTradingState(bool),
    CancelOrders {
        scope: String,
        symbol: Option<String>,
        market: Option<MarketKind>,
        order_id: Option<String>,
    },
    ClosePosition {
        scope: String,
        symbol: Option<String>,
        market: Option<MarketKind>,
    },
    ForceEntry {
        symbol: String,
        market: MarketKind,
        side: String,
        stake_usdt: f64,
        order_type: String,
        limit_price: Option<f64>,
    },
    TriggerScan,
    ReloadConfig(Box<BotConfig>),
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WsEvent {
    TickBatch {
        ticks: Vec<TickItem>,
    },
    CandleUpdate {
        symbol: String,
        market: MarketKind,
        candle: CandleBarDto,
        fast_ema: Option<f64>,
        slow_ema: Option<f64>,
        rsi: Option<f64>,
    },
    OrderUpdate {
        symbol: String,
        market: MarketKind,
        order: OpenOrderDto,
    },
    Fill {
        trade: FillRecordDto,
    },
    PositionUpdate {
        symbol: String,
        market: MarketKind,
        position: Option<PositionDto>,
    },
    RiskBlock {
        symbol: String,
        market: MarketKind,
        reason: String,
        ts: String,
    },
    UniverseReload {
        added: Vec<String>,
        removed: Vec<String>,
        retained: Vec<String>,
    },
    ConnectionStatus {
        spot_ws: String,
        futures_ws: String,
        futures_one_way_mode: String,
    },
    TradingStateChanged {
        enabled: bool,
    },
    ResyncRequired {
        reason: String,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct TickItem {
    pub symbol: String,
    pub market: MarketKind,
    pub last_price: String,
    pub unrealized_pnl: String,
    pub ts: String,
}

#[derive(Debug, Clone)]
pub struct CachedCandleSeries {
    pub interval_secs: u64,
    pub candles: VecDeque<CandleBarDto>,
    pub overlays: CandleOverlaysDto,
}

pub struct DashboardState {
    pub started_at: DateTime<Utc>,
    pub config: BotConfig,
    pub config_path: Option<PathBuf>,
    pub trading_enabled: bool,
    pub next_scan_at: Option<DateTime<Utc>>,
    pub connections: ConnectionStatusDto,
    pub horizon: HorizonDto,
    pub risk: RiskSnapshotDto,
    pub universe: Vec<UniverseItemDto>,
    pub pair_locks: Vec<PairLockDto>,
    lock_seq: u64,
    pub candles_cache: HashMap<(String, MarketKind), CachedCandleSeries>,
    pub tape_events: VecDeque<TapeEventDto>,
    pub fills: VecDeque<FillRecordDto>,
    pub tear_sheet: TearSheetDto,
    pending_ticks: HashMap<(String, MarketKind), TickItem>,
}

impl DashboardState {
    pub fn new(config: BotConfig, config_path: Option<PathBuf>) -> Self {
        let now = Utc::now();
        let next_scan_at = if config.scanner.enabled {
            Some(now + chrono::Duration::seconds(config.scanner.interval_secs.max(30) as i64))
        } else {
            None
        };
        let risk = RiskSnapshotDto {
            max_order_notional_usdt: config.risk.max_order_notional_usdt.to_string(),
            position_notional_used_usdt: "0.00".to_string(),
            max_position_notional_usdt: config.risk.max_position_notional_usdt.to_string(),
            open_positions_count: 0,
            max_open_positions: config.risk.max_open_positions,
            futures_leverage: config.risk.futures_leverage,
            futures_isolated: config.risk.futures_isolated,
        };
        let horizon = HorizonDto {
            net_equity_usdt: "0.00".to_string(),
            session_pnl_usdt: "0.00".to_string(),
            session_pnl_pct: "0.00".to_string(),
            daily_drawdown_pct: "0.00".to_string(),
            max_daily_drawdown_pct: config.risk.max_daily_drawdown_pct.to_string(),
            drawdown_breached: false,
        };
        Self {
            started_at: now,
            config,
            config_path,
            trading_enabled: true,
            next_scan_at,
            connections: ConnectionStatusDto {
                spot_ws: "connecting".to_string(),
                futures_ws: "connecting".to_string(),
                futures_one_way_mode: "pending".to_string(),
            },
            horizon,
            risk,
            universe: Vec::new(),
            pair_locks: Vec::new(),
            lock_seq: 0,
            candles_cache: HashMap::new(),
            tape_events: VecDeque::with_capacity(MAX_TAPE_EVENTS),
            fills: VecDeque::new(),
            tear_sheet: TearSheetDto {
                total_trades: 0,
                win_rate: 0.0,
                profit_factor: 0.0,
                sharpe_ratio: 0.0,
                sortino_ratio: 0.0,
                max_drawdown_pct: 0.0,
                realized_pnl_usdt: "0.00".to_string(),
            },
            pending_ticks: HashMap::new(),
        }
    }

    pub fn push_tape(&mut self, event: TapeEventDto) {
        if self.tape_events.len() >= MAX_TAPE_EVENTS {
            self.tape_events.pop_back();
        }
        self.tape_events.push_front(event);
    }

    pub fn queue_tick(&mut self, tick: TickItem) {
        self.pending_ticks
            .insert((tick.symbol.to_uppercase(), tick.market), tick);
    }

    pub fn drain_pending_ticks(&mut self) -> Vec<TickItem> {
        self.pending_ticks.drain().map(|(_, v)| v).collect()
    }

    pub fn protections_snapshot(&self) -> ProtectionsSnapshotDto {
        let now = Utc::now();
        let active_locks: Vec<PairLockDto> = self
            .pair_locks
            .iter()
            .filter(|l| {
                DateTime::parse_from_rfc3339(&l.lock_until)
                    .map(|dt| dt.with_timezone(&Utc) > now)
                    .unwrap_or(false)
            })
            .cloned()
            .collect();
        ProtectionsSnapshotDto {
            enabled: true,
            guards: vec![
                ProtectionGuardStatusDto {
                    name: "StoplossGuard".to_string(),
                    enabled: true,
                    triggered: active_locks
                        .iter()
                        .any(|l| l.reason.to_lowercase().contains("stoploss")),
                    summary: "2 stops / 60m -> lock 30m".to_string(),
                },
                ProtectionGuardStatusDto {
                    name: "CooldownPeriod".to_string(),
                    enabled: true,
                    triggered: false,
                    summary: "3 candles after close".to_string(),
                },
                ProtectionGuardStatusDto {
                    name: "MaxDrawdown".to_string(),
                    enabled: true,
                    triggered: self.horizon.drawdown_breached,
                    summary: format!("Halt new entries at {}% DD", self.horizon.max_daily_drawdown_pct),
                },
            ],
            locks: active_locks,
        }
    }

    pub fn lock_pair(
        &mut self,
        symbol: String,
        market: String,
        side: String,
        duration_mins: i64,
        reason: String,
    ) -> PairLockDto {
        let now = Utc::now();
        self.lock_seq += 1;
        let lock = PairLockDto {
            id: format!("lock_{}", self.lock_seq),
            symbol: if symbol == "*" { "*".to_string() } else { symbol.to_uppercase() },
            market,
            side,
            reason,
            locked_at: now.to_rfc3339(),
            lock_until: (now + chrono::Duration::minutes(duration_mins.clamp(1, 1440))).to_rfc3339(),
        };
        self.pair_locks.retain(|l| !(l.symbol == lock.symbol && l.market == lock.market && l.side == lock.side));
        self.pair_locks.insert(0, lock.clone());
        lock
    }

    pub fn unlock_pair(&mut self, lock_id: &str) -> bool {
        let before = self.pair_locks.len();
        self.pair_locks.retain(|l| l.id != lock_id);
        self.pair_locks.len() < before
    }

    pub fn is_pair_locked(&self, symbol: &str, market: MarketKind, side: &str) -> Option<&PairLockDto> {
        let now = Utc::now();
        let norm = symbol.to_uppercase();
        let mkt = match market {
            MarketKind::Spot => "spot",
            MarketKind::Futures => "futures",
        };
        self.pair_locks.iter().find(|l| {
            let active = DateTime::parse_from_rfc3339(&l.lock_until)
                .map(|dt| dt.with_timezone(&Utc) > now)
                .unwrap_or(false);
            active
                && (l.symbol == "*" || l.symbol == norm)
                && (l.market == "*" || l.market == mkt)
                && (l.side == "*" || l.side == side)
        })
    }

    pub fn snapshot(&self) -> SnapshotResponse {
        SnapshotResponse {
            session: SessionDto {
                testnet: self.config.testnet,
                dry_run: false,
                trading_enabled: self.trading_enabled,
                started_at: self.started_at.to_rfc3339(),
                next_scan_at: self.next_scan_at.map(|t| t.to_rfc3339()),
                connections: self.connections.clone(),
            },
            horizon: self.horizon.clone(),
            risk: self.risk.clone(),
            protections: self.protections_snapshot(),
            universe: self.universe.clone(),
            tape: self.tape_events.iter().take(100).cloned().collect(),
        }
    }

    pub fn candles(&self, symbol: &str, market: MarketKind, limit: usize) -> Option<CandlesResponse> {
        let key = (symbol.to_uppercase(), market);
        let series = self.candles_cache.get(&key)?;
        let cap = limit.clamp(1, MAX_CANDLES_CACHE);
        let len = series.candles.len();
        let skip = len.saturating_sub(cap);
        Some(CandlesResponse {
            symbol: key.0,
            market,
            interval_secs: series.interval_secs,
            candles: series.candles.iter().skip(skip).cloned().collect(),
            overlays: series.overlays.clone(),
        })
    }

    pub fn history(
        &self,
        symbol: Option<&str>,
        market: Option<MarketKind>,
        strategy: Option<&str>,
        limit: usize,
    ) -> HistoryResponse {
        let fills = self
            .fills
            .iter()
            .filter(|f| {
                symbol
                    .filter(|s| !s.trim().is_empty())
                    .is_none_or(|s| f.symbol.to_uppercase().contains(&s.trim().to_uppercase()))
            })
            .filter(|f| market.is_none_or(|m| f.market == m))
            .filter(|f| {
                strategy
                    .filter(|s| !s.trim().is_empty())
                    .is_none_or(|s| f.strategy.eq_ignore_ascii_case(s))
            })
            .take(limit.clamp(1, 500))
            .cloned()
            .collect();

        HistoryResponse {
            tear_sheet: self.tear_sheet.clone(),
            fills,
        }
    }

    pub fn config_response(&self) -> ConfigResponse {
        ConfigResponse::from_bot_config(&self.config)
    }
}

#[derive(Clone)]
pub struct WebBridge {
    pub state: Arc<RwLock<DashboardState>>,
    pub ws_tx: broadcast::Sender<WsEvent>,
    pub control_tx: mpsc::Sender<ControlCommand>,
}

impl WebBridge {
    pub fn new(
        config: BotConfig,
        config_path: Option<PathBuf>,
    ) -> (Self, mpsc::Receiver<ControlCommand>) {
        let (ws_tx, _) = broadcast::channel(512);
        let (control_tx, control_rx) = mpsc::channel(64);
        let state = Arc::new(RwLock::new(DashboardState::new(config, config_path)));
        let bridge = Self {
            state,
            ws_tx,
            control_tx,
        };
        (bridge, control_rx)
    }

    pub fn spawn_tick_coalescer(&self) -> tokio::task::JoinHandle<()> {
        let state = Arc::clone(&self.state);
        let ws_tx = self.ws_tx.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_millis(250));
            loop {
                interval.tick().await;
                let ticks = {
                    let mut guard = state.write().await;
                    guard.drain_pending_ticks()
                };
                if !ticks.is_empty() {
                    let _ = ws_tx.send(WsEvent::TickBatch { ticks });
                }
            }
        })
    }
}
