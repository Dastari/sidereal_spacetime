import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createAppearFades } from "../appear-fade";
import { createPlanetLODCache } from "./planet-lod-cache";
import type { PlanetLOD } from "./layered-planet";
it("keeps the old LOD visible until ready, retains LOD 2 fallback, and evicts superseded heavy LODs", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const finish = new Map<
    PlanetLOD,
    (v: { root: ReturnType<typeof CreateSphere> }) => void
  >();
  const cache = createPlanetLODCache(
    (lod) =>
      new Promise<{ root: ReturnType<typeof CreateSphere> }>((resolve) =>
        finish.set(lod, resolve),
      ),
    (v) => v.root.dispose(),
  );
  const low = CreateSphere("low", {}, scene);
  low.metadata = { role: "planet" };
  low.setEnabled(false);
  cache.update(2, 20);
  finish.get(2)!({ root: low });
  await Promise.resolve();
  cache.update(2, 20);
  expect(low.isEnabled()).toBe(true);
  cache.update(2, 40);
  expect(finish.has(1)).toBe(true);
  expect(low.isEnabled()).toBe(true);
  cache.update(1, 60);
  expect(low.isEnabled()).toBe(true);
  const medium = CreateSphere("medium", {}, scene);
  medium.metadata = { role: "planet" };
  medium.setEnabled(false);
  finish.get(1)!({ root: medium });
  await Promise.resolve();
  expect(low.isEnabled()).toBe(true);
  expect(medium.isEnabled()).toBe(false);
  cache.update(1, 60);
  expect(low.isEnabled()).toBe(false);
  expect(medium.isEnabled()).toBe(true);
  expect(low.isDisposed()).toBe(false);
  expect(cache.snapshot().retained.sort()).toEqual([1, 2]);
  // Upgrading to LOD 0 evicts superseded heavy LOD 1 while retaining tiny LOD 2 fallback.
  cache.update(0, 200);
  expect(medium.isEnabled()).toBe(true);
  const high = CreateSphere("high", {}, scene);
  high.metadata = { role: "planet" };
  high.setEnabled(false);
  finish.get(0)!({ root: high });
  await Promise.resolve();
  cache.update(0, 200);
  expect(high.isEnabled()).toBe(true);
  expect(medium.isDisposed()).toBe(true);
  expect(low.isDisposed()).toBe(false);
  expect(cache.snapshot().retained.sort()).toEqual([0, 2]);
  // Returning to LOD 2 commits immediately and evicts superseded heavy LOD 0.
  cache.update(2, 20);
  expect(low.isEnabled()).toBe(true);
  expect(high.isDisposed()).toBe(true);
  expect(cache.snapshot().retained).toEqual([2]);
  // A stale heavy completion arriving after desired moved back to LOD 2 is discarded immediately.
  cache.update(0, 200);
  cache.update(2, 20);
  const staleHigh = CreateSphere("stale-high", {}, scene);
  staleHigh.metadata = { role: "planet" };
  staleHigh.setEnabled(false);
  finish.get(0)!({ root: staleHigh });
  await Promise.resolve();
  expect(staleHigh.isDisposed()).toBe(true);
  expect(cache.snapshot().retained).toEqual([2]);
  cache.dispose();
  expect(low.isDisposed()).toBe(true);
  scene.dispose();
  engine.dispose();
});
it("discards late completion after removal and never publishes an unwanted prefetched level", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  let complete!: (v: { root: ReturnType<typeof CreateSphere> }) => void;
  const cache = createPlanetLODCache(
    () =>
      new Promise<{ root: ReturnType<typeof CreateSphere> }>(
        (r) => (complete = r),
      ),
    (v) => v.root.dispose(),
  );
  cache.request(0);
  cache.dispose();
  const late = CreateSphere("late", {}, scene);
  late.metadata = { role: "planet" };
  late.setEnabled(false);
  complete({ root: late });
  await Promise.resolve();
  expect(late.isDisposed()).toBe(true);
  expect(cache.snapshot().active).toBeUndefined();
  scene.dispose();
  engine.dispose();
});

it("lets two levels take turns, keeps the old one until then and lets a third one wait", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const fades = createAppearFades(scene),
    levels = [0, 1, 2].map((lod) => {
      const root = new TransformNode(`lod ${lod}`, scene);
      root.setEnabled(false);
      return root;
    }),
    [high, medium, low] = levels as [
      TransformNode,
      TransformNode,
      TransformNode,
    ],
    cache = createPlanetLODCache(
      (lod) => Promise.resolve({ root: levels[lod]! }),
      (v) => v.root.dispose(),
    );
  let now = 0;
  const pass = (ms: number) => {
      for (const end = now + ms; now < end;) fades.step((now += 50));
    },
    ask = async (lod: PlanetLOD, px: number) => {
      cache.update(lod, px);
      await Promise.resolve();
      cache.update(lod, px);
    };
  fades.settle();
  pass(1100);
  await ask(2, 20);
  expect(fades.fades(low)).toBe(false);
  await ask(1, 60);
  pass(250);
  expect([low, medium].map((node) => node.isEnabled())).toEqual([true, true]);
  expect(fades.share(low) + fades.share(medium)).toBeCloseTo(1);
  expect(fades.share(low)).toBeCloseTo(0.5);
  await ask(0, 200);
  expect(high.isEnabled()).toBe(false);
  pass(400);
  cache.update(0, 200);
  expect([low, medium, high].map((node) => node.isEnabled())).toEqual([
    false,
    true,
    true,
  ]);
  pass(800);
  cache.update(0, 200);
  expect(medium.isDisposed()).toBe(true);
  expect(high.isEnabled()).toBe(true);
  scene.dispose();
  engine.dispose();
});
