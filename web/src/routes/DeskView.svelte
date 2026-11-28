<script lang="ts">
  import { deskStore } from '../lib/store.svelte';
  import ExposureHorizon from '../components/ExposureHorizon.svelte';
  import UniverseMatrix from '../components/UniverseMatrix.svelte';
  import RiskEnvelope from '../components/RiskEnvelope.svelte';
  import ExecutionTape from '../components/ExecutionTape.svelte';
</script>

<div class="space-y-4">
  <ExposureHorizon />

  {#if deskStore.actionFeedback}
    <div
      class="ledger-panel flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
      style="
        border-color: {deskStore.actionFeedback.tone === 'error'
          ? 'var(--semantic-carmine)'
          : 'var(--accent-cobalt)'};
        color: {deskStore.actionFeedback.tone === 'error'
          ? 'var(--semantic-carmine)'
          : 'var(--ink-primary)'};
      "
      role="status"
    >
      <span>{deskStore.actionFeedback.text}</span>
      <button
        type="button"
        class="btn-ledger !min-h-[26px] !px-2 !py-0.5 !text-[12px]"
        onclick={() => deskStore.clearFeedback()}
      >
        Dismiss
      </button>
    </div>
  {/if}

  <div class="grid grid-cols-1 gap-4 xl:grid-cols-12 xl:items-start">
    <div class="xl:col-span-8">
      <UniverseMatrix />
    </div>
    <div class="space-y-4 xl:col-span-4">
      <RiskEnvelope />
      <ExecutionTape />
    </div>
  </div>
</div>
