import test from 'node:test';
import assert from 'node:assert/strict';
import { ExecutionDeskEngine } from './engine';

test('snapshot exposes initial universe, horizon, risk, and tape without secrets', () => {
  const engine = new ExecutionDeskEngine(1_764_300_000_000);
  const snap = engine.getSnapshot(1_764_300_000_000);

  assert.equal(snap.session.testnet, true);
  assert.equal(snap.session.trading_enabled, true);
  assert.ok(snap.universe.length >= 4);
  assert.ok(Number(snap.horizon.net_equity_usdt) > 0);
  assert.ok(snap.tape.length > 0);
  assert.ok(
    Number(snap.risk.position_notional_used_usdt) <= Number(snap.risk.max_position_notional_usdt),
  );

  // Pushing multiple operational events must never collide with seeded tape IDs
  engine.setTradingState(false);
  engine.setTradingState(true);
  engine.triggerScan();
  engine.triggerScan();
  const ids = engine.getSnapshot().tape.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);

  const cfgJson = JSON.stringify(engine.getConfig());
  assert.ok(!cfgJson.includes('api_secret'));
  assert.ok(!cfgJson.includes('private_key_passphrase'));
});

test('candles endpoint returns strategy-specific overlays for grid, trend, and smart_dca', () => {
  const engine = new ExecutionDeskEngine(1_764_300_000_000);

  const btc = engine.getCandles('BTCUSDT', 'spot', 120);
  assert.ok(btc && btc.candles.length === 120);
  assert.ok(btc.overlays.grid && btc.overlays.grid.levels.length === 6);

  const eth = engine.getCandles('ETHUSDT', 'futures', 120);
  assert.ok(eth && eth.overlays.trend_momentum);
  assert.ok(eth.overlays.trend_momentum!.fast_ema.length > 50);
  assert.ok(eth.overlays.trend_momentum!.rsi !== null);

  const avax = engine.getCandles('AVAXUSDT', 'spot', 120);
  assert.ok(avax && avax.overlays.smart_dca);
  assert.equal(avax.overlays.smart_dca!.step, 2);
});

test('pause/resume trading state updates snapshot and appends tape event', () => {
  const engine = new ExecutionDeskEngine(1_764_300_000_000);
  const paused = engine.setTradingState(false);
  assert.equal(paused.trading_enabled, false);
  assert.equal(engine.getSnapshot().session.trading_enabled, false);
  assert.ok(engine.getSnapshot().tape[0].summary.includes('Entries paused'));

  engine.setTradingState(true);
  assert.equal(engine.getSnapshot().session.trading_enabled, true);
});

test('closePositions enforces confirm:true and updates position and fill history', () => {
  const engine = new ExecutionDeskEngine(1_764_300_000_000);
  const rejected = engine.closePositions({
    scope: 'pair',
    symbol: 'ETHUSDT',
    market: 'futures',
    confirm: false,
  });
  assert.equal(rejected.ok, false);

  const beforeFills = engine.getHistory().fills.length;
  const closed = engine.closePositions({
    scope: 'pair',
    symbol: 'ETHUSDT',
    market: 'futures',
    confirm: true,
  });
  assert.equal(closed.ok, true);
  if (closed.ok) assert.equal(closed.closed_count, 1);

  const eth = engine.getSnapshot().universe.find((u) => u.symbol === 'ETHUSDT');
  assert.equal(eth?.position, null);
  assert.equal(engine.getHistory().fills.length, beforeFills + 1);
});

test('cancelOrders removes single order or all pair orders', () => {
  const engine = new ExecutionDeskEngine(1_764_300_000_000);
  const btcBefore = engine.getSnapshot().universe.find((u) => u.symbol === 'BTCUSDT')!;
  assert.equal(btcBefore.open_orders.length, 3);

  const res = engine.cancelOrders({
    scope: 'order',
    symbol: 'BTCUSDT',
    market: 'spot',
    order_id: btcBefore.open_orders[0].order_id,
  });
  assert.equal(res.canceled_count, 1);
  assert.equal(
    engine.getSnapshot().universe.find((u) => u.symbol === 'BTCUSDT')!.open_orders.length,
    2,
  );
});

test('triggerScan rotates dynamic scanner pair and logs event', () => {
  const engine = new ExecutionDeskEngine(1_764_300_000_000);
  const scanRes = engine.triggerScan();
  assert.ok(scanRes.added.length === 1);
  assert.ok(engine.getSnapshot().tape[0].summary.includes('Scanner'));
});
