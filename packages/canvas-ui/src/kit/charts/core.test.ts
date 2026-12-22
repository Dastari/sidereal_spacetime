import { describe, expect, test } from "vitest";
import {
  alpha,
  inkOn,
  ramp,
  sequentialColors,
  seriesColors,
  seriesStyle,
} from "./colors";
import {
  compact,
  formatAge,
  formatDuration,
  formatPercent,
  formatTick,
  formatTime,
  formatValue,
  signed,
} from "./format";
import { sankey, squarify, treeValue } from "./hierarchy";
import {
  createEase,
  createLiveSeries,
  downsample,
  envelope,
  histogram,
} from "./sample";
import {
  alignedDomain,
  bandTicks,
  linearTicks,
  logDomain,
  logTicks,
  makeScale,
  nearestIndex,
  niceAxis,
  niceDomain,
  panDomain,
  timeTicks,
  zoomDomain,
} from "./scale";

describe("scales", () => {
  test("map both ways, and keep zero out of a log scale", () => {
    const s = makeScale("linear", [10, 30], 100, 200);
    expect(s.at(20)).toBe(150);
    expect(s.invert(150)).toBe(20);
    const up = makeScale("linear", [0, 10], 200, 100);
    expect(up.at(10)).toBe(100);
    const log = makeScale("log", [1, 1000], 0, 300);
    expect(log.at(10)).toBeCloseTo(100);
    expect(log.invert(200)).toBeCloseTo(100);
    expect(log.at(0)).toBeNaN();
  });
  test("a band pads half a step at each end", () => {
    const s = makeScale("band", [0, 3], 0, 400);
    expect(s.step).toBe(100);
    expect(s.at(0)).toBe(50);
    expect(s.at(3)).toBe(350);
  });
  test("ticks are round and free of floating point noise", () => {
    expect(linearTicks([0, 1], 5).values).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(linearTicks([-0.3, 0.3], 6).values).toEqual([
      -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3,
    ]);
    expect(linearTicks([0, 3], 10, true).step).toBe(1);
    expect(linearTicks([5, 5], 4).values.length).toBeLessThan(3);
  });
  test("the axis step always lands on both edges of the range", () => {
    for (const range of [
      [0, 70],
      [-340, 510],
      [3, 1874],
      [0.02, 0.031],
      [-9, -2],
    ] as const)
      for (const count of [1, 2, 3, 5])
        for (const zero of [true, false]) {
          const { domain, step } = niceAxis(range, { count, zero });
          const ticks = linearTicks(domain, count, false, step).values;
          expect(ticks[0]).toBeCloseTo(domain[0], 9);
          expect(ticks[ticks.length - 1]).toBeCloseTo(domain[1], 9);
          expect(domain[0]).toBeLessThanOrEqual(range[0]);
          expect(domain[1]).toBeGreaterThanOrEqual(range[1]);
          expect(ticks.length).toBeLessThanOrEqual(count + 3);
        }
  });
  test("nice ranges cope with nothing and with one value", () => {
    expect(niceDomain(null)).toEqual([0, 1]);
    expect(niceDomain([0, 0])[1]).toBeGreaterThan(0);
    const [lo, hi] = niceDomain([40, 40], { zero: false });
    expect(lo).toBeLessThan(40);
    expect(hi).toBeGreaterThan(40);
  });
  test("log ticks are decades, with 2 and 5 when there is room", () => {
    expect(logDomain([3, 4200])).toEqual([1, 10_000]);
    expect(logTicks([1, 10_000], 5).values).toEqual([1, 10, 100, 1000, 10_000]);
    expect(logTicks([1, 10], 5).values).toEqual([1, 2, 5, 10]);
  });
  test("time ticks follow the clock, or count from now", () => {
    const h = 3_600_000;
    const at = Date.UTC(2318, 2, 14, 8, 7);
    const { values, step } = timeTicks([at, at + 2 * h], 5);
    expect(step).toBe(h / 2);
    expect(values.every((v) => v % step === 0)).toBe(true);
    // A live window: the labels keep their distance from now as it moves.
    const ages = (now: number) =>
      timeTicks([now - 60_000, now], 6, now).values.map((v) => v - now);
    expect(ages(at)).toEqual(ages(at + 137));
  });
  test("band ticks thin out, and a second axis shares the gridlines", () => {
    expect(bandTicks([0, 11], 4).values).toEqual([0, 3, 6, 9]);
    const [lo, hi] = alignedDomain([0, 63], 4);
    expect(lo).toBe(0);
    expect(hi).toBeGreaterThanOrEqual(63);
    expect(hi / 4).toBeCloseTo(20);
  });
  test("zoom keeps the focus still, pan stays inside", () => {
    expect(zoomDomain([0, 100], [0, 100], 0.5, 0.25)).toEqual([12.5, 62.5]);
    expect(zoomDomain([10, 60], [0, 100], 4)).toBeNull();
    expect(panDomain([10, 30], [0, 100], -40)).toEqual([0, 20]);
    expect(panDomain([10, 30], [0, 100], 900)).toEqual([80, 100]);
    expect(nearestIndex([0, 10, 20], 14)).toBe(1);
    expect(nearestIndex([], 14)).toBe(-1);
  });
});

test("numbers and times read the same everywhere", () => {
  expect(formatValue(12.345, { unit: "MW" })).toBe("12.3 MW");
  expect(formatValue(48200, { unit: "cr" })).toBe("48,200 cr");
  expect(formatValue(-4, { unit: "°" })).toBe("−4°");
  expect(formatValue(null, { unit: "MW" })).toBe("—");
  expect(formatValue(NaN)).toBe("—");
  expect(formatTick(0.5, 0.25)).toBe("0.50");
  expect(formatTick(20_000, 5000)).toBe("20k");
  expect(compact(999_950)).toBe("1M");
  expect(signed(-3.2, { unit: "%" })).toBe("−3.2%");
  expect(formatPercent(0.0004)).toBe("<0.1%");
  expect(formatPercent(0.084)).toBe("8.4%");
  expect(formatTime(Date.UTC(2318, 2, 14, 8, 5, 9))).toBe("08:05:09");
  expect(formatTime(Date.UTC(2318, 2, 14), 86_400_000)).toBe("14 Mar");
  expect(formatAge(1000, 31_000)).toBe("−30 s");
  expect(formatAge(5, 5)).toBe("Now");
  expect(formatDuration(244.2)).toBe("4:05");
  expect(formatDuration(0)).toBe("0:00");
});

describe("sampling", () => {
  test("a long series keeps its peaks and its gaps", () => {
    const n = 50_000;
    const xs = Float64Array.from({ length: n }, (_, i) => i);
    const ys: (number | null)[] = Array.from(xs, (i) => Math.sin(i / 900));
    ys[31_234] = 40;
    ys[12_000] = null;
    const keep = downsample(xs, ys, 0, n - 1, 600);
    expect(keep.length).toBeLessThan(700);
    expect(keep).toContain(31_234);
    expect(keep).toContain(12_000);
    expect(keep[0]).toBe(0);
    expect(keep[keep.length - 1]).toBe(n - 1);
    expect(keep.every((v, i) => !i || v > keep[i - 1])).toBe(true);
  });
  test("short, empty and wholly missing series pass through", () => {
    expect(downsample([1, 2, 3], [1, 2, 3], 0, 2, 100)).toEqual([0, 1, 2]);
    expect(downsample([], [], 0, -1, 100)).toEqual([]);
    const none = new Array(900).fill(null);
    expect(() =>
      downsample(
        none.map((_, i) => i),
        none,
        0,
        899,
        50,
      ),
    ).not.toThrow();
  });
  test("an envelope covers every sample", () => {
    const ys = Array.from({ length: 1000 }, (_, i) =>
      i === 777 ? 9 : Math.sin(i),
    );
    const { low, high } = envelope(ys, 50);
    expect(Math.max(...high)).toBe(9);
    expect(Math.min(...low)).toBeGreaterThanOrEqual(-1);
  });
  test("a histogram counts everything once on round edges", () => {
    const { edges, counts } = histogram([1, 2, 2.5, 9, 10, null], 5);
    expect(counts.reduce((a, b) => a + b)).toBe(5);
    expect(edges).toEqual([0, 2, 4, 6, 8, 10]);
    expect(histogram([])).toEqual({ edges: [], counts: [] });
  });
  test("live history slides without losing order or making new storage", () => {
    const live = createLiveSeries(["a"], 5);
    for (let i = 0; i < 23; i++) live.push(i, [i === 20 ? null : i * 2]);
    expect(Array.from(live.views.x)).toEqual([18, 19, 20, 21, 22]);
    expect(Array.from(live.views.y[0])).toEqual([36, 38, NaN, 42, 44]);
    const { buffer } = live.views.x;
    const { version } = live;
    for (let i = 23; i < 60; i++) live.push(i, [i]);
    expect(live.views.x.buffer).toBe(buffer);
    expect(live.version).toBe(version + 37);
    live.clear();
    expect(live.length).toBe(0);
  });
  test("easing settles, and does not move with reduced motion", () => {
    const ease = createEase(100);
    let asked = 0;
    const ask = () => asked++;
    expect(ease("a", 0, 0, ask)).toBe(0);
    const half = ease("a", 100, 30, ask);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(100);
    expect(asked).toBe(1);
    expect(ease("a", 100, 5000, ask)).toBe(100);
    expect(asked).toBe(1);
    expect(ease("a", 7, 5001, ask, true)).toBe(7);
    expect(asked).toBe(1);
  });
});

describe("layouts", () => {
  test("treemap areas match their values and fill the box", () => {
    const box = { x: 5, y: 5, w: 300, h: 200 };
    const values = [84, 46, 22, 9, 0];
    const cells = squarify(values, box);
    const total = values.reduce((a, b) => a + b);
    cells.forEach((q, i) => {
      expect(q.w * q.h).toBeCloseTo((values[i] / total) * 60_000, 4);
      expect(q.x).toBeGreaterThanOrEqual(5 - 1e-6);
      expect(q.x + q.w).toBeLessThanOrEqual(305 + 1e-6);
    });
    expect(
      treeValue({
        key: "a",
        label: "A",
        children: [
          { key: "b", label: "B", value: 2 },
          { key: "c", label: "C", value: 3 },
        ],
      }),
    ).toBe(5);
  });
  test("a flow lays nodes left to right and survives a loop", () => {
    const nodes = ["a", "b", "c", "d"].map((key) => ({ key, label: key }));
    const links = [
      { from: "a", to: "b", value: 6 },
      { from: "b", to: "c", value: 4 },
      { from: "b", to: "d", value: 2 },
    ];
    const laid = sankey(nodes, links, { w: 400, h: 200, node: 9, gap: 8 });
    const at = (i: number) => laid.nodes.find((n) => n.index === i)!;
    expect(at(0).x).toBeLessThan(at(1).x);
    expect(at(1).x).toBeLessThan(at(2).x);
    expect(at(1).value).toBe(6);
    expect(at(2).h / at(3).h).toBeCloseTo(2, 1);
    expect(() =>
      sankey(nodes, [...links, { from: "c", to: "a", value: 1 }], {
        w: 400,
        h: 200,
        node: 9,
        gap: 8,
      }),
    ).not.toThrow();
  });
});

test("series differ by more than colour", () => {
  const styles = seriesColors.map((_, i) => seriesStyle(i));
  expect(new Set(styles.map((s) => s.color)).size).toBe(styles.length);
  expect(new Set(styles.map((s) => `${s.dash.join()}|${s.marker}`)).size).toBe(
    styles.length,
  );
});

test("ink on a fill keeps a readable contrast", () => {
  const light = (hex: string) => {
    const v = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  for (const fill of [...seriesColors, ...sequentialColors]) {
    const a = light(fill),
      b = light(inkOn(fill));
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThan(
      4,
    );
  }
  expect(ramp(sequentialColors, 0)).not.toBe(ramp(sequentialColors, 1));
  expect(alpha("#102030", 0.5)).toBe("#10203080");
});
