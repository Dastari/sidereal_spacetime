import { expect, it, vi } from "vitest";
import { strikePeaks } from "@sidereal/sim/ambience";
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
  expect(parts.filter((p) => p.key === "crack").map((p) => p.delay)).toEqual([
    0.5,
    0.5 + strikePeaks(32)[1].atS,
  ]);
  expect(parts.filter((p) => p.key === "fork")).toHaveLength(8);
  expect(parts[0].angle).toBeCloseTo(Math.PI / 2);
  expect(
    strikeParts(area, { ...ear, alpha: ear.alpha + Math.PI })[0].angle,
  ).toBeCloseTo(-Math.PI / 2);
  expect(
    strikeParts({ ...area, strike: { ...strike, age: 0.62 } }, ear),
  ).toEqual([]);
});
it("keeps the remote roll, softens the middle and removes sharp peaks on fewer flashes", () => {
  const far = strikeParts(
    { ...area, strike: { ...strike, x: 1200, near: false } },
    ear,
  );
  expect(far.length).toBe(4);
  expect(far.every((p) => p.key === "roll" && p.delay > 3.6)).toBe(true);
  const deep = strikeParts(
    { ...area, strike: { ...strike, near: false, deep: true } },
    ear,
  );
  expect(deep.every((p) => p.key === "roll" && p.delay > 3)).toBe(true);
  for (const s of [
    { ...strike, x: 350 },
    { ...strike, calm: true },
  ]) {
    const parts = strikeParts({ ...area, strike: s }, ear);
    expect(new Set(parts.map((p) => p.key))).toEqual(new Set(["rip", "roll"]));
  }
  const wall = strikeParts(area, { ...ear, station: true }).filter(
    (p) => p.echo,
  );
  const cloud = strikeParts(area, ear).filter((p) => p.echo);
  expect(wall[0].level).toBeLessThan(cloud[0].level);
  expect(cloud.filter((p) => p.key === "rip").map((p) => p.cutoff)).toEqual([
    745, 414, 195,
  ]);
  const cabin = strikeParts(area, { ...ear, inside: true });
  expect(cabin.every((p) => !p.echo && p.cutoff <= 268)).toBe(true);
  expect(cabin.some((p) => p.cutoff === 112)).toBe(true);
});
