<script lang="ts">
  import { deskStore } from '../lib/store.svelte';
  import { theme } from '../lib/theme.svelte';
  import type { RoutePath } from '../lib/types';

  const navItems: Array<{ path: RoutePath; label: string }> = [
    { path: '/', label: 'Desk' },
    { path: '/lab', label: 'Lab' },
    { path: '/history', label: 'History' },
    { path: '/config', label: 'Config' },
  ];

  let session = $derived(deskStore.snapshot?.session);

  function handleNav(event: MouseEvent, path: RoutePath) {
    event.preventDefault();
    deskStore.navigate(path);
  }
</script>

<header
  class="sticky top-0 z-30 border-b"
  style="background-color: var(--bg-ledger); border-color: var(--border-hairline);"
>
  <div class="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
    <div class="flex min-w-0 items-center gap-6">
      <a
        href="/"
        onclick={(e) => handleNav(e, '/')}
        class="shrink-0 whitespace-nowrap text-[15px] font-semibold tracking-tight"
        style="color: var(--ink-primary); text-decoration: none;"
      >
        binance-bot
      </a>

      {#if session}
        <div
          class="hidden items-center gap-2 text-[12px] lg:flex"
          style="color: var(--ink-muted);"
          aria-label="Connection telemetry"
        >
          <span
            class="font-medium whitespace-nowrap"
            style="color: {session.testnet || session.dry_run
              ? 'var(--semantic-ochre)'
              : 'var(--semantic-carmine)'};"
          >
            {session.dry_run ? 'Dry-Run' : session.testnet ? 'Testnet' : 'Live'}
          </span>
          <span aria-hidden="true">·</span>
          <span class="whitespace-nowrap">
            Spot WS:
            <strong
              class="font-medium"
              style="color: {session.connections.spot_ws === 'ok'
                ? 'var(--semantic-pine)'
                : 'var(--semantic-ochre)'};"
            >
              {session.connections.spot_ws === 'ok' ? 'OK' : session.connections.spot_ws}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span class="whitespace-nowrap">
            Futures WS:
            <strong
              class="font-medium"
              style="color: {session.connections.futures_ws === 'ok'
                ? 'var(--semantic-pine)'
                : 'var(--semantic-ochre)'};"
            >
              {session.connections.futures_ws === 'ok' ? 'OK' : session.connections.futures_ws}
            </strong>
            <span
              class="ml-1"
              style="color: {session.connections.futures_one_way_mode === 'verified'
                ? 'var(--ink-muted)'
                : 'var(--semantic-ochre)'};"
            >
              ({session.connections.futures_one_way_mode === 'verified'
                ? 'One-Way'
                : 'Verify One-Way'})
            </span>
          </span>
        </div>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-3 sm:gap-5">
      <nav aria-label="Primary navigation" class="flex items-center gap-3 sm:gap-5">
        {#each navItems as item (item.path)}
          {@const active = deskStore.route === item.path}
          <a
            href={item.path}
            onclick={(e) => handleNav(e, item.path)}
            aria-current={active ? 'page' : undefined}
            class="whitespace-nowrap border-b-2 py-1 text-[13.5px] font-medium transition-colors"
            style="
              border-color: {active ? 'var(--accent-cobalt)' : 'transparent'};
              color: {active ? 'var(--ink-primary)' : 'var(--ink-muted)'};
              text-decoration: none;
            "
          >
            {item.label}
          </a>
        {/each}
      </nav>

      <button
        type="button"
        class="btn-ledger"
        onclick={() => theme.toggle()}
        aria-label={theme.current === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
      >
        {theme.current === 'light' ? 'Dark mode' : 'Light mode'}
      </button>
    </div>
  </div>
</header>
