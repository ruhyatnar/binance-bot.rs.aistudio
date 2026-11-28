<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchHistory } from '../lib/api';
  import { formatStrategyName } from '../lib/validation';
  import type { HistoryResponse, MarketKind } from '../lib/types';

  let history = $state<HistoryResponse | null>(null);
  let loading = $state<boolean>(true);
  let error = $state<string | null>(null);

  let symbolQuery = $state<string>('');
  let marketFilter = $state<'' | MarketKind>('');
  let strategyFilter = $state<string>('');

  async function loadHistory() {
    loading = true;
    error = null;
    try {
      history = await fetchHistory({
        symbol: symbolQuery.trim() || undefined,
        market: marketFilter || undefined,
        strategy: strategyFilter || undefined,
        limit: 100,
      });
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load execution history';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadHistory();
  });

  function formatTimestamp(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-GB', {
      hour12: false,
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function pnlColor(raw: string): string {
    const n = Number(raw);
    if (n > 0) return 'var(--semantic-pine)';
    if (n < 0) return 'var(--semantic-carmine)';
    return 'var(--ink-muted)';
  }

  function formatSignedUsd(raw: string): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    if (n === 0) return '$0.00';
    const abs = Math.abs(n).toFixed(2);
    return n > 0 ? `+$${abs}` : `-$${abs}`;
  }

  function formatOrigin(strategy: string, cidLabel: string): string {
    const stratLabel = formatStrategyName(strategy);
    if (stratLabel.toLowerCase() === cidLabel.toLowerCase()) {
      return stratLabel;
    }
    return `${stratLabel} · ${cidLabel}`;
  }
</script>

<div class="space-y-4">
  <!-- Session TearSheet Summary Strip -->
  <section class="ledger-panel p-4 sm:px-5" aria-label="Session tear sheet summary">
    <div class="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b" style="border-color: var(--border-hairline);">
      <h1 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
        Session tear sheet
      </h1>
      <span class="text-[12px]" style="color: var(--ink-muted);">barter::statistic (Daily)</span>
    </div>

    {#if history}
      {@const ts = history.tear_sheet}
      <div class="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Total trades</div>
          <div class="num mt-0.5 text-[18px] font-semibold" style="color: var(--ink-primary);">
            {ts.total_trades}
          </div>
        </div>
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Win rate</div>
          <div class="num mt-0.5 text-[18px] font-semibold" style="color: var(--ink-primary);">
            {ts.win_rate.toFixed(1)}%
          </div>
        </div>
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Profit factor</div>
          <div class="num mt-0.5 text-[18px] font-semibold" style="color: var(--ink-primary);">
            {ts.profit_factor.toFixed(2)}
          </div>
        </div>
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Sharpe ratio</div>
          <div class="num mt-0.5 text-[18px] font-semibold" style="color: var(--ink-primary);">
            {ts.sharpe_ratio.toFixed(2)}
          </div>
        </div>
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Sortino ratio</div>
          <div class="num mt-0.5 text-[18px] font-semibold" style="color: var(--ink-primary);">
            {ts.sortino_ratio.toFixed(2)}
          </div>
        </div>
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Max drawdown</div>
          <div class="num mt-0.5 text-[18px] font-semibold" style="color: var(--ink-primary);">
            {ts.max_drawdown_pct.toFixed(2)}%
          </div>
        </div>
        <div>
          <div class="text-[12px]" style="color: var(--ink-muted);">Realized PnL</div>
          <div
            class="num mt-0.5 text-[18px] font-semibold"
            style="color: {pnlColor(ts.realized_pnl_usdt)};"
          >
            {formatSignedUsd(ts.realized_pnl_usdt)}
          </div>
        </div>
      </div>
    {:else if loading}
      <div class="py-5 text-[13px]" style="color: var(--ink-muted);">Loading tear sheet metrics...</div>
    {/if}
  </section>

  <!-- Filterable Fills Ledger -->
  <section class="ledger-panel overflow-hidden" aria-label="Execution fills history">
    <div
      class="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
      style="border-color: var(--border-hairline);"
    >
      <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">Execution fills</h2>

      <form
        class="flex flex-wrap items-center gap-2"
        onsubmit={(e) => {
          e.preventDefault();
          void loadHistory();
        }}
      >
        <label class="sr-only" for="history-symbol">Filter by symbol</label>
        <input
          id="history-symbol"
          type="text"
          class="input-ledger !w-[140px]"
          placeholder="Symbol (BTCUSDT)"
          bind:value={symbolQuery}
          oninput={() => void loadHistory()}
        />

        <label class="sr-only" for="history-market">Filter by market</label>
        <select
          id="history-market"
          class="input-ledger !w-[130px]"
          bind:value={marketFilter}
          onchange={() => void loadHistory()}
        >
          <option value="">All markets</option>
          <option value="spot">Spot</option>
          <option value="futures">Futures</option>
        </select>

        <label class="sr-only" for="history-strategy">Filter by strategy</label>
        <select
          id="history-strategy"
          class="input-ledger !w-[150px]"
          bind:value={strategyFilter}
          onchange={() => void loadHistory()}
        >
          <option value="">All strategies</option>
          <option value="trend_momentum">Trend</option>
          <option value="grid">Grid</option>
          <option value="smart_dca">Smart DCA</option>
          <option value="force_entry">Force entry</option>
          <option value="manual_close">Manual close</option>
        </select>
      </form>
    </div>

    {#if error}
      <div class="px-4 py-6 text-[13px]" style="color: var(--semantic-carmine);">{error}</div>
    {:else if loading && !history}
      <div class="px-4 py-8 text-[13px]" style="color: var(--ink-muted);">Loading fills...</div>
    {:else if history && history.fills.length === 0}
      <div class="px-4 py-10 text-center text-[13.5px]" style="color: var(--ink-muted);">
        No execution fills match the active filters.
      </div>
    {:else if history}
      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-left">
          <thead>
            <tr
              class="border-b text-[12px] font-medium"
              style="border-color: var(--border-hairline); color: var(--ink-muted);"
            >
              <th class="py-2.5 pl-4 pr-3 font-medium">Time</th>
              <th class="px-3 py-2.5 font-medium">Pair</th>
              <th class="px-3 py-2.5 font-medium">Market</th>
              <th class="px-3 py-2.5 font-medium">Origin</th>
              <th class="px-3 py-2.5 font-medium">Side</th>
              <th class="px-3 py-2.5 text-right font-medium">Price</th>
              <th class="px-3 py-2.5 text-right font-medium">Qty</th>
              <th class="px-3 py-2.5 text-right font-medium">Notional</th>
              <th class="px-3 py-2.5 text-right font-medium">Fee</th>
              <th class="py-2.5 pl-3 pr-4 text-right font-medium">Realized PnL</th>
            </tr>
          </thead>
          <tbody class="divide-y" style="border-color: var(--border-hairline);">
            {#each history.fills as fill (fill.id)}
              <tr style="border-color: var(--border-hairline);">
                <td class="num py-2.5 pl-4 pr-3 text-[12.5px]" style="color: var(--ink-muted);">
                  {formatTimestamp(fill.ts)}
                </td>
                <td class="px-3 py-2.5 font-semibold" style="color: var(--ink-primary);">
                  {fill.symbol}
                </td>
                <td class="px-3 py-2.5 text-[13px]" style="color: var(--ink-muted);">
                  {fill.market === 'spot' ? 'Spot' : 'Futures'}
                </td>
                <td class="px-3 py-2.5">
                  <div class="text-[13px]" style="color: var(--ink-primary);">
                    {formatOrigin(fill.strategy, fill.cid_label)}
                  </div>
                  <div class="mono text-[11px]" style="color: var(--ink-muted);">
                    {fill.client_order_id}
                  </div>
                </td>
                <td
                  class="px-3 py-2.5 font-semibold"
                  style="color: {fill.side === 'buy'
                    ? 'var(--semantic-pine)'
                    : 'var(--semantic-carmine)'};"
                >
                  {fill.side === 'buy' ? 'Buy' : 'Sell'}
                </td>
                <td class="num px-3 py-2.5 text-right" style="color: var(--ink-primary);">
                  {fill.price}
                </td>
                <td class="num px-3 py-2.5 text-right" style="color: var(--ink-primary);">
                  {fill.qty}
                </td>
                <td class="num px-3 py-2.5 text-right" style="color: var(--ink-muted);">
                  ${fill.notional_usdt}
                </td>
                <td class="num px-3 py-2.5 text-right" style="color: var(--ink-muted);">
                  ${fill.fee_usdt}
                </td>
                <td
                  class="num py-2.5 pl-3 pr-4 text-right font-medium"
                  style="color: {pnlColor(fill.realized_pnl_usdt)};"
                >
                  {fill.realized_pnl_usdt === '0.00' ? '—' : formatSignedUsd(fill.realized_pnl_usdt)}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</div>
