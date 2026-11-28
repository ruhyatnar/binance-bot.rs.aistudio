import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { ExecutionDeskEngine } from './server/engine';
import type {
  BacktestRequest,
  ForceEntryRequest,
  HyperoptRequest,
  MarketKind,
  SanitizedBotConfig,
} from './server/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const HOST = '0.0.0.0';

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const engine = new ExecutionDeskEngine();

  // Read-only API endpoints matching the Axum contract
  app.get('/api/health', (_req, res) => {
    res.json(engine.getHealth());
  });

  app.get('/api/snapshot', (_req, res) => {
    res.json(engine.getSnapshot());
  });

  app.get('/api/candles', (req, res) => {
    const symbol = String(req.query.symbol ?? '').trim();
    const marketRaw = String(req.query.market ?? '').trim().toLowerCase();
    const limit = Number(req.query.limit ?? 200);

    if (!symbol || (marketRaw !== 'spot' && marketRaw !== 'futures')) {
      return res.status(400).json({
        error: {
          code: 'INVALID_QUERY',
          message: 'Query parameters symbol and market (spot|futures) are required',
        },
      });
    }

    const payload = engine.getCandles(symbol, marketRaw as MarketKind, Number.isFinite(limit) ? limit : 200);
    if (!payload) {
      return res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: `No candle history found for ${symbol.toUpperCase()} (${marketRaw})`,
        },
      });
    }
    res.json(payload);
  });

  app.get('/api/history', (req, res) => {
    const symbol = req.query.symbol ? String(req.query.symbol) : undefined;
    const marketRaw = req.query.market ? String(req.query.market).toLowerCase() : undefined;
    const market = marketRaw === 'spot' || marketRaw === 'futures' ? (marketRaw as MarketKind) : undefined;
    const strategy = req.query.strategy ? String(req.query.strategy) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    res.json(engine.getHistory({ symbol, market, strategy, limit }));
  });

  app.get('/api/config', (_req, res) => {
    res.json(engine.getConfig());
  });

  // Control & Configuration endpoints
  app.put('/api/config', (req, res) => {
    const body = req.body as SanitizedBotConfig | undefined;
    if (!body || typeof body !== 'object') {
      return res.status(400).json({
        error: {
          code: 'INVALID_BODY',
          message: 'Request body must be a configuration JSON object',
        },
      });
    }
    const result = engine.updateConfig(body);
    if (!result.ok) {
      return res.status(422).json({
        error: {
          code: 'INVALID_CONFIG',
          message: result.errors[0]?.message ?? 'Configuration validation failed',
          details: { errors: result.errors },
        },
      });
    }
    res.json(result.response);
  });

  app.post('/api/control/trading-state', (req, res) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({
        error: {
          code: 'INVALID_BODY',
          message: 'Field enabled (boolean) is required',
          details: { field: 'enabled' },
        },
      });
    }
    res.json(engine.setTradingState(enabled));
  });

  app.post('/api/control/cancel-orders', (req, res) => {
    const scope = req.body?.scope;
    if (scope !== 'all' && scope !== 'pair' && scope !== 'order') {
      return res.status(400).json({
        error: {
          code: 'INVALID_SCOPE',
          message: "scope must be 'all', 'pair', or 'order'",
          details: { field: 'scope' },
        },
      });
    }
    const result = engine.cancelOrders({
      scope,
      symbol: req.body?.symbol,
      market: req.body?.market,
      order_id: req.body?.order_id,
    });
    res.status(202).json({ accepted: true, ...result });
  });

  app.post('/api/control/close-position', (req, res) => {
    const scope = req.body?.scope;
    const confirm = req.body?.confirm === true;
    if (!confirm) {
      return res.status(400).json({
        error: {
          code: 'CONFIRMATION_REQUIRED',
          message: 'close-position requires explicit confirm: true',
          details: { field: 'confirm' },
        },
      });
    }
    if (scope !== 'all' && scope !== 'pair') {
      return res.status(400).json({
        error: {
          code: 'INVALID_SCOPE',
          message: "scope must be 'all' or 'pair'",
          details: { field: 'scope' },
        },
      });
    }
    const result = engine.closePositions({
      scope,
      symbol: req.body?.symbol,
      market: req.body?.market,
      confirm: true,
    });
    if (!result.ok) {
      return res.status(400).json({
        error: { code: 'CLOSE_REJECTED', message: result.message },
      });
    }
    res.status(202).json({ accepted: true, closed_count: result.closed_count });
  });

  app.post('/api/control/scan', (_req, res) => {
    const result = engine.triggerScan();
    res.status(202).json({ accepted: true, ...result });
  });

  // Freqtrade-inspired Force-Entry, Protections/Locks, Backtest & Hyperopt endpoints
  app.post('/api/control/force-entry', (req, res) => {
    const body = req.body as Partial<ForceEntryRequest> | undefined;
    const symbol = String(body?.symbol ?? '').trim();
    const market = body?.market;
    const side = body?.side;
    const stake = Number(body?.stake_usdt);

    if (
      !symbol ||
      (market !== 'spot' && market !== 'futures') ||
      (side !== 'long' && side !== 'short') ||
      !Number.isFinite(stake) ||
      stake <= 0
    ) {
      return res.status(400).json({
        error: {
          code: 'INVALID_BODY',
          message: 'symbol, market (spot|futures), side (long|short), and positive stake_usdt are required',
        },
      });
    }

    const result = engine.forceEntry({
      symbol,
      market,
      side,
      stake_usdt: stake,
      order_type: body?.order_type === 'limit' ? 'limit' : 'market',
      limit_price: body?.limit_price !== undefined ? Number(body.limit_price) : undefined,
    });
    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'PAIR_LOCKED' || result.code === 'RISK_CAP_EXCEEDED'
            ? 409
            : 400;
      return res.status(status).json({
        error: { code: result.code, message: result.message },
      });
    }
    res.status(201).json({ accepted: true, ...result });
  });

  app.get('/api/protections', (_req, res) => {
    res.json(engine.getProtections());
  });

  app.post('/api/protections/lock', (req, res) => {
    const symbol = String(req.body?.symbol ?? '').trim();
    const marketRaw = String(req.body?.market ?? '*').trim().toLowerCase();
    const sideRaw = String(req.body?.side ?? '*').trim().toLowerCase();
    const durationMins = Number(req.body?.duration_mins ?? 30);
    const reason = req.body?.reason ? String(req.body.reason) : undefined;

    if (
      !symbol ||
      (marketRaw !== 'spot' && marketRaw !== 'futures' && marketRaw !== '*') ||
      (sideRaw !== 'long' && sideRaw !== 'short' && sideRaw !== '*') ||
      !Number.isFinite(durationMins) ||
      durationMins < 1
    ) {
      return res.status(400).json({
        error: {
          code: 'INVALID_LOCK',
          message: 'Valid symbol, market, side, and duration_mins (>= 1) are required',
        },
      });
    }

    const lock = engine.lockPair({
      symbol,
      market: marketRaw as MarketKind | '*',
      side: sideRaw as 'long' | 'short' | '*',
      duration_mins: durationMins,
      reason,
    });
    res.status(201).json({ lock, protections: engine.getProtections() });
  });

  app.delete('/api/protections/lock/:id', (req, res) => {
    const id = String(req.params.id ?? '').trim();
    const result = engine.unlockPair(id);
    if (!result.removed) {
      return res.status(404).json({
        error: { code: 'NOT_FOUND', message: `Pair lock '${id}' not found` },
      });
    }
    res.json({ removed: true, protections: engine.getProtections() });
  });

  app.post('/api/backtest', (req, res) => {
    const body = req.body as Partial<BacktestRequest> | undefined;
    const symbol = String(body?.symbol ?? '').trim();
    const market = body?.market;
    const strategy = body?.strategy;
    if (
      !symbol ||
      (market !== 'spot' && market !== 'futures') ||
      (strategy !== 'trend_momentum' && strategy !== 'grid' && strategy !== 'smart_dca')
    ) {
      return res.status(400).json({
        error: {
          code: 'INVALID_BACKTEST_REQUEST',
          message: 'Valid symbol, market, and strategy are required',
        },
      });
    }

    const result = engine.runBacktestForPair({
      symbol,
      market,
      strategy,
      lookback_bars: Math.max(40, Math.min(500, Number(body?.lookback_bars ?? 200))),
      stake_usdt: Math.max(10, Number(body?.stake_usdt ?? 100)),
      fee_bps: Math.max(0, Math.min(100, Number(body?.fee_bps ?? (market === 'futures' ? 4 : 10)))),
      stoploss_pct: Math.max(0.2, Math.min(50, Number(body?.stoploss_pct ?? 2.5))),
      trailing_stop: Boolean(body?.trailing_stop),
      trailing_offset_pct: Math.max(0.1, Math.min(20, Number(body?.trailing_offset_pct ?? 0.6))),
      minimal_roi_pct: Math.max(0.2, Math.min(100, Number(body?.minimal_roi_pct ?? 2.0))),
      enable_protections: body?.enable_protections !== false,
      params_override: body?.params_override,
    });
    if (!result) {
      return res.status(404).json({
        error: { code: 'NOT_FOUND', message: `No candle data found for ${symbol} (${market})` },
      });
    }
    res.json(result);
  });

  app.post('/api/hyperopt', (req, res) => {
    const body = req.body as Partial<HyperoptRequest> | undefined;
    const symbol = String(body?.symbol ?? '').trim();
    const market = body?.market;
    const strategy = body?.strategy;
    const lossFn = body?.loss_function ?? 'SharpeHyperOptLoss';
    const validLosses = [
      'SharpeHyperOptLoss',
      'SortinoHyperOptLoss',
      'ProfitDrawDownHyperOptLoss',
      'OnlyProfitHyperOptLoss',
    ];

    if (
      !symbol ||
      (market !== 'spot' && market !== 'futures') ||
      (strategy !== 'trend_momentum' && strategy !== 'grid' && strategy !== 'smart_dca') ||
      !validLosses.includes(lossFn)
    ) {
      return res.status(400).json({
        error: {
          code: 'INVALID_HYPEROPT_REQUEST',
          message: 'Valid symbol, market, strategy, and loss_function are required',
        },
      });
    }

    const result = engine.runHyperoptForPair({
      symbol,
      market,
      strategy,
      lookback_bars: Math.max(60, Math.min(500, Number(body?.lookback_bars ?? 240))),
      stake_usdt: Math.max(10, Number(body?.stake_usdt ?? 100)),
      loss_function: lossFn,
      epochs: Math.max(6, Math.min(50, Number(body?.epochs ?? 24))),
      enable_protections: body?.enable_protections !== false,
    });
    if (!result) {
      return res.status(404).json({
        error: { code: 'NOT_FOUND', message: `No candle data found for ${symbol} (${market})` },
      });
    }
    res.json(result);
  });

  // Serve Svelte 5 frontend via Vite middleware in dev, or web/dist in production
  const distDir = path.resolve(__dirname, 'web/dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(__dirname, 'web/vite.config.ts'),
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/api/ws' });

  wss.on('connection', (socket) => {
    const unsub = engine.subscribe((evt) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(evt));
      }
    });
    socket.on('close', () => unsub());
    socket.on('error', () => unsub());
  });

  const tickTimer = setInterval(() => {
    engine.stepMarketTick();
  }, 1500);

  server.listen(PORT, HOST, () => {
    console.log(`Execution desk server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = () => {
    clearInterval(tickTimer);
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start execution desk server:', err);
  process.exit(1);
});
