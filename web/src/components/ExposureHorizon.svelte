<script lang="ts">
  import { deskStore } from '../lib/store.svelte';

  let confirmingFlatten = $state(false);

  let snapshot = $derived(deskStore.snapshot);
  let horizon = $derived(snapshot?.horizon);
  let session = $derived(snapshot?.session);

  let openPositionCount = $derived(
    snapshot ? snapshot.universe.filter((u) => u.position !== null).length : 0,
  );
  let restingOrderCount = $derived(
    snapshot ? snapshot.universe.reduce((sum, u) => sum + u.open_orders.length, 0) : 0,
  );

  let pnlNumber = $derived(horizon ? Number(horizon.session_pnl_usdt) : 0);
  let drawdownPct = $derived(horizon ? Number(horizon.daily_drawdown_pct) : 0);
  let maxDrawdownPct = $derived(horizon ? Number(horizon.max_daily_drawdown_pct) : 5);
  let drawdownFillPct = $derived(
    maxDrawdownPct > 0 ? Math.min(100, Math.max(0, (drawdownPct / maxDrawdownPct) * 100)) : 0,
  );

  function formatUsd(raw: string): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return '$0.00';
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  }

  function formatSignedUsd(raw: string): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return '$0.00';
    const abs = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Math.abs(n));
    return n > 0 ? `+${abs}` : n < 0 ? `-${abs}` : abs;
  }

  async function handleConfirmFlatten() {
    await deskStore.flattenAllPositions();
    confirmingFlatten = false;
  }
</script>

{#if horizon && session}
  <section class="ledger-panel px-4 py-4 sm:px-5" aria-label="Exposure and drawdown horizon">
    <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div class="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-3 lg:flex lg:items-center lg:gap-10">
        <!-- Net Equity -->
        <div class="min-w-0">
          <div class="text-[12px] font-medium" style="color: var(--ink-muted);">Net equity</div>
          <div
            class="num mt-0.5 text-[28px] font-semibold leading-tight tracking-[-0.02em]"
            style="color: var(--ink-primary);"
            data-testid="net-equity"
          >
            {formatUsd(horizon.net_equity_usdt)}
          </div>
        </div>

        <!-- Session PnL -->
        <div class="min-w-0">
          <div class="text-[12px] font-medium" style="color: var(--ink-muted);">Session PnL</div>
          <div
            class="num mt-1 text-[17px] font-semibold leading-tight"
            style="color: {pnlNumber >= 0 ? 'var(--semantic-pine)' : 'var(--semantic-carmine)'};"
          >
            {formatSignedUsd(horizon.session_pnl_usdt)}
            <span class="ml-1 text-[13px] font-medium">({horizon.session_pnl_pct}%)</span>
          </div>
        </div>

        <!-- Daily Drawdown Rail -->
        <div class="min-w-[200px] flex-1 max-w-[340px]">
          <div class="flex items-baseline justify-between gap-2 text-[12px]">
            <span class="font-medium" style="color: var(--ink-muted);">
              Daily drawdown rail
            </span>
            <span
              class="num font-medium"
              style="color: {horizon.drawdown_breached
                ? 'var(--semantic-carmine)'
                : 'var(--ink-primary)'};"
            >
              {horizon.daily_drawdown_pct}% / {horizon.max_daily_drawdown_pct}%
            </span>
          </div>
          <div
            class="ledger-well mt-2 h-2 w-full overflow-hidden"
            role="progressbar"
            aria-label="Daily drawdown usage"
            aria-valuenow={drawdownPct}
            aria-valuemin={0}
            aria-valuemax={maxDrawdownPct}
          >
            <div
              class="h-full transition-all duration-200"
              style="
                width: {drawdownFillPct}%;
                background-color: {horizon.drawdown_breached
                  ? 'var(--semantic-carmine)'
                  : drawdownFillPct >= 70
                    ? 'var(--semantic-ochre)'
                    : 'var(--accent-cobalt)'};
              "
            ></div>
          </div>
          {#if horizon.drawdown_breached}
            <div class="mt-1 text-[12px] font-medium" style="color: var(--semantic-carmine);">
              Drawdown cap reached — new entries blocked
            </div>
          {/if}
        </div>
      </div>

      <!-- Operational Controls -->
      <div class="flex flex-wrap items-center gap-2.5 lg:shrink-0">
        {#if !session.trading_enabled}
          <span
            class="mr-1 text-[12.5px] font-medium"
            style="color: var(--semantic-ochre);"
            data-testid="trading-paused-label"
          >
            Entries paused
          </span>
        {/if}

        <button
          type="button"
          class={session.trading_enabled ? 'btn-ledger' : 'btn-ledger btn-primary'}
          disabled={deskStore.busyAction === 'trading_state'}
          onclick={() => deskStore.toggleTradingState()}
        >
          {deskStore.busyAction === 'trading_state'
            ? 'Updating...'
            : session.trading_enabled
              ? 'Pause entries'
              : 'Resume entries'}
        </button>

        <button
          type="button"
          class="btn-ledger btn-danger"
          disabled={deskStore.busyAction === 'flatten_all'}
          onclick={() => (confirmingFlatten = !confirmingFlatten)}
          aria-expanded={confirmingFlatten}
        >
          Flatten all...
        </button>
      </div>
    </div>

    {#if confirmingFlatten}
      <div
        class="mt-3 flex flex-col gap-2.5 border-t pt-3 sm:flex-row sm:items-center sm:justify-between"
        style="border-color: var(--border-hairline);"
        role="region"
        aria-label="Confirm flatten all"
      >
        <div class="text-[13px]" style="color: var(--ink-primary);">
          <strong class="font-semibold" style="color: var(--semantic-carmine);">
            Confirm flatten all:
          </strong>
          Close {openPositionCount} open position{openPositionCount === 1 ? '' : 's'} at market and
          cancel {restingOrderCount} resting order{restingOrderCount === 1 ? '' : 's'} across Spot
          and Futures.
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <button
            type="button"
            class="btn-ledger"
            disabled={deskStore.busyAction === 'flatten_all'}
            onclick={() => (confirmingFlatten = false)}
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn-ledger btn-danger-solid"
            disabled={deskStore.busyAction === 'flatten_all'}
            onclick={handleConfirmFlatten}
          >
            {deskStore.busyAction === 'flatten_all' ? 'Flattening...' : 'Confirm flatten all'}
          </button>
        </div>
      </div>
    {/if}
  </section>
{/if}
