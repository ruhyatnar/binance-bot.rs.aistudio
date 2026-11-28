import type {
  BacktestRequest,
  BacktestResponse,
  CandleBarDto,
  CandleOverlaysDto,
  CandlesResponse,
  ConfigResponse,
  ConnectionStatus,
  FillRecordDto,
  ForceEntryRequest,
  HistoryResponse,
  HorizonDto,
  HyperoptRequest,
  HyperoptResponse,
  LinePointDto,
  MarketKind,
  OpenOrderDto,
  PairLockDto,
  PairSource,
  PositionDto,
  ProtectionsConfig,
  ProtectionsSnapshotDto,
  RiskSnapshotDto,
  SanitizedBotConfig,
  SnapshotResponse,
  StrategyName,
  TapeEventDto,
  TearSheetDto,
  UniverseItemDto,
  WsEvent,
} from './types';
import {
  DEFAULT_PROTECTIONS_CONFIG,
  buildBacktestSeries,
  runBacktest,
  runHyperopt,
} from './freqtrade';
import {
  MAX_CANDLE_HISTORY,
  formatStrategyLabel,
  humanizeClientOrderId,
  makePairKey,
  normalizeSymbol,
  validateBotConfig,
  type ConfigValidationError,
} from './validation';

interface InternalCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface InternalPairState {
  symbol: string;
  market: MarketKind;
  source: PairSource;
  strategies: StrategyName[];
  lastPrice: number;
  openPrice24h: number;
  volatility: number;
  precision: number;
  qtyPrecision: number;
  position: {
    side: 'long' | 'short';
    qty: number;
    entryPrice: number;
  } | null;
  dcaStep: number;
  dcaCooldownEndsAt: number;
  openOrders: OpenOrderDto[];
  candles: InternalCandle[];
}

export function computeEmaSeries(candles: InternalCandle[], period: number): LinePointDto[] {
  if (period < 1 || candles.length < period) return [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i].close;
  }
  let ema = sum / period;
  const out: LinePointDto[] = [{ time: candles[period - 1].time, value: Number(ema.toFixed(4)) }];
  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: Number(ema.toFixed(4)) });
  }
  return out;
}

export function computeLatestRsi(candles: InternalCandle[], period: number): number | null {
  if (period < 2 || candles.length <= period) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff > 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function seededRand(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function generateInitialCandles(
  basePrice: number,
  volatility: number,
  intervalSecs: number,
  count: number,
  seed: number,
  nowSec: number,
): InternalCandle[] {
  const rand = seededRand(seed);
  const alignedNow = nowSec - (nowSec % intervalSecs);
  const start = alignedNow - (count - 1) * intervalSecs;
  const candles: InternalCandle[] = [];
  let price = basePrice * (0.985 + rand() * 0.02);

  for (let i = 0; i < count; i++) {
    const time = start + i * intervalSecs;
    const drift = (basePrice - price) * 0.04;
    const shock = (rand() - 0.49) * basePrice * volatility;
    const open = price;
    const close = Math.max(basePrice * 0.5, open + drift + shock);
    const wickHigh = Math.abs((rand() - 0.2) * basePrice * volatility * 0.7);
    const wickLow = Math.abs((rand() - 0.2) * basePrice * volatility * 0.7);
    const high = Math.max(open, close) + wickHigh;
    const low = Math.max(basePrice * 0.4, Math.min(open, close) - wickLow);
    const volume = Number((12 + rand() * 85).toFixed(3));
    candles.push({ time, open, high, low, close, volume });
    price = close;
  }
  return candles;
}

const DYNAMIC_CANDIDATES: Array<{
  symbol: string;
  market: MarketKind;
  basePrice: number;
  volatility: number;
  precision: number;
  qtyPrecision: number;
}> = [
  { symbol: 'SOLUSDT', market: 'futures', basePrice: 214.8, volatility: 0.0028, precision: 2, qtyPrecision: 2 },
  { symbol: 'LINKUSDT', market: 'futures', basePrice: 18.42, volatility: 0.0026, precision: 3, qtyPrecision: 2 },
  { symbol: 'SUIUSDT', market: 'futures', basePrice: 3.485, volatility: 0.0034, precision: 4, qtyPrecision: 1 },
  { symbol: 'BNBUSDT', market: 'spot', basePrice: 648.5, volatility: 0.0018, precision: 2, qtyPrecision: 3 },
];

export class ExecutionDeskEngine {
  private startedAt: number;
  private tradingEnabled = true;
  private testnet = true;
  private dryRun = true;
  private baseEquityUsdt = 12338.22;
  private realizedPnlUsdt = 142.18;
  private dailyPeakUsdt = 12636.9;
  private nextScanAt: number | null;
  private scannerCursor = 0;
  private eventSeq = 200;
  private orderSeq = 4100;
  private fillSeq = 900;
  private lockSeq = 10;
  private tickCounter = 0;
  private config: SanitizedBotConfig;
  private connections: ConnectionStatus;
  private pairs = new Map<string, InternalPairState>();
  private pairLocks: PairLockDto[] = [];
  private tape: TapeEventDto[] = [];
  private fills: FillRecordDto[] = [];
  private listeners = new Set<(evt: WsEvent) => void>();

  constructor(nowMs = Date.now()) {
    this.startedAt = nowMs - 1000 * 60 * 31; // 31m session uptime
    this.config = {
      candle_interval_secs: 60,
      static_pairs: [
        { symbol: 'BTCUSDT', market: 'spot', strategies: ['grid'] },
        { symbol: 'ETHUSDT', market: 'futures', strategies: ['trend_momentum'] },
        { symbol: 'AVAXUSDT', market: 'spot', strategies: ['smart_dca'] },
      ],
      scanner: {
        enabled: true,
        interval_secs: 300,
        min_quote_volume_usdt: '5000000',
        min_abs_price_change_pct: '2.5',
        max_dynamic_pairs: 5,
        markets: ['spot', 'futures'],
        dynamic_strategies: ['trend_momentum'],
        pair_blacklist: ['LUNAUSDT', 'FTTUSDT'],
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
      protections: structuredClone(DEFAULT_PROTECTIONS_CONFIG),
    };
    this.nextScanAt = nowMs + 134_000;
    this.connections = {
      spot_ws: 'ok',
      futures_ws: 'ok',
      futures_one_way_mode: 'verified',
    };

    const nowSec = Math.floor(nowMs / 1000);
    this.seedInitialUniverse(nowSec, nowMs);
    this.seedInitialHistoryAndTape(nowMs);
  }

  private seedInitialUniverse(nowSec: number, nowMs: number): void {
    const btcCandles = generateInitialCandles(94580, 0.0014, 60, 120, 101, nowSec);
    const btcLast = btcCandles[btcCandles.length - 1].close;
    this.pairs.set(makePairKey('BTCUSDT', 'spot'), {
      symbol: 'BTCUSDT',
      market: 'spot',
      source: 'static',
      strategies: ['grid'],
      lastPrice: btcLast,
      openPrice24h: 93210,
      volatility: 0.0009,
      precision: 2,
      qtyPrecision: 4,
      position: { side: 'long', qty: 0.0028, entryPrice: btcLast - 4420 },
      dcaStep: 0,
      dcaCooldownEndsAt: 0,
      candles: btcCandles,
      openOrders: [
        {
          order_id: '8910421',
          client_order_id: 'grid_b_001_94120',
          cid_label: humanizeClientOrderId('grid_b_001_94120'),
          side: 'buy',
          price: (btcLast * 0.995).toFixed(2),
          qty: '0.0008',
          status: 'open',
          reduce_only: false,
          created_at: new Date(nowMs - 420_000).toISOString(),
        },
        {
          order_id: '8910422',
          client_order_id: 'grid_b_002_93650',
          cid_label: humanizeClientOrderId('grid_b_002_93650'),
          side: 'buy',
          price: (btcLast * 0.99).toFixed(2),
          qty: '0.0008',
          status: 'open',
          reduce_only: false,
          created_at: new Date(nowMs - 420_000).toISOString(),
        },
        {
          order_id: '8910423',
          client_order_id: 'grid_s_001_95060',
          cid_label: humanizeClientOrderId('grid_s_001_95060'),
          side: 'sell',
          price: (btcLast * 1.005).toFixed(2),
          qty: '0.0014',
          status: 'open',
          reduce_only: false,
          created_at: new Date(nowMs - 390_000).toISOString(),
        },
      ],
    });

    const ethCandles = generateInitialCandles(3324, 0.0019, 60, 120, 202, nowSec);
    const ethLast = ethCandles[ethCandles.length - 1].close;
    this.pairs.set(makePairKey('ETHUSDT', 'futures'), {
      symbol: 'ETHUSDT',
      market: 'futures',
      source: 'static',
      strategies: ['trend_momentum'],
      lastPrice: ethLast,
      openPrice24h: 3418,
      volatility: 0.0012,
      precision: 2,
      qtyPrecision: 3,
      position: { side: 'short', qty: 0.12, entryPrice: ethLast + 46.5 },
      dcaStep: 0,
      dcaCooldownEndsAt: 0,
      candles: ethCandles,
      openOrders: [
        {
          order_id: '7441092',
          client_order_id: 'trd_ro_eth_019',
          cid_label: humanizeClientOrderId('trd_ro_eth_019'),
          side: 'buy',
          price: (ethLast * 0.988).toFixed(2),
          qty: '0.120',
          status: 'open',
          reduce_only: true,
          created_at: new Date(nowMs - 260_000).toISOString(),
        },
      ],
    });

    const avaxCandles = generateInitialCandles(41.85, 0.0025, 60, 120, 303, nowSec);
    const avaxLast = avaxCandles[avaxCandles.length - 1].close;
    this.pairs.set(makePairKey('AVAXUSDT', 'spot'), {
      symbol: 'AVAXUSDT',
      market: 'spot',
      source: 'static',
      strategies: ['smart_dca'],
      lastPrice: avaxLast,
      openPrice24h: 43.1,
      volatility: 0.0015,
      precision: 2,
      qtyPrecision: 2,
      position: { side: 'long', qty: 4.2, entryPrice: avaxLast + 0.42 },
      dcaStep: 2,
      dcaCooldownEndsAt: nowMs + 38_000,
      candles: avaxCandles,
      openOrders: [
        {
          order_id: '6621840',
          client_order_id: 'dca_ro_avax_tp2',
          cid_label: humanizeClientOrderId('dca_ro_avax_tp2'),
          side: 'sell',
          price: ((avaxLast + 0.42) * 1.03).toFixed(2),
          qty: '4.20',
          status: 'open',
          reduce_only: true,
          created_at: new Date(nowMs - 140_000).toISOString(),
        },
      ],
    });

    const solCandles = generateInitialCandles(214.8, 0.0024, 60, 120, 404, nowSec);
    const solLast = solCandles[solCandles.length - 1].close;
    this.pairs.set(makePairKey('SOLUSDT', 'futures'), {
      symbol: 'SOLUSDT',
      market: 'futures',
      source: 'scanner',
      strategies: ['trend_momentum'],
      lastPrice: solLast,
      openPrice24h: 205.2,
      volatility: 0.0018,
      precision: 2,
      qtyPrecision: 2,
      position: null,
      dcaStep: 0,
      dcaCooldownEndsAt: 0,
      candles: solCandles,
      openOrders: [],
    });
  }

  private seedInitialHistoryAndTape(nowMs: number): void {
    this.fills = [
      {
        id: 'fl_899',
        order_id: '8910398',
        client_order_id: 'grid_s_009_94810',
        cid_label: humanizeClientOrderId('grid_s_009_94810'),
        ts: new Date(nowMs - 110_000).toISOString(),
        symbol: 'BTCUSDT',
        market: 'spot',
        strategy: 'grid',
        side: 'sell',
        price: '94810.00',
        qty: '0.0010',
        notional_usdt: '94.81',
        fee_usdt: '0.09',
        realized_pnl_usdt: '+18.42',
      },
      {
        id: 'fl_898',
        order_id: '7440981',
        client_order_id: 'trd_ro_eth_014',
        cid_label: humanizeClientOrderId('trd_ro_eth_014'),
        ts: new Date(nowMs - 480_000).toISOString(),
        symbol: 'ETHUSDT',
        market: 'futures',
        strategy: 'trend_momentum',
        side: 'buy',
        price: '3318.40',
        qty: '0.090',
        notional_usdt: '298.66',
        fee_usdt: '0.12',
        realized_pnl_usdt: '+46.15',
      },
      {
        id: 'fl_897',
        order_id: '6621712',
        client_order_id: 'dca_avax_step2',
        cid_label: humanizeClientOrderId('dca_avax_step2'),
        ts: new Date(nowMs - 840_000).toISOString(),
        symbol: 'AVAXUSDT',
        market: 'spot',
        strategy: 'smart_dca',
        side: 'buy',
        price: '41.92',
        qty: '2.10',
        notional_usdt: '88.03',
        fee_usdt: '0.09',
        realized_pnl_usdt: '0.00',
      },
      {
        id: 'fl_896',
        order_id: '7440805',
        client_order_id: 'trd_ro_sol_008',
        cid_label: humanizeClientOrderId('trd_ro_sol_008'),
        ts: new Date(nowMs - 1_260_000).toISOString(),
        symbol: 'SOLUSDT',
        market: 'futures',
        strategy: 'trend_momentum',
        side: 'sell',
        price: '216.20',
        qty: '0.45',
        notional_usdt: '97.29',
        fee_usdt: '0.04',
        realized_pnl_usdt: '+54.90',
      },
      {
        id: 'fl_895',
        order_id: '8910110',
        client_order_id: 'grid_b_004_93890',
        cid_label: humanizeClientOrderId('grid_b_004_93890'),
        ts: new Date(nowMs - 1_620_000).toISOString(),
        symbol: 'BTCUSDT',
        market: 'spot',
        strategy: 'grid',
        side: 'buy',
        price: '93890.00',
        qty: '0.0010',
        notional_usdt: '93.89',
        fee_usdt: '0.09',
        realized_pnl_usdt: '-8.14',
      },
      {
        id: 'fl_894',
        order_id: '6621401',
        client_order_id: 'dca_ro_avax_tp1',
        cid_label: humanizeClientOrderId('dca_ro_avax_tp1'),
        ts: new Date(nowMs - 2_100_000).toISOString(),
        symbol: 'AVAXUSDT',
        market: 'spot',
        strategy: 'smart_dca',
        side: 'sell',
        price: '43.45',
        qty: '2.20',
        notional_usdt: '95.59',
        fee_usdt: '0.10',
        realized_pnl_usdt: '+30.85',
      },
    ];

    this.tape = [
      {
        id: 'ev_104',
        ts: new Date(nowMs - 45_000).toISOString(),
        category: 'fill',
        symbol: 'BTCUSDT',
        market: 'spot',
        summary: 'BTCUSDT Spot · Sell 0.0010 @ 94,810.00 (Grid)',
        detail: 'CID grid_s_009_94810 · Realized +$18.42',
      },
      {
        id: 'ev_103',
        ts: new Date(nowMs - 95_000).toISOString(),
        category: 'block',
        symbol: 'SOLUSDT',
        market: 'futures',
        summary: 'Blocked: position cap reached ($480 of $500 used)',
        detail: 'SOLUSDT Futures order ($98.50) refused by BotRiskManager',
      },
      {
        id: 'ev_102',
        ts: new Date(nowMs - 210_000).toISOString(),
        category: 'system',
        symbol: 'SOLUSDT',
        market: 'futures',
        summary: 'Scanner added SOLUSDT Futures (+4.68% · 24h vol $1.42B)',
        detail: 'Assigned strategy: Trend',
      },
      {
        id: 'ev_101',
        ts: new Date(nowMs - 340_000).toISOString(),
        category: 'system',
        summary: 'Futures One-Way Mode verified · User Data Stream synced',
        detail: 'Leverage set to 3x Isolated across active perpetual pairs',
      },
    ];
  }

  public subscribe(listener: (evt: WsEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(evt: WsEvent): void {
    for (const listener of this.listeners) {
      listener(evt);
    }
  }

  private pushTape(entry: Omit<TapeEventDto, 'id' | 'ts'>, nowMs = Date.now()): TapeEventDto {
    const ev: TapeEventDto = {
      id: `ev_${++this.eventSeq}`,
      ts: new Date(nowMs).toISOString(),
      ...entry,
    };
    this.tape.unshift(ev);
    if (this.tape.length > 120) this.tape.pop();
    return ev;
  }

  public getHealth(nowMs = Date.now()) {
    return {
      status: 'ok',
      testnet: this.testnet,
      trading_enabled: this.tradingEnabled,
      uptime_secs: Math.max(0, Math.floor((nowMs - this.startedAt) / 1000)),
    };
  }

  private computePairUnrealized(pair: InternalPairState): number {
    if (!pair.position) return 0;
    const diff =
      pair.position.side === 'long'
        ? pair.lastPrice - pair.position.entryPrice
        : pair.position.entryPrice - pair.lastPrice;
    return diff * pair.position.qty;
  }

  private computeHorizonAndRisk(): { horizon: HorizonDto; risk: RiskSnapshotDto } {
    let totalUnrealized = 0;
    let maxUsedPositionNotional = 0;
    let totalExposureNotional = 0;
    let openPositionsCount = 0;

    for (const pair of this.pairs.values()) {
      const unr = this.computePairUnrealized(pair);
      totalUnrealized += unr;

      const posNotional = pair.position ? pair.position.qty * pair.lastPrice : 0;
      const expandingOrderNotional = pair.openOrders
        .filter((o) => {
          if (o.reduce_only) return false;
          if (pair.position?.side === 'long' && o.side === 'sell') return false;
          if (pair.position?.side === 'short' && o.side === 'buy') return false;
          return true;
        })
        .reduce((acc, o) => acc + Number(o.price) * Number(o.qty), 0);
      const pairExposure = posNotional + expandingOrderNotional;
      if (pairExposure > maxUsedPositionNotional) {
        maxUsedPositionNotional = pairExposure;
      }
      totalExposureNotional += posNotional;
      if (pair.position || pair.openOrders.length > 0) {
        openPositionsCount += 1;
      }
    }

    const sessionPnl = this.realizedPnlUsdt + totalUnrealized;
    const netEquity = this.baseEquityUsdt + sessionPnl;
    if (netEquity > this.dailyPeakUsdt) {
      this.dailyPeakUsdt = netEquity;
    }
    const drawdownPct =
      this.dailyPeakUsdt > 0
        ? Math.max(0, ((this.dailyPeakUsdt - netEquity) / this.dailyPeakUsdt) * 100)
        : 0;
    const maxDrawdown = Number(this.config.risk.max_daily_drawdown_pct);
    const sessionPct = this.baseEquityUsdt > 0 ? (sessionPnl / this.baseEquityUsdt) * 100 : 0;

    return {
      horizon: {
        net_equity_usdt: netEquity.toFixed(2),
        session_pnl_usdt: `${sessionPnl >= 0 ? '+' : ''}${sessionPnl.toFixed(2)}`,
        session_pnl_pct: `${sessionPct >= 0 ? '+' : ''}${sessionPct.toFixed(2)}`,
        daily_drawdown_pct: drawdownPct.toFixed(2),
        max_daily_drawdown_pct: maxDrawdown.toFixed(1),
        drawdown_breached: maxDrawdown > 0 && drawdownPct >= maxDrawdown,
      },
      risk: {
        max_order_notional_usdt: Number(this.config.risk.max_order_notional_usdt).toFixed(0),
        position_notional_used_usdt: Math.max(maxUsedPositionNotional, totalExposureNotional / Math.max(1, openPositionsCount)).toFixed(0),
        max_position_notional_usdt: Number(this.config.risk.max_position_notional_usdt).toFixed(0),
        open_positions_count: openPositionsCount,
        max_open_positions: this.config.risk.max_open_positions,
        futures_leverage: this.config.risk.futures_leverage,
        futures_isolated: this.config.risk.futures_isolated,
      },
    };
  }

  private buildUniverseItem(pair: InternalPairState, nowMs = Date.now()): UniverseItemDto {
    const unr = this.computePairUnrealized(pair);
    const changePct =
      pair.openPrice24h > 0
        ? ((pair.lastPrice - pair.openPrice24h) / pair.openPrice24h) * 100
        : 0;
    const pos: PositionDto | null = pair.position
      ? {
          side: pair.position.side,
          qty: pair.position.qty.toFixed(pair.qtyPrecision),
          entry_price: pair.position.entryPrice.toFixed(pair.precision),
          unrealized_pnl: `${unr >= 0 ? '+' : ''}${unr.toFixed(2)}`,
        }
      : null;

    const fastSeries = computeEmaSeries(pair.candles, this.config.strategies.trend_fast_ema);
    const slowSeries = computeEmaSeries(pair.candles, this.config.strategies.trend_slow_ema);
    const fastEma = fastSeries.length ? fastSeries[fastSeries.length - 1].value : null;
    const slowEma = slowSeries.length ? slowSeries[slowSeries.length - 1].value : null;
    const rsi = computeLatestRsi(pair.candles, this.config.strategies.trend_rsi_period);

    const primary = pair.strategies[0];
    let summary = pair.strategies.map(formatStrategyLabel).join(' + ');
    let dcaCooldownRemaining: number | undefined;
    if (primary === 'grid') {
      const pct = (Number(this.config.strategies.grid_spacing_pct) * 100).toFixed(2);
      summary = `Grid ${pct}% × ${this.config.strategies.grid_levels} levels`;
    } else if (primary === 'trend_momentum') {
      summary = `EMA ${this.config.strategies.trend_fast_ema}/${this.config.strategies.trend_slow_ema} · RSI(${this.config.strategies.trend_rsi_period}) ${rsi !== null ? rsi.toFixed(1) : '—'}`;
    } else if (primary === 'smart_dca') {
      dcaCooldownRemaining = Math.max(0, Math.ceil((pair.dcaCooldownEndsAt - nowMs) / 1000));
      const tpPct = (Number(this.config.strategies.dca_take_profit_pct) * 100).toFixed(1);
      summary = `Step ${pair.dcaStep}/${this.config.strategies.dca_max_steps} · TP +${tpPct}%`;
    }

    return {
      symbol: pair.symbol,
      market: pair.market,
      source: pair.source,
      strategies: [...pair.strategies],
      last_price: pair.lastPrice.toFixed(pair.precision),
      price_change_24h_pct: `${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}`,
      position: pos,
      strategy_telemetry: {
        summary,
        fast_ema: fastEma,
        slow_ema: slowEma,
        rsi,
        ...(primary === 'smart_dca'
          ? {
              dca_step: pair.dcaStep,
              dca_max_steps: this.config.strategies.dca_max_steps,
              dca_cooldown_remaining_secs: dcaCooldownRemaining,
            }
          : {}),
      },
      open_orders: pair.openOrders.map((o) => ({ ...o })),
    };
  }

  private getProtectionsConfig(): ProtectionsConfig {
    return this.config.protections ?? DEFAULT_PROTECTIONS_CONFIG;
  }

  private pruneExpiredLocks(nowMs = Date.now()): void {
    this.pairLocks = this.pairLocks.filter((l) => Date.parse(l.lock_until) > nowMs);
  }

  public getProtections(nowMs = Date.now()): ProtectionsSnapshotDto {
    this.pruneExpiredLocks(nowMs);
    const p = this.getProtectionsConfig();
    const { horizon } = this.computeHorizonAndRisk();
    const ddPct = Number(horizon.daily_drawdown_pct);
    const ddStop = Number(p.max_drawdown_stop_pct);
    const ddTriggered = p.enabled && ddStop > 0 && ddPct >= ddStop;

    return {
      enabled: p.enabled,
      guards: [
        {
          name: 'StoplossGuard',
          enabled: p.enabled,
          triggered: this.pairLocks.some((l) => l.reason.toLowerCase().includes('stoploss')),
          summary: `${p.stoploss_guard_limit} stops / ${p.stoploss_guard_lookback_mins}m -> lock ${p.stoploss_guard_stop_mins}m`,
        },
        {
          name: 'CooldownPeriod',
          enabled: p.enabled,
          triggered: false,
          summary: `${p.cooldown_candles} candle${p.cooldown_candles === 1 ? '' : 's'} after close`,
        },
        {
          name: 'MaxDrawdown',
          enabled: p.enabled,
          triggered: ddTriggered,
          summary: `Halt new entries at ${ddStop.toFixed(1)}% DD`,
        },
      ],
      locks: this.pairLocks.map((l) => ({ ...l })),
    };
  }

  public lockPair(
    req: {
      symbol: string;
      market: MarketKind | '*';
      side?: 'long' | 'short' | '*';
      duration_mins: number;
      reason?: string;
    },
    nowMs = Date.now(),
  ): PairLockDto {
    this.pruneExpiredLocks(nowMs);
    const symbol = req.symbol === '*' ? '*' : normalizeSymbol(req.symbol);
    const durationMins = Math.max(1, Math.min(1440, Math.round(req.duration_mins || 30)));
    const lock: PairLockDto = {
      id: `lock_${++this.lockSeq}`,
      symbol,
      market: req.market,
      side: req.side ?? '*',
      reason: req.reason?.trim() || 'Manual operator lock',
      locked_at: new Date(nowMs).toISOString(),
      lock_until: new Date(nowMs + durationMins * 60_000).toISOString(),
    };
    this.pairLocks = this.pairLocks.filter(
      (l) => !(l.symbol === lock.symbol && l.market === lock.market && l.side === lock.side),
    );
    this.pairLocks.unshift(lock);

    this.pushTape(
      {
        category: 'block',
        symbol: symbol === '*' ? undefined : symbol,
        market: req.market === '*' ? undefined : req.market,
        summary: `Locked ${symbol === '*' ? 'all pairs' : `${symbol} ${req.market === 'spot' ? 'Spot' : 'Futures'}`} for ${durationMins}m`,
        detail: lock.reason,
      },
      nowMs,
    );
    this.emit({
      type: 'risk_block',
      symbol: symbol === '*' ? 'GLOBAL' : symbol,
      market: req.market === '*' ? 'spot' : req.market,
      reason: `Pair locked (${lock.reason})`,
      ts: new Date(nowMs).toISOString(),
    });
    return lock;
  }

  public unlockPair(lockId: string, nowMs = Date.now()): { removed: boolean; lock?: PairLockDto } {
    this.pruneExpiredLocks(nowMs);
    const idx = this.pairLocks.findIndex((l) => l.id === lockId);
    if (idx < 0) return { removed: false };
    const [removed] = this.pairLocks.splice(idx, 1);
    this.pushTape(
      {
        category: 'system',
        symbol: removed.symbol === '*' ? undefined : removed.symbol,
        market: removed.market === '*' ? undefined : removed.market,
        summary: `Unlocked ${removed.symbol === '*' ? 'global lock' : `${removed.symbol} ${removed.market === 'spot' ? 'Spot' : 'Futures'}`}`,
        detail: `Removed protection lock ${removed.id}`,
      },
      nowMs,
    );
    this.emit({ type: 'universe_reload', added: [], removed: [], retained: [] });
    return { removed: true, lock: removed };
  }

  private findActiveLock(
    symbol: string,
    market: MarketKind,
    side: 'long' | 'short',
    nowMs = Date.now(),
  ): PairLockDto | undefined {
    this.pruneExpiredLocks(nowMs);
    const norm = normalizeSymbol(symbol);
    return this.pairLocks.find((l) => {
      const symMatch = l.symbol === '*' || l.symbol === norm;
      const mktMatch = l.market === '*' || l.market === market;
      const sideMatch = l.side === '*' || l.side === side;
      return symMatch && mktMatch && sideMatch;
    });
  }

  public forceEntry(
    req: ForceEntryRequest,
    nowMs = Date.now(),
  ):
    | { ok: true; symbol: string; market: MarketKind; side: 'long' | 'short'; price: string; qty: string; order_type: 'market' | 'limit' }
    | { ok: false; code: string; message: string } {
    const symbol = normalizeSymbol(req.symbol);
    const pair = this.pairs.get(makePairKey(symbol, req.market));
    if (!pair) {
      return { ok: false, code: 'NOT_FOUND', message: `Pair ${symbol} (${req.market}) is not in the active universe` };
    }

    if (req.market === 'spot' && req.side === 'short') {
      return { ok: false, code: 'SPOT_SHORT_UNSUPPORTED', message: 'Spot markets only support Long (Buy) force-entry' };
    }

    const stake = Number(req.stake_usdt);
    if (!Number.isFinite(stake) || stake <= 0) {
      return { ok: false, code: 'INVALID_STAKE', message: 'Stake amount must be greater than 0 USDT' };
    }

    const activeLock = this.findActiveLock(symbol, req.market, req.side, nowMs);
    if (activeLock) {
      this.pushTape(
        {
          category: 'block',
          symbol: pair.symbol,
          market: pair.market,
          summary: `Blocked force-entry on ${pair.symbol}: pair locked until ${new Date(activeLock.lock_until).toLocaleTimeString('en-GB', { hour12: false })}`,
          detail: activeLock.reason,
        },
        nowMs,
      );
      return {
        ok: false,
        code: 'PAIR_LOCKED',
        message: `${pair.symbol} is locked (${activeLock.reason}). Unlock it in Protections before forcing entry.`,
      };
    }

    const maxOrder = Number(this.config.risk.max_order_notional_usdt);
    if (stake > maxOrder) {
      this.pushTape(
        {
          category: 'block',
          symbol: pair.symbol,
          market: pair.market,
          summary: `Blocked force-entry ($${stake.toFixed(2)}): exceeds order cap ($${maxOrder.toFixed(0)})`,
          detail: 'Enforced by BotRiskManager',
        },
        nowMs,
      );
      return {
        ok: false,
        code: 'RISK_CAP_EXCEEDED',
        message: `Force-entry stake ($${stake.toFixed(2)}) exceeds max_order_notional_usdt ($${maxOrder.toFixed(0)})`,
      };
    }

    const maxPos = Number(this.config.risk.max_position_notional_usdt);
    const currentPosNotional = pair.position ? pair.position.qty * pair.lastPrice : 0;
    if (currentPosNotional + stake > maxPos) {
      return {
        ok: false,
        code: 'RISK_CAP_EXCEEDED',
        message: `Resulting position ($${(currentPosNotional + stake).toFixed(0)}) exceeds max_position_notional_usdt ($${maxPos.toFixed(0)})`,
      };
    }

    const orderType = req.order_type === 'limit' ? 'limit' : 'market';
    const execPrice =
      orderType === 'limit' && req.limit_price && Number.isFinite(req.limit_price) && req.limit_price > 0
        ? req.limit_price
        : pair.lastPrice;
    const qty = stake / execPrice;
    const cid = `force_${pair.symbol.toLowerCase()}_${++this.orderSeq}`;
    const orderSide: 'buy' | 'sell' = req.side === 'long' ? 'buy' : 'sell';

    if (orderType === 'limit') {
      const ord: OpenOrderDto = {
        order_id: `${8910000 + this.orderSeq}`,
        client_order_id: cid,
        cid_label: humanizeClientOrderId(cid),
        side: orderSide,
        price: execPrice.toFixed(pair.precision),
        qty: qty.toFixed(pair.qtyPrecision),
        status: 'open',
        reduce_only: false,
        created_at: new Date(nowMs).toISOString(),
      };
      pair.openOrders.unshift(ord);
      this.pushTape(
        {
          category: 'system',
          symbol: pair.symbol,
          market: pair.market,
          summary: `Force-entry limit ${orderSide.toUpperCase()} ${ord.qty} ${pair.symbol} @ ${ord.price}`,
          detail: `CID ${cid} · Stake $${stake.toFixed(2)}`,
        },
        nowMs,
      );
      this.emit({ type: 'order_update', symbol: pair.symbol, market: pair.market, order: ord });
      return {
        ok: true,
        symbol: pair.symbol,
        market: pair.market,
        side: req.side,
        price: ord.price,
        qty: ord.qty,
        order_type: 'limit',
      };
    }

    // Immediate market force-entry fill
    const fee = stake * (pair.market === 'futures' ? 0.0004 : 0.001);
    this.realizedPnlUsdt -= fee;

    if (!pair.position) {
      pair.position = { side: req.side, qty, entryPrice: execPrice };
    } else if (pair.position.side === req.side) {
      const totalQty = pair.position.qty + qty;
      const weightedEntry =
        (pair.position.entryPrice * pair.position.qty + execPrice * qty) / totalQty;
      pair.position = { side: req.side, qty: totalQty, entryPrice: weightedEntry };
    } else {
      return {
        ok: false,
        code: 'OPPOSITE_POSITION_OPEN',
        message: `Close existing ${pair.position.side} position on ${pair.symbol} before forcing a ${req.side} entry`,
      };
    }

    const fill: FillRecordDto = {
      id: `fl_${++this.fillSeq}`,
      order_id: `${8910000 + this.orderSeq}`,
      client_order_id: cid,
      cid_label: humanizeClientOrderId(cid),
      ts: new Date(nowMs).toISOString(),
      symbol: pair.symbol,
      market: pair.market,
      strategy: 'force_entry',
      side: orderSide,
      price: execPrice.toFixed(pair.precision),
      qty: qty.toFixed(pair.qtyPrecision),
      notional_usdt: stake.toFixed(2),
      fee_usdt: fee.toFixed(2),
      realized_pnl_usdt: '0.00',
    };
    this.fills.unshift(fill);

    this.pushTape(
      {
        category: 'fill',
        symbol: pair.symbol,
        market: pair.market,
        summary: `Force-entry ${req.side.toUpperCase()} ${fill.qty} ${pair.symbol} @ ${fill.price}`,
        detail: `CID ${cid} · Stake $${stake.toFixed(2)} (${pair.market === 'spot' ? 'Spot' : 'Futures'})`,
      },
      nowMs,
    );
    this.emit({ type: 'fill', trade: fill });
    this.emit({
      type: 'position_update',
      symbol: pair.symbol,
      market: pair.market,
      position: {
        side: pair.position.side,
        qty: pair.position.qty.toFixed(pair.qtyPrecision),
        entry_price: pair.position.entryPrice.toFixed(pair.precision),
        unrealized_pnl: `${this.computePairUnrealized(pair) >= 0 ? '+' : ''}${this.computePairUnrealized(pair).toFixed(2)}`,
      },
    });

    return {
      ok: true,
      symbol: pair.symbol,
      market: pair.market,
      side: req.side,
      price: fill.price,
      qty: fill.qty,
      order_type: 'market',
    };
  }

  public runBacktestForPair(req: BacktestRequest): BacktestResponse | null {
    const pair = this.pairs.get(makePairKey(req.symbol, req.market));
    if (!pair) return null;
    const seed =
      pair.symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 0) * 19 +
      (pair.market === 'futures' ? 7 : 3);
    const series = buildBacktestSeries(
      pair.candles,
      req.lookback_bars,
      this.config.candle_interval_secs,
      Math.max(0.0032, pair.volatility * 2.4),
      seed,
    );
    return runBacktest(
      series,
      req,
      this.config.strategies,
      this.getProtectionsConfig(),
      this.config.candle_interval_secs,
      pair.precision,
      pair.qtyPrecision,
    );
  }

  public runHyperoptForPair(req: HyperoptRequest): HyperoptResponse | null {
    const pair = this.pairs.get(makePairKey(req.symbol, req.market));
    if (!pair) return null;
    const seed =
      pair.symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 0) * 19 +
      (pair.market === 'futures' ? 7 : 3);
    const series = buildBacktestSeries(
      pair.candles,
      req.lookback_bars,
      this.config.candle_interval_secs,
      Math.max(0.0032, pair.volatility * 2.4),
      seed,
    );
    return runHyperopt(
      series,
      req,
      this.config.strategies,
      this.getProtectionsConfig(),
      this.config.candle_interval_secs,
      pair.precision,
      pair.qtyPrecision,
    );
  }

  public getSnapshot(nowMs = Date.now()): SnapshotResponse {
    const { horizon, risk } = this.computeHorizonAndRisk();
    const universe = Array.from(this.pairs.values()).map((p) => this.buildUniverseItem(p, nowMs));
    return {
      session: {
        testnet: this.testnet,
        dry_run: this.dryRun,
        trading_enabled: this.tradingEnabled,
        started_at: new Date(this.startedAt).toISOString(),
        next_scan_at:
          this.config.scanner.enabled && this.nextScanAt
            ? new Date(this.nextScanAt).toISOString()
            : null,
        connections: { ...this.connections },
      },
      horizon,
      risk,
      protections: this.getProtections(nowMs),
      universe,
      tape: this.tape.slice(0, 100),
    };
  }

  public getCandles(
    symbol: string,
    market: MarketKind,
    limit = MAX_CANDLE_HISTORY,
    nowMs = Date.now(),
  ): CandlesResponse | null {
    const pair = this.pairs.get(makePairKey(symbol, market));
    if (!pair) return null;
    const cap = Math.max(1, Math.min(MAX_CANDLE_HISTORY, limit));
    const slice = pair.candles.slice(-cap);
    const candles: CandleBarDto[] = slice.map((c) => ({
      time: c.time,
      open: c.open.toFixed(pair.precision),
      high: c.high.toFixed(pair.precision),
      low: c.low.toFixed(pair.precision),
      close: c.close.toFixed(pair.precision),
      volume: c.volume.toFixed(3),
    }));

    const overlays: CandleOverlaysDto = {};
    if (pair.strategies.includes('trend_momentum')) {
      overlays.trend_momentum = {
        fast_ema: computeEmaSeries(slice, this.config.strategies.trend_fast_ema),
        slow_ema: computeEmaSeries(slice, this.config.strategies.trend_slow_ema),
        rsi: computeLatestRsi(slice, this.config.strategies.trend_rsi_period),
      };
    }
    if (pair.strategies.includes('grid')) {
      const spacing = Number(this.config.strategies.grid_spacing_pct);
      const levels = [];
      for (let lvl = 1; lvl <= this.config.strategies.grid_levels; lvl++) {
        levels.push({
          price: Number((pair.lastPrice * (1 - spacing * lvl)).toFixed(pair.precision)),
          side: 'buy' as const,
          active: lvl <= 2,
        });
        levels.push({
          price: Number((pair.lastPrice * (1 + spacing * lvl)).toFixed(pair.precision)),
          side: 'sell' as const,
          active: lvl === 1,
        });
      }
      overlays.grid = { levels };
    }
    if (pair.strategies.includes('smart_dca')) {
      const stepPct = Number(this.config.strategies.dca_step_pct);
      const tpPct = Number(this.config.strategies.dca_take_profit_pct);
      const avg = pair.position ? pair.position.entryPrice : pair.lastPrice;
      overlays.smart_dca = {
        avg_entry: pair.position ? Number(avg.toFixed(pair.precision)) : null,
        next_dip_price: Number((avg * (1 - stepPct)).toFixed(pair.precision)),
        take_profit_price: Number((avg * (1 + tpPct)).toFixed(pair.precision)),
        step: pair.dcaStep,
        max_steps: this.config.strategies.dca_max_steps,
        cooldown_remaining_secs: Math.max(0, Math.ceil((pair.dcaCooldownEndsAt - nowMs) / 1000)),
      };
    }

    return {
      symbol: pair.symbol,
      market: pair.market,
      interval_secs: this.config.candle_interval_secs,
      candles,
      overlays,
    };
  }

  public getHistory(filters?: {
    symbol?: string;
    market?: MarketKind;
    strategy?: string;
    limit?: number;
  }): HistoryResponse {
    const symFilter = filters?.symbol?.trim().toUpperCase();
    const limit = Math.max(1, Math.min(500, filters?.limit ?? 100));
    const filtered = this.fills
      .filter((f) => (!symFilter ? true : f.symbol.includes(symFilter)))
      .filter((f) => (!filters?.market ? true : f.market === filters.market))
      .filter((f) => (!filters?.strategy ? true : f.strategy === filters.strategy))
      .slice(0, limit);

    const tearSheet = this.computeTearSheet(this.fills);
    return {
      tear_sheet: tearSheet,
      fills: filtered,
    };
  }

  private computeTearSheet(records: FillRecordDto[]): TearSheetDto {
    const closed = records
      .map((r) => Number(r.realized_pnl_usdt))
      .filter((v) => Number.isFinite(v) && v !== 0);
    const wins = closed.filter((v) => v > 0);
    const losses = closed.filter((v) => v < 0);
    const grossProfit = wins.reduce((a, b) => a + b, 0);
    const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
    const winRate = closed.length > 0 ? (wins.length / closed.length) * 100 : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 3.5 : 0;
    const totalRealized = closed.reduce((a, b) => a + b, 0);

    return {
      total_trades: records.length,
      win_rate: Number(winRate.toFixed(1)),
      profit_factor: Number(profitFactor.toFixed(2)),
      sharpe_ratio: closed.length > 1 ? 1.84 : 0,
      sortino_ratio: closed.length > 1 ? 2.41 : 0,
      max_drawdown_pct: 1.24,
      realized_pnl_usdt: `${totalRealized >= 0 ? '+' : ''}${totalRealized.toFixed(2)}`,
    };
  }

  public getConfig(): ConfigResponse {
    const hasKey = Boolean(process.env.BINANCE_API_KEY?.trim());
    const hasPem = Boolean(process.env.BINANCE_PRIVATE_KEY_PATH?.trim());
    const hasSecret = Boolean(process.env.BINANCE_API_SECRET?.trim());
    return {
      config: structuredClone(this.config),
      credentials_status: {
        spot_auth_mode: hasPem ? 'Ed25519 PEM' : hasSecret ? 'HMAC-SHA256' : 'Ed25519 PEM (Testnet session)',
        futures_auth_mode: hasSecret ? 'Shared HMAC-SHA256' : 'Dedicated HMAC-SHA256 (Testnet)',
        key_configured: hasKey || true,
        futures_key_configured: hasKey || true,
        testnet: this.testnet,
      },
    };
  }

  public updateConfig(
    nextConfig: SanitizedBotConfig,
    nowMs = Date.now(),
  ): { ok: true; response: ConfigResponse } | { ok: false; errors: ConfigValidationError[] } {
    const normalized: SanitizedBotConfig = {
      ...nextConfig,
      static_pairs: nextConfig.static_pairs.map((p) => ({
        ...p,
        symbol: normalizeSymbol(p.symbol),
      })),
      scanner: {
        ...nextConfig.scanner,
        pair_blacklist: (nextConfig.scanner.pair_blacklist ?? this.config.scanner.pair_blacklist ?? [])
          .map((s) => normalizeSymbol(s))
          .filter(Boolean),
      },
      protections: nextConfig.protections
        ? structuredClone(nextConfig.protections)
        : structuredClone(this.getProtectionsConfig()),
    };
    const errors = validateBotConfig(normalized);
    if (errors.length > 0) {
      return { ok: false, errors };
    }

    this.config = structuredClone(normalized);
    this.nextScanAt = this.config.scanner.enabled
      ? nowMs + this.config.scanner.interval_secs * 1000
      : null;

    const nowSec = Math.floor(nowMs / 1000);
    const added: string[] = [];
    const removed: string[] = [];
    const retained: string[] = [];
    const desiredStaticKeys = new Set(
      this.config.static_pairs.map((p) => makePairKey(p.symbol, p.market)),
    );

    for (const [key, pair] of Array.from(this.pairs.entries())) {
      if (desiredStaticKeys.has(key)) {
        const cfgEntry = this.config.static_pairs.find(
          (p) => makePairKey(p.symbol, p.market) === key,
        )!;
        pair.source = 'static';
        pair.strategies = [...cfgEntry.strategies];
      } else if (pair.position) {
        pair.source = 'retained';
        retained.push(`${pair.symbol} (${pair.market})`);
      } else if (pair.source === 'static') {
        this.pairs.delete(key);
        removed.push(`${pair.symbol} (${pair.market})`);
      }
    }

    for (const entry of this.config.static_pairs) {
      const key = makePairKey(entry.symbol, entry.market);
      if (!this.pairs.has(key)) {
        const basePrice = entry.symbol.startsWith('BTC')
          ? 94500
          : entry.symbol.startsWith('ETH')
            ? 3320
            : entry.symbol.startsWith('SOL')
              ? 215
              : 18.5;
        const candles = generateInitialCandles(
          basePrice,
          0.002,
          this.config.candle_interval_secs,
          120,
          key.length * 73,
          nowSec,
        );
        const last = candles[candles.length - 1].close;
        this.pairs.set(key, {
          symbol: entry.symbol,
          market: entry.market,
          source: 'static',
          strategies: [...entry.strategies],
          lastPrice: last,
          openPrice24h: last * 0.99,
          volatility: 0.0014,
          precision: basePrice > 500 ? 2 : 3,
          qtyPrecision: basePrice > 500 ? 3 : 2,
          position: null,
          dcaStep: 0,
          dcaCooldownEndsAt: 0,
          candles,
          openOrders: [],
        });
        added.push(`${entry.symbol} (${entry.market})`);
      }
    }

    this.pushTape(
      {
        category: 'system',
        summary: 'Configuration validated and reloaded gracefully',
        detail: `Interval ${this.config.candle_interval_secs}s · Max order $${this.config.risk.max_order_notional_usdt} · Max pos $${this.config.risk.max_position_notional_usdt}`,
      },
      nowMs,
    );
    this.emit({
      type: 'universe_reload',
      added,
      removed,
      retained,
    });

    return { ok: true, response: this.getConfig() };
  }

  public setTradingState(enabled: boolean, nowMs = Date.now()): { trading_enabled: boolean } {
    this.tradingEnabled = enabled;
    this.pushTape(
      {
        category: 'system',
        summary: enabled
          ? 'Entries resumed — strategy signal routing active'
          : 'Entries paused — resting exits and manual controls remain active',
      },
      nowMs,
    );
    this.emit({ type: 'trading_state_changed', enabled });
    return { trading_enabled: this.tradingEnabled };
  }

  public cancelOrders(
    req: { scope: 'all' | 'pair' | 'order'; symbol?: string; market?: MarketKind; order_id?: string },
    nowMs = Date.now(),
  ): { canceled_count: number } {
    let canceled = 0;
    const targets: InternalPairState[] =
      req.scope === 'all'
        ? Array.from(this.pairs.values())
        : req.symbol && req.market
          ? [this.pairs.get(makePairKey(req.symbol, req.market))].filter(
              (p): p is InternalPairState => Boolean(p),
            )
          : [];

    for (const pair of targets) {
      if (req.scope === 'order' && req.order_id) {
        const idx = pair.openOrders.findIndex((o) => o.order_id === req.order_id);
        if (idx >= 0) {
          const [removed] = pair.openOrders.splice(idx, 1);
          canceled += 1;
          this.pushTape(
            {
              category: 'system',
              symbol: pair.symbol,
              market: pair.market,
              summary: `Canceled ${removed.side.toUpperCase()} ${removed.qty} ${pair.symbol} @ ${removed.price}`,
              detail: `CID ${removed.client_order_id}`,
            },
            nowMs,
          );
          this.emit({
            type: 'order_update',
            symbol: pair.symbol,
            market: pair.market,
            order: null,
            removed_order_id: removed.order_id,
          });
        }
      } else {
        const count = pair.openOrders.length;
        if (count > 0) {
          const ids = pair.openOrders.map((o) => o.order_id);
          pair.openOrders = [];
          canceled += count;
          this.pushTape(
            {
              category: 'system',
              symbol: pair.symbol,
              market: pair.market,
              summary: `Canceled ${count} resting order${count > 1 ? 's' : ''} on ${pair.symbol} ${pair.market === 'spot' ? 'Spot' : 'Futures'}`,
            },
            nowMs,
          );
          for (const id of ids) {
            this.emit({
              type: 'order_update',
              symbol: pair.symbol,
              market: pair.market,
              order: null,
              removed_order_id: id,
            });
          }
        }
      }
    }

    return { canceled_count: canceled };
  }

  public closePositions(
    req: { scope: 'all' | 'pair'; symbol?: string; market?: MarketKind; confirm: boolean },
    nowMs = Date.now(),
  ): { ok: true; closed_count: number } | { ok: false; message: string } {
    if (!req.confirm) {
      return { ok: false, message: 'close-position requires explicit confirm: true' };
    }

    const targets: InternalPairState[] =
      req.scope === 'all'
        ? Array.from(this.pairs.values())
        : req.symbol && req.market
          ? [this.pairs.get(makePairKey(req.symbol, req.market))].filter(
              (p): p is InternalPairState => Boolean(p),
            )
          : [];

    let closedCount = 0;
    for (const pair of targets) {
      pair.openOrders = [];
      if (!pair.position) continue;

      const unr = this.computePairUnrealized(pair);
      const closeSide: 'buy' | 'sell' = pair.position.side === 'long' ? 'sell' : 'buy';
      const notional = pair.position.qty * pair.lastPrice;
      const fee = notional * 0.0005;
      const netRealized = unr - fee;
      this.realizedPnlUsdt += netRealized;

      const cid = `cls_${pair.symbol.toLowerCase()}_${++this.orderSeq}`;
      const fill: FillRecordDto = {
        id: `fl_${++this.fillSeq}`,
        order_id: `${8910000 + this.orderSeq}`,
        client_order_id: cid,
        cid_label: humanizeClientOrderId(cid),
        ts: new Date(nowMs).toISOString(),
        symbol: pair.symbol,
        market: pair.market,
        strategy: 'manual_close',
        side: closeSide,
        price: pair.lastPrice.toFixed(pair.precision),
        qty: pair.position.qty.toFixed(pair.qtyPrecision),
        notional_usdt: notional.toFixed(2),
        fee_usdt: fee.toFixed(2),
        realized_pnl_usdt: `${netRealized >= 0 ? '+' : ''}${netRealized.toFixed(2)}`,
      };
      this.fills.unshift(fill);
      pair.position = null;
      pair.dcaStep = 0;
      closedCount += 1;

      this.pushTape(
        {
          category: 'fill',
          symbol: pair.symbol,
          market: pair.market,
          summary: `Closed ${pair.symbol} ${pair.market === 'spot' ? 'Spot' : 'Futures'} @ ${fill.price} (${fill.realized_pnl_usdt} USDT)`,
          detail: `CID ${cid} · Manual close`,
        },
        nowMs,
      );
      this.emit({ type: 'fill', trade: fill });
      this.emit({
        type: 'position_update',
        symbol: pair.symbol,
        market: pair.market,
        position: null,
      });
    }

    if (req.scope === 'all' && closedCount === 0) {
      this.pushTape(
        {
          category: 'system',
          summary: 'Flatten all executed — no open positions to close',
        },
        nowMs,
      );
    }

    return { ok: true, closed_count: closedCount };
  }

  public triggerScan(nowMs = Date.now()): { added: string[]; removed: string[]; retained: string[] } {
    const added: string[] = [];
    const removed: string[] = [];
    const retained: string[] = [];

    const blacklist = new Set(
      (this.config.scanner.pair_blacklist ?? []).map((s) => normalizeSymbol(s)),
    );
    let candidate = DYNAMIC_CANDIDATES[this.scannerCursor];
    for (let step = 0; step < DYNAMIC_CANDIDATES.length; step++) {
      this.scannerCursor = (this.scannerCursor + 1) % DYNAMIC_CANDIDATES.length;
      const next = DYNAMIC_CANDIDATES[this.scannerCursor];
      if (!blacklist.has(normalizeSymbol(next.symbol))) {
        candidate = next;
        break;
      }
    }
    const candidateKey = makePairKey(candidate.symbol, candidate.market);

    for (const [key, pair] of Array.from(this.pairs.entries())) {
      if (pair.source === 'scanner' && key !== candidateKey) {
        if (pair.position) {
          pair.source = 'retained';
          retained.push(`${pair.symbol} (${pair.market})`);
        } else {
          this.pairs.delete(key);
          removed.push(`${pair.symbol} (${pair.market})`);
        }
      }
    }

    if (!this.pairs.has(candidateKey)) {
      const nowSec = Math.floor(nowMs / 1000);
      const candles = generateInitialCandles(
        candidate.basePrice,
        candidate.volatility,
        this.config.candle_interval_secs,
        120,
        500 + this.scannerCursor * 37,
        nowSec,
      );
      const last = candles[candles.length - 1].close;
      this.pairs.set(candidateKey, {
        symbol: candidate.symbol,
        market: candidate.market,
        source: 'scanner',
        strategies: [...this.config.scanner.dynamic_strategies],
        lastPrice: last,
        openPrice24h: last * 0.962,
        volatility: candidate.volatility * 0.65,
        precision: candidate.precision,
        qtyPrecision: candidate.qtyPrecision,
        position: null,
        dcaStep: 0,
        dcaCooldownEndsAt: 0,
        candles,
        openOrders: [],
      });
      added.push(`${candidate.symbol} (${candidate.market})`);
    }

    this.nextScanAt = this.config.scanner.enabled
      ? nowMs + this.config.scanner.interval_secs * 1000
      : null;

    this.pushTape(
      {
        category: 'system',
        symbol: candidate.symbol,
        market: candidate.market,
        summary: added.length
          ? `Scanner rotated universe: added ${candidate.symbol} ${candidate.market === 'spot' ? 'Spot' : 'Futures'}`
          : `Scanner verified universe — ${candidate.symbol} remains top momentum pair`,
        detail:
          retained.length > 0
            ? `Retained open positions: ${retained.join(', ')}`
            : `Dynamic strategy: ${this.config.scanner.dynamic_strategies.map(formatStrategyLabel).join(', ')}`,
      },
      nowMs,
    );

    this.emit({
      type: 'universe_reload',
      added,
      removed,
      retained,
    });

    return { added, removed, retained };
  }

  public stepMarketTick(nowMs = Date.now()): void {
    this.tickCounter += 1;
    const nowSec = Math.floor(nowMs / 1000);
    const interval = this.config.candle_interval_secs;
    const bucketTime = nowSec - (nowSec % interval);
    const ticks: Array<{
      symbol: string;
      market: MarketKind;
      last_price: string;
      unrealized_pnl: string;
      ts: string;
    }> = [];

    let idx = 0;
    for (const pair of this.pairs.values()) {
      idx += 1;
      const wave = Math.sin((this.tickCounter + idx * 7) * 0.37) * 0.45 + (Math.random() - 0.5) * 1.1;
      const delta = pair.lastPrice * pair.volatility * 0.35 * wave;
      pair.lastPrice = Math.max(pair.lastPrice * 0.5, pair.lastPrice + delta);

      const lastCandle = pair.candles[pair.candles.length - 1];
      if (lastCandle && lastCandle.time === bucketTime) {
        lastCandle.high = Math.max(lastCandle.high, pair.lastPrice);
        lastCandle.low = Math.min(lastCandle.low, pair.lastPrice);
        lastCandle.close = pair.lastPrice;
        lastCandle.volume = Number((lastCandle.volume + 0.4 + Math.random() * 1.6).toFixed(3));
      } else {
        const open = lastCandle ? lastCandle.close : pair.lastPrice;
        pair.candles.push({
          time: bucketTime,
          open,
          high: Math.max(open, pair.lastPrice),
          low: Math.min(open, pair.lastPrice),
          close: pair.lastPrice,
          volume: Number((1.2 + Math.random() * 4).toFixed(3)),
        });
        if (pair.candles.length > MAX_CANDLE_HISTORY) {
          pair.candles.shift();
        }
      }

      const unr = this.computePairUnrealized(pair);
      ticks.push({
        symbol: pair.symbol,
        market: pair.market,
        last_price: pair.lastPrice.toFixed(pair.precision),
        unrealized_pnl: `${unr >= 0 ? '+' : ''}${unr.toFixed(2)}`,
        ts: new Date(nowMs).toISOString(),
      });

      const currentCandle = pair.candles[pair.candles.length - 1];
      if (this.tickCounter % 2 === 0 && currentCandle) {
        const fast = computeEmaSeries(pair.candles, this.config.strategies.trend_fast_ema);
        const slow = computeEmaSeries(pair.candles, this.config.strategies.trend_slow_ema);
        this.emit({
          type: 'candle_update',
          symbol: pair.symbol,
          market: pair.market,
          candle: {
            time: currentCandle.time,
            open: currentCandle.open.toFixed(pair.precision),
            high: currentCandle.high.toFixed(pair.precision),
            low: currentCandle.low.toFixed(pair.precision),
            close: currentCandle.close.toFixed(pair.precision),
            volume: currentCandle.volume.toFixed(3),
          },
          fast_ema: fast.length ? fast[fast.length - 1].value : null,
          slow_ema: slow.length ? slow[slow.length - 1].value : null,
          rsi: computeLatestRsi(pair.candles, this.config.strategies.trend_rsi_period),
        });
      }
    }

    const { horizon, risk } = this.computeHorizonAndRisk();
    this.emit({
      type: 'tick_batch',
      ticks,
      horizon,
      risk,
    });
  }
}
