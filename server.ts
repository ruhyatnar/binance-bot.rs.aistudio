import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { ExecutionDeskEngine } from './server/engine';
import type { MarketKind, SanitizedBotConfig } from './server/types';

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
