import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { jumpStretch } from "./jump-stretch";
import { createJumpStretches } from "./jump-stretches";
import {
  JUMP_CLOSE_S,
  JUMP_LAND_S,
  JUMP_SNAP_S,
  JUMP_STRETCH_S,
  type JumpWave,
} from "./jump-wave";

const HALF = 20;
/** Metres the bow and the stern are before their places. */
const ends = (kind: JumpWave["kind"], at: number, way?: number, own = true) => {
  const look = jumpStretch({ kind, at, own }, HALF, way);
  if (!look) return { bow: 0, stern: 0 };
  const more = (look.long - 1) * HALF;
  return { bow: look.shift + more, stern: look.shift - more };
};

it("draws the ship out by the bow while the stern is held, then lets go into the hit", () => {
  let last = ends("leave", -JUMP_STRETCH_S),
    step = 0;
  expect(Math.abs(last.bow) + Math.abs(last.stern)).toBeCloseTo(0);
  for (let at = -JUMP_STRETCH_S + 0.1; at < -JUMP_SNAP_S; at += 0.1) {
    const now = ends("leave", at);
    // Faster and faster at the bow; the stern does not come along.
    expect(now.bow - last.bow).toBeGreaterThan(step);
    expect(now.stern).toBeLessThanOrEqual(0);
    step = now.bow - last.bow;
    last = now;
  }
  expect(last.bow).toBeGreaterThan(HALF * 0.7);
  const hit = ends("leave", 0);
  expect(hit.stern).toBeCloseTo(hit.bow);
  expect(hit.stern).toBeGreaterThan(HALF);
  // Those aboard are back at rest in the end, without a step.
  expect(ends("leave", JUMP_CLOSE_S - 0.01).bow).toBeLessThan(0.1);
});

it.each([undefined, 74])(
  "lands bow first and stands at the hit, wherever it comes from (%s)",
  (way) => {
    for (let t = 0; t < JUMP_LAND_S; t += 0.02) {
      const { bow, stern } = ends("arrive", t - JUMP_LAND_S, way, false);
      // Never inside out, and never before its place.
      expect(bow + 2 * HALF).toBeGreaterThan(stern);
      expect(bow).toBeLessThan(0.001);
    }
    const half = ends("arrive", -JUMP_LAND_S / 2, way, false);
    expect(half.bow).toBeCloseTo(0);
    expect(half.stern).toBeLessThan(-HALF);
    const hit = ends("arrive", 0, way, false);
    expect(hit.bow).toBeCloseTo(0);
    expect(hit.stern).toBeCloseTo(0);
    // It gives in a little and settles.
    expect(ends("arrive", 0.1, way, false).stern).toBeGreaterThan(1);
    expect(Math.abs(ends("arrive", 0.39, way, false).stern)).toBeLessThan(0.1);
  },
);

it("draws the ship out of hyperspace without a step for those aboard", () => {
  let last = ends("arrive", -JUMP_LAND_S),
    longest = 0;
  for (let t = 0; t <= JUMP_LAND_S; t += 1 / 60) {
    const now = ends("arrive", t - JUMP_LAND_S);
    expect(now.bow).toBeCloseTo(0);
    expect(Math.abs(now.stern - last.stern)).toBeLessThan(HALF / 2);
    longest = Math.min(longest, now.stern);
    last = now;
  }
  expect(longest).toBeLessThan(-2 * HALF);
  expect(ends("arrive", 0).stern).toBeCloseTo(0);
});

it("stretches the whole ship along its bow and leaves it as it was", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    person = new TransformNode("person", scene);
  person.parent = root;
  person.position.z = -10;
  root.rotation.y = Math.PI / 2;
  const stretches = createJumpStretches(),
    pose = { x: 500, y: 100, heading: Math.PI / 2 },
    wave: JumpWave = {
      ...{ key: "a", shipId: "s", drive: true, own: false },
      kind: "leave",
      ...pose,
      ...{ ship: { length: HALF, width: 9 }, at: -0.2 },
    };
  const at = (waves: readonly JumpWave[]) => {
    const on = stretches.other("s", root, waves, pose, 30, -4, 0);
    if (!on) root.position.set(30, 0, -4);
    root.computeWorldMatrix(true);
    person.computeWorldMatrix(true);
    return person.getAbsolutePosition().clone();
  };
  const rest = at([]),
    drawn = at([wave]);
  // The bow points to -x here. A person in the bow goes with it, and the materials stay as they are.
  expect(rest.x).toBeCloseTo(20);
  expect(drawn.x).toBeLessThan(rest.x - 5);
  expect(person.nonUniformScaling).toBe(false);
  expect(at([{ ...wave, shipId: "another" }]).x).toBeCloseTo(20);
  expect(root.scaling.z).toBe(1);
});
