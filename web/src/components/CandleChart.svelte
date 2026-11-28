<script lang="ts">
  import { onMount } from 'svelte';
  import {
    CandlestickSeries,
    ColorType,
    LineSeries,
    LineStyle,
    createChart,
    type IChartApi,
    type IPriceLine,
    type ISeriesApi,
    type UTCTimestamp,
  } from 'lightweight-charts';
  import { getChartThemePalette, theme } from '../lib/theme.svelte';
  import type { CandlesResponse } from '../lib/types';

  let { data }: { data: CandlesResponse } = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let chart: IChartApi | null = null;
  let candleSeries: ISeriesApi<'Candlestick'> | null = null;
  let fastEmaSeries: ISeriesApi<'Line'> | null = null;
  let slowEmaSeries: ISeriesApi<'Line'> | null = null;
  let priceLines: IPriceLine[] = [];
  let fittedOnce = false;

  function clearPriceLines() {
    if (!candleSeries) return;
    for (const line of priceLines) {
      candleSeries.removePriceLine(line);
    }
    priceLines = [];
  }

  function applyChartThemeAndOverlays() {
    if (!chart || !candleSeries) return;
    const palette = getChartThemePalette(theme.current);

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.textColor,
        fontFamily: '"IBM Plex Sans", sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor },
      },
      crosshair: {
        vertLine: { color: palette.crosshairColor },
        horzLine: { color: palette.crosshairColor },
      },
      rightPriceScale: {
        borderColor: palette.borderColor,
      },
      timeScale: {
        borderColor: palette.borderColor,
        timeVisible: true,
        secondsVisible: false,
      },
    });

    candleSeries.applyOptions({
      upColor: palette.upColor,
      downColor: palette.downColor,
      borderVisible: false,
      wickUpColor: palette.upColor,
      wickDownColor: palette.downColor,
    });

    // Update candlestick data
    const bars = data.candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
    }));
    candleSeries.setData(bars);

    // Trend Momentum EMA overlays
    const trend = data.overlays.trend_momentum;
    if (trend && trend.fast_ema.length > 0) {
      if (!fastEmaSeries) {
        fastEmaSeries = chart.addSeries(LineSeries, {
          color: palette.fastEmaColor,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
      } else {
        fastEmaSeries.applyOptions({ color: palette.fastEmaColor });
      }
      fastEmaSeries.setData(
        trend.fast_ema.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
      );
    } else if (fastEmaSeries) {
      fastEmaSeries.setData([]);
    }

    if (trend && trend.slow_ema.length > 0) {
      if (!slowEmaSeries) {
        slowEmaSeries = chart.addSeries(LineSeries, {
          color: palette.slowEmaColor,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
        });
      } else {
        slowEmaSeries.applyOptions({ color: palette.slowEmaColor });
      }
      slowEmaSeries.setData(
        trend.slow_ema.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
      );
    } else if (slowEmaSeries) {
      slowEmaSeries.setData([]);
    }

    // Price lines for Grid & Smart DCA
    clearPriceLines();

    const grid = data.overlays.grid;
    if (grid) {
      for (const lvl of grid.levels) {
        const line = candleSeries.createPriceLine({
          price: lvl.price,
          color: lvl.side === 'buy' ? palette.buyLineColor : palette.sellLineColor,
          lineWidth: lvl.active ? 2 : 1,
          lineStyle: lvl.active ? LineStyle.Solid : LineStyle.Dashed,
          axisLabelVisible: true,
          title: lvl.side === 'buy' ? 'Grid Buy' : 'Grid Sell',
        });
        priceLines.push(line);
      }
    }

    const dca = data.overlays.smart_dca;
    if (dca) {
      if (dca.avg_entry !== null) {
        priceLines.push(
          candleSeries.createPriceLine({
            price: dca.avg_entry,
            color: palette.entryLineColor,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'Avg Entry',
          }),
        );
      }
      if (dca.next_dip_price !== null) {
        priceLines.push(
          candleSeries.createPriceLine({
            price: dca.next_dip_price,
            color: palette.buyLineColor,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'Next Dip',
          }),
        );
      }
      if (dca.take_profit_price !== null) {
        priceLines.push(
          candleSeries.createPriceLine({
            price: dca.take_profit_price,
            color: palette.tpLineColor,
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: 'DCA TP',
          }),
        );
      }
    }

    if (!fittedOnce && bars.length > 0) {
      chart.timeScale().fitContent();
      fittedOnce = true;
    }
  }

  onMount(() => {
    if (!containerEl) return;
    const palette = getChartThemePalette(theme.current);
    chart = createChart(containerEl, {
      width: Math.max(containerEl.clientWidth, 280),
      height: 250,
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.textColor,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor },
      },
    });

    candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: palette.upColor,
      downColor: palette.downColor,
      borderVisible: false,
      wickUpColor: palette.upColor,
      wickDownColor: palette.downColor,
    });

    applyChartThemeAndOverlays();

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (chart && w > 0) {
          chart.applyOptions({ width: w });
        }
      }
    });
    observer.observe(containerEl);

    return () => {
      observer.disconnect();
      clearPriceLines();
      chart?.remove();
      chart = null;
      candleSeries = null;
      fastEmaSeries = null;
      slowEmaSeries = null;
      fittedOnce = false;
    };
  });

  $effect(() => {
    // Track theme mode and candle/overlay changes reactively
    void theme.current;
    void data;
    applyChartThemeAndOverlays();
  });
</script>

<div class="w-full">
  <div
    class="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
    style="color: var(--ink-muted);"
  >
    <div class="flex flex-wrap items-center gap-3">
      <span class="font-medium" style="color: var(--ink-primary);">
        {data.symbol} {data.market === 'spot' ? 'Spot' : 'Futures'} · {Math.round(
          data.interval_secs / 60,
        )}m OHLCV
      </span>
      {#if data.overlays.trend_momentum}
        <span style="color: var(--accent-cobalt);">Fast EMA</span>
        <span style="color: var(--semantic-ochre);">Slow EMA</span>
        {#if data.overlays.trend_momentum.rsi !== null}
          <span class="num">RSI {data.overlays.trend_momentum.rsi.toFixed(1)}</span>
        {/if}
      {/if}
      {#if data.overlays.grid}
        <span style="color: var(--semantic-pine);">Grid Buy levels</span>
        <span style="color: var(--semantic-carmine);">Grid Sell levels</span>
      {/if}
      {#if data.overlays.smart_dca}
        <span class="num">
          Step {data.overlays.smart_dca.step}/{data.overlays.smart_dca.max_steps}
        </span>
        <span style="color: var(--accent-cobalt);">TP target</span>
        {#if data.overlays.smart_dca.cooldown_remaining_secs > 0}
          <span class="num" style="color: var(--semantic-ochre);">
            Cooldown {data.overlays.smart_dca.cooldown_remaining_secs}s
          </span>
        {/if}
      {/if}
    </div>
    <span class="num">{data.candles.length} bars</span>
  </div>

  <div
    bind:this={containerEl}
    data-testid="candle-chart"
    class="w-full overflow-hidden rounded-[4px] border"
    style="border-color: var(--border-hairline); height: 250px; background-color: var(--bg-ledger);"
  ></div>
</div>
