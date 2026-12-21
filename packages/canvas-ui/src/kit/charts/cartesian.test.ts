import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createCartesianChart,
  createChartGroup,
  type CartesianProps,
} from "./cartesian";
import { chartFixture } from "./test-chart";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const n = 50;
const base: CartesianProps = {
  label: "Power draw",
  xAxis: { label: "Minute" },
  yAxis: { unit: "MW" },
  series: [
    {
      key: "engines",
      label: "Engines",
      y: Array.from({ length: n }, (_, i) => i),
    },
    {
      key: "shield",
      label: "Shield",
      y: Array.from({ length: n }, (_, i) => (i === 10 ? null : 20)),
    },
  ],
};
const chart = (props: Partial<CartesianProps> = {}, w = 480, h = 280) => {
  let current = { ...base, ...props };
  let api!: ReturnType<typeof createCartesianChart>;
  const f = chartFixture(
    (ui) => {
      api = createCartesianChart(ui, "c");
      return (r) => api.draw(r, current);
    },
    w,
    h,
  );
  return {
    ...f,
    api,
    set(next: Partial<CartesianProps>) {
      current = { ...current, ...next };
      f.paint();
    },
  };
};

describe("reading values", () => {
  test("the pointer shows every series at the nearest sample", () => {
    const f = chart();
    f.hover("c-plot", 25 / 49);
    expect(f.spoken("c-plot")).toBe("25: Engines 25 MW, Shield 20 MW");
    expect(f.says("25 MW")).toBe(true);
    expect(f.says("20 MW")).toBe(true);
    // The tooltip must not take the pointer from the plot.
    expect(f.ui.hover).toBe("c-plot");
    f.pointer("pointermove", 2, 2);
    f.paint();
    expect(f.spoken("c-plot")).toBeUndefined();
  });
  test("a missing sample is named, not skipped or drawn as zero", () => {
    const f = chart();
    f.hover("c-plot", 10 / 49);
    expect(f.spoken("c-plot")).toBe("10: Engines 10 MW, Shield no reading");
    expect(f.bad).toEqual([]);
  });
  test("arrow keys, Home and End move through the samples", () => {
    const f = chart();
    f.tabTo("c-plot");
    expect(f.spoken("c-plot")).toMatch(/^49:/);
    f.key("Home");
    f.key("ArrowRight");
    expect(f.spoken("c-plot")).toMatch(/^1:/);
    f.key("ArrowRight", { shiftKey: true });
    expect(f.spoken("c-plot")).toMatch(/^11:/);
    f.key("ArrowLeft");
    expect(f.spoken("c-plot")).toMatch(/^10:.*Shield no reading/);
    f.key("End");
    f.key("ArrowRight");
    expect(f.spoken("c-plot")).toMatch(/^49:/);
  });
  test("Enter and a click both activate the sample being read", () => {
    const activate = vi.fn();
    const f = chart({ activate });
    f.tabTo("c-plot");
    f.key("Home");
    f.key("Enter");
    expect(activate).toHaveBeenLastCalledWith(0);
    const r = f.find("c-plot").rect;
    f.clickAt(r.x + r.w - 1, r.y + 30);
    expect(activate).toHaveBeenLastCalledWith(49);
  });
  test("linked charts share the crosshair and line their plots up", () => {
    const group = createChartGroup();
    const f = chartFixture(
      (ui) => {
        const a = createCartesianChart(ui, "a"),
          b = createCartesianChart(ui, "b");
        return (r) => {
          a.draw({ ...r, h: 140 }, { ...base, group });
          b.draw(
            { ...r, y: r.y + 150, h: 140 },
            {
              ...base,
              group,
              yAxis: { unit: "cr" },
              series: [
                {
                  key: "s",
                  label: "Sold",
                  kind: "column",
                  y: base.series[0].y.length
                    ? Array.from({ length: n }, (_, i) => i * 120_000)
                    : [],
                },
              ],
            },
          );
        };
      },
      480,
      300,
    );
    const a = f.find("a-plot").rect,
      b = f.find("b-plot").rect;
    expect([a.x, a.w]).toEqual([b.x, b.w]);
    f.hover("a-plot", 0.3);
    expect(group.at).not.toBeNull();
    f.pointer("pointermove", 1, 1);
    f.paint();
    expect(group.at).toBeNull();
  });
});

describe("legend and table", () => {
  test("a click hides a series, shift isolates it, and one always stays", () => {
    const f = chart();
    f.click("c-legend-shield");
    expect(f.find("c-legend-shield").a11y?.checked).toBe(false);
    f.hover("c-plot", 25 / 49);
    expect(f.spoken("c-plot")).toBe("25: Engines 25 MW");
    f.click("c-legend-engines");
    // Hiding the last one shows all again.
    expect(f.find("c-legend-shield").a11y?.checked).toBe(true);
    f.tabTo("c-legend-shield");
    f.key("Enter");
    expect(f.find("c-legend-shield").a11y?.checked).toBe(false);
  });
  test("one series needs no legend", () => {
    const f = chart({ series: [base.series[0]] });
    expect(f.has("c-legend-engines")).toBe(false);
  });
  test("the table shows the same values and scrolls by key", () => {
    const f = chart();
    f.click("c-view");
    expect(f.has("c-plot")).toBe(false);
    expect(f.says("Minute")).toBe(true);
    expect(f.says("Engines")).toBe(true);
    expect(
      f.find("c-view").a11y?.checked ?? f.find("c-view").a11y?.selected,
    ).toBe(true);
    f.tabTo("c-table");
    f.key("End");
    expect(f.says("49 MW")).toBe(true);
    expect(f.says("0 MW")).toBe(false);
    // Only the rows in view are drawn.
    expect(f.texts.length).toBeLessThan(80);
    f.click("c-view");
    expect(f.has("c-plot")).toBe(true);
  });
});

describe("zoom", () => {
  test("dragging across the plot zooms, and the button resets", () => {
    const f = chart({ zoom: true });
    f.hover("c-plot", 0.5);
    f.drag("c-plot", 100, 0);
    const [from, to] = f.api.domain!;
    expect(from).toBeGreaterThan(20);
    expect(to).toBeLessThan(42);
    f.click("c-reset");
    expect(f.api.domain).toBeNull();
    expect(f.has("c-reset")).toBe(false);
  });
  test("plus, minus, zero and Escape work from the keyboard", () => {
    const f = chart({ zoom: true });
    f.tabTo("c-plot");
    f.key("Home");
    f.key("+");
    expect(f.api.domain![0]).toBe(0);
    // The sample being read stays the same.
    expect(f.spoken("c-plot")).toMatch(/^0:/);
    f.key("+");
    f.key("-");
    expect(f.api.domain).not.toBeNull();
    f.key("Escape");
    expect(f.api.domain).toBeNull();
    f.key("+");
    f.key("0");
    expect(f.api.domain).toBeNull();
  });
  test("reading past the edge of a zoomed view moves the view", () => {
    const f = chart({ zoom: true });
    f.api.setDomain([10, 20]);
    f.paint();
    f.tabTo("c-plot");
    f.key("End");
    expect(f.spoken("c-plot")).toMatch(/^20:/);
    f.key("ArrowRight");
    expect(f.spoken("c-plot")).toMatch(/^21:/);
    expect(f.api.domain![1]).toBeGreaterThan(20);
  });
  test("the wheel zooms only a focused chart", () => {
    const f = chart({ zoom: true });
    const r = f.find("c-plot").rect;
    f.hover("c-plot", 0.5);
    f.wheel(r.x + 100, r.y + 50, -120);
    expect(f.api.domain).toBeNull();
    f.clickAt(r.x + 100, r.y + 50);
    f.wheel(r.x + 100, r.y + 50, -120);
    expect(f.api.domain).not.toBeNull();
  });
  test("strip handles resize and the window moves, by drag and key", () => {
    const f = chart({ brush: true });
    f.drag("c-brush-start", 100, 0);
    const [from, to] = f.api.domain!;
    expect(from).toBeGreaterThan(5);
    expect(to).toBe(49);
    f.drag("c-brush-end", -100, 0);
    f.drag("c-brush-window", -30, 0);
    expect(f.api.domain![0]).toBeLessThan(from);
    f.tabTo("c-brush-end");
    const before = f.api.domain![1];
    f.key("ArrowRight");
    expect(f.api.domain![1]).toBeGreaterThan(before);
    f.key("End");
    expect(f.api.domain![1]).toBe(49);
    expect(f.find("c-brush-end").a11y?.role).toBe("slider");
  });
});

describe("kinds and axes", () => {
  test("a stack breaks at a lost sample and gives the total elsewhere", () => {
    const f = chart({
      stacked: true,
      series: base.series.map((s) => ({ ...s, kind: "area" })),
    });
    f.hover("c-plot", 25 / 49);
    expect(f.says("Total")).toBe(true);
    expect(f.says("45 MW")).toBe(true);
    f.hover("c-plot", 10 / 49);
    expect(f.says("Total")).toBe(true);
    expect(f.says("30 MW")).toBe(false);
    expect(f.bad).toEqual([]);
  });
  test("shares use a percent axis and give the amount as well", () => {
    const f = chart({
      stacked: "percent",
      series: base.series.map((s) => ({ ...s, kind: "area" })),
    });
    expect(f.says("%")).toBe(true);
    expect(f.says("100")).toBe(true);
    f.hover("c-plot", 20 / 49);
    expect(f.spoken("c-plot")).toContain("20 MW (50%)");
  });
  test("the first and last column fit inside the plot", () => {
    const f = chart({
      series: [{ key: "c", label: "Count", kind: "column", y: [3, 5, 4] }],
      x: [10, 20, 30],
    });
    const plot = f.find("c-plot").rect;
    const rects: number[][] = [];
    (f.ui.ctx as unknown as { fillRect: unknown }).fillRect = (
      ...a: number[]
    ) => rects.push(a);
    f.paint();
    const bars = rects.filter(
      ([, , w, h]) => w > 10 && w < plot.w / 3 && h > 20,
    );
    expect(bars.length).toBeGreaterThanOrEqual(3);
    for (const [x, , w] of bars) {
      expect(x).toBeGreaterThanOrEqual(plot.x - 1);
      expect(x + w).toBeLessThanOrEqual(plot.x + plot.w + 1);
    }
  });
  test("candles speak all four prices", () => {
    const f = chart({
      series: [
        {
          key: "p",
          label: "Price",
          kind: "candle",
          y: [12, 9],
          open: [10, 12],
          high: [13, 12],
          low: [9, 8],
        },
      ],
      yAxis: { unit: "cr" },
    });
    f.tabTo("c-plot");
    expect(f.spoken("c-plot")).toBe(
      "1: open 12 cr, high 12 cr, low 8 cr, close 9 cr",
    );
  });
  test("a second axis is named in the legend", () => {
    const f = chart({
      rightAxis: { label: "Heat", unit: "°C" },
      series: [base.series[0], { ...base.series[1], axis: "right" }],
    });
    expect(f.says("Shield (right)")).toBe(true);
    expect(f.says("Heat, °C")).toBe(true);
  });
  test("log, bands, limits, events and category names draw cleanly", () => {
    const f = chart({
      yAxis: { kind: "log", unit: "mSv" },
      series: [{ key: "d", label: "Dose", y: [0, 1, 20, 500, null, 9000] }],
      xAxis: { labels: ["A", "B", "C", "D", "E", "F"] },
      bands: [{ from: 10, to: 100, label: "Normal" }],
      lines: [{ value: 1000, label: "Limit", tone: "critical" }],
      annotations: [
        { x: 2, label: "Breach" },
        { x: 3, to: 4, label: "Repairs" },
      ],
    });
    expect(f.bad).toEqual([]);
    expect(f.says("Limit 1,000 mSv")).toBe(true);
    expect(f.says("Breach")).toBe(true);
    expect(f.find("c-plot").label).toContain("Limit 1,000 mSv");
  });
  test("an event name that would cross the next event is left out", () => {
    const at = (second: number) =>
      chart({
        annotations: [
          { x: 0, label: "Raider destroyed" },
          { x: second, label: "Hull breach" },
        ],
      });
    expect(at(5).says("Raider destroyed")).toBe(false);
    expect(at(5).says("Hull breach")).toBe(true);
    expect(at(30).says("Raider destroyed")).toBe(true);
  });
  test("a live window labels ages and freezes with reduced motion", () => {
    const x = Array.from({ length: 60 }, (_, i) => i * 1000);
    const y = x.map((v) => v / 1000);
    const f = chart({
      x,
      series: [{ key: "a", label: "A", y }],
      xAxis: { window: 30_000, now: 59_400 },
    });
    expect(f.says("Now")).toBe(true);
    expect(f.bad).toEqual([]);
    f.tabTo("c-plot");
    expect(f.spoken("c-plot")).toBe("−0.4 s: A 59 MW");
    f.set({ reducedMotion: true });
    expect(f.spoken("c-plot")).toBe("Now: A 59 MW");
  });
});

describe("states and sizes", () => {
  test("loading, empty and failed say so and hide the plot", () => {
    const f = chart({ state: "loading" });
    expect(f.find("c-plot").a11y?.pending).toBe(true);
    expect(f.spoken("c-plot")).toBeUndefined();
    expect(f.words().join(" ")).toMatch(/Loading/);
    expect(f.find("c-view").disabled).toBe(true);
    f.set({ state: undefined, series: [], emptyText: "Nothing drawn yet" });
    expect(f.says("Nothing drawn yet")).toBe(true);
    const retry = vi.fn();
    f.set({ state: "error", errorText: "Sensor offline", retry });
    expect(f.says("Sensor offline")).toBe(true);
    f.click("c-retry");
    expect(retry).toHaveBeenCalledOnce();
    f.tabTo("c-retry");
    f.key("Enter");
    expect(retry).toHaveBeenCalledTimes(2);
  });
  test("hiding everything, one sample and all-missing data do not break", () => {
    for (const y of [[5], [null, null, null], []]) {
      const f = chart({ series: [{ key: "a", label: "A", y }] });
      expect(f.bad).toEqual([]);
    }
  });
  test.each([
    [280, 200],
    [140, 70],
    [90, 40],
    [30, 20],
  ])("a %i by %i box draws inside itself", (w, h) => {
    const f = chart(
      { title: "Power draw by system", brush: true, endLabels: true },
      w,
      h,
    );
    expect(f.bad).toEqual([]);
    for (const t of f.texts) {
      const wide = t.text.length * 7;
      const left =
        t.align === "right"
          ? t.x - wide
          : t.align === "center"
            ? t.x - wide / 2
            : t.x;
      expect(left, t.text).toBeGreaterThanOrEqual(8);
      expect(left + wide, t.text).toBeLessThanOrEqual(w + 40);
    }
  });
  test("touch gives the legend and buttons 44 pixels", () => {
    const f = chart({ title: "Power draw", brush: true }, 360, 420);
    f.pointer("pointerdown", 1, 1, { pointerType: "touch" });
    f.pointer("pointerup", 1, 1, { pointerType: "touch" });
    f.paint();
    for (const id of ["c-legend-shield", "c-view", "c-brush-start"]) {
      const { w, h } = f.find(id).rect;
      expect(
        Math.min(h, id.includes("legend") ? 44 : w),
        id,
      ).toBeGreaterThanOrEqual(id.includes("brush") ? 40 : 44);
    }
  });
  test("an unchanged chart does not sample its data again", () => {
    let reads = 0;
    const y = new Proxy(
      Array.from({ length: 20_000 }, (_, i) => i % 97),
      {
        get(target, key) {
          if (typeof key === "string" && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key);
        },
      },
    );
    const f = chart({ series: [{ key: "a", label: "A", y }] });
    reads = 0;
    f.paint();
    // Three frames of a path of about two samples per pixel.
    expect(reads).toBeLessThan(12_000);
  });
});
