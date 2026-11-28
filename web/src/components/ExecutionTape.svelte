<script lang="ts">
  import { onMount } from 'svelte';
  import { deskStore } from '../lib/store.svelte';
  import type { TapeCategory } from '../lib/types';

  type TapeFilter = 'all' | TapeCategory;

  let activeFilter = $state<TapeFilter>('all');
  let nowMs = $state<number>(Date.now());

  const filters: Array<{ id: TapeFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'fill', label: 'Fills' },
    { id: 'block', label: 'Blocks' },
    { id: 'system', label: 'System' },
  ];

  onMount(() => {
    const timer = window.setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => window.clearInterval(timer);
  });

  let events = $derived.by(() => {
    const raw = deskStore.snapshot?.tape ?? [];
    if (activeFilter === 'all') return raw;
    return raw.filter((e) => e.category === activeFilter);
  });

  let countdownLabel = $derived.by(() => {
    const nextScanIso = deskStore.snapshot?.session.next_scan_at;
    if (!nextScanIso) return 'Scanner disabled';
    const diffSecs = Math.max(0, Math.floor((Date.parse(nextScanIso) - nowMs) / 1000));
    const mins = Math.floor(diffSecs / 60);
    const secs = diffSecs % 60;
    return `Next scan in ${mins}m ${String(secs).padStart(2, '0')}s`;
  });

  function formatTime(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--:--';
    return d.toLocaleTimeString('en-GB', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function categoryLabel(cat: TapeCategory): string {
    if (cat === 'fill') return 'Fill';
    if (cat === 'block') return 'Blocked';
    return 'System';
  }

  function categoryColor(cat: TapeCategory): string {
    if (cat === 'fill') return 'var(--semantic-pine)';
    if (cat === 'block') return 'var(--semantic-carmine)';
    return 'var(--accent-cobalt)';
  }
</script>

<section class="ledger-panel flex flex-col" aria-label="Execution tape">
  <div
    class="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"
    style="border-color: var(--border-hairline);"
  >
    <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">Execution tape</h2>

    <div
      class="ledger-well inline-flex items-center gap-0.5 p-0.5"
      role="tablist"
      aria-label="Filter execution tape"
    >
      {#each filters as f (f.id)}
        {@const active = activeFilter === f.id}
        <button
          type="button"
          role="tab"
          aria-selected={active}
          onclick={() => (activeFilter = f.id)}
          class="cursor-pointer rounded-[3px] px-2 py-1 text-[12px] font-medium whitespace-nowrap transition-colors"
          style="
            background-color: {active ? 'var(--bg-ledger)' : 'transparent'};
            color: {active ? 'var(--ink-primary)' : 'var(--ink-muted)'};
          "
        >
          {f.label}
        </button>
      {/each}
    </div>
  </div>

  <div class="max-h-[380px] overflow-y-auto divide-y" style="border-color: var(--border-hairline);">
    {#if events.length === 0}
      <div class="px-4 py-8 text-center text-[13px]" style="color: var(--ink-muted);">
        No {activeFilter === 'all' ? '' : `${activeFilter} `}events recorded in this session yet.
      </div>
    {:else}
      {#each events as ev (ev.id)}
        <div
          class="px-4 py-2.5 text-[13px]"
          style="border-color: var(--border-hairline);"
        >
          <div class="flex items-baseline gap-2.5">
            <span class="num shrink-0 text-[12px]" style="color: var(--ink-muted);">
              {formatTime(ev.ts)}
            </span>
            <span
              class="shrink-0 text-[12px] font-semibold"
              style="color: {categoryColor(ev.category)};"
            >
              {categoryLabel(ev.category)}
            </span>
            <span class="min-w-0 flex-1 break-words" style="color: var(--ink-primary);">
              {ev.summary}
            </span>
          </div>
          {#if ev.detail}
            <div class="mt-0.5 pl-[64px] text-[12px]" style="color: var(--ink-muted);">
              {ev.detail}
            </div>
          {/if}
        </div>
      {/each}
    {/if}
  </div>

  <div
    class="flex items-center justify-between gap-3 border-t px-4 py-2.5"
    style="border-color: var(--border-hairline);"
  >
    <span class="num text-[12.5px]" style="color: var(--ink-muted);">{countdownLabel}</span>
    <button
      type="button"
      class="btn-ledger"
      disabled={deskStore.busyAction === 'scan'}
      onclick={() => deskStore.runManualScan()}
    >
      {deskStore.busyAction === 'scan' ? 'Scanning...' : 'Scan now'}
    </button>
  </div>
</section>
