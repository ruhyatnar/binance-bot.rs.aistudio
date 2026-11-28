<script lang="ts">
  import { deskStore, pairKey } from '../lib/store.svelte';
  import type { UniverseItemDto } from '../lib/types';
  import CandleChart from './CandleChart.svelte';

  let { item }: { item: UniverseItemDto } = $props();

  let confirmingClose = $state(false);
  let forceEntryOpen = $state(false);
  let forceSide = $state<'long' | 'short'>('long');
  let forceOrderType = $state<'market' | 'limit'>('market');
  let forceStake = $state<number>(75);
  let forceLimitPrice = $state<string>('');

  let key = $derived(pairKey(item.symbol, item.market));
  let candlesData = $derived(deskStore.candlesByKey[key]);
  let candlesLoading = $derived(Boolean(deskStore.candlesLoading[key]));

  let closeBusy = $derived(deskStore.busyAction === `close_pair_${key}`);
  let cancelPairBusy = $derived(deskStore.busyAction === `cancel_pair_${key}`);
  let forceBusy = $derived(deskStore.busyAction === `force_entry_${key}`);
  let lockBusy = $derived(deskStore.busyAction === `lock_${item.symbol}_${item.market}`);

  let activeLock = $derived(
    (deskStore.snapshot?.protections?.locks ?? []).find(
      (l) =>
        (l.symbol === '*' || l.symbol === item.symbol) &&
        (l.market === '*' || l.market === item.market),
    ) ?? null,
  );

  $effect(() => {
    if (!item.position) {
      confirmingClose = false;
    }
    if (item.market === 'spot' && forceSide === 'short') {
      forceSide = 'long';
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

  async function handleForceEntry(event: SubmitEvent) {
    event.preventDefault();
    const ok = await deskStore.submitForceEntry({
      symbol: item.symbol,
      market: item.market,
      side: item.market === 'spot' ? 'long' : forceSide,
      stake_usdt: Number(forceStake),
      order_type: forceOrderType,
      limit_price: forceOrderType === 'limit' && forceLimitPrice ? Number(forceLimitPrice) : undefined,
    });
    if (ok) {
      forceEntryOpen = false;
    }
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

  <!-- Pair Actions: Force-entry, Lock pair, Cancel orders, Inline 2-step Close -->
  <div class="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn-ledger"
        aria-expanded={forceEntryOpen}
        onclick={() => {
          forceEntryOpen = !forceEntryOpen;
          if (forceEntryOpen && !forceLimitPrice) {
            forceLimitPrice = item.last_price;
          }
        }}
      >
        Force entry...
      </button>

      {#if activeLock}
        <button
          type="button"
          class="btn-ledger"
          style="border-color: var(--semantic-ochre); color: var(--semantic-ochre);"
          onclick={() => deskStore.removePairLock(activeLock.id)}
        >
          Unlock {item.symbol}
        </button>
      {:else}
        <button
          type="button"
          class="btn-ledger"
          disabled={lockBusy}
          onclick={() => deskStore.createPairLock(item.symbol, item.market, 30, 'Manual operator lock')}
        >
          {lockBusy ? 'Locking...' : 'Lock pair (30m)'}
        </button>
      {/if}

      <button
        type="button"
        class="btn-ledger"
        disabled={item.open_orders.length === 0 || cancelPairBusy}
        onclick={() => deskStore.cancelPairOrders(item.symbol, item.market)}
      >
        {cancelPairBusy ? 'Canceling pair orders...' : 'Cancel pair orders'}
      </button>
    </div>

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

  {#if forceEntryOpen}
    <form
      class="mt-3 rounded-[4px] border px-3.5 py-3"
      style="background-color: var(--bg-ledger); border-color: var(--accent-cobalt);"
      onsubmit={handleForceEntry}
      aria-label="Force entry order for {item.symbol}"
    >
      <div class="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
        <span class="text-[13px] font-semibold" style="color: var(--ink-primary);">
          Force entry · {item.symbol} ({item.market === 'spot' ? 'Spot' : 'Futures'})
        </span>
        <span class="text-[12px]" style="color: var(--ink-muted);">
          Checked against Pair Locks &amp; BotRiskManager caps
        </span>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <div>
          <label for="fe-side-{key}" class="mb-1 block text-[11.5px] font-medium" style="color: var(--ink-muted);">
            Side
          </label>
          <select id="fe-side-{key}" class="input-ledger" bind:value={forceSide}>
            <option value="long">Long (Buy)</option>
            {#if item.market === 'futures'}
              <option value="short">Short (Sell)</option>
            {/if}
          </select>
        </div>

        <div>
          <label for="fe-type-{key}" class="mb-1 block text-[11.5px] font-medium" style="color: var(--ink-muted);">
            Order type
          </label>
          <select id="fe-type-{key}" class="input-ledger" bind:value={forceOrderType}>
            <option value="market">Market</option>
            <option value="limit">Limit</option>
          </select>
        </div>

        <div>
          <label for="fe-stake-{key}" class="mb-1 block text-[11.5px] font-medium" style="color: var(--ink-muted);">
            Stake (USDT)
          </label>
          <input
            id="fe-stake-{key}"
            type="number"
            min="5"
            step="5"
            class="input-ledger num"
            bind:value={forceStake}
          />
        </div>

        {#if forceOrderType === 'limit'}
          <div>
            <label for="fe-limit-{key}" class="mb-1 block text-[11.5px] font-medium" style="color: var(--ink-muted);">
              Limit price
            </label>
            <input
              id="fe-limit-{key}"
              type="text"
              class="input-ledger num"
              bind:value={forceLimitPrice}
            />
          </div>
        {:else}
          <div class="text-[12px] pb-1.5" style="color: var(--ink-muted);">
            Est. price <span class="num font-medium" style="color: var(--ink-primary);">{formatNumber(item.last_price)}</span>
          </div>
        {/if}

        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="btn-ledger"
            disabled={forceBusy}
            onclick={() => (forceEntryOpen = false)}
          >
            Cancel
          </button>
          <button type="submit" class="btn-ledger btn-primary" disabled={forceBusy}>
            {forceBusy ? 'Submitting...' : 'Submit entry'}
          </button>
        </div>
      </div>
    </form>
  {/if}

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
