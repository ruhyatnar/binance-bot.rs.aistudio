<script lang="ts">
  import { deskStore, pairKey } from '../lib/store.svelte';
  import { formatStrategyName } from '../lib/validation';
  import type { UniverseItemDto } from '../lib/types';
  import StrategyDrawer from './StrategyDrawer.svelte';

  let universe = $derived(deskStore.snapshot?.universe ?? []);

  function sourceLabel(src: UniverseItemDto['source']): string {
    if (src === 'static') return 'Static';
    if (src === 'scanner') return 'Scanner';
    return 'Retained';
  }

  function formatPrice(raw: string): string {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    const decimals = raw.includes('.') ? raw.split('.')[1].length : 2;
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(n);
  }

  function formatPosition(item: UniverseItemDto): string {
    if (!item.position) return 'Flat';
    const prefix = item.position.side === 'long' ? '+' : '-';
    return `${prefix}${item.position.qty}`;
  }

  function formatPnl(item: UniverseItemDto): string {
    if (!item.position) return '$0.00';
    const n = Number(item.position.unrealized_pnl);
    if (!Number.isFinite(n)) return '$0.00';
    const abs = Math.abs(n).toFixed(2);
    return n > 0 ? `+$${abs}` : n < 0 ? `-$${abs}` : '$0.00';
  }

  function pnlColor(item: UniverseItemDto): string {
    if (!item.position) return 'var(--ink-muted)';
    const n = Number(item.position.unrealized_pnl);
    if (n > 0) return 'var(--semantic-pine)';
    if (n < 0) return 'var(--semantic-carmine)';
    return 'var(--ink-muted)';
  }
</script>

<section class="ledger-panel overflow-hidden" aria-label="Active universe">
  <div
    class="flex items-baseline justify-between gap-3 border-b px-4 py-3"
    style="border-color: var(--border-hairline);"
  >
    <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">Active universe</h2>
    <span class="num text-[12px]" style="color: var(--ink-muted);">
      {universe.length} pair{universe.length === 1 ? '' : 's'} · click row to inspect chart &amp; orders
    </span>
  </div>

  {#if universe.length === 0}
    <div class="px-4 py-10 text-center text-[13.5px]" style="color: var(--ink-muted);">
      No active pairs in universe. Configure static pairs or enable the scanner under Config.
    </div>
  {:else}
    <div class="overflow-x-auto">
      <table class="w-full border-collapse text-left">
        <thead>
          <tr
            class="border-b text-[12px] font-medium"
            style="border-color: var(--border-hairline); color: var(--ink-muted);"
          >
            <th class="py-2.5 pl-4 pr-3 font-medium">Pair</th>
            <th class="px-3 py-2.5 font-medium">Market</th>
            <th class="px-3 py-2.5 font-medium">Source</th>
            <th class="px-3 py-2.5 font-medium">Strategy</th>
            <th class="px-3 py-2.5 text-right font-medium">Last price</th>
            <th class="px-3 py-2.5 text-right font-medium">Position</th>
            <th class="py-2.5 pl-3 pr-4 text-right font-medium">Unr. PnL</th>
          </tr>
        </thead>
        <tbody class="divide-y" style="border-color: var(--border-hairline);">
          {#each universe as item (pairKey(item.symbol, item.market))}
            {@const key = pairKey(item.symbol, item.market)}
            {@const expanded = deskStore.expandedPairKey === key}
            {@const flash = deskStore.flashByKey[key]}
            <tr
              class="transition-colors"
              style="
                border-color: var(--border-hairline);
                background-color: {expanded ? 'var(--bg-well)' : 'transparent'};
              "
            >
              <td class="py-2.5 pl-4 pr-3">
                <button
                  type="button"
                  onclick={() => deskStore.togglePairDrawer(item.symbol, item.market)}
                  aria-expanded={expanded}
                  aria-label="Inspect {item.symbol} {item.market}"
                  class="inline-flex cursor-pointer items-center gap-2 bg-transparent p-0 text-left text-[13.5px] font-semibold"
                  style="color: var(--ink-primary); border: none;"
                >
                  <span
                    class="inline-block w-3 text-[11px]"
                    style="color: var(--ink-muted);"
                    aria-hidden="true"
                  >
                    {expanded ? '▾' : '▸'}
                  </span>
                  <span>{item.symbol}</span>
                </button>
                {#if item.open_orders.length > 0}
                  <span class="ml-2 text-[11.5px]" style="color: var(--ink-muted);">
                    {item.open_orders.length} ord
                  </span>
                {/if}
              </td>
              <td class="px-3 py-2.5 text-[13px]" style="color: var(--ink-muted);">
                {item.market === 'spot' ? 'Spot' : 'Futures'}
              </td>
              <td
                class="px-3 py-2.5 text-[13px]"
                style="color: {item.source === 'retained'
                  ? 'var(--semantic-ochre)'
                  : 'var(--ink-muted)'};"
              >
                {sourceLabel(item.source)}
              </td>
              <td class="px-3 py-2.5 text-[13px]" style="color: var(--ink-primary);">
                {item.strategies.map(formatStrategyName).join(' · ')}
              </td>
              <td
                class="num px-3 py-2.5 text-right font-medium {flash === 'up'
                  ? 'pulse-up'
                  : flash === 'down'
                    ? 'pulse-down'
                    : ''}"
                style="color: var(--ink-primary);"
              >
                {formatPrice(item.last_price)}
              </td>
              <td
                class="num px-3 py-2.5 text-right font-medium"
                style="color: {!item.position
                  ? 'var(--ink-muted)'
                  : item.position.side === 'long'
                    ? 'var(--semantic-pine)'
                    : 'var(--semantic-carmine)'};"
              >
                {formatPosition(item)}
              </td>
              <td
                class="num py-2.5 pl-3 pr-4 text-right font-medium {flash === 'up'
                  ? 'pulse-up'
                  : flash === 'down'
                    ? 'pulse-down'
                    : ''}"
                style="color: {pnlColor(item)};"
              >
                {formatPnl(item)}
              </td>
            </tr>

            {#if expanded}
              <tr>
                <td
                  colspan="7"
                  class="p-0"
                  style="background-color: var(--bg-well); border-bottom: 1px solid var(--border-hairline);"
                >
                  <StrategyDrawer {item} />
                </td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>
