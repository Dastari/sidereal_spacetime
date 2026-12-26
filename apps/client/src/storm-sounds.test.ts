import { expect, it, vi } from "vitest";
import { strikeFlickers, strikePeaks } from "@sidereal/sim/ambience";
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

it("schedules only one discharge, split across the visible arms and the second flash", () => {
  const send = vi.fn(),
    storm = createStormSounds(send);
  storm.moment(area, ear);
  storm.moment({ ...area, strike: { ...strike, age: 0.02 } }, ear);
  const parts = strikeParts(area, ear);
  expect(send.mock.calls[0][0].parts).toEqual(parts);
  expect(send.mock.calls[1][0].parts).toEqual([]);
  expect(
    parts.filter((p) => !p.echo && p.key === "crack").map((p) => p.delay),
  ).toEqual([0.5, 0.5 + strikePeaks(32)[1].atS]);
  expect(parts.filter((p) => !p.echo && p.key === "fork")).toHaveLength(8);
  expect(parts[0].angle).toBeCloseTo(Math.PI / 2);
  expect(
    strikeParts(area, { ...ear, alpha: ear.alpha + Math.PI })[0].angle,
  ).toBeCloseTo(-Math.PI / 2);
  expect(
    strikeParts({ ...area, strike: { ...strike, age: 0.62 } }, ear),
  ).toEqual([]);
});
it("spreads nine groups of crack echoes over the pressure wave and two flickers", () => {
  const parts = strikeParts(area, ear);
  const groups = parts.filter((p) => p.key === "crack" && p.echo);
  expect(groups).toHaveLength(18);
  expect(parts.filter((p) => p.key === "fork" && p.echo)).toHaveLength(9);
  const firsts = groups.filter((_, i) => i % 2 === 0);
  expect(firsts[0].delay).toBeCloseTo(0.85, 1);
  expect(firsts[8].delay).toBeGreaterThan(9.7);
  expect(firsts[8].cutoff).toBeLessThan(700);
  expect(firsts[8].level).toBeLessThan(firsts[0].level / 4);
  expect(firsts.some((p) => Math.sin(p.angle) < 0)).toBe(true);
  expect(parts.find((p) => p.key === "body")?.delay).toBeCloseTo(0.608);
  const swells = parts.filter((p) => p.key === "swell");
  expect(swells.slice(0, 2).map((p) => p.delay)).toEqual(
    strikeFlickers(strike.seed).map((p) => 0.5 + p.atS),
  );
  expect(swells[3].delay + 5.46 / swells[3].rate - 0.5).toBeCloseTo(12.26);
  const wall = strikeParts(area, { ...ear, station: true }).filter(
    (p) => p.echo,
  );
  expect(wall[0].level).toBeLessThan(groups[0].level);
  expect(parts[0].hull?.cutoff).toBe(360);
  expect(parts.find((p) => p.key === "body")!.hull!.level).toBeGreaterThan(
    parts.find((p) => p.key === "body")!.level,
  );
});
it("keeps the deep roll late and crack-free while a distant visible channel echoes", () => {
  const far = strikeParts(
    { ...area, strike: { ...strike, x: 1200, near: false } },
    ear,
  );
  expect(far[0].delay).toBeCloseTo(1200 / 330);
  expect(far[0].cutoff).toBe(1680);
  expect(far.some((p) => p.echo && p.key === "crack")).toBe(true);
  const deep = strikeParts(
    { ...area, strike: { ...strike, near: false, deep: true, seed: 57161 } },
    ear,
  );
  expect(deep.map((p) => p.key)).toEqual([
    "body",
    "swell",
    "swell",
    "swell",
    "swell",
  ]);
  expect(deep[0].delay).toBeCloseTo(3 + 61 / 33);
  expect(deep[4].delay + 5.46 / deep[4].rate - deep[0].delay).toBeCloseTo(
    17.59,
    1,
  );
  expect(
    strikeParts({ ...area, strike: { ...strike, calm: true } }, ear).some(
      (p) => p.key === "crack" || p.key === "fork",
    ),
  ).toBe(false);
});
