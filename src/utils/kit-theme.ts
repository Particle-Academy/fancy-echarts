/**
 * The kit's `--fancy-*` theme tokens, as an ECharts theme.
 *
 * ECharts paints from values, not CSS, so `var(--fancy-text)` means nothing to
 * it: the tokens are read from the chart element's computed style at run time.
 *
 * The rule that keeps this safe as the default: **only a token the host has SET
 * contributes anything.** With none set, {@link readKitTheme} returns null and
 * the chart is initialised exactly as it was before this file existed.
 */
import echartsDark from "echarts/lib/theme/dark.js";

/** ECharts' own series palette, for the positions no token names. Checked against the installed echarts in tests. */
export const ECHARTS_PALETTE = [
  "#5070dd", "#b6d634", "#505372", "#ff994d", "#0ca8df", "#ffd10a", "#fb628b", "#785db0", "#3fbe95",
] as const;

/** Series colours, in order. The pack's accent leads, so a one-series chart takes it. */
export const SERIES_TOKENS = [
  "--fancy-p-accent-500",
  "--fancy-p-info-500",
  "--fancy-p-success-500",
  "--fancy-p-warning-500",
  "--fancy-p-danger-500",
] as const;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export interface KitTheme {
  /** Whether the chart is painted for a dark page. */
  dark: boolean;
  /** The ECharts theme object. */
  theme: Record<string, any>;
  /** Equal for two reads that would paint the same. */
  signature: string;
}

let probe: CanvasRenderingContext2D | null | undefined;

/**
 * A colour ECharts can parse, or null. Hex passes through; anything else
 * (`oklch(…)`, a named colour) goes through a 1x1 canvas, because ECharts does
 * not read the newer CSS colour forms.
 */
function toColor(value: string): string | null {
  if (HEX.test(value)) return value;
  if (probe === undefined) {
    try {
      probe =
        typeof document === "undefined"
          ? null
          : document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    } catch {
      probe = null;
    }
  }
  if (!probe) return null;
  // An invalid value leaves fillStyle alone, so it shows as two different answers.
  probe.fillStyle = "#000";
  probe.fillStyle = value;
  const first = probe.fillStyle;
  probe.fillStyle = "#fff";
  probe.fillStyle = value;
  if (probe.fillStyle !== first) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return `rgba(${r},${g},${b},${Number((a! / 255).toFixed(3))})`;
}

/** The page's mode as the kit's own components see it, else the machine's. */
function isDarkAt(el: Element, systemDark: boolean): boolean {
  if (el.closest('.dark, [data-theme="dark"]')) return true;
  return el.closest("[data-theme]") ? false : systemDark;
}

type Tree = { [key: string]: unknown };
const isTree = (v: unknown): v is Tree => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep-merge `over` onto a copy of `base`, dropping undefined leaves and the branches they empty. */
function merge(base: Tree, over: Tree): Tree {
  const out: Tree = { ...base };
  for (const [key, value] of Object.entries(over)) {
    if (isTree(value)) {
      const child = merge(isTree(base[key]) ? base[key] : {}, value);
      if (Object.keys(child).length) out[key] = child;
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

/** Read the tokens in scope at `el`. Null when the host has set none of them. */
export function readKitTheme(el: Element, systemDark: boolean): KitTheme | null {
  const style = getComputedStyle(el);
  const read = (name: string) => {
    const raw = style.getPropertyValue(name).trim();
    return raw ? (toColor(raw) ?? undefined) : undefined;
  };

  const dark = isDarkAt(el, systemDark);
  const role = (name: string) => read(`--fancy-${name}${dark ? "-dark" : ""}`);
  const text = role("text");
  const soft = role("text-soft");
  const muted = role("text-muted");
  const line = role("border-strong");
  const rule = role("border");
  const surface = role("surface");
  const series = SERIES_TOKENS.map(read);
  if (![text, soft, muted, line, rule, surface, ...series].some(Boolean)) return null;

  const color = series.some(Boolean)
    ? ECHARTS_PALETTE.map((own, i) => series[i] ?? own)
    : undefined;
  const axis = {
    axisLine: { lineStyle: { color: line } },
    axisTick: { lineStyle: { color: line } },
    axisLabel: { color: muted },
    nameTextStyle: { color: muted },
    splitLine: { lineStyle: { color: rule } },
  };
  const theme = merge(dark ? (echartsDark as Tree) : {}, {
    color,
    // ECharts' dark theme gives a graph its own copy of the palette.
    graph: dark ? { color } : {},
    textStyle: { color: soft },
    title: { textStyle: { color: text }, subtextStyle: { color: muted } },
    legend: { textStyle: { color: soft } },
    // `defaultBorderColor`, not `borderColor`: an item tooltip keeps its series' colour.
    tooltip: { backgroundColor: surface, defaultBorderColor: rule, textStyle: { color: text } },
    visualMap: { textStyle: { color: soft } },
    categoryAxis: axis,
    valueAxis: axis,
    timeAxis: axis,
    logAxis: axis,
    radar: { axisName: { color: muted }, axisLine: axis.axisLine, splitLine: axis.splitLine },
  });
  return {
    dark,
    theme,
    signature: JSON.stringify([dark, text, soft, muted, line, rule, surface, series]),
  };
}

/**
 * Call `onChange` whenever the tokens in scope at `el` may have changed: a class,
 * style or theme attribute on it or an ancestor, or a stylesheet added, edited or
 * loaded. The caller compares; this only says "look". (The system preference is
 * the hook's own subscription, which re-creates the chart.)
 */
export function watchKitTheme(el: Element, onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  for (let node: Element | null = el; node; node = node.parentElement) {
    observer.observe(node, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme", "data-fancy-theme"],
    });
  }
  const { head } = document;
  observer.observe(head, { childList: true, subtree: true, characterData: true });
  // A theme pack's <link> applies when it loads, not when it is added.
  head.addEventListener("load", onChange, true);
  return () => {
    observer.disconnect();
    head.removeEventListener("load", onChange, true);
  };
}
