import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { atlasEffect, effectPattern } from "./orbital-effects";
import { playback } from "./orbital-motion";
import pins from "./prefab-ship/orbital-kit.json";

it("keeps preview sequences scoped to fitted models and out of ordinary ship playback", () => {
  expect(effectPattern("module.magazine.missile.md")).toBeUndefined();
  expect(effectPattern("module.crew-bunk.sm")).toBeUndefined();
  expect(effectPattern("tractor-projector.md")).toBeUndefined();
  const supported = pins.pieces.filter((p) => effectPattern(p.id));
  expect(new Set(supported.map((p) => effectPattern(p.id)))).toEqual(
    new Set(["salvo", "launch", "beam", "tractor", "scan", "shield"]),
  );
  expect(supported.length).toBeGreaterThan(30);
});
it.each([
  "tractor-projector",
  "missile-pod",
  "torpedo-launcher",
  "sensor-dish",
  "shield-emitter",
  "laser-cannon",
  "plasma-turret",
])(
  "freezes, powers down and recycles the %s preview without allocating more meshes",
  (family) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const controls = playback();
      const advance = atlasEffect(
        scene,
        "module." + family + ".md",
        new Vector3(-1, 0, -1),
        new Vector3(1, 2, 1),
        controls,
      )!;
      const meshes = [...scene.meshes];
      const ring = scene.getMeshByName("wave-0")!;
      const pose = () => [
        ring.visibility,
        ...ring.position.asArray(),
        ...ring.scaling.asArray(),
      ];
      advance(0.05);
      const p = pose();
      advance(0.1);
      expect(pose()).not.toEqual(p);
      const q = pose();
      controls.paused = true;
      advance(0.1);
      expect(pose()).toEqual(q);
      controls.state = "off";
      advance(0);
      expect(meshes.every((m) => !m.isEnabled())).toBe(true);
      controls.state = "overload";
      controls.paused = false;
      for (let i = 0; i < 220; i++) advance(0.06);
      expect(pose().every(Number.isFinite)).toBe(true);
      expect(meshes.every((m) => m.isEnabled() && !m.isPickable)).toBe(true);
      expect(scene.meshes).toHaveLength(meshes.length);
      expect(scene.lights).toHaveLength(0);
      controls.supply = 0;
      advance(0.04);
      expect(ring.isEnabled()).toBe(false);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  },
);
