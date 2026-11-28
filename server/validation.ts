import type { MarketKind, SanitizedBotConfig, StrategyName } from './types';

export const MAX_CANDLE_HISTORY = 200;
export const KNOWN_STRATEGIES: readonly StrategyName[] = [
  'trend_momentum',
  'grid',
  'smart_dca',
] as const;
export const SUPPORTED_CANDLE_INTERVALS_SECS = [
  60, 180, 300, 900, 1800, 3600, 7200, 14400,
] as const;

export interface ConfigValidationError {
  field: string;
  message: string;
}

export function humanizeClientOrderId(cid: string): string {
  if (cid.startsWith('grid_')) return 'Grid';
  if (cid.startsWith('dca_ro_')) return 'DCA take-profit (reduce-only)';
  if (cid.startsWith('dca_')) return 'Smart DCA';
  if (cid.startsWith('trd_ro_')) return 'Trend exit (reduce-only)';
  if (cid.startsWith('trd_')) return 'Trend momentum';
  if (cid.startsWith('force_')) return 'Force entry';
  if (cid.startsWith('cls_')) return 'Manual close';
  return 'Execution order';
}

export function formatStrategyLabel(strategy: string): string {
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

function parseFiniteNumber(raw: string | number): number {
  if (typeof raw === 'number') return raw;
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed);
}

function validateStrategyConflicts(
  strategies: string[],
  hasSpot: boolean,
  field: string,
  label: string,
  errors: ConfigValidationError[],
): void {
  const has = (name: string) => strategies.includes(name);
  if (has('smart_dca') && has('trend_momentum')) {
    errors.push({
      field,
      message: `${label} cannot combine conflicting strategies Smart DCA and Trend`,
    });
  }
  if (has('smart_dca') && has('grid')) {
    errors.push({
      field,
      message: `${label} cannot combine conflicting strategies Smart DCA and Grid`,
    });
  }
  if (hasSpot && has('grid') && has('trend_momentum')) {
    errors.push({
      field,
      message: `${label} cannot combine Grid and Trend on Spot markets`,
    });
  }
}

export function validateBotConfig(cfg: SanitizedBotConfig): ConfigValidationError[] {
  const errors: ConfigValidationError[] = [];

  if (
    !SUPPORTED_CANDLE_INTERVALS_SECS.includes(
      cfg.candle_interval_secs as (typeof SUPPORTED_CANDLE_INTERVALS_SECS)[number],
    )
  ) {
    errors.push({
      field: 'candle_interval_secs',
      message: `Unsupported candle interval ${cfg.candle_interval_secs}s. Choose one of: ${SUPPORTED_CANDLE_INTERVALS_SECS.join(', ')}.`,
    });
  }

  // Scanner validation
  const minVol = parseFiniteNumber(cfg.scanner.min_quote_volume_usdt);
  const minChange = parseFiniteNumber(cfg.scanner.min_abs_price_change_pct);
  if (!Number.isFinite(minVol) || minVol < 0) {
    errors.push({
      field: 'scanner.min_quote_volume_usdt',
      message: 'Minimum 24h quote volume must be >= 0 USDT',
    });
  }
  if (!Number.isFinite(minChange) || minChange < 0) {
    errors.push({
      field: 'scanner.min_abs_price_change_pct',
      message: 'Minimum absolute price change must be >= 0%',
    });
  }
  if (!Number.isInteger(cfg.scanner.interval_secs) || cfg.scanner.interval_secs < 30) {
    errors.push({
      field: 'scanner.interval_secs',
      message: 'Scanner interval must be at least 30 seconds',
    });
  }
  if (!Number.isInteger(cfg.scanner.max_dynamic_pairs) || cfg.scanner.max_dynamic_pairs < 0) {
    errors.push({
      field: 'scanner.max_dynamic_pairs',
      message: 'Max dynamic pairs must be a non-negative integer',
    });
  }
  if (cfg.scanner.enabled) {
    if (cfg.scanner.markets.length === 0) {
      errors.push({
        field: 'scanner.markets',
        message: 'Select at least one scanner market when scanner is enabled',
      });
    }
    if (cfg.scanner.dynamic_strategies.length === 0) {
      errors.push({
        field: 'scanner.dynamic_strategies',
        message: 'Select at least one dynamic strategy when scanner is enabled',
      });
    }
  }
  for (const s of cfg.scanner.dynamic_strategies) {
    if (!KNOWN_STRATEGIES.includes(s)) {
      errors.push({
        field: 'scanner.dynamic_strategies',
        message: `Unknown dynamic strategy '${s}'`,
      });
    }
  }
  validateStrategyConflicts(
    cfg.scanner.dynamic_strategies,
    cfg.scanner.markets.includes('spot'),
    'scanner.dynamic_strategies',
    'Scanner dynamic strategies',
    errors,
  );

  // Risk validation
  const maxOrder = parseFiniteNumber(cfg.risk.max_order_notional_usdt);
  const maxPos = parseFiniteNumber(cfg.risk.max_position_notional_usdt);
  const maxDd = parseFiniteNumber(cfg.risk.max_daily_drawdown_pct);
  if (!Number.isFinite(maxOrder) || maxOrder <= 0) {
    errors.push({
      field: 'risk.max_order_notional_usdt',
      message: 'Max order notional must be greater than 0 USDT',
    });
  }
  if (!Number.isFinite(maxPos) || maxPos <= 0) {
    errors.push({
      field: 'risk.max_position_notional_usdt',
      message: 'Max position notional must be greater than 0 USDT',
    });
  }
  if (Number.isFinite(maxOrder) && Number.isFinite(maxPos) && maxOrder > maxPos) {
    errors.push({
      field: 'risk.max_order_notional_usdt',
      message: 'Max order notional cannot exceed max position notional',
    });
  }
  if (!Number.isInteger(cfg.risk.max_open_positions) || cfg.risk.max_open_positions < 1) {
    errors.push({
      field: 'risk.max_open_positions',
      message: 'Max open positions must be at least 1',
    });
  }
  if (!Number.isFinite(maxDd) || maxDd < 0 || maxDd > 100) {
    errors.push({
      field: 'risk.max_daily_drawdown_pct',
      message: 'Max daily drawdown must be between 0% and 100%',
    });
  }
  if (
    !Number.isInteger(cfg.risk.futures_leverage) ||
    cfg.risk.futures_leverage < 1 ||
    cfg.risk.futures_leverage > 125
  ) {
    errors.push({
      field: 'risk.futures_leverage',
      message: 'Futures leverage must be between 1x and 125x',
    });
  }

  // Strategy parameter validation
  const st = cfg.strategies;
  if (!Number.isInteger(st.trend_fast_ema) || st.trend_fast_ema < 1) {
    errors.push({
      field: 'strategies.trend_fast_ema',
      message: 'Fast EMA period must be >= 1',
    });
  }
  if (
    !Number.isInteger(st.trend_slow_ema) ||
    st.trend_slow_ema > MAX_CANDLE_HISTORY ||
    st.trend_fast_ema >= st.trend_slow_ema
  ) {
    errors.push({
      field: 'strategies.trend_slow_ema',
      message: `Slow EMA must be greater than Fast EMA and <= ${MAX_CANDLE_HISTORY}`,
    });
  }
  if (
    !Number.isInteger(st.trend_rsi_period) ||
    st.trend_rsi_period < 2 ||
    st.trend_rsi_period >= MAX_CANDLE_HISTORY
  ) {
    errors.push({
      field: 'strategies.trend_rsi_period',
      message: `RSI period must be between 2 and ${MAX_CANDLE_HISTORY - 1}`,
    });
  }

  const gridSpacing = parseFiniteNumber(st.grid_spacing_pct);
  if (!Number.isFinite(gridSpacing) || gridSpacing <= 0) {
    errors.push({
      field: 'strategies.grid_spacing_pct',
      message: 'Grid spacing must be > 0 (e.g. 0.005 for 0.5%)',
    });
  }
  if (!Number.isInteger(st.grid_levels) || st.grid_levels < 1) {
    errors.push({
      field: 'strategies.grid_levels',
      message: 'Grid levels must be >= 1',
    });
  }
  if (
    Number.isFinite(gridSpacing) &&
    Number.isInteger(st.grid_levels) &&
    gridSpacing * st.grid_levels >= 1
  ) {
    errors.push({
      field: 'strategies.grid_spacing_pct',
      message: 'grid_spacing_pct * grid_levels must be strictly less than 1.0',
    });
  }

  const dcaStep = parseFiniteNumber(st.dca_step_pct);
  if (!Number.isFinite(dcaStep) || dcaStep <= 0 || dcaStep >= 1) {
    errors.push({
      field: 'strategies.dca_step_pct',
      message: 'DCA step must be strictly between 0 and 1 (e.g. 0.02 for 2%)',
    });
  }
  const dcaTp = parseFiniteNumber(st.dca_take_profit_pct);
  if (!Number.isFinite(dcaTp) || dcaTp <= 0) {
    errors.push({
      field: 'strategies.dca_take_profit_pct',
      message: 'DCA take-profit must be > 0',
    });
  }
  if (!Number.isInteger(st.dca_cooldown_secs) || st.dca_cooldown_secs < 1) {
    errors.push({
      field: 'strategies.dca_cooldown_secs',
      message: 'DCA cooldown must be >= 1 second',
    });
  }
  if (!Number.isInteger(st.dca_max_steps) || st.dca_max_steps < 1) {
    errors.push({
      field: 'strategies.dca_max_steps',
      message: 'DCA max steps must be >= 1',
    });
  }

  // Static pairs validation
  const seenKeys = new Set<string>();
  cfg.static_pairs.forEach((pair, idx) => {
    const upper = pair.symbol.trim().toUpperCase();
    const prefix = `static_pairs[${idx}]`;
    if (upper.length <= 4 || !upper.endsWith('USDT') || !/^[A-Z0-9]+USDT$/.test(upper)) {
      errors.push({
        field: `${prefix}.symbol`,
        message: `Pair '${pair.symbol || '(empty)'}' must be a non-empty base asset ending in USDT (e.g. BTCUSDT)`,
      });
    }
    const key = `${upper}:${pair.market}`;
    if (seenKeys.has(key)) {
      errors.push({
        field: `${prefix}.symbol`,
        message: `Duplicate static pair ${upper} on ${pair.market}`,
      });
    }
    seenKeys.add(key);

    if (pair.strategies.length === 0) {
      errors.push({
        field: `${prefix}.strategies`,
        message: `Static pair ${upper || idx + 1} must assign at least one strategy`,
      });
    }
    for (const s of pair.strategies) {
      if (!KNOWN_STRATEGIES.includes(s)) {
        errors.push({
          field: `${prefix}.strategies`,
          message: `Unknown strategy '${s}' on ${upper}`,
        });
      }
    }
    validateStrategyConflicts(
      pair.strategies,
      pair.market === 'spot',
      `${prefix}.strategies`,
      `${upper || `Pair #${idx + 1}`}`,
      errors,
    );
  });

  if (cfg.static_pairs.length === 0 && !cfg.scanner.enabled) {
    errors.push({
      field: 'static_pairs',
      message: 'Configure at least one static pair or enable the dynamic scanner',
    });
  }

  if (cfg.protections) {
    const p = cfg.protections;
    if (!Number.isInteger(p.cooldown_candles) || p.cooldown_candles < 0 || p.cooldown_candles > 500) {
      errors.push({
        field: 'protections.cooldown_candles',
        message: 'Cooldown candles must be an integer between 0 and 500',
      });
    }
    if (!Number.isInteger(p.stoploss_guard_limit) || p.stoploss_guard_limit < 1 || p.stoploss_guard_limit > 50) {
      errors.push({
        field: 'protections.stoploss_guard_limit',
        message: 'Stoploss guard trade limit must be between 1 and 50',
      });
    }
    if (!Number.isInteger(p.stoploss_guard_lookback_mins) || p.stoploss_guard_lookback_mins < 5) {
      errors.push({
        field: 'protections.stoploss_guard_lookback_mins',
        message: 'Stoploss guard lookback must be at least 5 minutes',
      });
    }
    if (!Number.isInteger(p.stoploss_guard_stop_mins) || p.stoploss_guard_stop_mins < 5) {
      errors.push({
        field: 'protections.stoploss_guard_stop_mins',
        message: 'Stoploss guard lock duration must be at least 5 minutes',
      });
    }
    const maxDdStop = parseFiniteNumber(p.max_drawdown_stop_pct);
    if (!Number.isFinite(maxDdStop) || maxDdStop <= 0 || maxDdStop > 100) {
      errors.push({
        field: 'protections.max_drawdown_stop_pct',
        message: 'Protection max drawdown stop must be between 0% and 100%',
      });
    }
  }

  return errors;
}

export function isNonLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized !== '127.0.0.1' && normalized !== 'localhost' && normalized !== '::1';
}

export function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function makePairKey(symbol: string, market: MarketKind): string {
  return `${normalizeSymbol(symbol)}:${market}`;
}
