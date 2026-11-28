export type MarketKind = 'spot' | 'futures';
export type StrategyName = 'trend_momentum' | 'grid' | 'smart_dca';
export type PairSource = 'static' | 'scanner' | 'retained';
export type OrderStatus = 'open' | 'open_in_flight' | 'cancel_in_flight';
export type TapeCategory = 'fill' | 'block' | 'system';

export interface PairEntry {
  symbol: string;
  market: MarketKind;
  strategies: StrategyName[];
}

export interface ScannerConfig {
  enabled: boolean;
  interval_secs: number;
  min_quote_volume_usdt: string;
  min_abs_price_change_pct: string;
  max_dynamic_pairs: number;
  markets: MarketKind[];
  dynamic_strategies: StrategyName[];
  pair_blacklist?: string[];
}

export interface ProtectionsConfig {
  enabled: boolean;
  cooldown_candles: number;
  stoploss_guard_limit: number;
  stoploss_guard_lookback_mins: number;
  stoploss_guard_stop_mins: number;
  max_drawdown_stop_pct: string;
}

export interface RiskConfig {
  max_order_notional_usdt: string;
  max_position_notional_usdt: string;
  max_open_positions: number;
  max_daily_drawdown_pct: string;
  futures_leverage: number;
  futures_isolated: boolean;
}

export interface StrategyParamsConfig {
  trend_fast_ema: number;
  trend_slow_ema: number;
  trend_rsi_period: number;
  grid_spacing_pct: string;
  grid_levels: number;
  dca_step_pct: string;
  dca_take_profit_pct: string;
  dca_cooldown_secs: number;
  dca_max_steps: number;
}

export interface SanitizedBotConfig {
  candle_interval_secs: number;
  static_pairs: PairEntry[];
  scanner: ScannerConfig;
  risk: RiskConfig;
  strategies: StrategyParamsConfig;
  protections?: ProtectionsConfig;
}

export interface CredentialsStatus {
  spot_auth_mode: string;
  futures_auth_mode: string;
  key_configured: boolean;
  futures_key_configured: boolean;
  testnet: boolean;
}

export interface ConfigResponse {
  config: SanitizedBotConfig;
  credentials_status: CredentialsStatus;
}

export interface ConnectionStatus {
  spot_ws: 'ok' | 'reconnecting' | 'disconnected';
  futures_ws: 'ok' | 'reconnecting' | 'disconnected';
  futures_one_way_mode: 'verified' | 'unverified' | 'hedge_blocked';
}

export interface SessionDto {
  testnet: boolean;
  dry_run: boolean;
  trading_enabled: boolean;
  started_at: string;
  next_scan_at: string | null;
  connections: ConnectionStatus;
}

export interface PairLockDto {
  id: string;
  symbol: string;
  market: MarketKind | '*';
  side: 'long' | 'short' | '*';
  reason: string;
  locked_at: string;
  lock_until: string;
}

export interface ProtectionGuardStatusDto {
  name: 'StoplossGuard' | 'CooldownPeriod' | 'MaxDrawdown';
  enabled: boolean;
  triggered: boolean;
  summary: string;
}

export interface ProtectionsSnapshotDto {
  enabled: boolean;
  guards: ProtectionGuardStatusDto[];
  locks: PairLockDto[];
}

export interface HorizonDto {
  net_equity_usdt: string;
  session_pnl_usdt: string;
  session_pnl_pct: string;
  daily_drawdown_pct: string;
  max_daily_drawdown_pct: string;
  drawdown_breached: boolean;
}

export interface RiskSnapshotDto {
  max_order_notional_usdt: string;
  position_notional_used_usdt: string;
  max_position_notional_usdt: string;
  open_positions_count: number;
  max_open_positions: number;
  futures_leverage: number;
  futures_isolated: boolean;
}

export interface PositionDto {
  side: 'long' | 'short';
  qty: string;
  entry_price: string;
  unrealized_pnl: string;
}

export interface OpenOrderDto {
  order_id: string;
  client_order_id: string;
  cid_label: string;
  side: 'buy' | 'sell';
  price: string;
  qty: string;
  status: OrderStatus;
  reduce_only: boolean;
  created_at: string;
}

export interface StrategyTelemetryDto {
  summary: string;
  fast_ema?: number | null;
  slow_ema?: number | null;
  rsi?: number | null;
  dca_step?: number;
  dca_max_steps?: number;
  dca_cooldown_remaining_secs?: number;
}

export interface UniverseItemDto {
  symbol: string;
  market: MarketKind;
  source: PairSource;
  strategies: StrategyName[];
  last_price: string;
  price_change_24h_pct: string;
  position: PositionDto | null;
  strategy_telemetry: StrategyTelemetryDto;
  open_orders: OpenOrderDto[];
}

export interface TapeEventDto {
  id: string;
  ts: string;
  category: TapeCategory;
  symbol?: string;
  market?: MarketKind;
  summary: string;
  detail?: string;
}

export interface SnapshotResponse {
  session: SessionDto;
  horizon: HorizonDto;
  risk: RiskSnapshotDto;
  protections: ProtectionsSnapshotDto;
  universe: UniverseItemDto[];
  tape: TapeEventDto[];
}

export interface CandleBarDto {
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

export interface LinePointDto {
  time: number;
  value: number;
}

export interface GridLevelDto {
  price: number;
  side: 'buy' | 'sell';
  active: boolean;
}

export interface TrendOverlayDto {
  fast_ema: LinePointDto[];
  slow_ema: LinePointDto[];
  rsi: number | null;
}

export interface GridOverlayDto {
  levels: GridLevelDto[];
}

export interface SmartDcaOverlayDto {
  avg_entry: number | null;
  next_dip_price: number | null;
  take_profit_price: number | null;
  step: number;
  max_steps: number;
  cooldown_remaining_secs: number;
}

export interface CandleOverlaysDto {
  trend_momentum?: TrendOverlayDto;
  grid?: GridOverlayDto;
  smart_dca?: SmartDcaOverlayDto;
}

export interface CandlesResponse {
  symbol: string;
  market: MarketKind;
  interval_secs: number;
  candles: CandleBarDto[];
  overlays: CandleOverlaysDto;
}

export interface TearSheetDto {
  total_trades: number;
  win_rate: number;
  profit_factor: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  max_drawdown_pct: number;
  realized_pnl_usdt: string;
}

export interface FillRecordDto {
  id: string;
  order_id: string;
  client_order_id: string;
  cid_label: string;
  ts: string;
  symbol: string;
  market: MarketKind;
  strategy: StrategyName | 'manual_close' | 'force_entry';
  side: 'buy' | 'sell';
  price: string;
  qty: string;
  notional_usdt: string;
  fee_usdt: string;
  realized_pnl_usdt: string;
}

export interface HistoryResponse {
  tear_sheet: TearSheetDto;
  fills: FillRecordDto[];
}

export type BacktestExitReason = 'roi' | 'trailing_stop' | 'stop_loss' | 'signal' | 'end_of_range';

export interface BacktestRequest {
  symbol: string;
  market: MarketKind;
  strategy: StrategyName;
  lookback_bars: number;
  stake_usdt: number;
  fee_bps: number;
  stoploss_pct: number;
  trailing_stop: boolean;
  trailing_offset_pct: number;
  minimal_roi_pct: number;
  enable_protections: boolean;
  params_override?: Partial<StrategyParamsConfig>;
}

export interface BacktestTradeDto {
  id: string;
  side: 'long' | 'short';
  entry_time: number;
  exit_time: number;
  entry_price: string;
  exit_price: string;
  qty: string;
  pnl_usdt: string;
  pnl_pct: string;
  exit_reason: BacktestExitReason;
  duration_bars: number;
}

export interface BacktestEquityPointDto {
  time: number;
  equity: number;
}

export interface BacktestMetricsDto {
  initial_balance_usdt: number;
  final_balance_usdt: number;
  net_profit_usdt: number;
  total_return_pct: number;
  total_trades: number;
  wins: number;
  losses: number;
  win_rate_pct: number;
  profit_factor: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  max_drawdown_pct: number;
  avg_duration_bars: number;
  protection_lockouts: number;
  exit_reasons: Record<BacktestExitReason, number>;
}

export interface BacktestResponse {
  request: BacktestRequest;
  interval_secs: number;
  bars_evaluated: number;
  metrics: BacktestMetricsDto;
  equity_curve: BacktestEquityPointDto[];
  trades: BacktestTradeDto[];
}

export type HyperoptLossFunction =
  | 'SharpeHyperOptLoss'
  | 'SortinoHyperOptLoss'
  | 'ProfitDrawDownHyperOptLoss'
  | 'OnlyProfitHyperOptLoss';

export interface HyperoptRequest {
  symbol: string;
  market: MarketKind;
  strategy: StrategyName;
  lookback_bars: number;
  stake_usdt: number;
  loss_function: HyperoptLossFunction;
  epochs: number;
  enable_protections: boolean;
}

export interface HyperoptEpochDto {
  epoch: number;
  rank: number;
  loss: number;
  net_profit_usdt: number;
  total_return_pct: number;
  total_trades: number;
  win_rate_pct: number;
  max_drawdown_pct: number;
  sharpe_ratio: number;
  stoploss_pct: number;
  minimal_roi_pct: number;
  trailing_stop: boolean;
  params_summary: string;
  strategy_patch: Partial<StrategyParamsConfig>;
}

export interface HyperoptResponse {
  request: HyperoptRequest;
  evaluated_epochs: number;
  best_epoch: HyperoptEpochDto | null;
  epochs: HyperoptEpochDto[];
}

export interface ForceEntryRequest {
  symbol: string;
  market: MarketKind;
  side: 'long' | 'short';
  stake_usdt: number;
  order_type?: 'market' | 'limit';
  limit_price?: number;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

export type WsEvent =
  | {
      type: 'tick_batch';
      ticks: Array<{
        symbol: string;
        market: MarketKind;
        last_price: string;
        unrealized_pnl: string;
        ts: string;
      }>;
      horizon?: HorizonDto;
      risk?: RiskSnapshotDto;
    }
  | {
      type: 'candle_update';
      symbol: string;
      market: MarketKind;
      candle: CandleBarDto;
      fast_ema: number | null;
      slow_ema: number | null;
      rsi: number | null;
    }
  | {
      type: 'order_update';
      symbol: string;
      market: MarketKind;
      order: OpenOrderDto | null;
      removed_order_id?: string;
    }
  | {
      type: 'fill';
      trade: FillRecordDto;
    }
  | {
      type: 'position_update';
      symbol: string;
      market: MarketKind;
      position: PositionDto | null;
    }
  | {
      type: 'risk_block';
      symbol: string;
      market: MarketKind;
      reason: string;
      ts: string;
    }
  | {
      type: 'universe_reload';
      added: string[];
      removed: string[];
      retained: string[];
    }
  | {
      type: 'connection_status';
      spot_ws: ConnectionStatus['spot_ws'];
      futures_ws: ConnectionStatus['futures_ws'];
      futures_one_way_mode: ConnectionStatus['futures_one_way_mode'];
    }
  | {
      type: 'trading_state_changed';
      enabled: boolean;
    }
  | {
      type: 'resync_required';
      reason: string;
    };
