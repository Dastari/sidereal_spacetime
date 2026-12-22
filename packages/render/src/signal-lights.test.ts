import { afterEach, beforeEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import bar from "./signal-light-bar.json";
import {
  createSignalBars,
  signalLevels,
  type SignalState,
} from "./signal-lights";

/** Times a second that any lamp starts to light up, all lamps together. */
function flashes(state: SignalState, reduced: boolean) {
  let count = 0,
    before = signalLevels(state, 0, reduced);
  for (let ms = 1; ms <= 12_000; ms++) {
    const now = signalLevels(state, ms, reduced);
    count += now.filter((v, i) => v > 0.3 && before[i] <= 0.3).length;
    before = now;
  }
  return count / 12;
}

it("never flashes more than three times a second in one place", () => {
  expect(flashes("patrol", false)).toBeLessThan(1);
  expect(flashes("alarm", false)).toBeGreaterThan(2.5);
  expect(flashes("alarm", false)).toBeLessThanOrEqual(3);
});

it("does not blink at all with reduced flashing, and the states still differ", () => {
  for (const state of ["patrol", "alarm", "aim", "off"] as const)
    for (let ms = 0; ms < 3000; ms += 7)
      expect(signalLevels(state, ms, true)).toEqual(
        signalLevels(state, 0, true),
      );
  const shown = (["off", "patrol", "alarm", "aim"] as const).map((s) =>
    signalLevels(s, 0, true).join(),
  );
  expect(new Set(shown).size).toBe(4);
});

it("keeps patrol below half brightness and never lights both sides at once", () => {
  for (let ms = 0; ms < 2400; ms += 5) {
    const [left, right, centre] = signalLevels("patrol", ms);
    expect(Math.max(left, right)).toBeLessThanOrEqual(0.45);
    expect(Math.min(left, right)).toBeCloseTo(0.12);
    expect(centre).toBe(0);
  }
});

it("depends only on the state and the server's clock", () => {
  const now = 1_790_000_000_123;
  expect(signalLevels("alarm", now)).toEqual(signalLevels("alarm", now));
  const [a] = signalLevels("alarm", now),
    [b] = signalLevels("alarm", now + 2000);
  expect(a).toBeCloseTo(b, 3);
  expect(signalLevels("aim", now)).toEqual(signalLevels("aim", 0));
});

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  new FreeCamera("camera", Vector3.Zero(), scene);
});
afterEach(() => engine.dispose());
const colours = {
  left: [1, 0, 0],
  right: [0, 0, 1],
  centre: [1, 1, 1],
} as const;

it("draws every bar from one mesh, each in its own state", () => {
  const bars = createSignalBars(scene, colours);
  expect(bars.mesh.isVisible).toBe(false);
  const at = (x: number) => Matrix.Translation(x, 0, 0);
  bars.set([
    { matrix: at(1), state: "off" },
    { matrix: at(2), state: "patrol" },
    { matrix: at(3), state: "alarm" },
  ]);
  expect(scene.meshes.filter((m) => m.name.startsWith("signal"))).toHaveLength(
    1,
  );
  expect(bars.mesh.thinInstanceCount).toBe(3);
  bars.set([{ matrix: at(9), state: "aim" }]);
  expect(bars.mesh.thinInstanceCount).toBe(1);
  bars.set([]);
  expect(bars.mesh.isVisible).toBe(false);
  bars.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
});

it("has a left, a right and a white centre lamp on the right sides", () => {
  const sides = [0, 0, 0, 0];
  for (const [i, lamp] of bar.lamps.entries())
    sides[lamp] += Math.sign(bar.positions[3 * i]);
  expect(sides[1]).toBeGreaterThan(50);
  expect(sides[2]).toBeLessThan(-50);
  const centre = bar.positions.filter(
    (_, i) => i % 3 === 0 && bar.lamps[i / 3] === 3,
  );
  expect(Math.max(...centre.map(Math.abs)) * bar.scale).toBeLessThan(0.13);
  // The legs go on below the standing height so a bar can span a roof ridge.
  const low = Math.min(...bar.positions.filter((_, i) => i % 3 === 2));
  expect(low * bar.scale).toBeCloseTo(-0.45);
});
