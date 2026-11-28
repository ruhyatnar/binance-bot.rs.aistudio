import type {
  BacktestEquityPointDto,
  BacktestExitReason,
  BacktestMetricsDto,
  BacktestRequest,
  BacktestResponse,
  BacktestTradeDto,
  HyperoptEpochDto,
  HyperoptLossFunction,
  HyperoptRequest,
  HyperoptResponse,
  ProtectionsConfig,
  StrategyParamsConfig,
} from './types';

export interface OhlcvBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const DEFAULT_PROTECTIONS_CONFIG: ProtectionsConfig = {
  enabled: true,
  cooldown_candles: 3,
  stoploss_guard_limit: 2,
  stoploss_guard_lookback_mins: 60,
  stoploss_guard_stop_mins: 30,
  max_drawdown_stop_pct: '8.0',
};

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

/**
 * Extends an anchor candle history backward deterministically when a user
 * requests a longer Freqtrade backtest/hyperopt lookback window (e.g. 200-400 bars).
 */
export function buildBacktestSeries(
  anchorCandles: OhlcvBar[],
  targetBars: number,
  intervalSecs: number,
  volatility: number,
  seed: number,
): OhlcvBar[] {
  const clampedTarget = Math.max(40, Math.min(500, Math.floor(targetBars)));
  if (anchorCandles.length >= clampedTarget) {
    return anchorCandles.slice(-clampedTarget);
  }
  if (anchorCandles.length === 0) return [];

  const needed = clampedTarget - anchorCandles.length;
  const first = anchorCandles[0];
  const rand = seededRng(seed);
  const prepended: OhlcvBar[] = [];
  let cursorClose = first.open;

  for (let i = 1; i <= needed; i++) {
    const time = first.time - i * intervalSecs;
    const regimeWave = Math.sin((needed - i) * 0.14) * volatility * 0.85;
    const noise = (rand() - 0.5) * volatility * 1.9;
    const delta = cursorClose * (regimeWave + noise);
    const open = Math.max(first.open * 0.45, cursorClose - delta);
    const close = cursorClose;
    const wickUp = Math.abs(rand() * cursorClose * volatility * 0.85);
    const wickDn = Math.abs(rand() * cursorClose * volatility * 0.85);
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(first.open * 0.4, Math.min(open, close) - wickDn);
    const volume = Number((18 + rand() * 95).toFixed(3));
    prepended.push({ time, open, high, low, close, volume });
    cursorClose = open;
  }

  prepended.reverse();
  return [...prepended, ...anchorCandles];
}

function computeEmaArray(closes: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (period < 1 || closes.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += closes[i];
  let ema = sum / period;
  const k = 2 / (period + 1);
  out[period - 1] = ema;
  for (let i = period; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsiArray(closes: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (period < 2 || closes.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss += -diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeHyperoptLoss(
  lossFn: HyperoptLossFunction,
  metrics: BacktestMetricsDto,
): number {
  const tradePenalty = metrics.total_trades < 2 ? 40 : 0;
  switch (lossFn) {
    case 'OnlyProfitHyperOptLoss':
      return Number((-metrics.net_profit_usdt + tradePenalty).toFixed(4));
    case 'SharpeHyperOptLoss': {
      const score = metrics.sharpe_ratio * Math.min(1.5, Math.sqrt(Math.max(1, metrics.total_trades) / 4));
      return Number((-score + tradePenalty).toFixed(4));
    }
    case 'SortinoHyperOptLoss': {
      const score = metrics.sortino_ratio * Math.min(1.5, Math.sqrt(Math.max(1, metrics.total_trades) / 4));
      return Number((-score + tradePenalty).toFixed(4));
    }
    case 'ProfitDrawDownHyperOptLoss': {
      const ddAdj = 1 + metrics.max_drawdown_pct / 5;
      const ratio = metrics.net_profit_usdt / ddAdj;
      return Number((-ratio + tradePenalty).toFixed(4));
    }
  }
}

export function runBacktest(
  candles: OhlcvBar[],
  req: BacktestRequest,
  baseParams: StrategyParamsConfig,
  protections: ProtectionsConfig,
  intervalSecs: number,
  pricePrecision = 2,
  qtyPrecision = 4,
): BacktestResponse {
  const params: StrategyParamsConfig = {
    ...baseParams,
    ...(req.params_override ?? {}),
  };

  const initialBalance = Math.max(500, req.stake_usdt * 10);
  let balance = initialBalance;
  let peakEquity = initialBalance;
  let maxDrawdownPct = 0;

  const feeRate = Math.max(0, req.fee_bps) / 10_000;
  const stoplossFrac = Math.max(0.002, Math.min(0.5, req.stoploss_pct / 100));
  const roiFrac = Math.max(0.002, Math.min(1.0, req.minimal_roi_pct / 100));
  const trailingOffsetFrac = Math.max(0.001, Math.min(0.2, req.trailing_offset_pct / 100));

  const closes = candles.map((c) => c.close);
  const fastEma = computeEmaArray(closes, Math.max(2, params.trend_fast_ema));
  const slowEma = computeEmaArray(closes, Math.max(3, params.trend_slow_ema));
  const rsi = computeRsiArray(closes, Math.max(2, params.trend_rsi_period));

  const gridSpacing = Math.max(0.001, Number(params.grid_spacing_pct) || 0.005);
  const dcaStep = Math.max(0.002, Number(params.dca_step_pct) || 0.02);
  const dcaTp = Math.max(0.002, Number(params.dca_take_profit_pct) || 0.03);
  const dcaMaxSteps = Math.max(1, params.dca_max_steps || 5);

  interface OpenSimPosition {
    side: 'long' | 'short';
    entryIndex: number;
    entryTime: number;
    entryPrice: number;
    qty: number;
    peakFavorablePrice: number;
    dcaSteps: number;
  }

  let openPos: OpenSimPosition | null = null;
  let lockedUntilIndex = -1;
  let protectionLockouts = 0;
  const recentStoplossIndices: number[] = [];

  const trades: BacktestTradeDto[] = [];
  const equityCurve: BacktestEquityPointDto[] = [];
  const exitReasons: Record<BacktestExitReason, number> = {
    roi: 0,
    trailing_stop: 0,
    stop_loss: 0,
    signal: 0,
    end_of_range: 0,
  };

  let gridAnchor = candles[0]?.close ?? 100;
  const stopLookbackBars = Math.max(
    4,
    Math.round((protections.stoploss_guard_lookback_mins * 60) / Math.max(60, intervalSecs)),
  );
  const stopLockBars = Math.max(
    2,
    Math.round((protections.stoploss_guard_stop_mins * 60) / Math.max(60, intervalSecs)),
  );

  const closeSimPosition = (
    idx: number,
    exitPrice: number,
    reason: BacktestExitReason,
  ) => {
    if (!openPos) return;
    const grossPnl =
      openPos.side === 'long'
        ? (exitPrice - openPos.entryPrice) * openPos.qty
        : (openPos.entryPrice - exitPrice) * openPos.qty;
    const entryFee = openPos.entryPrice * openPos.qty * feeRate;
    const exitFee = exitPrice * openPos.qty * feeRate;
    const netPnl = grossPnl - entryFee - exitFee;
    const stakeBasis = openPos.entryPrice * openPos.qty;
    const pnlPct = stakeBasis > 0 ? (netPnl / stakeBasis) * 100 : 0;

    balance += netPnl;
    exitReasons[reason] += 1;

    trades.push({
      id: `bt_${trades.length + 1}`,
      side: openPos.side,
      entry_time: openPos.entryTime,
      exit_time: candles[idx].time,
      entry_price: openPos.entryPrice.toFixed(pricePrecision),
      exit_price: exitPrice.toFixed(pricePrecision),
      qty: openPos.qty.toFixed(qtyPrecision),
      pnl_usdt: `${netPnl >= 0 ? '+' : ''}${netPnl.toFixed(2)}`,
      pnl_pct: `${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}`,
      exit_reason: reason,
      duration_bars: Math.max(1, idx - openPos.entryIndex),
    });

    if (req.enable_protections && protections.enabled) {
      if (protections.cooldown_candles > 0) {
        lockedUntilIndex = Math.max(lockedUntilIndex, idx + protections.cooldown_candles);
      }
      if (reason === 'stop_loss') {
        recentStoplossIndices.push(idx);
        const withinWindow = recentStoplossIndices.filter((i) => idx - i <= stopLookbackBars);
        if (withinWindow.length >= Math.max(1, protections.stoploss_guard_limit)) {
          lockedUntilIndex = Math.max(lockedUntilIndex, idx + stopLockBars);
          protectionLockouts += 1;
          recentStoplossIndices.length = 0;
        }
      }
    }

    gridAnchor = exitPrice;
    openPos = null;
  };

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];

    // 1. Evaluate open position exits (Stop-Loss -> Trailing Stop -> Minimal ROI -> Strategy Signal)
    if (openPos) {
      if (openPos.side === 'long') {
        openPos.peakFavorablePrice = Math.max(openPos.peakFavorablePrice, bar.high);
      } else {
        openPos.peakFavorablePrice = Math.min(openPos.peakFavorablePrice, bar.low);
      }

      const stopPrice =
        openPos.side === 'long'
          ? openPos.entryPrice * (1 - stoplossFrac)
          : openPos.entryPrice * (1 + stoplossFrac);

      const hitStop =
        openPos.side === 'long' ? bar.low <= stopPrice : bar.high >= stopPrice;

      const trailActive =
        req.trailing_stop &&
        (openPos.side === 'long'
          ? openPos.peakFavorablePrice >= openPos.entryPrice * (1 + trailingOffsetFrac)
          : openPos.peakFavorablePrice <= openPos.entryPrice * (1 - trailingOffsetFrac));

      const trailStopPrice =
        openPos.side === 'long'
          ? openPos.peakFavorablePrice * (1 - trailingOffsetFrac * 0.75)
          : openPos.peakFavorablePrice * (1 + trailingOffsetFrac * 0.75);

      const hitTrail =
        trailActive &&
        (openPos.side === 'long' ? bar.low <= trailStopPrice : bar.high >= trailStopPrice);

      const effectiveRoiFrac = req.strategy === 'smart_dca' ? Math.min(roiFrac, dcaTp) : roiFrac;
      const roiPrice =
        openPos.side === 'long'
          ? openPos.entryPrice * (1 + effectiveRoiFrac)
          : openPos.entryPrice * (1 - effectiveRoiFrac);

      const hitRoi =
        openPos.side === 'long' ? bar.high >= roiPrice : bar.low <= roiPrice;

      if (hitStop) {
        closeSimPosition(i, stopPrice, 'stop_loss');
      } else if (hitTrail) {
        closeSimPosition(i, trailStopPrice, 'trailing_stop');
      } else if (hitRoi) {
        closeSimPosition(i, roiPrice, 'roi');
      } else if (req.strategy === 'trend_momentum' && i > 0) {
        const f = fastEma[i];
        const s = slowEma[i];
        const pf = fastEma[i - 1];
        const ps = slowEma[i - 1];
        if (f !== null && s !== null && pf !== null && ps !== null) {
          if (openPos.side === 'long' && pf >= ps && f < s) {
            closeSimPosition(i, bar.close, 'signal');
          } else if (openPos.side === 'short' && pf <= ps && f > s) {
            closeSimPosition(i, bar.close, 'signal');
          }
        }
      } else if (req.strategy === 'grid') {
        const tpGrid =
          openPos.side === 'long'
            ? openPos.entryPrice * (1 + gridSpacing)
            : openPos.entryPrice * (1 - gridSpacing);
        if (
          (openPos.side === 'long' && bar.close >= tpGrid) ||
          (openPos.side === 'short' && bar.close <= tpGrid)
        ) {
          closeSimPosition(i, bar.close, 'signal');
        }
      } else if (req.strategy === 'smart_dca' && openPos.side === 'long') {
        // DCA dip add-on up to dcaMaxSteps
        const nextDip = openPos.entryPrice * (1 - dcaStep);
        if (bar.close <= nextDip && openPos.dcaSteps < dcaMaxSteps) {
          const addQty = (req.stake_usdt * 0.5) / bar.close;
          const totalCost = openPos.entryPrice * openPos.qty + bar.close * addQty;
          openPos.qty += addQty;
          openPos.entryPrice = totalCost / openPos.qty;
          openPos.dcaSteps += 1;
        }
      }
    }

    // 2. Evaluate new entries when flat and not protection-locked
    if (!openPos && i > 0 && i < candles.length - 1) {
      if (req.enable_protections && protections.enabled && i <= lockedUntilIndex) {
        // Pair is locked by CooldownPeriod or StoplossGuard
      } else if (
        req.enable_protections &&
        protections.enabled &&
        maxDrawdownPct >= Number(protections.max_drawdown_stop_pct)
      ) {
        // Global MaxDrawdown protection halted new entries
        if (lockedUntilIndex < candles.length) {
          protectionLockouts += 1;
          lockedUntilIndex = candles.length;
        }
      } else {
        let entrySide: 'long' | 'short' | null = null;
        if (req.strategy === 'trend_momentum') {
          const f = fastEma[i];
          const s = slowEma[i];
          const pf = fastEma[i - 1];
          const ps = slowEma[i - 1];
          const curRsi = rsi[i] ?? 50;
          if (f !== null && s !== null && pf !== null && ps !== null) {
            if (pf <= ps && f > s && curRsi < 72) {
              entrySide = 'long';
            } else if (req.market === 'futures' && pf >= ps && f < s && curRsi > 28) {
              entrySide = 'short';
            }
          }
        } else if (req.strategy === 'grid') {
          if (bar.close <= gridAnchor * (1 - gridSpacing)) {
            entrySide = 'long';
          } else if (req.market === 'futures' && bar.close >= gridAnchor * (1 + gridSpacing)) {
            entrySide = 'short';
          }
        } else if (req.strategy === 'smart_dca') {
          const prevClose = candles[i - 1].close;
          const curRsi = rsi[i] ?? 50;
          if (bar.close <= prevClose * (1 - dcaStep * 0.35) || curRsi < 44) {
            entrySide = 'long';
          }
        }

        if (entrySide) {
          const qty = req.stake_usdt / bar.close;
          openPos = {
            side: entrySide,
            entryIndex: i,
            entryTime: bar.time,
            entryPrice: bar.close,
            qty,
            peakFavorablePrice: bar.close,
            dcaSteps: 1,
          };
        }
      }
    }

    const floating = openPos
      ? openPos.side === 'long'
        ? (bar.close - openPos.entryPrice) * openPos.qty
        : (openPos.entryPrice - bar.close) * openPos.qty
      : 0;
    const equity = balance + floating;
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    equityCurve.push({
      time: bar.time,
      equity: Number(equity.toFixed(2)),
    });
  }

  // Close residual position at final bar for clean accounting
  if (openPos && candles.length > 0) {
    closeSimPosition(candles.length - 1, candles[candles.length - 1].close, 'end_of_range');
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1].equity = Number(balance.toFixed(2));
    }
  }

  const pnls = trades.map((t) => Number(t.pnl_usdt));
  const wins = pnls.filter((v) => v > 0);
  const losses = pnls.filter((v) => v < 0);
  const grossProfit = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  const netProfit = balance - initialBalance;
  const totalReturnPct = (netProfit / initialBalance) * 100;
  const winRatePct = trades.length > 0 ? (wins.length / trades.length) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 4.0 : 0;

  // Sharpe & Sortino from per-trade percentage returns
  const returns = trades.map((t) => Number(t.pnl_pct));
  const meanRet = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance =
    returns.length > 1
      ? returns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / (returns.length - 1)
      : 0;
  const stdDev = Math.sqrt(variance);
  const downsideReturns = returns.filter((r) => r < 0);
  const downVar =
    downsideReturns.length > 0
      ? downsideReturns.reduce((acc, r) => acc + r ** 2, 0) / downsideReturns.length
      : 0;
  const downDev = Math.sqrt(downVar);

  const sharpe = stdDev > 0 ? (meanRet / stdDev) * Math.sqrt(Math.max(1, trades.length)) : meanRet > 0 ? 2.5 : 0;
  const sortino = downDev > 0 ? (meanRet / downDev) * Math.sqrt(Math.max(1, trades.length)) : meanRet > 0 ? 3.2 : 0;
  const avgDuration =
    trades.length > 0
      ? trades.reduce((acc, t) => acc + t.duration_bars, 0) / trades.length
      : 0;

  const metrics: BacktestMetricsDto = {
    initial_balance_usdt: Number(initialBalance.toFixed(2)),
    final_balance_usdt: Number(balance.toFixed(2)),
    net_profit_usdt: Number(netProfit.toFixed(2)),
    total_return_pct: Number(totalReturnPct.toFixed(2)),
    total_trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    win_rate_pct: Number(winRatePct.toFixed(1)),
    profit_factor: Number(Math.min(99, profitFactor).toFixed(2)),
    sharpe_ratio: Number(Math.max(-10, Math.min(15, sharpe)).toFixed(2)),
    sortino_ratio: Number(Math.max(-10, Math.min(20, sortino)).toFixed(2)),
    max_drawdown_pct: Number(maxDrawdownPct.toFixed(2)),
    avg_duration_bars: Number(avgDuration.toFixed(1)),
    protection_lockouts: protectionLockouts,
    exit_reasons: exitReasons,
  };

  return {
    request: req,
    interval_secs: intervalSecs,
    bars_evaluated: candles.length,
    metrics,
    equity_curve: equityCurve,
    trades: trades.reverse(),
  };
}

export function runHyperopt(
  candles: OhlcvBar[],
  req: HyperoptRequest,
  baseParams: StrategyParamsConfig,
  protections: ProtectionsConfig,
  intervalSecs: number,
  pricePrecision = 2,
  qtyPrecision = 4,
): HyperoptResponse {
  const epochsCount = Math.max(6, Math.min(50, Math.floor(req.epochs)));
  const rand = seededRng(
    req.symbol.split('').reduce((a, c) => a + c.charCodeAt(0), 0) * 31 +
      epochsCount * 17 +
      req.strategy.length * 13,
  );

  const results: HyperoptEpochDto[] = [];

  for (let epoch = 1; epoch <= epochsCount; epoch++) {
    const stoplossPct = Number((1.0 + rand() * 4.5).toFixed(2));
    const minimalRoiPct = Number((0.8 + rand() * 4.2).toFixed(2));
    const trailingStop = rand() > 0.45;
    const trailingOffsetPct = Number((0.35 + rand() * 0.9).toFixed(2));

    let strategyPatch: Partial<StrategyParamsConfig> = {};
    let paramsSummary = '';

    if (req.strategy === 'trend_momentum') {
      const fast = 4 + Math.floor(rand() * 14); // 4..17
      const slow = fast + 5 + Math.floor(rand() * 24); // always > fast
      const rsiPeriod = 7 + Math.floor(rand() * 15); // 7..21
      strategyPatch = {
        trend_fast_ema: fast,
        trend_slow_ema: slow,
        trend_rsi_period: rsiPeriod,
      };
      paramsSummary = `EMA ${fast}/${slow} · RSI ${rsiPeriod} · SL -${stoplossPct}% · ROI +${minimalRoiPct}%${trailingStop ? ' · Trail' : ''}`;
    } else if (req.strategy === 'grid') {
      const spacing = Number((0.002 + rand() * 0.012).toFixed(4));
      const levels = 2 + Math.floor(rand() * 5); // 2..6
      strategyPatch = {
        grid_spacing_pct: String(spacing),
        grid_levels: levels,
      };
      paramsSummary = `Grid ${(spacing * 100).toFixed(2)}% × ${levels} · SL -${stoplossPct}% · ROI +${minimalRoiPct}%`;
    } else {
      const dcaStep = Number((0.008 + rand() * 0.032).toFixed(4));
      const dcaTp = Number((0.012 + rand() * 0.045).toFixed(4));
      const maxSteps = 2 + Math.floor(rand() * 5);
      strategyPatch = {
        dca_step_pct: String(dcaStep),
        dca_take_profit_pct: String(dcaTp),
        dca_max_steps: maxSteps,
      };
      paramsSummary = `DCA -${(dcaStep * 100).toFixed(2)}% × ${maxSteps} · TP +${(dcaTp * 100).toFixed(2)}% · SL -${stoplossPct}%`;
    }

    const bt = runBacktest(
      candles,
      {
        symbol: req.symbol,
        market: req.market,
        strategy: req.strategy,
        lookback_bars: req.lookback_bars,
        stake_usdt: req.stake_usdt,
        fee_bps: req.market === 'futures' ? 4 : 10,
        stoploss_pct: stoplossPct,
        trailing_stop: trailingStop,
        trailing_offset_pct: trailingOffsetPct,
        minimal_roi_pct: minimalRoiPct,
        enable_protections: req.enable_protections,
        params_override: strategyPatch,
      },
      baseParams,
      protections,
      intervalSecs,
      pricePrecision,
      qtyPrecision,
    );

    const loss = computeHyperoptLoss(req.loss_function, bt.metrics);
    results.push({
      epoch,
      rank: 0,
      loss,
      net_profit_usdt: bt.metrics.net_profit_usdt,
      total_return_pct: bt.metrics.total_return_pct,
      total_trades: bt.metrics.total_trades,
      win_rate_pct: bt.metrics.win_rate_pct,
      max_drawdown_pct: bt.metrics.max_drawdown_pct,
      sharpe_ratio: bt.metrics.sharpe_ratio,
      stoploss_pct: stoplossPct,
      minimal_roi_pct: minimalRoiPct,
      trailing_stop: trailingStop,
      params_summary: paramsSummary,
      strategy_patch: strategyPatch,
    });
  }

  results.sort((a, b) => a.loss - b.loss);
  results.forEach((row, idx) => {
    row.rank = idx + 1;
  });

  return {
    request: req,
    evaluated_epochs: epochsCount,
    best_epoch: results[0] ?? null,
    epochs: results.slice(0, 15),
  };
}
