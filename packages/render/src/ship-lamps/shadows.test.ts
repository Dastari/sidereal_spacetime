import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { rockRim, rockShadow, setRockRim } from "./shadow-outlines";
import { createBeamShadows, DEPTH_STEPS, shadowRays } from "./shadows";
import type { Lamp, LampBlocker } from "./types";

const beam: Lamp = {
  id: "left",
  at: [-20, 3, 0],
  way: [1, 0, 0],
  inner: 9,
  outer: 27,
  reach: 100,
  strength: 6,
  colour: [1, 1, 1],
};
const stone = (x: number, z: number, scale: number): LampBlocker => ({
  x,
  z,
  scale,
  cos: 1,
  sin: 0,
  outline: rockRim(new Uint8Array([1])),
});

it("keeps the nearest silhouette per lamp even on Low, without losing a grazing beam or its lit half", () => {
  const shadows = createBeamShadows(),
    own = {},
    lamps: Lamp[] = [
      { ...beam, source: own },
      { ...beam, id: "right", at: [20, 3, 0], way: [-1, 0, 0] },
    ],
    field = [
      ...Array.from({ length: 18 }, (_, i) => stone(-14 + i, 25, 1)),
      { ...stone(-17, 0, 1), source: own },
      stone(4, 4, 4),
      stone(-6, 3, 3),
    ];
  for (const preset of [2, 4, 8, 12]) {
    const n = shadowRays(preset);
    shadows.update(lamps, 0, n, field);
    expect(shadows.depth[(n * 3) / 4]).toBeCloseTo(11);
    expect(shadows.depth[n / 4]).toBeGreaterThan(beam.reach);
    expect(shadows.depth[n + n / 4]).toBeCloseTo(12);
    expect(shadows.depth[n + (n * 3) / 4]).toBeGreaterThan(beam.reach);
    shadows.update(lamps, 0, n, []);
    expect(shadows.depth[(n * 3) / 4]).toBeGreaterThan(beam.reach);
  }
});

it("lights across the first body only, even when the rear edge is projected first", () => {
  const shadows = createBeamShadows(),
    count = shadowRays(8),
    rock = stone(0, 0, 7),
    behind = stone(25, 0, 5),
    unit = (beam.reach + 1) / (DEPTH_STEPS - 1);
  for (const field of [
    [behind, rock],
    [rock, behind],
  ]) {
    shadows.update([beam], 0, count, field);
    const pair = shadows.packed[count / 2]!,
      entry = Math.floor(pair),
      exit = (pair - entry) * DEPTH_STEPS;
    expect(entry * unit).toBeCloseTo(13, 1);
    expect(exit * unit).toBeCloseTo(27, 1);
  }
  shadows.update([beam], 0, count, []);
  expect(shadows.packed[count / 2]).toBe(DEPTH_STEPS - 1);
});

it("casts only from surviving columns after a cut, including inside a passage and on a turned fragment", () => {
  const scene = new Scene(new NullEngine()),
    node = new TransformNode("cut", scene),
    cells = new Uint8Array(25).fill(1),
    shadows = createBeamShadows(),
    n = shadowRays(8);
  const middle = (lamp: Lamp) => {
    shadows.update([lamp], 0, n, [rockShadow(node, 1)!]);
    return shadows.depth[n / 2]!;
  };
  setRockRim(node, cells, 5);
  expect(middle(beam)).toBeCloseTo(15);
  const left = cells.slice();
  left.fill(0, 10, 15);
  setRockRim(node, left, 5);
  expect(middle(beam)).toBeGreaterThan(beam.reach);
  expect(middle({ ...beam, at: [0, 0, 0] })).toBeGreaterThan(beam.reach);
  expect(shadows.depth[0]).toBeCloseTo(2, 0);
  node.rotation.y = Math.PI / 2;
  setRockRim(node, left, 5, 0, 2);
  expect(middle(beam)).toBeCloseTo(17);
  expect(rockShadow(node, 0)).toBeUndefined();
  scene.dispose();
});

it("clips an edge crossing behind the glass, and keeps a distant sliver between two rays", () => {
  const shadows = createBeamShadows(),
    n = shadowRays(2);
  shadows.update([beam], 0, n, [stone(-20, 4, 3), stone(54, 0.18, 0.06)]);
  expect(shadows.depth[0]).toBeGreaterThan(beam.reach);
  expect(shadows.depth[n - 1]).toBeCloseTo(2, 0);
  expect(shadows.depth[n / 2]).toBeCloseTo(73.94, 1);
});
