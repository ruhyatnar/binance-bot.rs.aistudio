<script lang="ts">
  import { onMount } from 'svelte';
  import { deskStore } from './lib/store.svelte';
  import TopBar from './components/TopBar.svelte';
  import DeskView from './routes/DeskView.svelte';
  import LabView from './routes/LabView.svelte';
  import HistoryView from './routes/HistoryView.svelte';
  import ConfigView from './routes/ConfigView.svelte';

  onMount(() => {
    deskStore.init();
    return () => deskStore.destroy();
  });
</script>

<div class="min-h-screen" style="background-color: var(--bg-canvas); color: var(--ink-primary);">
  <TopBar />

  <main class="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 sm:py-5">
    {#if deskStore.route === '/'}
      {#if deskStore.loading && !deskStore.snapshot}
        <div class="ledger-panel p-6 text-[13.5px]" style="color: var(--ink-muted);">
          Loading execution desk snapshot...
        </div>
      {:else if deskStore.error && !deskStore.snapshot}
        <div class="ledger-panel flex items-center justify-between gap-4 p-5">
          <span class="text-[13.5px]" style="color: var(--semantic-carmine);">
            {deskStore.error}
          </span>
          <button type="button" class="btn-ledger" onclick={() => deskStore.refreshSnapshot()}>
            Retry
          </button>
        </div>
      {:else}
        <DeskView />
      {/if}
    {:else if deskStore.route === '/lab'}
      <LabView />
    {:else if deskStore.route === '/history'}
      <HistoryView />
    {:else if deskStore.route === '/config'}
      <ConfigView />
    {/if}
  </main>
</div>
