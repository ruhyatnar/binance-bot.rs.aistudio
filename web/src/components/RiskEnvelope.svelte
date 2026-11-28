<script lang="ts">
  import { deskStore } from '../lib/store.svelte';

  let risk = $derived(deskStore.snapshot?.risk);
  let connections = $derived(deskStore.snapshot?.session.connections);
  let protections = $derived(deskStore.snapshot?.protections);

  let posUsed = $derived(risk ? Number(risk.position_notional_used_usdt) : 0);
  let posMax = $derived(risk ? Number(risk.max_position_notional_usdt) : 500);
  let posPct = $derived(posMax > 0 ? Math.min(100, Math.max(0, (posUsed / posMax) * 100)) : 0);

  let openCount = $derived(risk ? risk.open_positions_count : 0);
  let openMax = $derived(risk ? risk.max_open_positions : 5);
  let openPct = $derived(openMax > 0 ? Math.min(100, Math.max(0, (openCount / openMax) * 100)) : 0);

  function formatUntil(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString('en-GB', { hour12: false, hour: '2-digit', minute: '2-digit' });
  }
</script>

{#if risk}
  <section class="ledger-panel p-4" aria-label="Risk envelope">
    <div class="flex items-baseline justify-between gap-2 pb-3 border-b" style="border-color: var(--border-hairline);">
      <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">Risk envelope</h2>
      <span class="text-[12px]" style="color: var(--ink-muted);">BotRiskManager</span>
    </div>

    <div class="mt-3 space-y-3.5">
      <!-- Order cap -->
      <div class="flex items-baseline justify-between gap-3">
        <span class="text-[13px]" style="color: var(--ink-muted);">Order cap</span>
        <span class="num text-[13.5px] font-medium" style="color: var(--ink-primary);">
          ${risk.max_order_notional_usdt} max
        </span>
      </div>

      <!-- Position cap -->
      <div>
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-[13px]" style="color: var(--ink-muted);">Position cap</span>
          <span class="num text-[13px] font-medium" style="color: var(--ink-primary);">
            ${risk.position_notional_used_usdt} / ${risk.max_position_notional_usdt}
          </span>
        </div>
        <div class="ledger-well mt-1.5 h-1.5 w-full overflow-hidden">
          <div
            class="h-full transition-all duration-200"
            style="
              width: {posPct}%;
              background-color: {posPct >= 90
                ? 'var(--semantic-carmine)'
                : posPct >= 75
                  ? 'var(--semantic-ochre)'
                  : 'var(--accent-cobalt)'};
            "
          ></div>
        </div>
      </div>

      <!-- Open positions -->
      <div>
        <div class="flex items-baseline justify-between gap-3">
          <span class="text-[13px]" style="color: var(--ink-muted);">Open positions</span>
          <span
            class="num text-[13px] font-medium"
            style="color: var(--ink-primary);"
            data-testid="risk-open-positions"
          >
            {risk.open_positions_count} / {risk.max_open_positions}
          </span>
        </div>
        <div class="ledger-well mt-1.5 h-1.5 w-full overflow-hidden">
          <div
            class="h-full transition-all duration-200"
            style="
              width: {openPct}%;
              background-color: {openPct >= 100 ? 'var(--semantic-ochre)' : 'var(--accent-cobalt)'};
            "
          ></div>
        </div>
      </div>

      <!-- Futures posture -->
      <div
        class="flex items-baseline justify-between gap-3 border-t pt-3"
        style="border-color: var(--border-hairline);"
      >
        <span class="text-[13px]" style="color: var(--ink-muted);">Futures posture</span>
        <span class="num text-[13px] font-medium" style="color: var(--ink-primary);">
          {risk.futures_leverage}x {risk.futures_isolated ? 'Isolated' : 'Cross'}
          <span style="color: var(--ink-muted);">·</span>
          <span
            style="color: {connections?.futures_one_way_mode === 'verified'
              ? 'var(--semantic-pine)'
              : 'var(--semantic-ochre)'};"
          >
            {connections?.futures_one_way_mode === 'verified' ? 'One-Way' : 'Unverified'}
          </span>
        </span>
      </div>

      <!-- Protections & Pair Locks -->
      {#if protections}
        <div
          class="border-t pt-3"
          style="border-color: var(--border-hairline);"
          data-testid="protections-panel"
        >
          <div class="flex items-baseline justify-between gap-2">
            <h3 class="text-[13px] font-semibold" style="color: var(--ink-primary);">
              Protections &amp; locks
            </h3>
            <span
              class="text-[12px] font-medium"
              style="color: {protections.enabled ? 'var(--semantic-pine)' : 'var(--ink-muted)'};"
            >
              {protections.enabled ? 'Armed' : 'Disabled'}
            </span>
          </div>

          <ul class="mt-2 space-y-1.5 text-[12px]">
            {#each protections.guards as guard (guard.name)}
              <li class="flex items-baseline justify-between gap-2">
                <span style="color: var(--ink-primary);">{guard.name}</span>
                <span
                  class="num text-right"
                  style="color: {guard.triggered
                    ? 'var(--semantic-carmine)'
                    : 'var(--ink-muted)'};"
                >
                  {guard.triggered ? 'Triggered · ' : ''}{guard.summary}
                </span>
              </li>
            {/each}
          </ul>

          {#if protections.locks.length > 0}
            <div
              class="mt-2.5 space-y-1.5 border-t pt-2.5"
              style="border-color: var(--border-hairline);"
              data-testid="active-pair-locks"
            >
              {#each protections.locks as lock (lock.id)}
                <div class="flex items-center justify-between gap-2 text-[12px]">
                  <div class="min-w-0">
                    <span class="font-semibold" style="color: var(--semantic-ochre);">
                      {lock.symbol === '*' ? 'All pairs' : lock.symbol}
                    </span>
                    <span class="ml-1" style="color: var(--ink-muted);">
                      until {formatUntil(lock.lock_until)} · {lock.reason}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="btn-ledger !min-h-[24px] !px-2 !py-0.5 !text-[11.5px]"
                    disabled={deskStore.busyAction === `unlock_${lock.id}`}
                    aria-label="Unlock {lock.symbol} lock"
                    onclick={() => deskStore.removePairLock(lock.id)}
                  >
                    Unlock
                  </button>
                </div>
              {/each}
            </div>
          {:else}
            <p class="mt-2 text-[12px]" style="color: var(--ink-muted);">
              No active pair locks.
            </p>
          {/if}
        </div>
      {/if}
    </div>
  </section>
{/if}
