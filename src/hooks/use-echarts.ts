import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type ForwardedRef,
  type RefObject,
} from "react";
import { init, getInstanceByDom, type EChartsType } from "echarts/core";
import type { EChartsOption } from "echarts";

type ECharts = EChartsType;
import { useResizeObserver } from "./use-resize-observer";
import {
  captureEChart,
  chartRenderError,
  chartInitError,
  findUnregisteredTypes,
  unregisteredTypesError,
  type EChartCaptureOptions,
} from "../utils/capture";
import { readKitTheme, watchKitTheme, type KitTheme } from "../utils/kit-theme";
import type { EChartHandle } from "../types";

export interface UseEChartsOptions {
  option: EChartsOption;
  theme?: string | object;
  renderer?: "canvas" | "svg";
  notMerge?: boolean;
  lazyUpdate?: boolean;
  showLoading?: boolean;
  loadingOption?: object;
  onEvents?: Record<string, (params: any) => void>;
  autoResize?: boolean;
  /**
   * Called with a clear `[fancy-echarts] …` error when the chart cannot render
   * because its renderer, a chart type or a component was never registered, or
   * when ECharts rejects the option. The error is also logged with
   * `console.error`. It is never thrown into React, so one broken chart cannot
   * unmount the page around it.
   */
  onRenderError?: (error: Error) => void;
}

/** Marks a chart element that could not render, so a test or an agent can find it. */
export const CHART_ERROR_ATTRIBUTE = "data-echart-error";

export interface UseEChartsReturn {
  chartRef: RefObject<HTMLDivElement | null>;
  instance: ECharts | null;
  /** Render the current `option` to a PNG data URL with a pinned theme and background. */
  capture: (options: EChartCaptureOptions) => string;
}

/** Detect system dark mode preference reactively. */
function useDarkMode(): boolean {
  return useSyncExternalStore(
    (callback) => {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", callback);
      return () => mq.removeEventListener("change", callback);
    },
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
    () => false,
  );
}

export function useECharts(options: UseEChartsOptions): UseEChartsReturn {
  const {
    option,
    theme,
    renderer = "canvas",
    notMerge = false,
    lazyUpdate = false,
    showLoading = false,
    loadingOption,
    onEvents,
    autoResize = true,
    onRenderError,
  } = options;

  const onRenderErrorRef = useRef(onRenderError);
  onRenderErrorRef.current = onRenderError;

  const isDark = useDarkMode();
  // Auto-detect theme: use explicit theme if provided, otherwise "dark" or undefined
  const auto = theme === undefined;
  const resolvedTheme = theme !== undefined ? theme : isDark ? "dark" : undefined;

  const chartRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<ECharts | null>(null);
  const [instance, setInstance] = useState<ECharts | null>(null);
  // What a capture renders. Not the instance's getOption(): the live theme's
  // colours are merged into that.
  const optionRef = useRef(option);
  // The kit's `--fancy-*` tokens the live chart is painted with. Null when the
  // host sets none (or passed a `theme`), which is ECharts' own look untouched.
  const kitRef = useRef<KitTheme | null>(null);
  const [kitDark, setKitDark] = useState<boolean | null>(null);

  // Report a render failure instead of throwing it. An error thrown from an
  // effect with no boundary above it makes React unmount the whole root, so a
  // chart with a missing registration used to take the page down with it.
  const report = useCallback((error: Error) => {
    chartRef.current?.setAttribute(CHART_ERROR_ATTRIBUTE, "not-registered");
    console.error(error);
    onRenderErrorRef.current?.(error);
  }, []);
  const clearReport = useCallback(() => {
    chartRef.current?.removeAttribute(CHART_ERROR_ATTRIBUTE);
  }, []);

  // Init/dispose — re-init when theme changes (including dark mode toggle)
  useEffect(() => {
    if (!chartRef.current) return;

    // Dispose any existing instance (handles StrictMode double-mount)
    const existing = getInstanceByDom(chartRef.current);
    if (existing) {
      existing.dispose();
    }

    const kit = auto ? readKitTheme(chartRef.current, isDark) : null;
    kitRef.current = kit;

    let chart: ECharts;
    try {
      chart = init(chartRef.current, kit ? kit.theme : resolvedTheme, { renderer });
    } catch (err) {
      report(chartInitError(renderer, err));
      return;
    }
    instanceRef.current = chart;
    setInstance(chart);

    return () => {
      chart.dispose();
      instanceRef.current = null;
      setInstance(null);
    };
  }, [resolvedTheme, renderer]);

  // Repaint in place when the tokens in scope change: a theme pack applied, the
  // page's light/dark switch, a token edited. The instance and its events stay.
  useEffect(() => {
    const el = chartRef.current;
    if (!auto || !el) return;
    return watchKitTheme(el, () => {
      const next = readKitTheme(el, isDark);
      if (next?.signature === kitRef.current?.signature) return;
      kitRef.current = next;
      instanceRef.current?.setTheme(next ? next.theme : isDark ? "dark" : "default");
      setKitDark(next ? next.dark : null);
    });
  }, [auto, isDark]);

  // Set option
  useEffect(() => {
    optionRef.current = option;
    const chart = instanceRef.current;
    if (!chart || !option) return;
    // When using auto-detected dark theme, force transparent background
    // so charts blend with the page's own dark background
    const autoDark = auto && (kitRef.current ? kitRef.current.dark : isDark);
    const finalOption = autoDark
      ? { backgroundColor: "transparent", ...option }
      : option;
    const missing = findUnregisteredTypes(finalOption);
    try {
      chart.setOption(finalOption, { notMerge, lazyUpdate });
    } catch (err) {
      report(chartRenderError(finalOption, err));
      return;
    }
    if (missing.length) {
      report(unregisteredTypesError(missing));
    } else {
      clearReport();
    }
    // `resolvedTheme` and `renderer` replace the instance, and the new one has no option yet.
  }, [option, notMerge, lazyUpdate, auto, kitDark, resolvedTheme, renderer, report, clearReport]);

  // Loading state
  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    if (showLoading) {
      chart.showLoading("default", loadingOption);
    } else {
      chart.hideLoading();
    }
  }, [showLoading, loadingOption, resolvedTheme, renderer]);

  // Event binding
  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart || !onEvents) return;

    const entries = Object.entries(onEvents);
    for (const [event, handler] of entries) {
      chart.on(event, handler);
    }

    return () => {
      for (const [event, handler] of entries) {
        chart.off(event, handler);
      }
    };
  }, [onEvents, resolvedTheme, renderer]);

  // Auto-resize
  useResizeObserver(chartRef, () => {
    if (autoResize && instanceRef.current) {
      instanceRef.current.resize();
    }
  });

  const capture = useCallback((captureOptions: EChartCaptureOptions) => {
    const el = chartRef.current;
    return captureEChart(optionRef.current, {
      ...(el?.clientWidth ? { width: el.clientWidth } : null),
      ...(el?.clientHeight ? { height: el.clientHeight } : null),
      ...captureOptions,
    });
  }, []);

  return { chartRef, instance, capture };
}

/**
 * Give a component's forwarded ref its {@link EChartHandle}.
 *
 * Getters rather than a captured value: the ref attaches before the effect that
 * creates the instance runs, and a theme change replaces the instance while the
 * ref stays put.
 */
export function useEChartHandle(
  ref: ForwardedRef<EChartHandle>,
  { chartRef, capture }: Pick<UseEChartsReturn, "chartRef" | "capture">,
): void {
  useImperativeHandle(
    ref,
    () => ({
      get instance() {
        const el = chartRef.current;
        return (el && getInstanceByDom(el)) ?? null;
      },
      get element() {
        return chartRef.current;
      },
      capture,
    }),
    [chartRef, capture],
  );
}
