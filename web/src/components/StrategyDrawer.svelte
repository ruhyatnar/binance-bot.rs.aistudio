<script lang="ts">
  import { deskStore, pairKey } from '../lib/store.svelte';
  import type { UniverseItemDto } from '../lib/types';
  import CandleChart from './CandleChart.svelte';

  let { item }: { item: UniverseItemDto } = $props();

  let confirmingClose = $state(false);

  let key = $derived(pairKey(item.symbol, item.market));
  let candlesData = $derived(deskStore.candlesByKey[key]);
  let candlesLoading = $derived(Boolean(deskStore.candlesLoading[key]));

  let closeBusy = $derived(deskStore.busyAction === `close_pair_${key}`);
  let cancelPairBusy = $derived(deskStore.busyAction === `cancel_pair_${key}`);

  $effect(() => {
    if (!item.position) {
      confirmingClose = false;
    }
  });

  function formatNumber(raw: string): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    const decimals = raw.includes('.') ? raw.split('.')[1].length : 2;
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  }

  function orderStatusLabel(status: string): string {
    if (status === 'cancel_in_flight') return 'Cancel in flight';
    if (status === 'open_in_flight') return 'Submitting';
    return 'Resting';
  }

  async function handleConfirmClose() {
    await deskStore.closePairPosition(item.symbol, item.market);
    confirmingClose = false;
  }
</script>

<div class="drawer-shell px-4 py-4 sm:px-5" data-testid="strategy-drawer">
  <!-- Interactive Lightweight Chart -->
  {#if candlesLoading && !candlesData}
    <div
      class="flex h-[250px] items-center justify-center rounded-[4px] border text-[13px]"
      style="background-color: var(--bg-ledger); border-color: var(--border-hairline); color: var(--ink-muted);"
    >
      Loading {item.symbol} candles and strategy overlays...
    </div>
  {:else if candlesData}
    <CandleChart data={candlesData} />
  {:else}
    <div
      class="flex h-[180px] items-center justify-center rounded-[4px] border text-[13px]"
      style="background-color: var(--bg-ledger); border-color: var(--border-hairline); color: var(--ink-muted);"
    >
      Candle history unavailable for {item.symbol}.
    </div>
  {/if}

  <!-- Strategy state & Position summary -->
  <div
    class="mt-3 flex flex-wrap items-center justify-between gap-3 border-b pb-3 text-[13px]"
    style="border-color: var(--border-hairline);"
  >
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span>
        <span style="color: var(--ink-muted);">Strategy state:</span>
        <strong class="ml-1 font-medium" style="color: var(--ink-primary);">
          {item.strategy_telemetry.summary}
        </strong>
      </span>
      {#if item.position}
        <span class="num">
          <span style="color: var(--ink-muted);">Avg entry:</span>
          <strong class="ml-1 font-medium" style="color: var(--ink-primary);">
            {formatNumber(item.position.entry_price)}
          </strong>
        </span>
      {/if}
    </div>
    <span class="num text-[12px]" style="color: var(--ink-muted);">
      24h change {item.price_change_24h_pct}%
    </span>
  </div>

  <!-- Resting orders -->
  <div class="mt-3">
    <div class="mb-2 flex items-center justify-between">
      <h3 class="text-[13px] font-semibold" style="color: var(--ink-primary);">Resting orders</h3>
      <span class="num text-[12px]" style="color: var(--ink-muted);">
        {item.open_orders.length} active
      </span>
    </div>

    {#if item.open_orders.length === 0}
      <div
        class="rounded-[4px] border px-3 py-3 text-[12.5px]"
        style="background-color: var(--bg-ledger); border-color: var(--border-hairline); color: var(--ink-muted);"
      >
        No resting orders on {item.symbol} {item.market === 'spot' ? 'Spot' : 'Futures'}.
      </div>
    {:else}
      <div
        class="overflow-x-auto rounded-[4px] border"
        style="background-color: var(--bg-ledger); border-color: var(--border-hairline);"
      >
        <table class="w-full border-collapse text-left text-[12.5px]">
          <thead>
            <tr
              class="border-b"
              style="border-color: var(--border-hairline); color: var(--ink-muted);"
            >
              <th class="px-3 py-2 font-medium">Side</th>
              <th class="px-3 py-2 text-right font-medium">Qty</th>
              <th class="px-3 py-2 text-right font-medium">Price</th>
              <th class="px-3 py-2 font-medium">Origin</th>
              <th class="px-3 py-2 font-medium">Status</th>
              <th class="px-3 py-2 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y" style="border-color: var(--border-hairline);">
            {#each item.open_orders as ord (ord.order_id)}
              <tr style="border-color: var(--border-hairline);">
                <td
                  class="px-3 py-2 font-semibold"
                  style="color: {ord.side === 'buy'
                    ? 'var(--semantic-pine)'
                    : 'var(--semantic-carmine)'};"
                >
                  {ord.side === 'buy' ? 'Buy' : 'Sell'}
                </td>
                <td class="num px-3 py-2 text-right" style="color: var(--ink-primary);">
                  {ord.qty}
                </td>
                <td class="num px-3 py-2 text-right font-medium" style="color: var(--ink-primary);">
                  {ord.price}
                </td>
                <td class="px-3 py-2">
                  <div style="color: var(--ink-primary);">{ord.cid_label}</div>
                  <div
                    class="mono text-[11px]"
                    style="color: var(--ink-muted);"
                    title="Raw client_order_id"
                  >
                    {ord.client_order_id}
                  </div>
                </td>
                <td
                  class="px-3 py-2"
                  style="color: {ord.status === 'cancel_in_flight'
                    ? 'var(--semantic-ochre)'
                    : 'var(--ink-muted)'};"
                >
                  {orderStatusLabel(ord.status)}
                </td>
                <td class="px-3 py-2 text-right">
                  <button
                    type="button"
                    class="btn-ledger !min-h-[28px] !px-2.5 !py-1 !text-[12px]"
                    disabled={deskStore.busyAction === `cancel_${ord.order_id}`}
                    aria-label="Cancel {ord.side} order {ord.order_id} on {item.symbol}"
                    onclick={() => deskStore.cancelOrderById(item.symbol, item.market, ord.order_id)}
                  >
                    {deskStore.busyAction === `cancel_${ord.order_id}` ? 'Canceling...' : 'Cancel'}
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>

  <!-- Pair Actions + Inline 2-step Close Confirmation -->
  <div class="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
    <button
      type="button"
      class="btn-ledger"
      disabled={item.open_orders.length === 0 || cancelPairBusy}
      onclick={() => deskStore.cancelPairOrders(item.symbol, item.market)}
    >
      {cancelPairBusy ? 'Canceling pair orders...' : 'Cancel pair orders'}
    </button>

    {#if item.position}
      <button
        type="button"
        class="btn-ledger btn-danger"
        disabled={closeBusy}
        aria-expanded={confirmingClose}
        onclick={() => (confirmingClose = !confirmingClose)}
      >
        Close position...
      </button>
    {:else}
      <span class="text-[12.5px]" style="color: var(--ink-muted);">Position is flat</span>
    {/if}
  </div>

  {#if confirmingClose && item.position}
    {@const activePos = item.position}
    <div
      class="mt-3 flex flex-col gap-2.5 rounded-[4px] border px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
      style="background-color: var(--bg-ledger); border-color: var(--semantic-carmine);"
      role="region"
      aria-label="Confirm close position"
    >
      <div class="text-[13px]" style="color: var(--ink-primary);">
        Close
        <strong class="num font-semibold">
          {activePos?.qty ?? ''} {item.symbol} {activePos?.side ?? ''}
        </strong>
        at market ({item.market === 'spot' ? 'Spot' : 'Futures'})?
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          class="btn-ledger"
          disabled={closeBusy}
          onclick={() => (confirmingClose = false)}
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn-ledger btn-danger-solid"
          disabled={closeBusy}
          onclick={handleConfirmClose}
        >
          {closeBusy ? 'Closing...' : 'Confirm market close'}
        </button>
      </div>
    </div>
  {/if}
</div>
