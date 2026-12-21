// @vitest-environment jsdom
/**
 * A chart with no `theme` ignored the kit's `--fancy-*` tokens: a theme pack
 * restyled the page around it and the chart stayed in ECharts' own colours.
 *
 * Real ECharts here (SVG renderer, which needs no canvas), because the claim that
 * matters is about the resulting OPTION: identical to plain ECharts while no
 * token is set, and carrying the token once one is.
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as echarts from "echarts/core";
import { registerAll } from "../src/utils/register";
import { EChart } from "../src/components/EChart";
import { ECHARTS_PALETTE } from "../src/utils/kit-theme";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
registerAll();

const OPTION = {
  title: { text: "Sales" },
  legend: {},
  tooltip: { trigger: "axis" },
  xAxis: { type: "category", data: ["a", "b"] },
  yAxis: { type: "value" },
  series: [{ type: "bar", name: "one", data: [1, 2] }, { type: "bar", name: "two", data: [2, 3] }],
} as const;

let dark = false;
const listeners = new Set<() => void>();
function setSystemDark(next: boolean) {
  dark = next;
  listeners.forEach((l) => l());
}

const roots: Root[] = [];
function mount(el: ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(el));
  return { host, root, dom: host.firstElementChild as HTMLElement };
}
const chartOf = (dom: HTMLElement) => echarts.getInstanceByDom(dom)!;
const optionOf = (dom: HTMLElement) => chartOf(dom).getOption() as any;
/** What plain ECharts resolves for the same option and theme, with this package out of the way. */
function plain(theme?: string, extra: object = {}) {
  const chart = echarts.init(document.createElement("div"), theme, { renderer: "svg", width: 400, height: 300 });
  chart.setOption({ ...extra, ...OPTION } as never);
  const option = chart.getOption();
  chart.dispose();
  return option;
}
const root = document.documentElement;
const flush = () => act(async () => {});

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  window.matchMedia = (() => ({
    get matches() {
      return dark;
    },
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = "";
  root.removeAttribute("style");
  root.removeAttribute("class");
  root.removeAttribute("data-theme");
  document.head.innerHTML = "";
  setSystemDark(false);
  vi.restoreAllMocks();
});

const chart = (props: object = {}) => <EChart option={OPTION as never} renderer="svg" {...props} />;

describe("no token set", () => {
  it("resolves to exactly the option plain ECharts resolves, light and dark", () => {
    expect(optionOf(mount(chart()).dom)).toEqual(plain());
    setSystemDark(true);
    expect(optionOf(mount(chart()).dom)).toEqual(plain("dark", { backgroundColor: "transparent" }));
  });

  it("does not let the page's own mode change that", () => {
    root.className = "dark";
    expect(optionOf(mount(chart()).dom)).toEqual(plain());
  });

  it("ignores an unrelated token", () => {
    root.style.setProperty("--fancy-radius-modal", "4px");
    expect(optionOf(mount(chart()).dom)).toEqual(plain());
  });
});

describe("tokens set", () => {
  it("paints text, axes, split lines, tooltip and series from them", () => {
    root.style.cssText =
      "--fancy-text:#111111;--fancy-text-soft:#222222;--fancy-text-muted:#333333;--fancy-border:#444444;" +
      "--fancy-border-strong:#555555;--fancy-surface:#666666;--fancy-p-accent-500:#777777;--fancy-p-info-500:#888888";
    const o = optionOf(mount(chart()).dom);
    expect(o.title[0].textStyle.color).toBe("#111111");
    expect(o.legend[0].textStyle.color).toBe("#222222");
    expect(o.xAxis[0].axisLabel.color).toBe("#333333");
    expect(o.yAxis[0].splitLine.lineStyle.color).toBe("#444444");
    expect(o.xAxis[0].axisLine.lineStyle.color).toBe("#555555");
    expect(o.tooltip[0].backgroundColor).toBe("#666666");
    expect(o.tooltip[0].textStyle.color).toBe("#111111");
    expect(o.color.slice(0, 3)).toEqual(["#777777", "#888888", ECHARTS_PALETTE[2]]);
  });

  it("changes only what the set token names", () => {
    root.style.setProperty("--fancy-border", "#444444");
    const o = optionOf(mount(chart()).dom);
    const p = plain() as any;
    expect(o.yAxis[0].splitLine.lineStyle.color).toBe("#444444");
    expect(o.color).toEqual(p.color);
    expect(o.title).toEqual(p.title);
    expect(o.legend).toEqual(p.legend);
  });

  it("keeps ECharts' dark theme under the tokens on a dark page", () => {
    root.className = "dark";
    root.style.cssText = "--fancy-text:#111111;--fancy-text-dark:#eeeeee";
    const o = optionOf(mount(chart()).dom);
    expect(o.title[0].textStyle.color).toBe("#eeeeee");
    expect(o.darkMode).toBe(true);
    expect(o.backgroundColor).toBe("transparent");
    expect(o.legend).toEqual((plain("dark") as any).legend);
  });

  it("follows an explicit light page on a dark machine", () => {
    setSystemDark(true);
    root.setAttribute("data-theme", "light");
    root.style.cssText = "--fancy-text:#111111;--fancy-text-dark:#eeeeee";
    expect(optionOf(mount(chart()).dom).title[0].textStyle.color).toBe("#111111");
  });

  it("leaves an explicit theme alone", () => {
    root.style.setProperty("--fancy-text", "#111111");
    expect(optionOf(mount(chart({ theme: "dark" })).dom)).toEqual(plain("dark"));
    expect(optionOf(mount(chart({ theme: "default" })).dom)).toEqual(plain());
  });
});

describe("a theme change repaints the mounted chart", () => {
  it("follows a token set, changed and removed, on the same instance", async () => {
    const { dom } = mount(chart());
    const before = chartOf(dom);
    root.style.setProperty("--fancy-text", "#111111");
    await flush();
    expect(optionOf(dom).title[0].textStyle.color).toBe("#111111");
    root.style.setProperty("--fancy-text", "#222222");
    await flush();
    expect(optionOf(dom).title[0].textStyle.color).toBe("#222222");
    root.removeAttribute("style");
    await flush();
    expect(optionOf(dom)).toEqual(plain());
    expect(chartOf(dom)).toBe(before);
  });

  it("follows the page's light/dark switch", async () => {
    root.style.cssText = "--fancy-text:#111111;--fancy-text-dark:#eeeeee";
    const { dom } = mount(chart());
    expect(optionOf(dom).title[0].textStyle.color).toBe("#111111");
    root.className = "dark";
    await flush();
    expect(optionOf(dom).title[0].textStyle.color).toBe("#eeeeee");
    expect(optionOf(dom).backgroundColor).toBe("transparent");
  });

  it("follows a theme pack's stylesheet being added", async () => {
    const { dom } = mount(chart());
    const pack = document.createElement("style");
    pack.textContent = ":root{--fancy-p-accent-500:#0f766e}";
    document.head.append(pack);
    await flush();
    expect(optionOf(dom).color[0]).toBe("#0f766e");
  });

  it("does not touch the chart when the change is not to a token", async () => {
    root.style.setProperty("--fancy-text", "#111111");
    const { dom } = mount(chart());
    const spy = vi.spyOn(chartOf(dom), "setTheme");
    root.className = "some-other-class";
    await flush();
    expect(spy).not.toHaveBeenCalled();
  });

  it("stops watching on unmount", async () => {
    const { root: reactRoot } = mount(chart());
    act(() => reactRoot.render(<div />));
    expect(listeners.size).toBe(0);
  });
});

it("a theme swap with a memoised option redraws the option on the new instance", () => {
  // The option effect did not depend on the theme, so the replacement instance
  // was never given an option and the chart went blank.
  const { dom, root: r } = mount(chart({ theme: "default" }));
  act(() => r.render(chart({ theme: "dark" })));
  expect(optionOf(dom)?.series?.length).toBe(2);
});

it("ECHARTS_PALETTE is the installed echarts' own palette", () => {
  expect((plain() as any).color).toEqual([...ECHARTS_PALETTE]);
  expect((plain("dark") as any).color).toEqual([...ECHARTS_PALETTE]);
});
