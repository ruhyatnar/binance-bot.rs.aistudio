import type { SanitizedBotConfig, StrategyName } from './types';

export const MAX_CANDLE_HISTORY = 200;
export const SUPPORTED_CANDLE_INTERVALS_SECS = [
  60, 180, 300, 900, 1800, 3600, 7200, 14400,
] as const;

export const STRATEGY_OPTIONS: Array<{ id: StrategyName; label: string }> = [
  { id: 'trend_momentum', label: 'Trend' },
  { id: 'grid', label: 'Grid' },
  { id: 'smart_dca', label: 'Smart DCA' },
];

export interface ValidationIssue {
  field: string;
  message: string;
}

export function formatStrategyName(strategy: string): string {
  switch (strategy) {
    case 'trend_momentum':
      return 'Trend';
    case 'grid':
      return 'Grid';
    case 'smart_dca':
      return 'Smart DCA';
    case 'manual_close':
      return 'Manual close';
    case 'force_entry':
      return 'Force entry';
    default:
      return strategy;
  }
}

export function formatIntervalLabel(secs: number): string {
  if (secs < 3600) return `${secs / 60}m (${secs}s)`;
  return `${secs / 3600}h (${secs}s)`;
}

function checkConflicts(
  strategies: StrategyName[],
  hasSpot: boolean,
  field: string,
  label: string,
  issues: ValidationIssue[],
) {
  const has = (name: StrategyName) => strategies.includes(name);
  if (has('smart_dca') && has('trend_momentum')) {
    issues.push({
      field,
      message: `${label} cannot combine conflicting strategies Smart DCA and Trend`,
    });
  }
  if (has('smart_dca') && has('grid')) {
    issues.push({
      field,
      message: `${label} cannot combine conflicting strategies Smart DCA and Grid`,
    });
  }
  if (hasSpot && has('grid') && has('trend_momentum')) {
    issues.push({
      field,
      message: `${label} cannot combine Grid and Trend on Spot markets`,
    });
  }
}

export function validateConfigClient(cfg: SanitizedBotConfig): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (
    !SUPPORTED_CANDLE_INTERVALS_SECS.includes(
      cfg.candle_interval_secs as (typeof SUPPORTED_CANDLE_INTERVALS_SECS)[number],
    )
  ) {
    issues.push({
      field: 'candle_interval_secs',
      message: 'Select a supported candle interval (1m to 4h)',
    });
  }

  const minVol = Number(cfg.scanner.min_quote_volume_usdt);
  const minChange = Number(cfg.scanner.min_abs_price_change_pct);
  if (!Number.isFinite(minVol) || minVol < 0) {
    issues.push({
      field: 'scanner.min_quote_volume_usdt',
      message: 'Min 24h quote volume must be >= 0 USDT',
    });
  }
  if (!Number.isFinite(minChange) || minChange < 0) {
    issues.push({
      field: 'scanner.min_abs_price_change_pct',
      message: 'Min absolute price change must be >= 0%',
    });
  }
  if (!Number.isInteger(cfg.scanner.interval_secs) || cfg.scanner.interval_secs < 30) {
    issues.push({
      field: 'scanner.interval_secs',
      message: 'Scanner interval must be at least 30 seconds',
    });
  }
  if (cfg.scanner.enabled && cfg.scanner.markets.length === 0) {
    issues.push({
      field: 'scanner.markets',
      message: 'Select at least one scanner market',
    });
  }
  if (cfg.scanner.enabled && cfg.scanner.dynamic_strategies.length === 0) {
    issues.push({
      field: 'scanner.dynamic_strategies',
      message: 'Select at least one dynamic strategy',
    });
  }
  checkConflicts(
    cfg.scanner.dynamic_strategies,
    cfg.scanner.markets.includes('spot'),
    'scanner.dynamic_strategies',
    'Scanner dynamic strategies',
    issues,
  );

  const maxOrder = Number(cfg.risk.max_order_notional_usdt);
  const maxPos = Number(cfg.risk.max_position_notional_usdt);
  const maxDd = Number(cfg.risk.max_daily_drawdown_pct);
  if (!Number.isFinite(maxOrder) || maxOrder <= 0) {
    issues.push({
      field: 'risk.max_order_notional_usdt',
      message: 'Max order notional must be > 0',
    });
  }
  if (!Number.isFinite(maxPos) || maxPos <= 0) {
    issues.push({
      field: 'risk.max_position_notional_usdt',
      message: 'Max position notional must be > 0',
    });
  }
  if (Number.isFinite(maxOrder) && Number.isFinite(maxPos) && maxOrder > maxPos) {
    issues.push({
      field: 'risk.max_order_notional_usdt',
      message: 'Max order notional cannot exceed max position notional',
    });
  }
  if (!Number.isInteger(cfg.risk.max_open_positions) || cfg.risk.max_open_positions < 1) {
    issues.push({
      field: 'risk.max_open_positions',
      message: 'Max open positions must be >= 1',
    });
  }
  if (!Number.isFinite(maxDd) || maxDd < 0 || maxDd > 100) {
    issues.push({
      field: 'risk.max_daily_drawdown_pct',
      message: 'Max daily drawdown must be in [0, 100]%',
    });
  }
  if (
    !Number.isInteger(cfg.risk.futures_leverage) ||
    cfg.risk.futures_leverage < 1 ||
    cfg.risk.futures_leverage > 125
  ) {
    issues.push({
      field: 'risk.futures_leverage',
      message: 'Futures leverage must be between 1 and 125',
    });
  }

  const st = cfg.strategies;
  if (!Number.isInteger(st.trend_fast_ema) || st.trend_fast_ema < 1) {
    issues.push({
      field: 'strategies.trend_fast_ema',
      message: 'Fast EMA must be >= 1',
    });
  }
  if (
    !Number.isInteger(st.trend_slow_ema) ||
    st.trend_slow_ema > MAX_CANDLE_HISTORY ||
    st.trend_fast_ema >= st.trend_slow_ema
  ) {
    issues.push({
      field: 'strategies.trend_slow_ema',
      message: `Slow EMA must be > Fast EMA and <= ${MAX_CANDLE_HISTORY}`,
    });
  }
  if (
    !Number.isInteger(st.trend_rsi_period) ||
    st.trend_rsi_period < 2 ||
    st.trend_rsi_period >= MAX_CANDLE_HISTORY
  ) {
    issues.push({
      field: 'strategies.trend_rsi_period',
      message: `RSI period must be in [2, ${MAX_CANDLE_HISTORY - 1}]`,
    });
  }

  const gridSpacing = Number(st.grid_spacing_pct);
  if (!Number.isFinite(gridSpacing) || gridSpacing <= 0) {
    issues.push({
      field: 'strategies.grid_spacing_pct',
      message: 'Grid spacing must be > 0',
    });
  }
  if (!Number.isInteger(st.grid_levels) || st.grid_levels < 1) {
    issues.push({
      field: 'strategies.grid_levels',
      message: 'Grid levels must be >= 1',
    });
  }
  if (Number.isFinite(gridSpacing) && gridSpacing * st.grid_levels >= 1) {
    issues.push({
      field: 'strategies.grid_spacing_pct',
      message: 'grid_spacing_pct * grid_levels must be < 1.0',
    });
  }

  const dcaStep = Number(st.dca_step_pct);
  if (!Number.isFinite(dcaStep) || dcaStep <= 0 || dcaStep >= 1) {
    issues.push({
      field: 'strategies.dca_step_pct',
      message: 'DCA step must be between 0 and 1',
    });
  }
  const dcaTp = Number(st.dca_take_profit_pct);
  if (!Number.isFinite(dcaTp) || dcaTp <= 0) {
    issues.push({
      field: 'strategies.dca_take_profit_pct',
      message: 'DCA take-profit must be > 0',
    });
  }
  if (!Number.isInteger(st.dca_cooldown_secs) || st.dca_cooldown_secs < 1) {
    issues.push({
      field: 'strategies.dca_cooldown_secs',
      message: 'DCA cooldown must be >= 1s',
    });
  }
  if (!Number.isInteger(st.dca_max_steps) || st.dca_max_steps < 1) {
    issues.push({
      field: 'strategies.dca_max_steps',
      message: 'DCA max steps must be >= 1',
    });
  }

  const seen = new Set<string>();
  cfg.static_pairs.forEach((pair, idx) => {
    const sym = pair.symbol.trim().toUpperCase();
    const prefix = `static_pairs[${idx}]`;
    if (sym.length <= 4 || !sym.endsWith('USDT') || !/^[A-Z0-9]+USDT$/.test(sym)) {
      issues.push({
        field: `${prefix}.symbol`,
        message: `Pair '${pair.symbol || '(empty)'}' must be a valid USDT pair (e.g. BTCUSDT)`,
      });
    }
    const key = `${sym}:${pair.market}`;
    if (seen.has(key)) {
      issues.push({
        field: `${prefix}.symbol`,
        message: `Duplicate static pair ${sym} on ${pair.market}`,
      });
    }
    seen.add(key);
    if (pair.strategies.length === 0) {
      issues.push({
        field: `${prefix}.strategies`,
        message: `${sym || `Pair #${idx + 1}`} must have at least one strategy`,
      });
    }
    checkConflicts(
      pair.strategies,
      pair.market === 'spot',
      `${prefix}.strategies`,
      sym || `Pair #${idx + 1}`,
      issues,
    );
  });

  if (cfg.static_pairs.length === 0 && !cfg.scanner.enabled) {
    issues.push({
      field: 'static_pairs',
      message: 'Add at least one static pair or enable the scanner',
    });
  }

  if (cfg.protections) {
    const p = cfg.protections;
    if (!Number.isInteger(p.cooldown_candles) || p.cooldown_candles < 0 || p.cooldown_candles > 500) {
      issues.push({
        field: 'protections.cooldown_candles',
        message: 'Cooldown candles must be between 0 and 500',
      });
    }
    if (!Number.isInteger(p.stoploss_guard_limit) || p.stoploss_guard_limit < 1 || p.stoploss_guard_limit > 50) {
      issues.push({
        field: 'protections.stoploss_guard_limit',
        message: 'Stoploss guard limit must be between 1 and 50',
      });
    }
    const maxDdStop = Number(p.max_drawdown_stop_pct);
    if (!Number.isFinite(maxDdStop) || maxDdStop <= 0 || maxDdStop > 100) {
      issues.push({
        field: 'protections.max_drawdown_stop_pct',
        message: 'Protection max drawdown stop must be between 0% and 100%',
      });
    }
  }

  return issues;
}
