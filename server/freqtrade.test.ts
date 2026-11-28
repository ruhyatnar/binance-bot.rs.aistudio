import test from 'node:test';
import assert from 'node:assert/strict';
import { ExecutionDeskEngine } from './engine';
import {
  DEFAULT_PROTECTIONS_CONFIG,
  buildBacktestSeries,
  computeHyperoptLoss,
  runBacktest,
  runHyperopt,
  type OhlcvBar,
} from './freqtrade';
import { humanizeClientOrderId } from './validation';

function makeSyntheticTrendBars(count: number, startSec = 1_700_000_000): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    // Oscillating trends to trigger crossovers, ROI, and stoploss
    const wave = Math.sin(i * 0.17) * 1.4 + Math.cos(i * 0.05) * 0.6;
    const open = price;
    const close = Math.max(40, open + wave);
    const high = Math.max(open, close) + 0.9;
    const low = Math.min(open, close) - 0.9;
    bars.push({
      time: startSec + i * 60,
      open,
      high,
      low,
      close,
      volume: 42,
    });
    price = close;
  }
  return bars;
}

const BASE_STRAT = {
  trend_fast_ema: 6,
  trend_slow_ema: 16,
  trend_rsi_period: 14,
  grid_spacing_pct: '0.008',
  grid_levels: 3,
  dca_step_pct: '0.015',
  dca_take_profit_pct: '0.025',
  dca_cooldown_secs: 60,
  dca_max_steps: 4,
};

test('humanizeClientOrderId translates force_ CID prefix', () => {
  assert.equal(humanizeClientOrderId('force_solusdt_4101'), 'Force entry');
});

test('runBacktest evaluates trend_momentum with deterministic equity curve and metrics', () => {
  const bars = makeSyntheticTrendBars(180);
  const req = {
    symbol: 'ETHUSDT',
    market: 'futures' as const,
    strategy: 'trend_momentum' as const,
    lookback_bars: 180,
    stake_usdt: 100,
    fee_bps: 4,
    stoploss_pct: 2.0,
    trailing_stop: true,
    trailing_offset_pct: 0.8,
    minimal_roi_pct: 2.5,
    enable_protections: true,
  };

  const res1 = runBacktest(bars, req, BASE_STRAT, DEFAULT_PROTECTIONS_CONFIG, 60, 2, 3);
  const res2 = runBacktest(bars, req, BASE_STRAT, DEFAULT_PROTECTIONS_CONFIG, 60, 2, 3);

  assert.equal(res1.bars_evaluated, 180);
  assert.equal(res1.equity_curve.length, 180);
  assert.ok(res1.metrics.total_trades >= 2, 'should execute multiple trades');
  assert.equal(res1.metrics.net_profit_usdt, res2.metrics.net_profit_usdt);
  assert.equal(
    res1.metrics.wins + res1.metrics.losses,
    res1.trades.filter((t) => Number(t.pnl_usdt) !== 0).length,
  );
  const exitSum = Object.values(res1.metrics.exit_reasons).reduce((a, b) => a + b, 0);
  assert.equal(exitSum, res1.metrics.total_trades);
});

test('runBacktest supports grid and smart_dca strategies', () => {
  const bars = makeSyntheticTrendBars(150);
  const gridRes = runBacktest(
    bars,
    {
      symbol: 'BTCUSDT',
      market: 'spot',
      strategy: 'grid',
      lookback_bars: 150,
      stake_usdt: 100,
      fee_bps: 10,
      stoploss_pct: 3.0,
      trailing_stop: false,
      trailing_offset_pct: 0.5,
      minimal_roi_pct: 2.0,
      enable_protections: false,
    },
    BASE_STRAT,
    DEFAULT_PROTECTIONS_CONFIG,
    60,
    2,
    4,
  );
  assert.ok(gridRes.metrics.total_trades >= 1);

  const dcaRes = runBacktest(
    bars,
    {
      symbol: 'AVAXUSDT',
      market: 'spot',
      strategy: 'smart_dca',
      lookback_bars: 150,
      stake_usdt: 100,
      fee_bps: 10,
      stoploss_pct: 4.0,
      trailing_stop: false,
      trailing_offset_pct: 0.5,
      minimal_roi_pct: 2.5,
      enable_protections: true,
    },
    BASE_STRAT,
    DEFAULT_PROTECTIONS_CONFIG,
    60,
    2,
    2,
  );
  assert.ok(dcaRes.metrics.total_trades >= 1);
});

test('buildBacktestSeries extends candle history backward cleanly', () => {
  const anchor = makeSyntheticTrendBars(60);
  const extended = buildBacktestSeries(anchor, 200, 60, 0.003, 99);
  assert.equal(extended.length, 200);
  assert.equal(extended[extended.length - 1].time, anchor[anchor.length - 1].time);
  for (let i = 1; i < extended.length; i++) {
    assert.ok(extended[i].time > extended[i - 1].time, 'timestamps must strictly increase');
  }
});

test('runHyperopt ranks epochs ascending by loss and preserves EMA invariant', () => {
  const bars = makeSyntheticTrendBars(180);
  const res = runHyperopt(
    bars,
    {
      symbol: 'ETHUSDT',
      market: 'futures',
      strategy: 'trend_momentum',
      lookback_bars: 180,
      stake_usdt: 100,
      loss_function: 'SharpeHyperOptLoss',
      epochs: 16,
      enable_protections: true,
    },
    BASE_STRAT,
    DEFAULT_PROTECTIONS_CONFIG,
    60,
    2,
    3,
  );

  assert.equal(res.evaluated_epochs, 16);
  assert.ok(res.best_epoch !== null);
  assert.equal(res.epochs[0].rank, 1);
  for (let i = 1; i < res.epochs.length; i++) {
    assert.ok(res.epochs[i].loss >= res.epochs[i - 1].loss, 'epochs must be sorted by ascending loss');
  }
  for (const ep of res.epochs) {
    assert.ok(
      (ep.strategy_patch.trend_fast_ema ?? 1) < (ep.strategy_patch.trend_slow_ema ?? 2),
      'fast EMA must remain strictly less than slow EMA',
    );
  }
});

test('computeHyperoptLoss produces distinct scores across loss functions', () => {
  const sampleMetrics = {
    initial_balance_usdt: 1000,
    final_balance_usdt: 1085,
    net_profit_usdt: 85,
    total_return_pct: 8.5,
    total_trades: 9,
    wins: 6,
    losses: 3,
    win_rate_pct: 66.7,
    profit_factor: 2.1,
    sharpe_ratio: 1.9,
    sortino_ratio: 2.6,
    max_drawdown_pct: 3.5,
    avg_duration_bars: 8,
    protection_lockouts: 0,
    exit_reasons: { roi: 4, trailing_stop: 2, stop_loss: 2, signal: 1, end_of_range: 0 },
  };
  const sharpeLoss = computeHyperoptLoss('SharpeHyperOptLoss', sampleMetrics);
  const sortinoLoss = computeHyperoptLoss('SortinoHyperOptLoss', sampleMetrics);
  const profitLoss = computeHyperoptLoss('OnlyProfitHyperOptLoss', sampleMetrics);
  const ddLoss = computeHyperoptLoss('ProfitDrawDownHyperOptLoss', sampleMetrics);

  assert.ok(sortinoLoss < sharpeLoss);
  assert.equal(profitLoss, -85);
  assert.ok(ddLoss > profitLoss && ddLoss < 0);
});

test('ExecutionDeskEngine pair locks block forceEntry until unlocked and respect risk caps', () => {
  const now = 1_732_800_000_000;
  const engine = new ExecutionDeskEngine(now);

  // Lock SOLUSDT futures
  const lock = engine.lockPair(
    {
      symbol: 'SOLUSDT',
      market: 'futures',
      duration_mins: 30,
      reason: 'StoplossGuard test lock',
    },
    now,
  );
  assert.equal(engine.getProtections(now).locks.length, 1);

  // Blocked by lock
  const blocked = engine.forceEntry(
    { symbol: 'SOLUSDT', market: 'futures', side: 'long', stake_usdt: 75 },
    now + 1_000,
  );
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.code, 'PAIR_LOCKED');
  }

  // Unlock and verify risk cap enforcement (> $100 max_order_notional)
  const unlocked = engine.unlockPair(lock.id, now + 2_000);
  assert.equal(unlocked.removed, true);

  const overCap = engine.forceEntry(
    { symbol: 'SOLUSDT', market: 'futures', side: 'long', stake_usdt: 250 },
    now + 3_000,
  );
  assert.equal(overCap.ok, false);
  if (!overCap.ok) {
    assert.equal(overCap.code, 'RISK_CAP_EXCEEDED');
  }

  // Valid market force-entry opens position & records fill
  const okRes = engine.forceEntry(
    { symbol: 'SOLUSDT', market: 'futures', side: 'long', stake_usdt: 75 },
    now + 4_000,
  );
  assert.equal(okRes.ok, true);
  const sol = engine.getSnapshot(now + 4_000).universe.find((u) => u.symbol === 'SOLUSDT');
  assert.ok(sol?.position !== null);
  assert.equal(sol?.position?.side, 'long');
});

test('ExecutionDeskEngine scanner respects pair_blacklist', () => {
  const now = 1_732_800_000_000;
  const engine = new ExecutionDeskEngine(now);
  const cfg = engine.getConfig().config;
  cfg.scanner.pair_blacklist = ['LINKUSDT', 'SUIUSDT'];
  const upd = engine.updateConfig(cfg, now);
  assert.equal(upd.ok, true);

  const scan = engine.triggerScan(now + 1_000);
  assert.ok(!scan.added.some((s) => s.startsWith('LINKUSDT')));
  assert.ok(!scan.added.some((s) => s.startsWith('SUIUSDT')));
});
