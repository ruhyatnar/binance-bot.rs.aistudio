import {
  cancelOrders,
  closePosition,
  fetchCandles,
  fetchSnapshot,
  forceEntry,
  lockPair,
  setTradingState,
  triggerScan,
  unlockPair,
} from './api';
import type {
  CandlesResponse,
  ForceEntryRequest,
  MarketKind,
  RoutePath,
  SnapshotResponse,
  WsEvent,
} from './types';

function resolveRoute(pathname: string): RoutePath {
  if (pathname === '/lab') return '/lab';
  if (pathname === '/history') return '/history';
  if (pathname === '/config') return '/config';
  return '/';
}

export function pairKey(symbol: string, market: MarketKind): string {
  return `${symbol.toUpperCase()}:${market}`;
}

class DeskStore {
  route = $state<RoutePath>(
    typeof window !== 'undefined' ? resolveRoute(window.location.pathname) : '/',
  );
  snapshot = $state<SnapshotResponse | null>(null);
  loading = $state<boolean>(true);
  error = $state<string | null>(null);
  wsConnected = $state<boolean>(false);
  expandedPairKey = $state<string | null>(null);
  candlesByKey = $state<Record<string, CandlesResponse>>({});
  candlesLoading = $state<Record<string, boolean>>({});
  flashByKey = $state<Record<string, 'up' | 'down' | null>>({});
  busyAction = $state<string | null>(null);
  actionFeedback = $state<{ tone: 'info' | 'error'; text: string } | null>(null);

  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private flashTimers = new Map<string, number>();

  init() {
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', this.handlePopState);
    }
    void this.refreshSnapshot();
    this.connectWs();
  }

  destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('popstate', this.handlePopState);
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  private handlePopState = () => {
    this.route = resolveRoute(window.location.pathname);
  };

  navigate(target: RoutePath) {
    if (this.route === target) return;
    this.route = target;
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== target) {
        window.history.pushState({}, '', target);
      }
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    }
  }

  async refreshSnapshot() {
    try {
      const data = await fetchSnapshot();
      this.snapshot = data;
      this.error = null;
      this.loading = false;
    } catch (err) {
      this.error = err instanceof Error ? err.message : 'Unable to load execution snapshot';
      this.loading = false;
    }
  }

  async togglePairDrawer(symbol: string, market: MarketKind) {
    const key = pairKey(symbol, market);
    if (this.expandedPairKey === key) {
      this.expandedPairKey = null;
      return;
    }
    this.expandedPairKey = key;
    await this.loadPairCandles(symbol, market);
  }

  async loadPairCandles(symbol: string, market: MarketKind) {
    const key = pairKey(symbol, market);
    this.candlesLoading = { ...this.candlesLoading, [key]: true };
    try {
      const data = await fetchCandles(symbol, market, 200);
      this.candlesByKey = { ...this.candlesByKey, [key]: data };
    } catch (err) {
      this.setFeedback(
        'error',
        err instanceof Error ? err.message : `Failed to load candles for ${symbol}`,
      );
    } finally {
      this.candlesLoading = { ...this.candlesLoading, [key]: false };
    }
  }

  setFeedback(tone: 'info' | 'error', text: string) {
    this.actionFeedback = { tone, text };
  }

  clearFeedback() {
    this.actionFeedback = null;
  }

  async toggleTradingState() {
    if (!this.snapshot) return;
    const next = !this.snapshot.session.trading_enabled;
    this.busyAction = 'trading_state';
    try {
      const res = await setTradingState(next);
      if (this.snapshot) {
        this.snapshot.session.trading_enabled = res.trading_enabled;
      }
      await this.refreshSnapshot();
      this.setFeedback(
        'info',
        res.trading_enabled ? 'Entries resumed for active strategies.' : 'Entries paused. Existing exits remain active.',
      );
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to update trading state');
    } finally {
      this.busyAction = null;
    }
  }

  async cancelOrderById(symbol: string, market: MarketKind, orderId: string) {
    this.busyAction = `cancel_${orderId}`;
    try {
      await cancelOrders({ scope: 'order', symbol, market, order_id: orderId });
      await this.refreshSnapshot();
      this.setFeedback('info', `Canceled order ${orderId} on ${symbol}.`);
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to cancel order');
    } finally {
      this.busyAction = null;
    }
  }

  async cancelPairOrders(symbol: string, market: MarketKind) {
    this.busyAction = `cancel_pair_${pairKey(symbol, market)}`;
    try {
      const res = await cancelOrders({ scope: 'pair', symbol, market });
      await this.refreshSnapshot();
      this.setFeedback(
        'info',
        `Canceled ${res.canceled_count ?? 0} resting order(s) on ${symbol}.`,
      );
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to cancel pair orders');
    } finally {
      this.busyAction = null;
    }
  }

  async closePairPosition(symbol: string, market: MarketKind) {
    this.busyAction = `close_pair_${pairKey(symbol, market)}`;
    try {
      await closePosition({ scope: 'pair', symbol, market, confirm: true });
      await this.refreshSnapshot();
      this.setFeedback('info', `Closed ${symbol} ${market === 'spot' ? 'Spot' : 'Futures'} position at market.`);
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to close position');
    } finally {
      this.busyAction = null;
    }
  }

  async flattenAllPositions() {
    this.busyAction = 'flatten_all';
    try {
      const res = await closePosition({ scope: 'all', confirm: true });
      await this.refreshSnapshot();
      this.setFeedback(
        'info',
        `Flatten all completed (${res.closed_count ?? 0} position(s) closed at market).`,
      );
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to flatten positions');
    } finally {
      this.busyAction = null;
    }
  }

  async runManualScan() {
    this.busyAction = 'scan';
    try {
      const res = await triggerScan();
      await this.refreshSnapshot();
      const added = res.added?.length ? `Added ${res.added.join(', ')}.` : 'Universe verified.';
      this.setFeedback('info', `Scanner cycle completed. ${added}`);
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to trigger scan');
    } finally {
      this.busyAction = null;
    }
  }

  async submitForceEntry(payload: ForceEntryRequest): Promise<boolean> {
    const key = pairKey(payload.symbol, payload.market);
    this.busyAction = `force_entry_${key}`;
    try {
      const res = await forceEntry(payload);
      await this.refreshSnapshot();
      const mode = res.order_type === 'limit' ? 'limit order placed' : 'market fill';
      this.setFeedback(
        'info',
        `Force-entry ${res.side.toUpperCase()} ${res.qty} ${res.symbol} @ ${res.price} (${mode}).`,
      );
      return true;
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Force-entry rejected');
      return false;
    } finally {
      this.busyAction = null;
    }
  }

  async createPairLock(
    symbol: string,
    market: MarketKind | '*',
    durationMins = 30,
    reason = 'Manual operator lock',
  ) {
    this.busyAction = `lock_${symbol}_${market}`;
    try {
      const res = await lockPair({ symbol, market, duration_mins: durationMins, reason });
      if (this.snapshot) {
        this.snapshot.protections = res.protections;
      }
      await this.refreshSnapshot();
      this.setFeedback(
        'info',
        `Locked ${symbol === '*' ? 'all pairs' : `${symbol} ${market === 'spot' ? 'Spot' : 'Futures'}`} for ${durationMins}m.`,
      );
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to lock pair');
    } finally {
      this.busyAction = null;
    }
  }

  async removePairLock(lockId: string) {
    this.busyAction = `unlock_${lockId}`;
    try {
      const res = await unlockPair(lockId);
      if (this.snapshot) {
        this.snapshot.protections = res.protections;
      }
      await this.refreshSnapshot();
      this.setFeedback('info', 'Pair lock removed. Entries re-enabled for pair.');
    } catch (err) {
      this.setFeedback('error', err instanceof Error ? err.message : 'Failed to unlock pair');
    } finally {
      this.busyAction = null;
    }
  }

  private triggerFlash(key: string, direction: 'up' | 'down') {
    const existing = this.flashTimers.get(key);
    if (existing !== undefined) window.clearTimeout(existing);
    this.flashByKey = { ...this.flashByKey, [key]: direction };
    const timer = window.setTimeout(() => {
      this.flashByKey = { ...this.flashByKey, [key]: null };
      this.flashTimers.delete(key);
    }, 240);
    this.flashTimers.set(key, timer);
  }

  private connectWs() {
    if (typeof window === 'undefined') return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/api/ws`;
    try {
      const ws = new WebSocket(wsUrl);
      this.socket = ws;

      ws.onopen = () => {
        this.wsConnected = true;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as WsEvent;
          this.handleWsEvent(msg);
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        this.wsConnected = false;
        this.socket = null;
        if (this.reconnectTimer === null) {
          this.reconnectTimer = window.setTimeout(() => {
            this.reconnectTimer = null;
            this.connectWs();
          }, 2500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch {
      this.wsConnected = false;
    }
  }

  private handleWsEvent(evt: WsEvent) {
    if (!this.snapshot) return;

    switch (evt.type) {
      case 'tick_batch': {
        for (const tick of evt.ticks) {
          const item = this.snapshot.universe.find(
            (u) => u.symbol === tick.symbol && u.market === tick.market,
          );
          if (!item) continue;
          const prevPrice = Number(item.last_price);
          const nextPrice = Number(tick.last_price);
          if (Number.isFinite(prevPrice) && Number.isFinite(nextPrice) && nextPrice !== prevPrice) {
            this.triggerFlash(pairKey(tick.symbol, tick.market), nextPrice > prevPrice ? 'up' : 'down');
          }
          item.last_price = tick.last_price;
          if (item.position) {
            item.position.unrealized_pnl = tick.unrealized_pnl;
          }
        }
        if (evt.horizon) this.snapshot.horizon = evt.horizon;
        if (evt.risk) this.snapshot.risk = evt.risk;
        break;
      }
      case 'candle_update': {
        const key = pairKey(evt.symbol, evt.market);
        const existing = this.candlesByKey[key];
        if (existing) {
          const nextCandles = [...existing.candles];
          const last = nextCandles[nextCandles.length - 1];
          if (last && last.time === evt.candle.time) {
            nextCandles[nextCandles.length - 1] = evt.candle;
          } else {
            nextCandles.push(evt.candle);
            if (nextCandles.length > 200) nextCandles.shift();
          }
          const overlays = { ...existing.overlays };
          if (overlays.trend_momentum && evt.fast_ema !== null && evt.slow_ema !== null) {
            const fast = [...overlays.trend_momentum.fast_ema];
            const slow = [...overlays.trend_momentum.slow_ema];
            const upsert = (arr: typeof fast, val: number) => {
              if (arr.length && arr[arr.length - 1].time === evt.candle.time) {
                arr[arr.length - 1] = { time: evt.candle.time, value: val };
              } else {
                arr.push({ time: evt.candle.time, value: val });
              }
            };
            upsert(fast, evt.fast_ema);
            upsert(slow, evt.slow_ema);
            overlays.trend_momentum = { fast_ema: fast, slow_ema: slow, rsi: evt.rsi };
          }
          this.candlesByKey = {
            ...this.candlesByKey,
            [key]: { ...existing, candles: nextCandles, overlays },
          };
        }
        break;
      }
      case 'trading_state_changed': {
        this.snapshot.session.trading_enabled = evt.enabled;
        break;
      }
      case 'connection_status': {
        this.snapshot.session.connections = {
          spot_ws: evt.spot_ws,
          futures_ws: evt.futures_ws,
          futures_one_way_mode: evt.futures_one_way_mode,
        };
        break;
      }
      case 'resync_required':
      case 'universe_reload':
      case 'fill':
      case 'order_update':
      case 'position_update':
      case 'risk_block': {
        void this.refreshSnapshot();
        break;
      }
    }
  }
}

export const deskStore = new DeskStore();
