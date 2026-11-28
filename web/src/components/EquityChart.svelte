<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    AreaSeries,
    ColorType,
    CrosshairMode,
    LineStyle,
    createChart,
    type IChartApi,
    type ISeriesApi,
    type Time,
  } from 'lightweight-charts';
  import { theme } from '../lib/theme.svelte';
  import type { BacktestEquityPointDto } from '../lib/types';

  let {
    points,
    initialBalance,
    symbol,
  }: {
    points: BacktestEquityPointDto[];
    initialBalance: number;
    symbol: string;
  } = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let chart: IChartApi | null = null;
  let areaSeries: ISeriesApi<'Area'> | null = null;
  let resizeObserver: ResizeObserver | null = null;

  function readColors() {
    const style = getComputedStyle(document.documentElement);
    const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
      bg: get('--bg-ledger', '#ffffff'),
      ink: get('--ink-muted', '#5b6673'),
      grid: get('--border-hairline', '#e2e6eb'),
      cobalt: get('--accent-cobalt', '#1e4e8c'),
      pine: get('--semantic-pine', '#1b6e4b'),
      carmine: get('--semantic-carmine', '#b42336'),
    };
  }

  function applyTheme() {
    if (!chart) return;
    const c = readColors();
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: c.bg },
        textColor: c.ink,
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: c.grid },
        horzLines: { color: c.grid },
      },
      rightPriceScale: { borderColor: c.grid },
      timeScale: { borderColor: c.grid, timeVisible: true, secondsVisible: false },
    });
  }

  function renderSeries() {
    if (!chart || !areaSeries) return;
    const c = readColors();
    const lastEq = points.length > 0 ? points[points.length - 1].equity : initialBalance;
    const lineColor = lastEq >= initialBalance ? c.pine : c.carmine;
    const isDark = theme.current === 'dark';

    areaSeries.applyOptions({
      lineColor,
      topColor:
        lastEq >= initialBalance
          ? isDark
            ? 'rgba(71, 184, 134, 0.24)'
            : 'rgba(27, 110, 75, 0.16)'
          : isDark
            ? 'rgba(229, 98, 115, 0.24)'
            : 'rgba(180, 35, 54, 0.16)',
      bottomColor: 'rgba(0, 0, 0, 0)',
      lineWidth: 2,
    });

    areaSeries.setData(
      points.map((pt) => ({
        time: pt.time as Time,
        value: pt.equity,
      })),
    );
    chart.timeScale().fitContent();
  }

  onMount(() => {
    if (!containerEl) return;
    const c = readColors();
    chart = createChart(containerEl, {
      width: Math.max(300, containerEl.clientWidth || 640),
      height: 240,
      layout: {
        background: { type: ColorType.Solid, color: c.bg },
        textColor: c.ink,
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: c.grid },
        horzLines: { color: c.grid },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.grid },
      timeScale: { borderColor: c.grid, timeVisible: true, secondsVisible: false },
    });

    areaSeries = chart.addSeries(AreaSeries, {
      lineColor: c.pine,
      topColor: 'rgba(27, 110, 75, 0.16)',
      bottomColor: 'rgba(0, 0, 0, 0)',
      lineWidth: 2,
    });

    areaSeries.createPriceLine({
      price: initialBalance,
      color: c.ink,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'Start',
    });

    renderSeries();

    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (chart && entry.contentRect.width > 0) {
          chart.applyOptions({ width: Math.floor(entry.contentRect.width) });
        }
      }
    });
    resizeObserver.observe(containerEl);
  });

  $effect(() => {
    const _t = theme.current;
    const _pts = points;
    const _init = initialBalance;
    if (chart) {
      applyTheme();
      renderSeries();
    }
    void _t;
    void _pts;
    void _init;
  });

  onDestroy(() => {
    resizeObserver?.disconnect();
    resizeObserver = null;
    chart?.remove();
    chart = null;
    areaSeries = null;
  });
</script>

<div
  class="overflow-hidden rounded-[4px] border"
  style="background-color: var(--bg-ledger); border-color: var(--border-hairline);"
  data-testid="backtest-equity-chart"
>
  <div
    class="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[12px]"
    style="border-color: var(--border-hairline); color: var(--ink-muted);"
  >
    <span class="font-medium" style="color: var(--ink-primary);">
      {symbol} simulated equity curve (USDT)
    </span>
    <span class="num">
      Start ${initialBalance.toFixed(2)} · {points.length} bars
    </span>
  </div>
  <div bind:this={containerEl} class="w-full" style="height: 240px;"></div>
</div>
