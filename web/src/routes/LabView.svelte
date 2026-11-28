<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchConfig, runBacktestApi, runHyperoptApi, saveConfig } from '../lib/api';
  import { deskStore } from '../lib/store.svelte';
  import { formatStrategyName } from '../lib/validation';
  import type {
    BacktestExitReason,
    BacktestResponse,
    HyperoptEpochDto,
    HyperoptLossFunction,
    HyperoptResponse,
    MarketKind,
    StrategyName,
  } from '../lib/types';
  import EquityChart from '../components/EquityChart.svelte';

  let activeTab = $state<'backtest' | 'hyperopt'>('backtest');

  // Shared pair selection synced to active universe
  let selectedPairKey = $state<string>('ETHUSDT:futures');
  let strategy = $state<StrategyName>('trend_momentum');
  let lookbackBars = $state<number>(200);
  let stakeUsdt = $state<number>(100);
  let enableProtections = $state<boolean>(true);

  // Backtest parameters
  let feeBps = $state<number>(4);
  let stoplossPct = $state<number>(2.5);
  let minimalRoiPct = $state<number>(2.2);
  let trailingStop = $state<boolean>(true);
  let trailingOffsetPct = $state<number>(0.6);

  let btRunning = $state<boolean>(false);
  let btError = $state<string | null>(null);
  let btResult = $state<BacktestResponse | null>(null);

  // Hyperopt parameters
  let lossFunction = $state<HyperoptLossFunction>('SharpeHyperOptLoss');
  let epochs = $state<number>(24);
  let hoRunning = $state<boolean>(false);
  let hoError = $state<string | null>(null);
  let hoResult = $state<HyperoptResponse | null>(null);
  let applyingEpoch = $state<number | null>(null);
  let applyFeedback = $state<{ tone: 'ok' | 'error'; text: string } | null>(null);

  let universePairs = $derived(
    (deskStore.snapshot?.universe ?? []).map((u) => ({
      key: `${u.symbol}:${u.market}`,
      symbol: u.symbol,
      market: u.market,
      label: `${u.symbol} · ${u.market === 'spot' ? 'Spot' : 'Futures'}`,
      primaryStrategy: u.strategies[0] ?? 'trend_momentum',
    })),
  );

  function parseSelectedPair(): { symbol: string; market: MarketKind } {
    const [sym, mkt] = selectedPairKey.split(':');
    return {
      symbol: sym || 'ETHUSDT',
      market: mkt === 'spot' ? 'spot' : 'futures',
    };
  }

  function handlePairChange() {
    const match = universePairs.find((p) => p.key === selectedPairKey);
    if (match) {
      strategy = match.primaryStrategy;
      feeBps = match.market === 'futures' ? 4 : 10;
    }
  }

  async function runBacktest(event?: SubmitEvent) {
    event?.preventDefault();
    const { symbol, market } = parseSelectedPair();
    btRunning = true;
    btError = null;
    try {
      btResult = await runBacktestApi({
        symbol,
        market,
        strategy,
        lookback_bars: Number(lookbackBars),
        stake_usdt: Number(stakeUsdt),
        fee_bps: Number(feeBps),
        stoploss_pct: Number(stoplossPct),
        trailing_stop: trailingStop,
        trailing_offset_pct: Number(trailingOffsetPct),
        minimal_roi_pct: Number(minimalRoiPct),
        enable_protections: enableProtections,
      });
    } catch (err) {
      btError = err instanceof Error ? err.message : 'Backtest failed';
    } finally {
      btRunning = false;
    }
  }

  async function runHyperopt(event?: SubmitEvent) {
    event?.preventDefault();
    const { symbol, market } = parseSelectedPair();
    hoRunning = true;
    hoError = null;
    applyFeedback = null;
    try {
      hoResult = await runHyperoptApi({
        symbol,
        market,
        strategy,
        lookback_bars: Number(lookbackBars),
        stake_usdt: Number(stakeUsdt),
        loss_function: lossFunction,
        epochs: Number(epochs),
        enable_protections: enableProtections,
      });
    } catch (err) {
      hoError = err instanceof Error ? err.message : 'Hyperopt failed';
    } finally {
      hoRunning = false;
    }
  }

  async function applyEpochToConfig(epoch: HyperoptEpochDto) {
    applyingEpoch = epoch.epoch;
    applyFeedback = null;
    try {
      const current = await fetchConfig();
      const merged = structuredClone(current.config);
      merged.strategies = {
        ...merged.strategies,
        ...epoch.strategy_patch,
      };
      await saveConfig(merged);
      await deskStore.refreshSnapshot();
      applyFeedback = {
        tone: 'ok',
        text: `Applied Epoch #${epoch.epoch} (${epoch.params_summary}) to live bot configuration.`,
      };
    } catch (err) {
      applyFeedback = {
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to apply hyperopt parameters',
      };
    } finally {
      applyingEpoch = null;
    }
  }

  function formatSignedUsd(value: number): string {
    const abs = Math.abs(value).toFixed(2);
    return value > 0 ? `+$${abs}` : value < 0 ? `-$${abs}` : '$0.00';
  }

  function formatSignedStrUsd(raw: string): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    return formatSignedUsd(n);
  }

  function pnlColor(value: number): string {
    if (value > 0) return 'var(--semantic-pine)';
    if (value < 0) return 'var(--semantic-carmine)';
    return 'var(--ink-muted)';
  }

  function formatUnixTime(sec: number): string {
    const d = new Date(sec * 1000);
    return d.toLocaleString('en-GB', {
      hour12: false,
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function formatExitReason(reason: BacktestExitReason): string {
    switch (reason) {
      case 'roi':
        return 'Minimal ROI';
      case 'trailing_stop':
        return 'Trailing stop';
      case 'stop_loss':
        return 'Stop loss';
      case 'signal':
        return 'Strategy signal';
      case 'end_of_range':
        return 'End of range';
    }
  }

  onMount(() => {
    if (universePairs.length > 0 && !universePairs.some((p) => p.key === selectedPairKey)) {
      selectedPairKey = universePairs[0].key;
      handlePairChange();
    }
    void runBacktest();
  });
</script>

<div class="space-y-4">
  <!-- Header & Mode Switcher -->
  <section class="ledger-panel p-4 sm:px-5" aria-label="Strategy lab header">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
          Strategy lab · Backtesting &amp; Hyperopt
        </h1>
        <p class="mt-0.5 text-[12.5px]" style="color: var(--ink-muted);">
          Historical OHLCV simulation with ROI targets, trailing stop-loss, Freqtrade protections, and parameter optimization.
        </p>
      </div>

      <div
        class="inline-flex shrink-0 items-center gap-1 rounded-[4px] border p-1"
        style="border-color: var(--border-hairline); background-color: var(--bg-well);"
        role="tablist"
        aria-label="Strategy lab workspace"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'backtest'}
          class="whitespace-nowrap rounded-[3px] px-3 py-1.5 text-[13px] font-medium transition-colors"
          style="
            background-color: {activeTab === 'backtest' ? 'var(--bg-ledger)' : 'transparent'};
            color: {activeTab === 'backtest' ? 'var(--ink-primary)' : 'var(--ink-muted)'};
          "
          onclick={() => (activeTab = 'backtest')}
        >
          Backtesting
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'hyperopt'}
          class="whitespace-nowrap rounded-[3px] px-3 py-1.5 text-[13px] font-medium transition-colors"
          style="
            background-color: {activeTab === 'hyperopt' ? 'var(--bg-ledger)' : 'transparent'};
            color: {activeTab === 'hyperopt' ? 'var(--ink-primary)' : 'var(--ink-muted)'};
          "
          onclick={() => (activeTab = 'hyperopt')}
        >
          Hyperopt
        </button>
      </div>
    </div>
  </section>

  {#if activeTab === 'backtest'}
    <!-- Backtest Configuration Form -->
    <form class="ledger-panel p-4 sm:p-5" onsubmit={runBacktest} aria-label="Backtest configuration">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <div class="lg:col-span-2">
          <label for="bt-pair" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Pair &amp; market
          </label>
          <select
            id="bt-pair"
            class="input-ledger"
            bind:value={selectedPairKey}
            onchange={handlePairChange}
          >
            {#if universePairs.length === 0}
              <option value="ETHUSDT:futures">ETHUSDT · Futures</option>
              <option value="BTCUSDT:spot">BTCUSDT · Spot</option>
            {:else}
              {#each universePairs as p (p.key)}
                <option value={p.key}>{p.label}</option>
              {/each}
            {/if}
          </select>
        </div>

        <div>
          <label for="bt-strategy" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Strategy
          </label>
          <select id="bt-strategy" class="input-ledger" bind:value={strategy}>
            <option value="trend_momentum">Trend</option>
            <option value="grid">Grid</option>
            <option value="smart_dca">Smart DCA</option>
          </select>
        </div>

        <div>
          <label for="bt-bars" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Lookback bars
          </label>
          <select id="bt-bars" class="input-ledger num" bind:value={lookbackBars}>
            <option value={120}>120 bars</option>
            <option value={200}>200 bars</option>
            <option value={320}>320 bars</option>
            <option value={400}>400 bars</option>
          </select>
        </div>

        <div>
          <label for="bt-stake" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Stake (USDT)
          </label>
          <input id="bt-stake" type="number" min="10" step="10" class="input-ledger num" bind:value={stakeUsdt} />
        </div>

        <div>
          <label for="bt-fee" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Fee (bps)
          </label>
          <input id="bt-fee" type="number" min="0" max="50" step="1" class="input-ledger num" bind:value={feeBps} />
        </div>
      </div>

      <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
        <div>
          <label for="bt-sl" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Stop-loss (%)
          </label>
          <input id="bt-sl" type="number" min="0.2" max="50" step="0.1" class="input-ledger num" bind:value={stoplossPct} />
        </div>

        <div>
          <label for="bt-roi" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Minimal ROI (%)
          </label>
          <input id="bt-roi" type="number" min="0.2" max="100" step="0.1" class="input-ledger num" bind:value={minimalRoiPct} />
        </div>

        <div>
          <label for="bt-trail-offset" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Trailing offset (%)
          </label>
          <input
            id="bt-trail-offset"
            type="number"
            min="0.1"
            max="20"
            step="0.1"
            class="input-ledger num"
            disabled={!trailingStop}
            bind:value={trailingOffsetPct}
          />
        </div>

        <div class="flex flex-col gap-2 pb-1 lg:col-span-2">
          <div class="flex flex-wrap items-center gap-5">
            <label class="inline-flex cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" bind:checked={trailingStop} />
              <span>Trailing stop</span>
            </label>
            <label class="inline-flex cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" bind:checked={enableProtections} />
              <span>Enable protections</span>
            </label>
          </div>
        </div>

        <div class="flex justify-end">
          <button type="submit" class="btn-ledger btn-primary w-full sm:w-auto" disabled={btRunning}>
            {btRunning ? 'Running backtest...' : 'Run backtest'}
          </button>
        </div>
      </div>
    </form>

    {#if btError}
      <div class="ledger-panel p-4 text-[13px]" style="border-color: var(--semantic-carmine); color: var(--semantic-carmine);" role="alert">
        {btError}
      </div>
    {/if}

    {#if btResult}
      {@const m = btResult.metrics}
      <!-- Backtest Tear Sheet -->
      <section class="ledger-panel p-4 sm:p-5" aria-label="Backtest results" data-testid="backtest-results">
        <div
          class="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3"
          style="border-color: var(--border-hairline);"
        >
          <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
            {btResult.request.symbol} · {formatStrategyName(btResult.request.strategy)} backtest summary
          </h2>
          <span class="num text-[12px]" style="color: var(--ink-muted);">
            {btResult.bars_evaluated} bars · {btResult.interval_secs}s interval ·
            ROI {m.exit_reasons.roi} · Trail {m.exit_reasons.trailing_stop} · Stop {m.exit_reasons.stop_loss} · Signal {m.exit_reasons.signal}
          </span>
        </div>

        <div class="mt-3.5 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Net profit</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: {pnlColor(m.net_profit_usdt)};">
              {formatSignedUsd(m.net_profit_usdt)}
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Return</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: {pnlColor(m.total_return_pct)};">
              {m.total_return_pct >= 0 ? '+' : ''}{m.total_return_pct.toFixed(2)}%
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Trades</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: var(--ink-primary);">
              {m.total_trades}
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Win rate</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: var(--ink-primary);">
              {m.win_rate_pct.toFixed(1)}%
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Profit factor</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: var(--ink-primary);">
              {m.profit_factor.toFixed(2)}
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Sharpe</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: var(--ink-primary);">
              {m.sharpe_ratio.toFixed(2)}
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Max drawdown</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: var(--ink-primary);">
              {m.max_drawdown_pct.toFixed(2)}%
            </div>
          </div>
          <div>
            <div class="text-[12px]" style="color: var(--ink-muted);">Guard locks</div>
            <div class="num mt-0.5 text-[17px] font-semibold" style="color: {m.protection_lockouts > 0 ? 'var(--semantic-ochre)' : 'var(--ink-primary)'};">
              {m.protection_lockouts}
            </div>
          </div>
        </div>

        <div class="mt-4">
          <EquityChart
            points={btResult.equity_curve}
            initialBalance={m.initial_balance_usdt}
            symbol={btResult.request.symbol}
          />
        </div>

        <!-- Simulated trades table -->
        <div class="mt-4">
          <div class="mb-2 flex items-baseline justify-between">
            <h3 class="text-[14px] font-semibold" style="color: var(--ink-primary);">
              Simulated trades
            </h3>
            <span class="num text-[12px]" style="color: var(--ink-muted);">
              Avg hold {m.avg_duration_bars} bars · {m.wins}W / {m.losses}L
            </span>
          </div>

          {#if btResult.trades.length === 0}
            <div
              class="rounded-[4px] border px-4 py-6 text-center text-[13px]"
              style="border-color: var(--border-hairline); color: var(--ink-muted);"
            >
              No trades triggered under these parameters. Try expanding lookback bars or loosening stop/ROI thresholds.
            </div>
          {:else}
            <div
              class="overflow-x-auto rounded-[4px] border"
              style="border-color: var(--border-hairline);"
            >
              <table class="w-full border-collapse text-left text-[12.5px]">
                <thead>
                  <tr
                    class="border-b"
                    style="border-color: var(--border-hairline); color: var(--ink-muted);"
                  >
                    <th class="px-3 py-2 font-medium">Entry</th>
                    <th class="px-3 py-2 font-medium">Exit</th>
                    <th class="px-3 py-2 font-medium">Side</th>
                    <th class="px-3 py-2 text-right font-medium">Entry price</th>
                    <th class="px-3 py-2 text-right font-medium">Exit price</th>
                    <th class="px-3 py-2 text-right font-medium">Qty</th>
                    <th class="px-3 py-2 font-medium">Exit reason</th>
                    <th class="px-3 py-2 text-right font-medium">Bars</th>
                    <th class="px-3 py-2 text-right font-medium">PnL</th>
                  </tr>
                </thead>
                <tbody class="divide-y" style="border-color: var(--border-hairline);">
                  {#each btResult.trades.slice(0, 25) as tr (tr.id)}
                    {@const pnlNum = Number(tr.pnl_usdt)}
                    <tr style="border-color: var(--border-hairline);">
                      <td class="num px-3 py-2" style="color: var(--ink-muted);">
                        {formatUnixTime(tr.entry_time)}
                      </td>
                      <td class="num px-3 py-2" style="color: var(--ink-muted);">
                        {formatUnixTime(tr.exit_time)}
                      </td>
                      <td
                        class="px-3 py-2 font-semibold"
                        style="color: {tr.side === 'long'
                          ? 'var(--semantic-pine)'
                          : 'var(--semantic-carmine)'};"
                      >
                        {tr.side === 'long' ? 'Long' : 'Short'}
                      </td>
                      <td class="num px-3 py-2 text-right" style="color: var(--ink-primary);">
                        {tr.entry_price}
                      </td>
                      <td class="num px-3 py-2 text-right" style="color: var(--ink-primary);">
                        {tr.exit_price}
                      </td>
                      <td class="num px-3 py-2 text-right" style="color: var(--ink-muted);">
                        {tr.qty}
                      </td>
                      <td class="px-3 py-2" style="color: var(--ink-primary);">
                        {formatExitReason(tr.exit_reason)}
                      </td>
                      <td class="num px-3 py-2 text-right" style="color: var(--ink-muted);">
                        {tr.duration_bars}
                      </td>
                      <td
                        class="num px-3 py-2 text-right font-medium"
                        style="color: {pnlColor(pnlNum)};"
                      >
                        {formatSignedStrUsd(tr.pnl_usdt)} ({tr.pnl_pct}%)
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </div>
      </section>
    {/if}
  {:else}
    <!-- Hyperopt Parameter Optimizer -->
    <form class="ledger-panel p-4 sm:p-5" onsubmit={runHyperopt} aria-label="Hyperopt configuration">
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
        <div class="lg:col-span-2">
          <label for="ho-pair" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Pair &amp; market
          </label>
          <select
            id="ho-pair"
            class="input-ledger"
            bind:value={selectedPairKey}
            onchange={handlePairChange}
          >
            {#if universePairs.length === 0}
              <option value="ETHUSDT:futures">ETHUSDT · Futures</option>
              <option value="BTCUSDT:spot">BTCUSDT · Spot</option>
            {:else}
              {#each universePairs as p (p.key)}
                <option value={p.key}>{p.label}</option>
              {/each}
            {/if}
          </select>
        </div>

        <div>
          <label for="ho-strategy" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Strategy space
          </label>
          <select id="ho-strategy" class="input-ledger" bind:value={strategy}>
            <option value="trend_momentum">Trend (EMA / RSI)</option>
            <option value="grid">Grid (Spacing / Levels)</option>
            <option value="smart_dca">Smart DCA (Step / TP)</option>
          </select>
        </div>

        <div class="lg:col-span-2">
          <label for="ho-loss" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Hyperopt loss function
          </label>
          <select id="ho-loss" class="input-ledger" bind:value={lossFunction}>
            <option value="SharpeHyperOptLoss">SharpeHyperOptLoss</option>
            <option value="SortinoHyperOptLoss">SortinoHyperOptLoss</option>
            <option value="ProfitDrawDownHyperOptLoss">ProfitDrawDownHyperOptLoss</option>
            <option value="OnlyProfitHyperOptLoss">OnlyProfitHyperOptLoss</option>
          </select>
        </div>

        <div>
          <label for="ho-epochs" class="mb-1 block text-[12px] font-medium" style="color: var(--ink-muted);">
            Epochs
          </label>
          <select id="ho-epochs" class="input-ledger num" bind:value={epochs}>
            <option value={12}>12 epochs</option>
            <option value={24}>24 epochs</option>
            <option value={36}>36 epochs</option>
          </select>
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
        <label class="inline-flex cursor-pointer items-center gap-2 text-[13px]">
          <input type="checkbox" bind:checked={enableProtections} />
          <span>Evaluate with protections enabled</span>
        </label>

        <button type="submit" class="btn-ledger btn-primary" disabled={hoRunning}>
          {hoRunning ? 'Optimizing epochs...' : 'Run hyperopt'}
        </button>
      </div>
    </form>

    {#if hoError}
      <div class="ledger-panel p-4 text-[13px]" style="border-color: var(--semantic-carmine); color: var(--semantic-carmine);" role="alert">
        {hoError}
      </div>
    {/if}

    {#if applyFeedback}
      <div
        class="ledger-panel px-4 py-3 text-[13px]"
        style="
          border-color: {applyFeedback.tone === 'ok'
            ? 'var(--semantic-pine)'
            : 'var(--semantic-carmine)'};
          color: {applyFeedback.tone === 'ok'
            ? 'var(--semantic-pine)'
            : 'var(--semantic-carmine)'};
        "
        role="status"
        data-testid="hyperopt-apply-status"
      >
        {applyFeedback.text}
      </div>
    {/if}

    {#if hoResult}
      <section class="ledger-panel overflow-hidden" aria-label="Hyperopt results" data-testid="hyperopt-results">
        <div
          class="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
          style="border-color: var(--border-hairline);"
        >
          <div>
            <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
              Top ranked epochs · {hoResult.request.loss_function}
            </h2>
            {#if hoResult.best_epoch}
              <div class="mt-0.5 text-[12.5px]" style="color: var(--ink-muted);">
                Best: Epoch #{hoResult.best_epoch.epoch} ({hoResult.best_epoch.params_summary})
              </div>
            {/if}
          </div>

          {#if hoResult.best_epoch}
            {@const best = hoResult.best_epoch}
            <button
              type="button"
              class="btn-ledger btn-primary"
              disabled={applyingEpoch !== null}
              onclick={() => applyEpochToConfig(best)}
            >
              {applyingEpoch === best.epoch ? 'Applying...' : 'Apply best to live config'}
            </button>
          {/if}
        </div>

        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr
                class="border-b"
                style="border-color: var(--border-hairline); color: var(--ink-muted);"
              >
                <th class="py-2.5 pl-4 pr-3 font-medium">Rank</th>
                <th class="px-3 py-2.5 font-medium">Epoch</th>
                <th class="px-3 py-2.5 text-right font-medium">Objective loss</th>
                <th class="px-3 py-2.5 text-right font-medium">Trades</th>
                <th class="px-3 py-2.5 text-right font-medium">Win rate</th>
                <th class="px-3 py-2.5 text-right font-medium">Net profit</th>
                <th class="px-3 py-2.5 text-right font-medium">Max DD</th>
                <th class="px-3 py-2.5 text-right font-medium">Sharpe</th>
                <th class="px-3 py-2.5 font-medium">Parameters</th>
                <th class="py-2.5 pl-3 pr-4 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y" style="border-color: var(--border-hairline);">
              {#each hoResult.epochs as ep (ep.epoch)}
                <tr
                  style="
                    border-color: var(--border-hairline);
                    background-color: {ep.rank === 1 ? 'var(--bg-well)' : 'transparent'};
                  "
                >
                  <td class="num py-2.5 pl-4 pr-3 font-semibold" style="color: var(--ink-primary);">
                    #{ep.rank}
                  </td>
                  <td class="num px-3 py-2.5" style="color: var(--ink-muted);">
                    {ep.epoch}
                  </td>
                  <td class="num px-3 py-2.5 text-right font-medium" style="color: var(--ink-primary);">
                    {ep.loss.toFixed(3)}
                  </td>
                  <td class="num px-3 py-2.5 text-right" style="color: var(--ink-primary);">
                    {ep.total_trades}
                  </td>
                  <td class="num px-3 py-2.5 text-right" style="color: var(--ink-primary);">
                    {ep.win_rate_pct.toFixed(1)}%
                  </td>
                  <td
                    class="num px-3 py-2.5 text-right font-medium"
                    style="color: {pnlColor(ep.net_profit_usdt)};"
                  >
                    {formatSignedUsd(ep.net_profit_usdt)}
                  </td>
                  <td class="num px-3 py-2.5 text-right" style="color: var(--ink-muted);">
                    {ep.max_drawdown_pct.toFixed(2)}%
                  </td>
                  <td class="num px-3 py-2.5 text-right" style="color: var(--ink-primary);">
                    {ep.sharpe_ratio.toFixed(2)}
                  </td>
                  <td class="mono px-3 py-2.5 text-[11.5px]" style="color: var(--ink-primary);">
                    {ep.params_summary}
                  </td>
                  <td class="py-2.5 pl-3 pr-4 text-right">
                    <button
                      type="button"
                      class="btn-ledger !min-h-[28px] !px-2.5 !py-1 !text-[12px]"
                      disabled={applyingEpoch !== null}
                      aria-label="Apply epoch {ep.epoch} parameters to config"
                      onclick={() => applyEpochToConfig(ep)}
                    >
                      {applyingEpoch === ep.epoch ? 'Applying...' : 'Apply'}
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    {:else}
      <div class="ledger-panel px-4 py-10 text-center text-[13.5px]" style="color: var(--ink-muted);">
        Select a strategy search space and loss function, then click <strong>Run hyperopt</strong> to evaluate candidate parameter epochs.
      </div>
    {/if}
  {/if}
</div>
