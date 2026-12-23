import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { markPulsing, setGlowStrength } from "./glow-strength";

function lamp() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -5), scene);
  const mesh = CreateBox("lamp", {}, scene),
    material = new PBRMaterial("lamp", scene);
  mesh.material = material;
  scene.render();
  scene.render();
  return {
    scene,
    material,
    version: () =>
      (material as unknown as { _drawCacheVersion: number })._drawCacheVersion,
    checkedAgain: () =>
      (mesh.subMeshes[0].materialDefines as MaterialDefines).isDirty,
    checked: () =>
      (mesh.subMeshes[0].materialDefines as MaterialDefines).markAsProcessed(),
    dispose() {
      scene.dispose();
      engine.dispose();
    },
  };
}

test("a pulsing lamp reaches the draw without its shader being checked again", () => {
  const it = lamp();
  try {
    expect(it.checkedAgain()).toBe(false);
    it.material.emissiveIntensity = 2;
    expect(it.checkedAgain()).toBe(true);
    it.checked();
    const drawn = it.version();
    setGlowStrength(it.material, 3);
    expect(it.checkedAgain()).toBe(false);
    expect(it.material.emissiveIntensity).toBe(3);
    // Recorded draws are still told that a value has changed.
    expect(it.version()).toBeGreaterThan(drawn);
    // Other changes are noticed as before.
    it.material.emissiveIntensity = 4;
    expect(it.checkedAgain()).toBe(true);
  } finally {
    it.dispose();
  }
});

test("a frozen lamp is marked, and a pulsing one says that it changes", () => {
  const it = lamp();
  try {
    it.material.freeze();
    setGlowStrength(it.material, 3);
    expect(it.checkedAgain()).toBe(true);
    it.material.metadata = { slot: "core" };
    markPulsing(it.material);
    expect(it.material.metadata).toEqual({
      slot: "core",
      mutableMaterial: true,
    });
  } finally {
    it.dispose();
  }
});
