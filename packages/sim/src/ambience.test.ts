import { ambienceLooksIn, areaHazards } from "@sidereal/content/ambience";
import { readAreaAmbience } from "./area-rules";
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
  strikeGlow,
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

const LOOK = fullAreaAmbience({ look: "dark-field" }),
  DARK = LOOK.fog!;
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

it("rolls smoothly from plasma streaks into smoke, including a local override", () => {
  const glide = createAmbienceGlide(),
    plasma = at(map({ ambience: { look: "plasma-storm" } }), 0),
    grey = at(map({ ambience: { look: "grey-fog" } }), 0);
  expect(glide.update(plasma, 1, true).fog.smoke).toBe(0);
  const between = glide.update(grey, 0.4).fog.smoke!;
  expect(between).toBeGreaterThan(0);
  expect(between).toBeLessThan(1);
  expect(glide.update(grey, 1, true).fog.smoke).toBe(1);
  expect(
    at(map({ ambience: { look: "grey-fog", fog: { smoke: 0 } } }), 0).fog.smoke,
  ).toBe(0);
});

it("the plasma threads fade with the fog and the disabled zone leaves no storm or sound", () => {
  const glide = createAmbienceGlide();
  const plasma = (intensityPct: number) =>
    at(
      map({
        backgroundId: "plasma-storm",
        ambience: { look: "plasma-storm", intensityPct },
      }),
      0,
    );
  const on = plasma(100),
    off = plasma(0);
  glide.update(on, 1, true);
  const fading = glide.update(off, 2);
  expect(fading.fog.threads! / on.fog.threads!).toBeCloseTo(
    fading.fog.density / on.fog.density,
  );
  const gone = glide.update(off, 10);
  expect(gone.fog.threads).toBeLessThan(0.001);
  expect(gone.fog.density).toBeLessThan(0.002);
  expect(gone.storm.perMinute).toBeLessThan(0.001);
  expect(gone.effects).toEqual([]);
  expect(ambienceLooksIn(gone.backdrop)).toEqual([]);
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
  expect(last.effects.map((e) => e.name)).toEqual(Object.keys(LOOK.effects!));
});

it("strikes close by every 14 to 30 s with one far away between, and never three flashes in a second", () => {
  const storm = { perMinute: 60 / 22 },
    begun = new Map<
      number,
      { at: number; near: boolean; deep: boolean; lastsS: number }
    >();
  for (let i = 0; i < 20 * 3600; i++) {
    const at = 1_000_000 + i / 20,
      s = strikeAt(storm, at);
    if (s && !begun.has(s.n))
      begun.set(s.n, {
        // The first may have begun before the clock of this test.
        at: at - s.age,
        ...{ near: s.near, deep: s.deep, lastsS: s.lastsS },
      });
  }
  const all = [...begun.values()],
    close = all.filter((s) => s.near);
  close.slice(1).forEach(({ at }, i) => {
    expect(at - close[i]!.at).toBeGreaterThan(13.9);
    expect(at - close[i]!.at).toBeLessThan(30.1);
  });
  all.slice(1).forEach((s, i) => {
    expect(s.near).toBe(!all[i]!.near);
    // Also at the fastest pace, which is less than four times as fast, two begin more than a second apart.
    expect(s.at - all[i]!.at).toBeGreaterThan(5.9);
    // And the glow of one is gone before the next.
    expect(s.at - all[i]!.at).toBeGreaterThan(all[i]!.lastsS);
    expect(s.lastsS).toBeLessThan(s.deep ? 16.3 : 12.1);
  });
  const deep = all.filter((s) => s.deep).length / (all.length - close.length);
  expect(deep).toBeGreaterThan(0.4);
  expect(deep).toBeLessThan(0.8);
});
it("the strikes do not change while a ship glides into a storm or out of it", () => {
  const glide = createAmbienceGlide(),
    storm = prepareAmbience(
      spaceRegion({
        ...newSystemMap("test"),
        ambience: { look: "dark-field" },
      }),
    )({ x: 0, y: 0, height: 0 }),
    clear = prepareAmbience(undefined)({ x: 0, y: 0, height: 0 }),
    paces = new Set<number | undefined>();
  for (let i = 0; i < 200; i++) {
    const { perMinute, pace } = glide.update(
      i < 100 ? storm : clear,
      0.1,
    ).storm;
    if (perMinute > 0) paces.add(pace);
  }
  expect([...paces]).toEqual([60 / 22]);
});
it("its glow sinks as long as the thunder rolls, softly, with flickers only for who wants them", () => {
  for (const seed of [7, 4242, 999_983]) {
    const s = (age: number) => ({ age, seed, lastsS: 9.5 });
    expect(strikeGlow(s(1)).light).toBeGreaterThan(0.6);
    expect(strikeGlow(s(6)).light).toBeGreaterThan(0.12);
    expect(strikeGlow(s(9.5)).light).toBe(0);
    let most = 0;
    for (let age = 1, before = 0; age < 9.5; age += 0.02) {
      const { flicker } = strikeGlow(s(age));
      // Faint, and no jump that would be a flash.
      expect(flicker - before).toBeLessThan(0.08);
      most = Math.max(most, flicker);
      before = flicker;
      expect(strikeGlow(s(age), true).flicker).toBe(0);
    }
    expect(most).toBeGreaterThan(0.25);
  }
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

it("one intensity scales a preset after overrides, preserving the original map at 100%", () => {
  const zone = (intensityPct?: number) => ({
    ambience: readAreaAmbience({
      look: "dark-field",
      intensityPct,
      storm: { brightness: 0.3 },
    }),
    backgroundId: "green-storm",
  });
  const sample = (p?: number) => at(map(zone(p)), 0);
  expect(sample(100)).toEqual(sample());
  expect(sample(0)).toEqual(at(map(), 0));
  expect(sample(50).fog.density).toBeCloseTo(DARK.density! / 2);
  expect(sample(300).fog.density).toBe(1);
  expect(sample(300).storm.brightness).toBeCloseTo(0.9);
  expect(
    ambienceLooksIn(
      createAmbienceGlide().update(sample(300), 1, true).backdrop,
    )[0]!.weight,
  ).toBe(3);
  expect(areaHazards(zone(0).ambience)).toBeUndefined();
  expect(areaHazards(zone(300).ambience)?.strikes).toEqual({
    perMinute: 0.75,
    damage: 270,
  });
  expect(
    areaHazards({ look: "plasma-storm", intensityPct: 50 })?.harm?.perM2S,
  ).toBeCloseTo(0.06);
  expect(() => zone(301)).toThrow();
});
