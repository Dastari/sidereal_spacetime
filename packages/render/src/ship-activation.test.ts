import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createMountEffects } from "./ship-activation";

it("presents only new authorized mount events and returns the light-free cue to its pool", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine),
      root = new TransformNode("ship", scene);
    const binding = {
      doc: PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!,
      catalog: defaultPrefabComponentCatalog(),
      root,
    };
    const effects = createMountEffects(scene);
    const event = {
      shipId: "w",
      mountId: "turret",
      key: "w/turret",
      sequence: 1n,
      activatedMicros: 5000000n,
    };
    const update = (now: number, reduced = false) =>
      effects.update([event], "w", () => binding, now, reduced, 5000);
    expect(update(0)).toBe(false);
    event.sequence++;
    expect(update(50)).toBe(true);
    expect(effects.active.has("mount:turret")).toBe(true);
    expect(scene.meshes).toHaveLength(1);
    expect(scene.lights).toHaveLength(0);
    expect(update(300)).toBe(true);
    expect(scene.meshes[0].isEnabled()).toBe(false);
    expect(update(500)).toBe(false);
    event.sequence++;
    expect(update(600, true)).toBe(true);
    expect(effects.active.size).toBe(0);
    expect(scene.meshes).toHaveLength(1);
  } finally {
    engine.dispose();
  }
});
