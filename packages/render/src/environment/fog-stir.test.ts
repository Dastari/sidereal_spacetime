import { expect, it } from "vitest";
import type { Scene } from "@babylonjs/core/scene";
import { FLOW_M, flowPlace, FLOW_STEP_S, leftAfter } from "./fog-flow";
import { FOG_SOURCES, fogStir, MISSILE_TRAIL } from "./fog-stir";

const fresh = () => fogStir({} as Scene),
  origin = { x: 0, y: 0 },
  calm = { x: 0, z: 0 };

it("keeps nothing where there is no fog, and nothing of an earlier fog", () => {
  const stir = fresh();
  stir.blast(0, 0, 10, 1);
  stir.trail("m", 0, 0, MISSILE_TRAIL);
  stir.set(true);
  expect(stir.take(FLOW_STEP_S, origin, origin, [], [], calm)).toEqual([]);
  stir.blast(0, 0, 10, 1);
  stir.set(false);
  stir.set(true);
  expect(stir.take(FLOW_STEP_S, origin, origin, [], [], calm)).toEqual([]);
});

it("draws a missile's way without a gap when two steps fall into one picture", () => {
  const stir = fresh(),
    step = () => stir.take(FLOW_STEP_S, origin, origin, [], [], calm);
  stir.set(true);
  stir.trail("m", 0, 0, MISSILE_TRAIL);
  step();
  expect(step()).toEqual([]);
  stir.trail("m", 8, 4, MISSILE_TRAIL);
  // North is -z in the scene.
  expect(step()).toMatchObject([{ ax: 0, az: 0, bx: 8, bz: -4 }]);
});

it("carries the fog with a hull, and turns it the way the ship turns", () => {
  const stir = fresh(),
    hull = { id: "own", lengthM: 30, widthM: 12 },
    take = (y: number, heading: number) =>
      stir.take(
        ...([FLOW_STEP_S, { x: 0, y }, { x: 0, y }] as const),
        [{ ...hull, x: 0, y, heading }],
        ...([[], calm] as const),
      )[0]!;
  stir.set(true);
  // Just arrived: it is not known yet how fast it is.
  expect(take(0, 0)).toMatchObject({ vz: 0, spin: 0 });
  const flying = take(1, 0.02);
  expect(flying.vz).toBeLessThan(-5);
  // The bow goes to port: at the bow (-z) the fog has to go to -x.
  expect(-flying.spin * (flying.bz - flying.az)).toBeLessThan(0);
  // A jump is not a flight.
  expect(take(9000, 0.02)).toMatchObject({ vz: 0, spin: 0 });
});

it("lets the strongest stay when there is too much", () => {
  const stir = fresh();
  stir.set(true);
  for (let i = 0; i < 60; i++) stir.trail(`m${i}`, i, 0, MISSILE_TRAIL);
  stir.blast(5, 5, 12, 1);
  const all = stir.take(FLOW_STEP_S, origin, origin, [], [], calm);
  expect(all).toHaveLength(FOG_SOURCES);
  expect(all.some((s) => s.radius > 8)).toBe(true);
});

it("moves its picture by whole points only and closes a hole in the time it is told", () => {
  const a = flowPlace(599_880.2, 554_185.7, 256),
    b = flowPlace(599_880.4, 554_185.7, 256),
    m = FLOW_M / 256;
  expect(b).toEqual(a);
  expect(flowPlace(599_880.2 + m, 554_185.7, 256).cx).toBe(a.cx + 1);
  let left = 1;
  for (let t = 0; t < 9; t += FLOW_STEP_S) left *= leftAfter(FLOW_STEP_S, 9);
  expect(left).toBeCloseTo(0.05, 2);
});
