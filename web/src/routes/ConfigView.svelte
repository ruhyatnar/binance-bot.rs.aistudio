<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError, fetchConfig, saveConfig } from '../lib/api';
  import { deskStore } from '../lib/store.svelte';
  import {
    STRATEGY_OPTIONS,
    SUPPORTED_CANDLE_INTERVALS_SECS,
    formatIntervalLabel,
    validateConfigClient,
    type ValidationIssue,
  } from '../lib/validation';
  import type {
    CredentialsStatus,
    MarketKind,
    SanitizedBotConfig,
    StrategyName,
  } from '../lib/types';

  let draft = $state<SanitizedBotConfig | null>(null);
  let credentials = $state<CredentialsStatus | null>(null);
  let loading = $state<boolean>(true);
  let saving = $state<boolean>(false);
  let loadError = $state<string | null>(null);
  let saveMessage = $state<{ tone: 'ok' | 'error'; text: string } | null>(null);
  let serverIssues = $state<ValidationIssue[]>([]);

  let blacklistInput = $state<string>('');

  let clientIssues = $derived(draft ? validateConfigClient(draft) : []);
  let allIssues = $derived([...clientIssues, ...serverIssues]);

  function ensureProtections(cfg: SanitizedBotConfig): SanitizedBotConfig {
    if (!cfg.protections) {
      cfg.protections = {
        enabled: true,
        cooldown_candles: 3,
        stoploss_guard_limit: 2,
        stoploss_guard_lookback_mins: 60,
        stoploss_guard_stop_mins: 30,
        max_drawdown_stop_pct: '8.0',
      };
    }
    return cfg;
  }

  async function loadConfig() {
    loading = true;
    loadError = null;
    try {
      const res = await fetchConfig();
      draft = ensureProtections(structuredClone(res.config));
      blacklistInput = (draft.scanner.pair_blacklist ?? []).join(', ');
      credentials = res.credentials_status;
      serverIssues = [];
    } catch (err) {
      loadError = err instanceof Error ? err.message : 'Unable to load bot configuration';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadConfig();
  });

  function addStaticPair() {
    if (!draft) return;
    draft.static_pairs = [
      ...draft.static_pairs,
      { symbol: 'BNBUSDT', market: 'spot', strategies: ['grid'] },
    ];
  }

  function removeStaticPair(index: number) {
    if (!draft) return;
    draft.static_pairs = draft.static_pairs.filter((_, i) => i !== index);
  }

  function togglePairStrategy(index: number, strat: StrategyName) {
    if (!draft) return;
    const current = draft.static_pairs[index].strategies;
    const next = current.includes(strat)
      ? current.filter((s) => s !== strat)
      : [...current, strat];
    draft.static_pairs[index].strategies = next;
  }

  function toggleScannerMarket(market: MarketKind) {
    if (!draft) return;
    const current = draft.scanner.markets;
    draft.scanner.markets = current.includes(market)
      ? current.filter((m) => m !== market)
      : [...current, market];
  }

  function toggleScannerStrategy(strat: StrategyName) {
    if (!draft) return;
    const current = draft.scanner.dynamic_strategies;
    draft.scanner.dynamic_strategies = current.includes(strat)
      ? current.filter((s) => s !== strat)
      : [...current, strat];
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!draft) return;
    serverIssues = [];
    saveMessage = null;

    const issues = validateConfigClient(draft);
    if (issues.length > 0) {
      saveMessage = {
        tone: 'error',
        text: `Fix ${issues.length} validation error${issues.length === 1 ? '' : 's'} before saving.`,
      };
      return;
    }

    saving = true;
    try {
      draft.scanner.pair_blacklist = blacklistInput
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const res = await saveConfig(draft);
      draft = ensureProtections(structuredClone(res.config));
      blacklistInput = (draft.scanner.pair_blacklist ?? []).join(', ');
      credentials = res.credentials_status;
      saveMessage = {
        tone: 'ok',
        text: 'Configuration validated, saved atomically, and reloaded into UniverseSupervisor.',
      };
      await deskStore.refreshSnapshot();
    } catch (err) {
      if (err instanceof ApiError) {
        const detailErrors = Array.isArray(err.details?.errors)
          ? (err.details.errors as ValidationIssue[])
          : [];
        serverIssues = detailErrors;
        saveMessage = { tone: 'error', text: err.message };
      } else {
        saveMessage = {
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to save configuration',
        };
      }
    } finally {
      saving = false;
    }
  }
</script>

{#if loading && !draft}
  <div class="ledger-panel p-6 text-[13.5px]" style="color: var(--ink-muted);">
    Loading configuration...
  </div>
{:else if loadError}
  <div class="ledger-panel p-6 text-[13.5px]" style="color: var(--semantic-carmine);">
    {loadError}
  </div>
{:else if draft && credentials}
  <div class="grid grid-cols-1 gap-4 xl:grid-cols-12 xl:items-start">
    <form class="space-y-4 xl:col-span-8" onsubmit={handleSubmit} novalidate>
      <!-- General & Static Pairs -->
      <section class="ledger-panel p-4 sm:p-5">
        <div
          class="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3"
          style="border-color: var(--border-hairline);"
        >
          <h1 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
            Engine &amp; static pairs
          </h1>
          <span class="text-[12px]" style="color: var(--ink-muted);">
            Mirrors BotConfig::validate
          </span>
        </div>

        <div class="mt-4 max-w-[260px]">
          <label
            for="candle-interval"
            class="mb-1 block text-[12.5px] font-medium"
            style="color: var(--ink-muted);"
          >
            Candle interval
          </label>
          <select
            id="candle-interval"
            class="input-ledger num"
            bind:value={draft.candle_interval_secs}
          >
            {#each SUPPORTED_CANDLE_INTERVALS_SECS as secs (secs)}
              <option value={secs}>{formatIntervalLabel(secs)}</option>
            {/each}
          </select>
        </div>

        <div class="mt-5">
          <div class="mb-2 flex items-center justify-between">
            <h2 class="text-[14px] font-semibold" style="color: var(--ink-primary);">
              Static pairs
            </h2>
            <button type="button" class="btn-ledger" onclick={addStaticPair}>
              Add pair
            </button>
          </div>

          <div class="space-y-2.5">
            {#each draft.static_pairs as pair, idx (idx)}
              <div
                class="grid grid-cols-1 gap-2.5 rounded-[4px] border p-3 sm:grid-cols-12 sm:items-center"
                style="border-color: var(--border-hairline); background-color: var(--bg-canvas);"
              >
                <div class="sm:col-span-3">
                  <label class="sr-only" for="pair-symbol-{idx}">Symbol</label>
                  <input
                    id="pair-symbol-{idx}"
                    type="text"
                    class="input-ledger font-medium uppercase"
                    bind:value={pair.symbol}
                    placeholder="BTCUSDT"
                  />
                </div>

                <div class="sm:col-span-2">
                  <label class="sr-only" for="pair-market-{idx}">Market</label>
                  <select id="pair-market-{idx}" class="input-ledger" bind:value={pair.market}>
                    <option value="spot">Spot</option>
                    <option value="futures">Futures</option>
                  </select>
                </div>

                <div class="flex flex-wrap items-center gap-3 sm:col-span-5">
                  {#each STRATEGY_OPTIONS as opt (opt.id)}
                    <label class="inline-flex cursor-pointer items-center gap-1.5 text-[13px]">
                      <input
                        type="checkbox"
                        checked={pair.strategies.includes(opt.id)}
                        onchange={() => togglePairStrategy(idx, opt.id)}
                      />
                      <span>{opt.label}</span>
                    </label>
                  {/each}
                </div>

                <div class="sm:col-span-2 sm:text-right">
                  <button
                    type="button"
                    class="btn-ledger btn-danger !min-h-[30px] !px-2.5 !text-[12px]"
                    aria-label="Remove static pair {pair.symbol || idx + 1}"
                    onclick={() => removeStaticPair(idx)}
                  >
                    Remove
                  </button>
                </div>
              </div>
            {/each}
          </div>
        </div>
      </section>

      <!-- Scanner -->
      <section class="ledger-panel p-4 sm:p-5">
        <div
          class="flex items-center justify-between border-b pb-3"
          style="border-color: var(--border-hairline);"
        >
          <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
            Dynamic scanner
          </h2>
          <label class="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium">
            <input type="checkbox" bind:checked={draft.scanner.enabled} />
            <span>Enabled</span>
          </label>
        </div>

        <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label
              for="scan-interval"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Interval (secs)
            </label>
            <input
              id="scan-interval"
              type="number"
              class="input-ledger num"
              bind:value={draft.scanner.interval_secs}
            />
          </div>
          <div>
            <label
              for="scan-vol"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Min 24h volume (USDT)
            </label>
            <input
              id="scan-vol"
              type="text"
              class="input-ledger num"
              bind:value={draft.scanner.min_quote_volume_usdt}
            />
          </div>
          <div>
            <label
              for="scan-chg"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Min |change| (%)
            </label>
            <input
              id="scan-chg"
              type="text"
              class="input-ledger num"
              bind:value={draft.scanner.min_abs_price_change_pct}
            />
          </div>
          <div>
            <label
              for="scan-max"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Max dynamic pairs
            </label>
            <input
              id="scan-max"
              type="number"
              class="input-ledger num"
              bind:value={draft.scanner.max_dynamic_pairs}
            />
          </div>
        </div>

        <div class="mt-4 flex flex-wrap gap-8">
          <div>
            <div class="mb-1.5 text-[12.5px] font-medium" style="color: var(--ink-muted);">
              Markets
            </div>
            <div class="flex items-center gap-4">
              <label class="inline-flex cursor-pointer items-center gap-1.5 text-[13px]">
                <input
                  type="checkbox"
                  checked={draft.scanner.markets.includes('spot')}
                  onchange={() => toggleScannerMarket('spot')}
                />
                <span>Spot</span>
              </label>
              <label class="inline-flex cursor-pointer items-center gap-1.5 text-[13px]">
                <input
                  type="checkbox"
                  checked={draft.scanner.markets.includes('futures')}
                  onchange={() => toggleScannerMarket('futures')}
                />
                <span>Futures</span>
              </label>
            </div>
          </div>

          <div>
            <div class="mb-1.5 text-[12.5px] font-medium" style="color: var(--ink-muted);">
              Dynamic strategies
            </div>
            <div class="flex flex-wrap items-center gap-4">
              {#each STRATEGY_OPTIONS as opt (opt.id)}
                <label class="inline-flex cursor-pointer items-center gap-1.5 text-[13px]">
                  <input
                    type="checkbox"
                    checked={draft.scanner.dynamic_strategies.includes(opt.id)}
                    onchange={() => toggleScannerStrategy(opt.id)}
                  />
                  <span>{opt.label}</span>
                </label>
              {/each}
            </div>
          </div>
        </div>

        <div class="mt-4 border-t pt-4" style="border-color: var(--border-hairline);">
          <label
            for="scan-blacklist"
            class="mb-1 block text-[12.5px] font-medium"
            style="color: var(--ink-muted);"
          >
            Pairlist blacklist (comma-separated USDT symbols excluded by scanner)
          </label>
          <input
            id="scan-blacklist"
            type="text"
            class="input-ledger uppercase"
            placeholder="LUNAUSDT, FTTUSDT"
            bind:value={blacklistInput}
          />
        </div>
      </section>

      <!-- Risk Limits -->
      <section class="ledger-panel p-4 sm:p-5">
        <div
          class="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3"
          style="border-color: var(--border-hairline);"
        >
          <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">Risk limits</h2>
          <span class="text-[12px]" style="color: var(--semantic-ochre);">
            Futures requires One-Way Mode (Hedge Mode rejects reduce-only exits)
          </span>
        </div>

        <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label
              for="risk-order"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Max order notional (USDT)
            </label>
            <input
              id="risk-order"
              type="text"
              class="input-ledger num"
              bind:value={draft.risk.max_order_notional_usdt}
            />
          </div>
          <div>
            <label
              for="risk-pos"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Max position notional (USDT)
            </label>
            <input
              id="risk-pos"
              type="text"
              class="input-ledger num"
              bind:value={draft.risk.max_position_notional_usdt}
            />
          </div>
          <div>
            <label
              for="risk-open"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Max open positions
            </label>
            <input
              id="risk-open"
              type="number"
              class="input-ledger num"
              bind:value={draft.risk.max_open_positions}
            />
          </div>
          <div>
            <label
              for="risk-dd"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Max daily drawdown (%)
            </label>
            <input
              id="risk-dd"
              type="text"
              class="input-ledger num"
              bind:value={draft.risk.max_daily_drawdown_pct}
            />
          </div>
          <div>
            <label
              for="risk-lev"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Futures leverage (1–125x)
            </label>
            <input
              id="risk-lev"
              type="number"
              class="input-ledger num"
              bind:value={draft.risk.futures_leverage}
            />
          </div>
          <div class="flex items-end pb-1.5">
            <label class="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium">
              <input type="checkbox" bind:checked={draft.risk.futures_isolated} />
              <span>Use isolated margin on Futures</span>
            </label>
          </div>
        </div>
      </section>

      <!-- Strategy Parameters -->
      <section class="ledger-panel p-4 sm:p-5">
        <div
          class="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3"
          style="border-color: var(--border-hairline);"
        >
          <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
            Strategy parameters
          </h2>
          <span class="text-[12px]" style="color: var(--ink-muted);">
            EMA/RSI bounds &le; 200 · Grid spacing × levels &lt; 1
          </span>
        </div>

        <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label
              for="strat-fast-ema"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Trend fast EMA
            </label>
            <input
              id="strat-fast-ema"
              type="number"
              class="input-ledger num"
              bind:value={draft.strategies.trend_fast_ema}
            />
          </div>
          <div>
            <label
              for="strat-slow-ema"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Trend slow EMA
            </label>
            <input
              id="strat-slow-ema"
              type="number"
              class="input-ledger num"
              bind:value={draft.strategies.trend_slow_ema}
            />
          </div>
          <div>
            <label
              for="strat-rsi"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Trend RSI period
            </label>
            <input
              id="strat-rsi"
              type="number"
              class="input-ledger num"
              bind:value={draft.strategies.trend_rsi_period}
            />
          </div>

          <div>
            <label
              for="strat-grid-spacing"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Grid spacing (decimal)
            </label>
            <input
              id="strat-grid-spacing"
              type="text"
              class="input-ledger num"
              bind:value={draft.strategies.grid_spacing_pct}
            />
          </div>
          <div>
            <label
              for="strat-grid-levels"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Grid levels per side
            </label>
            <input
              id="strat-grid-levels"
              type="number"
              class="input-ledger num"
              bind:value={draft.strategies.grid_levels}
            />
          </div>
          <div>
            <label
              for="strat-dca-step"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Smart DCA dip step (decimal)
            </label>
            <input
              id="strat-dca-step"
              type="text"
              class="input-ledger num"
              bind:value={draft.strategies.dca_step_pct}
            />
          </div>

          <div>
            <label
              for="strat-dca-tp"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Smart DCA take-profit (decimal)
            </label>
            <input
              id="strat-dca-tp"
              type="text"
              class="input-ledger num"
              bind:value={draft.strategies.dca_take_profit_pct}
            />
          </div>
          <div>
            <label
              for="strat-dca-cooldown"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Smart DCA cooldown (secs)
            </label>
            <input
              id="strat-dca-cooldown"
              type="number"
              class="input-ledger num"
              bind:value={draft.strategies.dca_cooldown_secs}
            />
          </div>
          <div>
            <label
              for="strat-dca-max-steps"
              class="mb-1 block text-[12.5px] font-medium"
              style="color: var(--ink-muted);"
            >
              Smart DCA max steps
            </label>
            <input
              id="strat-dca-max-steps"
              type="number"
              class="input-ledger num"
              bind:value={draft.strategies.dca_max_steps}
            />
          </div>
        </div>
      </section>

      <!-- Protections (Freqtrade Circuit Breakers) -->
      {#if draft.protections}
        <section class="ledger-panel p-4 sm:p-5">
          <div
            class="flex items-center justify-between border-b pb-3"
            style="border-color: var(--border-hairline);"
          >
            <div>
              <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
                Protections (circuit breakers)
              </h2>
              <p class="mt-0.5 text-[12px]" style="color: var(--ink-muted);">
                CooldownPeriod, StoplossGuard, and MaxDrawdown guards applied to live entries and backtesting.
              </p>
            </div>
            <label class="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium">
              <input type="checkbox" bind:checked={draft.protections.enabled} />
              <span>Enabled</span>
            </label>
          </div>

          <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label
                for="prot-cooldown"
                class="mb-1 block text-[12.5px] font-medium"
                style="color: var(--ink-muted);"
              >
                Cooldown candles
              </label>
              <input
                id="prot-cooldown"
                type="number"
                class="input-ledger num"
                bind:value={draft.protections.cooldown_candles}
              />
            </div>
            <div>
              <label
                for="prot-sl-limit"
                class="mb-1 block text-[12.5px] font-medium"
                style="color: var(--ink-muted);"
              >
                Stoploss limit
              </label>
              <input
                id="prot-sl-limit"
                type="number"
                class="input-ledger num"
                bind:value={draft.protections.stoploss_guard_limit}
              />
            </div>
            <div>
              <label
                for="prot-sl-lookback"
                class="mb-1 block text-[12.5px] font-medium"
                style="color: var(--ink-muted);"
              >
                Lookback (mins)
              </label>
              <input
                id="prot-sl-lookback"
                type="number"
                class="input-ledger num"
                bind:value={draft.protections.stoploss_guard_lookback_mins}
              />
            </div>
            <div>
              <label
                for="prot-sl-stop"
                class="mb-1 block text-[12.5px] font-medium"
                style="color: var(--ink-muted);"
              >
                Lock duration (mins)
              </label>
              <input
                id="prot-sl-stop"
                type="number"
                class="input-ledger num"
                bind:value={draft.protections.stoploss_guard_stop_mins}
              />
            </div>
            <div>
              <label
                for="prot-max-dd"
                class="mb-1 block text-[12.5px] font-medium"
                style="color: var(--ink-muted);"
              >
                Max DD stop (%)
              </label>
              <input
                id="prot-max-dd"
                type="text"
                class="input-ledger num"
                bind:value={draft.protections.max_drawdown_stop_pct}
              />
            </div>
          </div>
        </section>
      {/if}

      <!-- Validation Summary & Submit -->
      {#if allIssues.length > 0}
        <div
          class="ledger-panel p-4"
          style="border-color: var(--semantic-carmine);"
          role="alert"
          data-testid="config-validation-errors"
        >
          <div class="text-[13px] font-semibold" style="color: var(--semantic-carmine);">
            Configuration validation issues ({allIssues.length})
          </div>
          <ul class="mt-2 list-disc space-y-1 pl-5 text-[12.5px]" style="color: var(--ink-primary);">
            {#each allIssues as issue, idx (idx)}
              <li>
                <span class="mono text-[11.5px]" style="color: var(--ink-muted);">{issue.field}:</span>
                {issue.message}
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      {#if saveMessage && (saveMessage.tone === 'ok' || allIssues.length === 0)}
        <div
          class="ledger-panel px-4 py-3 text-[13px]"
          style="
            border-color: {saveMessage.tone === 'ok'
              ? 'var(--semantic-pine)'
              : 'var(--semantic-carmine)'};
            color: {saveMessage.tone === 'ok'
              ? 'var(--semantic-pine)'
              : 'var(--semantic-carmine)'};
          "
          role="status"
          data-testid="config-save-status"
        >
          {saveMessage.text}
        </div>
      {/if}

      <div class="flex items-center justify-end gap-3">
        <button type="button" class="btn-ledger" onclick={loadConfig} disabled={saving}>
          Reset changes
        </button>
        <button
          type="submit"
          class="btn-ledger btn-primary"
          disabled={saving}
        >
          {saving ? 'Saving & reloading...' : 'Save & reload engine'}
        </button>
      </div>
    </form>

    <!-- Right Rail: Read-Only Credentials Status -->
    <aside class="space-y-4 xl:sticky xl:top-16 xl:col-span-4">
      <section class="ledger-panel p-4 sm:p-5" aria-label="Credentials status">
        <div
          class="flex items-baseline justify-between border-b pb-3"
          style="border-color: var(--border-hairline);"
        >
          <h2 class="text-[16px] font-semibold" style="color: var(--ink-primary);">
            Credentials status
          </h2>
          <span class="text-[12px]" style="color: var(--ink-muted);">Read-only</span>
        </div>

        <dl class="mt-3.5 space-y-3 text-[13px]">
          <div class="flex items-baseline justify-between gap-2">
            <dt style="color: var(--ink-muted);">Environment</dt>
            <dd
              class="font-semibold"
              style="color: {credentials.testnet
                ? 'var(--semantic-ochre)'
                : 'var(--semantic-carmine)'};"
            >
              {credentials.testnet ? 'Binance Testnet' : 'Binance Production'}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt style="color: var(--ink-muted);">Spot auth mode</dt>
            <dd class="font-medium" style="color: var(--ink-primary);">
              {credentials.spot_auth_mode}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt style="color: var(--ink-muted);">Spot API key</dt>
            <dd
              class="font-medium"
              style="color: {credentials.key_configured
                ? 'var(--semantic-pine)'
                : 'var(--semantic-carmine)'};"
            >
              {credentials.key_configured ? 'Configured' : 'Missing'}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt style="color: var(--ink-muted);">Futures auth mode</dt>
            <dd class="font-medium" style="color: var(--ink-primary);">
              {credentials.futures_auth_mode}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt style="color: var(--ink-muted);">Futures API key</dt>
            <dd
              class="font-medium"
              style="color: {credentials.futures_key_configured
                ? 'var(--semantic-pine)'
                : 'var(--semantic-carmine)'};"
            >
              {credentials.futures_key_configured ? 'Configured' : 'Missing'}
            </dd>
          </div>
        </dl>

        <p
          class="mt-4 border-t pt-3 text-[12px] leading-relaxed"
          style="border-color: var(--border-hairline); color: var(--ink-muted);"
        >
          API secrets, private key passphrases, and Ed25519 PEM contents are loaded strictly from
          server environment variables and never exposed via HTTP or WebSocket responses.
        </p>
      </section>
    </aside>
  </div>
{/if}
