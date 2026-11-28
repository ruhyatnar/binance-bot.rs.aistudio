import test from 'node:test';
import assert from 'node:assert/strict';
import {
  humanizeClientOrderId,
  isNonLoopbackHost,
  validateBotConfig,
} from './validation';
import type { SanitizedBotConfig } from './types';

function makeValidConfig(): SanitizedBotConfig {
  return {
    candle_interval_secs: 60,
    static_pairs: [
      { symbol: 'BTCUSDT', market: 'spot', strategies: ['grid'] },
      { symbol: 'ETHUSDT', market: 'futures', strategies: ['trend_momentum'] },
    ],
    scanner: {
      enabled: true,
      interval_secs: 300,
      min_quote_volume_usdt: '5000000',
      min_abs_price_change_pct: '2.5',
      max_dynamic_pairs: 5,
      markets: ['spot', 'futures'],
      dynamic_strategies: ['trend_momentum'],
    },
    risk: {
      max_order_notional_usdt: '100',
      max_position_notional_usdt: '500',
      max_open_positions: 5,
      max_daily_drawdown_pct: '5.0',
      futures_leverage: 3,
      futures_isolated: true,
    },
    strategies: {
      trend_fast_ema: 9,
      trend_slow_ema: 21,
      trend_rsi_period: 14,
      grid_spacing_pct: '0.005',
      grid_levels: 3,
      dca_step_pct: '0.02',
      dca_take_profit_pct: '0.03',
      dca_cooldown_secs: 60,
      dca_max_steps: 5,
    },
  };
}

test('valid config passes with zero errors', () => {
  assert.deepEqual(validateBotConfig(makeValidConfig()), []);
});

test('rejects conflicting strategies on Spot while allowing grid+trend on Futures', () => {
  const spotConflict = makeValidConfig();
  spotConflict.static_pairs[0].strategies = ['grid', 'trend_momentum'];
  const spotErrors = validateBotConfig(spotConflict);
  assert.ok(spotErrors.some((e) => e.message.includes('Grid and Trend on Spot')));

  const futuresAllowed = makeValidConfig();
  futuresAllowed.static_pairs[1].strategies = ['grid', 'trend_momentum'];
  assert.deepEqual(validateBotConfig(futuresAllowed), []);

  const dcaConflict = makeValidConfig();
  dcaConflict.static_pairs[0].strategies = ['smart_dca', 'grid'];
  assert.ok(validateBotConfig(dcaConflict).some((e) => e.message.includes('Smart DCA and Grid')));
});

test('rejects EMA/RSI bounds, grid spacing*levels >= 1, and order > position notional', () => {
  const bad = makeValidConfig();
  bad.strategies.trend_fast_ema = 21;
  bad.strategies.trend_slow_ema = 9;
  bad.strategies.trend_rsi_period = 200;
  bad.strategies.grid_spacing_pct = '0.25';
  bad.strategies.grid_levels = 4;
  bad.risk.max_order_notional_usdt = '600';
  bad.risk.max_position_notional_usdt = '500';

  const errs = validateBotConfig(bad);
  assert.ok(errs.some((e) => e.field === 'strategies.trend_slow_ema'));
  assert.ok(errs.some((e) => e.field === 'strategies.trend_rsi_period'));
  assert.ok(errs.some((e) => e.field === 'strategies.grid_spacing_pct'));
  assert.ok(errs.some((e) => e.field === 'risk.max_order_notional_usdt'));
});

test('rejects non-USDT or empty base static pair symbols', () => {
  const bad = makeValidConfig();
  bad.static_pairs[0].symbol = 'USDT';
  assert.ok(validateBotConfig(bad).some((e) => e.field === 'static_pairs[0].symbol'));

  bad.static_pairs[0].symbol = 'ETHBTC';
  assert.ok(validateBotConfig(bad).some((e) => e.field === 'static_pairs[0].symbol'));
});

test('humanizeClientOrderId maps CID prefixes to operator labels', () => {
  assert.equal(humanizeClientOrderId('grid_01'), 'Grid');
  assert.equal(humanizeClientOrderId('dca_ro_99'), 'DCA take-profit (reduce-only)');
  assert.equal(humanizeClientOrderId('trd_ro_77'), 'Trend exit (reduce-only)');
  assert.equal(humanizeClientOrderId('cls_001'), 'Manual close');
});

test('isNonLoopbackHost identifies loopback vs non-loopback hosts', () => {
  assert.equal(isNonLoopbackHost('127.0.0.1'), false);
  assert.equal(isNonLoopbackHost('localhost'), false);
  assert.equal(isNonLoopbackHost('0.0.0.0'), true);
});
