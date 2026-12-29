import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { GiantHeart, GiantShell } from "@sidereal/sim/giant-asteroid";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createGiants } from "./giants";
import { setRockBuilderSyncForTests } from "./rock-builder";

beforeAll(() => setRockBuilderSyncForTests(true));
afterAll(() => setRockBuilderSyncForTests(false));

const SHELL: GiantShell = {
    ...{ seed: 7, stone: "none", dents: [] },
    body: [{ x: 0, y: 0, r: 70, tall: 0.6 }],
    mouth: [
      { x: 0, y: -75, r: 16, up: 40, down: 12 },
      { x: 0, y: -45, r: 14, up: 16, down: 12 },
    ],
  },
  HEART: GiantHeart = {
    ...{ cut: 6, seams: [] },
    hollows: [[{ x: 0, y: 10, r: 26, up: 20, down: 14 }]],
  };

test("a giant opens for who is inside, also when they begin there, and closes behind them", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    giants = createGiants(scene, new TransformNode("environment", scene)),
    seen = {
      ...{ id: "one", x: 1000, y: 0 },
      shellJson: JSON.stringify(SHELL),
      heartJson: JSON.stringify(HEART),
    },
    be = (y: number, one = seen) => giants.update([one], { x: 1000, y }, 0.3);
  // Seen for the first time from within.
  be(10);
  expect(be(10)!.open).toBe(0.5);
  be(10);
  expect(be(10)).toMatchObject({ open: 1 });
  expect(be(10)!.dark).toBeGreaterThan(0.3);
  for (let i = 0; i < 3; i++) be(-300);
  expect(be(-300)).toBeUndefined();
  // Told nothing of its inside any more, they still know it.
  for (let i = 0; i < 3; i++) be(10, { ...seen, heartJson: "" });
  expect(be(10, { ...seen, heartJson: "" })).toMatchObject({ open: 1 });
  expect(giants.idle).toBe(true);
  giants.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
}, 60_000);
