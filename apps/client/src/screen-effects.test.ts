import { expect, it } from "vitest";
import type { ScreenEffectName } from "@sidereal/content/screen-effects";
import {
  createBodyEffects,
  nightVisionReady,
  type BodyReading,
} from "./screen-effects";

const suit = {
  ...{ oxygenLitres: 100, powerJ: 180_000 },
  ...{ helmetSealed: true, nightVision: false },
};
const well: BodyReading = {
  vitals: {
    ...{ health: 100, maxHealth: 100, state: "active", downedUntilMicros: 0n },
  },
  ...{ exposureDueMicros: 0n, suit, visor: true, outside: false },
  ...{ seated: false, breathS: 5 },
};
/** The effects of a reading at second 100 of the server's clock. */
function setup() {
  let body: BodyReading | undefined = well,
    ms = 0,
    helm = false;
  const effects = createBodyEffects(
    () => body,
    () => helm,
    () => ms,
    () => 100e6,
  );
  return {
    of(change: Partial<BodyReading> = {}, at = ms) {
      body = { ...well, ...change };
      ms = at;
      const out = effects();
      return (name: ScreenEffectName) =>
        out.find((e) => e.name === name)?.strength ?? 0;
    },
    helm: (on: boolean) => (helm = on),
    all: () => effects(),
  };
}
const micros = (seconds: number) => BigInt(Math.round((100 + seconds) * 1e6));
const hurtTo = (health: number, state = "active", until = 0n) => ({
  vitals: { health, maxHealth: 100, state, downedUntilMicros: until },
});

it("asks for nothing while the player is well", () => {
  const s = setup();
  s.of({});
  expect(s.all()).toEqual([]);
});

it("tells one story from the held breath to waking up", () => {
  const s = setup(),
    air = (left: number, health: number) =>
      s.of({ exposureDueMicros: micros(left), ...hurtTo(health) })("low-air");
  const story = [air(5, 100), air(2, 100), air(0.2, 90), air(0.2, 30)];
  expect(story).toEqual([...story].sort((a, b) => a - b));
  expect(story[0]).toBeGreaterThan(0.2);
  // Deep Breath: the picture closes in over all ten seconds.
  const deep = [10, 6].map((left) =>
    s.of({ exposureDueMicros: micros(left), breathS: 10 })("low-air"),
  );
  expect(deep[0]).toBeCloseTo(story[0]!, 5);
  expect(deep[1]).toBeGreaterThan(deep[0]!);
  expect(story[3]).toBeLessThan(1);
  const dead = (left: number) => s.of(hurtTo(0, "dead", micros(left)));
  expect(dead(6)("low-air")).toBe(0);
  // The body stays in sight; the lids shut just before the place changes.
  expect(dead(6)("blackout")).toBeLessThan(0.7);
  expect(dead(0.5)("blackout")).toBe(1);
  expect(s.of({})("blackout")).toBe(0);
});

it("warns of the last oxygen of the suit only outside", () => {
  const s = setup(),
    thin = { suit: { ...suit, oxygenLitres: 1 } };
  expect(s.of(thin)("low-air")).toBe(0);
  expect(s.of({ ...thin, outside: true })("low-air")).toBeGreaterThan(0.1);
});

it("disturbs the picture at the helm when the electronics are hit, not when they are mended", () => {
  const s = setup(),
    at = (hp: number, ms: number) =>
      s.of(
        { seated: true, electronics: new Map([["core", hp]]) },
        ms,
      )("interference");
  expect(at(80, 0)).toBe(0);
  expect(at(60, 100)).toBeGreaterThan(0.6);
  expect(at(60, 5000)).toBe(0);
  expect(at(70, 5100)).toBe(0);
});

it("has night vision behind a shut visor with power, or at a helm", () => {
  const s = setup(),
    on = { suit: { ...suit, nightVision: true } };
  expect(s.of(on)("night-vision")).toBe(1);
  expect(s.of({ ...on, visor: false })("night-vision")).toBe(0);
  for (const change of [{ helmetSealed: false }, { powerJ: 0 }])
    expect(
      nightVisionReady({ ...well, suit: { ...suit, ...change } }).ready,
    ).toBe(false);
  expect(s.of({ ...on, visor: false, goggles: true })("night-vision")).toBe(1);
  s.helm(true);
  expect(s.of({})("night-vision")).toBe(0);
  expect(s.of({ seated: true, visor: false })("night-vision")).toBe(1);
});
