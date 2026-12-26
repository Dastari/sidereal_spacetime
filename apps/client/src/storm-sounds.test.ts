import { expect, it, vi } from "vitest";
import { strikePeaks, strikeLight } from "@sidereal/sim/ambience";
import { createStormSounds, strikeParts } from "./storm-sounds";

const point = (x: number, atS = 0) => ({ x, y: 0, height: 0, atS });
const strike = {
  ...point(165),
  n: 1,
  seed: 32,
  near: true,
  deep: false,
  lastsS: 5,
  light: 0,
  brightness: 1,
  calm: false,
  startS: 100,
  lengthS: 0.9,
  age: 0,
  way: [point(150), point(174, 0.056)] as const,
  branches: Array.from(
    { length: 8 },
    (_, j) => [point(163, j * 0.006), point(178, 0.006 + j * 0.006)] as const,
  ),
};
const area = { x: 0, y: 0, storm: 1, fields: [], strike };
const ear = { alpha: Math.PI / 2, inside: false, station: false, busy: false };

it("schedules every visible pulse once at its actual time, including the later returns", () => {
  for (const seed of [5, 6, 7, 8, 9]) {
    const send = vi.fn();
    const storm = createStormSounds(send);
    const flash = { ...strike, seed, age: 0.05 };
    storm.moment({ ...area, strike: flash }, ear);
    storm.moment({ ...area, strike: { ...flash, age: 0.1 } }, ear);
    const parts = send.mock.calls[0][0].parts;
    const peaks = strikePeaks(seed);
    expect(parts).toHaveLength([1, 2, 3, 4, 3][seed - 5]);
    for (const [i, peak] of peaks.entries()) {
      expect(parts[i].delay).toBeCloseTo(0.45 + peak.atS);
      expect(parts[i].key).toBe(i ? "return" : seed === 5 ? "near" : "group");
      expect(strikeLight({ ...flash, age: peak.atS + 0.025 })).toBeGreaterThan(
        0.25,
      );
      if (i >= 3) expect(peak.atS - peaks[i - 3].atS).toBeGreaterThan(1);
    }
    expect(send.mock.calls[1][0].parts).toEqual([]);
  }
});
it("retains travel time and reserves the slow pressure-only rolls for glows", () => {
  const [near] = strikeParts(area, ear);
  const [middle] = strikeParts(
    { ...area, strike: { ...strike, x: 660, age: 0.125, near: false } },
    ear,
  );
  expect(middle.delay).toBeCloseTo(1.875);
  expect(middle.level).toBeLessThan(near.level);
  expect(middle.cutoff).toBeLessThan(near.cutoff);
  const deep = strikeParts(
    { ...area, strike: { ...strike, deep: true, seed: 68 } },
    ear,
  );
  expect(deep).toMatchObject([{ key: "far" }]);
  expect(deep[0].delay).toBeCloseTo(3 + 68 / 33);
  expect(
    strikeParts({ ...area, strike: { ...strike, calm: true } }, ear),
  ).toMatchObject([{ key: "far" }]);
  expect(
    strikeParts({ ...area, strike: { ...strike, brightness: 0 } }, ear),
  ).toEqual([]);
});
