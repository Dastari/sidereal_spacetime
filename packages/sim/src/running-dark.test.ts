import { expect, test } from "vitest";
import {
  darkHeat,
  darkRefusal,
  darkSignature,
  darkThrust,
  RUNNING_DARK,
  weaponsCold,
} from "./running-dark";

const s = (seconds: number) => BigInt(Math.round(seconds * 1e6));
const T = s(1_000);
const dark = { dark: true, sinceMicros: T, heat: 0 };
const bright = { dark: false, sinceMicros: T, heat: 1 };

test("the heat store fills while dark and empties afterwards, from the clock alone", () => {
  expect(darkHeat(undefined, T)).toBe(0);
  expect(darkHeat(dark, T)).toBe(0);
  expect(darkHeat(dark, T + s(RUNNING_DARK.fillS / 2))).toBeCloseTo(0.5);
  expect(darkHeat(dark, T + s(1_000))).toBe(1);
  expect(darkHeat(bright, T + s(RUNNING_DARK.emptyS / 2))).toBeCloseTo(0.5);
  expect(darkHeat(bright, T + s(1_000))).toBe(0);
  // A clock that went back never fills or empties anything.
  expect(darkHeat(bright, T - s(5))).toBe(1);
});

test("a ship rests and cools before it goes dark again", () => {
  expect(darkRefusal(undefined, T)).toBe("");
  const short = { ...bright, heat: 0.1 };
  expect(darkRefusal(short, T + s(RUNNING_DARK.restS - 1))).toMatch(/just/);
  expect(darkRefusal(short, T + s(RUNNING_DARK.restS))).toBe("");
  expect(darkRefusal(bright, T + s(RUNNING_DARK.restS))).toMatch(/heat/);
  const cooled = RUNNING_DARK.emptyS * (1 - RUNNING_DARK.startHeat) + 1;
  expect(darkRefusal(bright, T + s(cooled))).toBe("");
});

test("weapons stay cold for a moment after the ship is bright again", () => {
  expect(weaponsCold(undefined, T)).toBe(false);
  expect(weaponsCold(dark, T + s(60))).toBe(true);
  expect(weaponsCold(bright, T + s(RUNNING_DARK.coldS - 0.1))).toBe(true);
  expect(weaponsCold(bright, T + s(RUNNING_DARK.coldS))).toBe(false);
});

test("a dark ship is quieter but never silent, and louder than normal while it cools", () => {
  const normal = { thermal: 0.4, em: 0.4, mass: 0.1 };
  const sum = (x: typeof normal) => x.thermal + x.em + x.mass;
  expect(darkSignature(normal, undefined, T)).toEqual(normal);
  const quiet = darkSignature(normal, dark, T);
  expect(quiet.mass).toBe(normal.mass);
  expect(sum(quiet)).toBeLessThan(sum(normal) / 2);
  expect(quiet.thermal).toBeGreaterThan(0);
  expect(sum(darkSignature(normal, bright, T))).toBeGreaterThan(sum(normal));
  expect(darkSignature(normal, bright, T + s(1_000))).toEqual(normal);
});

test("only what pushes forward is held back", () => {
  const engine = (id: string, rotation: number, maxThrustN: number) => ({
    ...{ id, x: 0, y: 0, rotation, maxThrustN, availability: 1 },
  });
  const control = {
    actuators: [
      engine("main", 0, 900),
      engine("jet", 0, 100),
      engine("retro", Math.PI, 400),
      engine("side", Math.PI / 2, 50),
    ],
    envelope: { forward: 10, reverse: 4, lateral: 2, angular: 1 },
    profile: { maxAcceleration: 5 },
    maxForwardSpeed: 100,
  } as unknown as Parameters<typeof darkThrust>[0];
  const held = darkThrust(control, 100);
  expect(held.actuators.map((a) => a.maxThrustN)).toEqual([315, 35, 400, 50]);
  expect(held.envelope).toMatchObject({ forward: 3.5, reverse: 4 });
  expect(held.maxForwardSpeed).toBe(100);
});
