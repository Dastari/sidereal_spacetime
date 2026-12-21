import { afterEach, describe, expect, test, vi } from "vitest";
import { createFunnelChart, createSankeyChart, createTreemap } from "./flow";
import {
  createBarChart,
  createHeatmap,
  createScatterChart,
  createTimeline,
} from "./marks";
import {
  createPieChart,
  createPolarPlot,
  createRadarChart,
  createRadialBarChart,
  createSunburst,
} from "./radial";
import { createSignalScope, drawBullet, drawSparkline } from "./spark";
import { drawTip } from "./frame";
import { chartFixture } from "./test-chart";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("bars", () => {
  const props = {
    label: "Shots",
    axis: { unit: "t" },
    series: [
      { key: "fired", label: "Fired" },
      { key: "hit", label: "Hit" },
    ],
    rows: [
      { key: "rail", label: "Railgun", values: [48, 31] },
      { key: "laser", label: "Laser", values: [312, null], target: 200 },
    ],
  };
  const make = (extra: object = {}) =>
    chartFixture((ui) => {
      const chart = createBarChart(ui, "b");
      return (r) => chart.draw(r, { ...props, ...extra });
    });
  test("arrows move by row and by series", () => {
    const f = make();
    f.tabTo("b-plot");
    expect(f.spoken("b-plot")).toBe("Railgun, Fired, 48 t");
    f.key("ArrowRight");
    expect(f.spoken("b-plot")).toBe("Railgun, Hit, 31 t");
    f.key("ArrowDown");
    expect(f.spoken("b-plot")).toBe("Laser, Hit, —, target 200 t");
    f.key("Home");
    expect(f.spoken("b-plot")).toBe("Railgun, Fired, 48 t");
  });
  test("the pointer picks the row, and activation reports it", () => {
    const activate = vi.fn();
    const f = make({ activate });
    f.hover("b-plot", 0.4, 0.8);
    expect(f.spoken("b-plot")).toMatch(/^Laser/);
    const { rect } = f.find("b-plot");
    f.clickAt(rect.x + 150, rect.y + rect.h * 0.8);
    expect(activate).toHaveBeenCalledWith(1);
  });
  test("stacked and facing rows, and one series with values", () => {
    for (const mode of ["stacked", "diverging"] as const) {
      const f = make({
        mode,
        rows: [{ key: "a", label: "A", values: [-40, 90] }],
      });
      f.hover("b-plot", 0.9);
      expect(f.spoken("b-plot")).toContain("90 t");
      expect(f.bad).toEqual([]);
    }
    const one = make({ series: [props.series[0]] });
    expect(one.says("48 t")).toBe(true);
  });
  test("no rows is an empty state", () => {
    expect(make({ rows: [] }).says("No readings")).toBe(true);
  });
});

test("scatter: arrows go to the neighbour in that direction", () => {
  const f = chartFixture((ui) => {
    const chart = createScatterChart(ui, "s");
    return (r) =>
      chart.draw(r, {
        label: "Mass and speed",
        xAxis: { label: "Mass", unit: "t" },
        yAxis: { label: "Speed", unit: "m/s" },
        groups: [
          {
            key: "a",
            label: "Scouts",
            points: [
              { x: 10, y: 600, label: "Wren" },
              { x: 40, y: 500, label: "Tern" },
            ],
          },
          {
            key: "b",
            label: "Freighters",
            points: [{ x: 300, y: 100, label: "Mule", size: 40 }],
          },
        ],
      });
  });
  f.tabTo("s-plot");
  const first = f.spoken("s-plot")!;
  expect(first).toContain("Wren");
  f.key("ArrowRight");
  expect(f.spoken("s-plot")).toContain("Tern");
  f.key("ArrowRight");
  expect(f.spoken("s-plot")).toContain("Mule");
  f.click("s-legend-b");
  f.click("s-view");
  expect(f.says("Wren")).toBe(true);
  expect(f.says("Mule")).toBe(false);
  expect(f.bad).toEqual([]);
});

test("a tooltip that flips at the screen edge clears the whole mark", () => {
  const at = (span: number) =>
    chartFixture((ui) => () => {
      drawTip(
        ui,
        "x",
        { x: 510, y: 100 },
        { title: "Cell", rows: [] },
        { span },
      );
    }).texts.find((t) => t.text === "Cell")!.x;
  expect(at(0) - at(60)).toBe(60);
});

test("heatmap: cells read by row and column, totals add up, gaps are named", () => {
  const f = chartFixture((ui) => {
    const chart = createHeatmap(ui, "h");
    return (r) =>
      chart.draw(r, {
        label: "Crew",
        rows: ["Wren", "Mule"],
        columns: ["Pilot", "Medic"],
        values: [1, 2, 3, null],
        totals: true,
        print: true,
      });
  });
  f.tabTo("h-plot");
  expect(f.spoken("h-plot")).toMatch(/Wren.*Pilot.*1/);
  f.key("ArrowRight");
  f.key("ArrowDown");
  expect(f.spoken("h-plot")).toMatch(/Mule.*Medic.*(no reading|—)/i);
  expect(f.says("6")).toBe(true);
  expect(f.says("4")).toBe(true);
  expect(f.bad).toEqual([]);
});

test("timeline: a name beside a moment stays clear of the time marker", () => {
  const m = 60_000;
  const f = chartFixture((ui) => {
    const chart = createTimeline(ui, "t");
    return (r) =>
      chart.draw(r, {
        label: "Work log",
        now: 40 * m,
        domain: [0, 60 * m],
        lanes: [{ key: "a", label: "Coolant" }],
        spans: [{ key: "1", lane: "a", from: 38 * m, label: "Pump 2 tripped" }],
      });
  });
  expect(f.texts.find((t) => t.text === "Pump 2 tripped")?.align).toBe("right");
});

test("timeline: spans, open spans and moments are read with their length", () => {
  const m = 60_000;
  const activate = vi.fn();
  const f = chartFixture((ui) => {
    const chart = createTimeline(ui, "t");
    return (r) =>
      chart.draw(r, {
        label: "Work log",
        activate,
        now: 50 * m,
        domain: [0, 60 * m],
        lanes: [
          { key: "a", label: "Reactor" },
          { key: "b", label: "Coolant" },
        ],
        spans: [
          { key: "1", lane: "a", from: 0, to: 20 * m, label: "Fuel" },
          {
            key: "2",
            lane: "a",
            from: 30 * m,
            to: null,
            label: "Test",
            tone: "warning",
          },
          {
            key: "3",
            lane: "b",
            from: 25 * m,
            label: "Trip",
            tone: "critical",
          },
        ],
      });
  });
  // A moment has its name beside it.
  expect(f.says("Trip")).toBe(true);
  f.tabTo("t-plot");
  expect(f.spoken("t-plot")).toMatch(/^Fuel, Reactor, from 00:00/);
  f.key("ArrowRight");
  expect(f.spoken("t-plot")).toMatch(/Test|Trip/);
  f.key("Enter");
  expect(activate).toHaveBeenCalledOnce();
  expect(f.bad).toEqual([]);
});

const cargo = [
  {
    key: "ore",
    label: "Ore",
    children: [
      { key: "iron", label: "Iron", value: 60 },
      { key: "ti", label: "Titanium", value: 40 },
    ],
  },
  {
    key: "food",
    label: "Food",
    children: [{ key: "bread", label: "Rations", value: 50 }],
  },
];

test("treemap: opens a group and returns by button or Escape", () => {
  const f = chartFixture((ui) => {
    const chart = createTreemap(ui, "m");
    return (r) =>
      chart.draw(r, { label: "Hold", unit: "t", nodes: cargo, capacity: 200 });
  });
  expect(f.says("Free")).toBe(true);
  f.tabTo("m-plot");
  expect(f.spoken("m-plot")).toMatch(/Iron/);
  f.key("Enter");
  expect(f.has("m-all")).toBe(true);
  expect(f.says("Rations")).toBe(false);
  f.key("Escape");
  expect(f.has("m-all")).toBe(false);
  const { rect } = f.find("m-plot");
  f.clickAt(rect.x + 20, rect.y + 60);
  f.click("m-all");
  expect(f.says("Rations")).toBe(true);
});

test("sunburst: rings by arrow, opens and goes back", () => {
  const f = chartFixture(
    (ui) => {
      const chart = createSunburst(ui, "s");
      return (r) =>
        chart.draw(r, {
          label: "Hold",
          unit: "t",
          root: { key: "all", label: "Hold", children: cargo },
        });
    },
    360,
    360,
  );
  f.tabTo("s-plot");
  expect(f.spoken("s-plot")).toBe("Ore in Hold: 100 t, 67%");
  f.key("ArrowUp");
  expect(f.spoken("s-plot")).toBe("Iron in Ore: 60 t, 40%");
  f.key("ArrowDown");
  f.key("Enter");
  expect(f.has("s-up")).toBe(true);
  expect(f.spoken("s-plot")).toBe("Iron in Ore: 60 t, 60%");
  f.key("Escape");
  expect(f.has("s-up")).toBe(false);
  expect(f.bad).toEqual([]);
});

test("flow: nodes give what goes in and out, links give their amount", () => {
  const f = chartFixture((ui) => {
    const chart = createSankeyChart(ui, "k");
    return (r) =>
      chart.draw(r, {
        label: "Power",
        unit: "MW",
        nodes: ["reactor", "bus", "engines", "shield"].map((key) => ({
          key,
          label: key,
        })),
        links: [
          { from: "reactor", to: "bus", value: 60 },
          { from: "bus", to: "engines", value: 40 },
          { from: "bus", to: "shield", value: 15 },
        ],
      });
  });
  f.tabTo("k-plot");
  expect(f.spoken("k-plot")).toBe("reactor, 60 MW out");
  f.hover("k-plot", 0.25);
  expect(f.spoken("k-plot")).toBe("reactor to bus: 60 MW");
  f.click("k-view");
  expect(f.says("engines")).toBe(true);
  expect(f.bad).toEqual([]);
});

test("flow: names never print over each other in a narrow box", () => {
  const f = chartFixture(
    (ui) => {
      const chart = createSankeyChart(ui, "k");
      const names = [
        "Iron ore",
        "Smelter",
        "Steel",
        "Plate press",
        "Store",
        "Wire mill",
      ];
      return (r) =>
        chart.draw(r, {
          label: "Steel",
          unit: "t/h",
          nodes: names.map((key) => ({ key, label: key })),
          links: names
            .slice(1)
            .map((to, i) => ({ from: names[i], to, value: 60 - i })),
        });
    },
    300,
    200,
  );
  const boxes = f.texts.map((t) => {
    const w = t.text.length * 7;
    return { ...t, left: t.align === "right" ? t.x - w : t.x, w };
  });
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => {
      const over =
        a.left < b.left + b.w &&
        b.left < a.left + a.w &&
        Math.abs(a.y - b.y) < 11;
      expect(over, `${a.text} over ${b.text}`).toBe(false);
    }),
  );
});

test("funnel: each stage gives its share of the first and of the last", () => {
  const f = chartFixture((ui) => {
    const chart = createFunnelChart(ui, "f");
    return (r) =>
      chart.draw(r, {
        label: "Missiles",
        stages: [
          { key: "a", label: "Fired", value: 200 },
          { key: "b", label: "Locked", value: 100 },
          { key: "c", label: "Hit", value: 0 },
        ],
      });
  });
  expect(f.says("200")).toBe(true);
  expect(f.words().join(" ")).toContain("50% kept");
  f.tabTo("f-plot");
  f.key("ArrowDown");
  expect(f.spoken("f-plot")).toMatch(/Locked.*100.*50%/);
  expect(f.bad).toEqual([]);
});

describe("round charts", () => {
  const slices = [
    { key: "hull", label: "Hull", value: 60 },
    { key: "cargo", label: "Cargo", value: 30 },
    { key: "crew", label: "Crew", value: 10 },
  ];
  test("a pie lists shares beside it, or toggles a legend when small", () => {
    const make = (w: number) =>
      chartFixture(
        (ui) => {
          const chart = createPieChart(ui, "p");
          return (r) => chart.draw(r, { label: "Mass", unit: "t", slices });
        },
        w,
        260,
      );
    const wide = make(400);
    expect(wide.says("60%")).toBe(true);
    expect(wide.says("100 t")).toBe(true);
    wide.tabTo("p-plot");
    wide.key("ArrowRight");
    expect(wide.spoken("p-plot")).toBe("Cargo: 30 t, 30%");
    const small = make(240);
    small.click("p-legend-hull");
    small.tabTo("p-plot");
    expect(small.spoken("p-plot")).toBe("Cargo: 30 t, 75%");
  });
  test("a long total gives its unit to the line below", () => {
    const f = chartFixture(
      (ui) => {
        const chart = createPieChart(ui, "p");
        return (r) =>
          chart.draw(r, {
            label: "Value",
            unit: "cr",
            slices: [{ key: "a", label: "A", value: 1_049_000 }],
          });
      },
      320,
      180,
    );
    expect(f.says("1,049,000")).toBe(true);
    expect(f.says("Total, cr")).toBe(true);
  });
  test("radial bars, radar and polar read by key and cope with gaps", () => {
    const f = chartFixture(
      (ui) => {
        const bars = createRadialBarChart(ui, "bars"),
          radar = createRadarChart(ui, "radar"),
          polar = createPolarPlot(ui, "polar");
        return (r) => {
          const w = r.w / 3;
          bars.draw(
            { ...r, w },
            {
              label: "Levels",
              unit: "%",
              bars: [
                { key: "a", label: "Air", value: 96 },
                { key: "b", label: "Water", value: null },
              ],
            },
          );
          radar.draw(
            { ...r, x: r.x + w, w },
            {
              label: "Ships",
              axes: ["Speed", "Armour", "Cargo"].map((key) => ({
                key,
                label: key,
                max: 10,
              })),
              series: [{ key: "w", label: "Wren", values: [9, 3, null] }],
            },
          );
          polar.draw(
            { ...r, x: r.x + w * 2, w },
            {
              label: "Heat",
              unit: "kW",
              series: [
                {
                  key: "h",
                  label: "Hull",
                  values: Array.from({ length: 36 }, (_, i) =>
                    i === 4 ? null : i,
                  ),
                },
              ],
            },
          );
        };
      },
      900,
      280,
    );
    f.tabTo("bars-plot");
    expect(f.spoken("bars-plot")).toBe("Air: 96%, 96%");
    f.tabTo("radar-plot");
    expect(f.spoken("radar-plot")).toMatch(/Speed.*Wren.*9/);
    f.tabTo("polar-plot");
    expect(f.spoken("polar-plot")).toMatch(/0°|Bow/);
    f.key("ArrowRight");
    expect(f.spoken("polar-plot")).toMatch(/10°/);
    expect(f.bad).toEqual([]);
  });
});

test("scope: a dense signal reads its lowest and highest", () => {
  const samples = Float32Array.from({ length: 30_000 }, (_, i) =>
    Math.sin(i / 9),
  );
  const f = chartFixture((ui) => {
    const chart = createSignalScope(ui, "o");
    return (r) =>
      chart.draw(r, {
        label: "Hull",
        samples,
        interval: 0.05,
        unit: "g",
        threshold: 0.9,
      });
  });
  f.tabTo("o-plot");
  expect(f.spoken("o-plot")).toMatch(/ms: .* to .* g/);
  expect(f.words().some((t) => t.includes("limit 0.9 g"))).toBe(true);
  expect(f.bad).toEqual([]);
});

test("sparklines and bullets draw gaps, flat lines, one sample and none", () => {
  const f = chartFixture((ui) => (r) => {
    for (const data of [
      [1, 2, null, 4],
      [5, 5, 5],
      [3],
      [],
      [null, null],
      [-4, 2, -1],
    ])
      for (const bars of [true, false])
        drawSparkline(ui, { ...r, h: 24 }, data, { bars, baseline: 0 });
    drawBullet(
      ui,
      { ...r, h: 32 },
      { label: "Output", value: null, max: 100, target: 80 },
    );
    drawBullet(
      ui,
      { ...r, y: 80, h: 32 },
      { label: "Uptime", value: 140, max: 100, unit: "%" },
    );
  });
  expect(f.bad).toEqual([]);
  expect(f.says("—")).toBe(true);
  expect(f.says("140%")).toBe(true);
});
