import { AMBIENCE_LOOKS } from "@sidereal/content/ambience";
import { newSystemMap } from "@sidereal/content/system-map";
import { newMapZone, type MapZone } from "@sidereal/content/zones";
import { expect, it } from "vitest";
import {
  createAmbienceGlide,
  fullAreaAmbience,
  prepareAmbience,
  STRIKE_RUN_S,
  strikeAt,
  strikeBranches,
  strikeLight,
  strikeRun,
} from "./ambience";
import { spaceRegion } from "./space-background";

const map = (...zones: Partial<MapZone>[]) =>
  spaceRegion({
    ...newSystemMap("test"),
    backgroundId: "orion-veil",
    radius: 100_000,
    zones: zones.map((z, i) => ({
      ...newMapZone(`zone-${i}`),
      ...{ shape: "ellipsoid", width: 4000, length: 4000, feather: 500 },
      ...z,
    })),
  });
const at = (region: ReturnType<typeof map>, x: number) =>
  prepareAmbience(region)({ x, y: 0, height: 0 });

const DARK = fullAreaAmbience({ look: "dark-field" }).fog!;
it("changes over the width of the edge, and the higher area wins", () => {
  const region = map(
    { ambience: { look: "dark-field" }, backgroundId: "green-storm" },
    {
      ...{ x: 1000, width: 1000, length: 1000, feather: 100, priority: 5 },
      ambience: { fog: { density: 0.2 } },
    },
  );
  expect(at(region, 2100).fog.density).toBe(0);
  const edge = at(region, -1750);
  expect(edge.fog.density).toBeGreaterThan(0.3);
  expect(edge.fog.density).toBeLessThan(0.6);
  // A colour of fog that begins is its own and not a mix with nothing.
  expect(edge.fog.glow[1]).toBeCloseTo(DARK.glow![1]);
  expect(at(region, -1000)).toMatchObject({
    fog: { density: DARK.density },
    music: "dark",
    backdrop: [{ id: "green-storm", weight: 1 }],
  });
  // Only the fog is another one there: light and sky are those of the area round it.
  expect(at(region, 1000).fog.density).toBeCloseTo(0.2);
  expect(at(region, 1000).light.key).toBeCloseTo(0.16);
});

it("never cuts: a jump into the middle of an area takes seconds", () => {
  const region = map({
      ambience: { look: "dark-field" },
      backgroundId: "green-storm",
    }),
    glide = createAmbienceGlide();
  let last = glide.update(at(region, 50_000), 1 / 60);
  const green = (a: typeof last) =>
    a.backdrop.find((b) => b.id === "green-storm")?.weight ?? 0;
  let most = 0;
  for (let i = 0; i < 60 * 8; i++) {
    const { density } = last.fog,
      { key } = last.light,
      sky = green(last);
    last = glide.update(at(region, 0), 1 / 60);
    most = Math.max(
      ...[most, Math.abs(last.fog.density - density)],
      ...[Math.abs(last.light.key - key), Math.abs(green(last) - sky)],
    );
    if (i === 20) expect(last.fog.density).toBeLessThan(0.2);
  }
  expect(most).toBeLessThan(0.02);
  expect(last.fog.density).toBeCloseTo(DARK.density!, 2);
  expect(green(last)).toBeGreaterThan(0.99);
  expect(last.effects.map((e) => e.name)).toEqual(
    Object.keys(AMBIENCE_LOOKS["dark-field"]!.effects!),
  );
});

it("shows lightning as often as asked and never three flashes in a second", () => {
  const storm = { perMinute: 14 },
    peaks: number[] = [];
  const strikes = new Set<number>();
  let before = 0,
    rising = false;
  for (let i = 0; i < 100 * 1200; i++) {
    const s = strikeAt(storm, 1_000_000 + i / 100);
    if (s) strikes.add(s.n);
    const light = s ? strikeLight(s) : 0;
    if (light > before) rising = true;
    else if (light < before && rising) {
      rising = false;
      if (before > 0.1) peaks.push(i / 100);
    }
    before = light;
  }
  expect(strikes.size / 20).toBeGreaterThan(11);
  expect(strikes.size / 20).toBeLessThan(17);
  expect(peaks.filter((t, i) => i > 1 && t - peaks[i - 2]! < 1)).toEqual([]);
});

it("the arms of a strike are the same for everybody and lie on its way", () => {
  for (const seed of [7, 4242, 999_983]) {
    const arms = strikeBranches(seed);
    expect(strikeBranches(seed)).toEqual(arms);
    for (const { from, atS, endS } of arms) {
      // An arm begins when the crack gets there.
      if (atS > 0) expect(strikeRun(atS)).toBeCloseTo((from + 1) / 2);
      expect(endS).toBeGreaterThanOrEqual(atS);
      expect(endS).toBeLessThanOrEqual(STRIKE_RUN_S);
    }
  }
});
it("a belt and a whole ring change space along the rocks, not in the middle", () => {
  const rocks = {
      ...{ x: 0, y: 0, height: 0, width: 8000, length: 8000, depth: 60 },
      ...{ procedural: true, density: 20, seed: 1 },
      ...{ minRadius: 5, maxRadius: 10, resources: [] },
      ambience: { fog: { density: 0.8 } },
    },
    region = spaceRegion({
      ...newSystemMap("test"),
      radius: 100_000,
      fields: [
        {
          ...{ ...rocks, id: "ring", name: "Ring", shape: "ring" },
          ...{ innerRadius: 3000, outerRadius: 4000, vertices: [] },
        },
        {
          ...{ ...rocks, id: "belt", name: "Belt", shape: "belt" },
          ...{ x: 20_000, beltWidth: 800 },
          vertices: [
            { x: 0, y: -5000 },
            { x: 0, y: 0 },
            { x: 5000, y: 0 },
          ],
        },
      ],
    }),
    fog = (x: number, y: number) =>
      prepareAmbience(region)({ x, y, height: 0 }).fog.density;
  expect(fog(0, 3500)).toBeCloseTo(0.8);
  expect(fog(0, 0)).toBe(0);
  expect(fog(20_000, -2500)).toBeCloseTo(0.8);
  expect(fog(22_500, 0)).toBeCloseTo(0.8);
  expect(fog(22_500, -2500)).toBe(0);
});
