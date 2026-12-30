import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { cabinLighting } from "./cabin-lighting";

it("prepareStructure isolates parked cabin materials without disturbing exterior meshes and attaches cleanly", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sun = new HemisphericLight("sun", Vector3.Up(), scene);
  const shared = new PBRMaterial("shared-trim", scene);
  shared.environmentIntensity = 0.8;
  shared.clearCoat.isEnabled = true;

  const hull = CreateBox("exterior-hull", {}, scene);
  hull.material = shared;

  const floor = CreateBox("parked-floor", {}, scene);
  floor.metadata = { role: "floor" };
  floor.material = shared;

  const lighting = cabinLighting(scene, [sun]);
  const parked = lighting.prepareStructure([floor]);

  // Shared material on the live exterior mesh stays untouched.
  expect(hull.material).toBe(shared);
  expect(shared.environmentIntensity).toBe(0.8);
  expect(shared.clearCoat.isEnabled).toBe(true);

  // Parked cabin receiver gets its own cabin-lit copy ready for prewarm.
  expect(floor.material).not.toBe(shared);
  const copy = floor.material as PBRMaterial;
  expect(copy.environmentIntensity).toBe(0);
  expect(copy.clearCoat.isEnabled).toBe(false);
  expect(floor.layerMask & 0x10000000).toBe(0x10000000);

  // Attaching the parked structure adopts it without replacing the cloned material.
  lighting.attachStructure(parked);
  lighting.update(true);
  expect(floor.material).toBe(copy);
  expect(copy.environmentIntensity).toBe(0);
  expect(copy.clearCoat.isEnabled).toBe(false);

  lighting.dispose();
  scene.dispose();
  engine.dispose();
});

it("prepareStructure restores unshared materials if the parked ship is disposed unused", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sun = new HemisphericLight("sun", Vector3.Up(), scene);
  const interiorOnly = new PBRMaterial("interior-only", scene);
  interiorOnly.environmentIntensity = 0.6;
  interiorOnly.clearCoat.isEnabled = true;

  const wall = CreateBox("parked-wall", {}, scene);
  wall.metadata = { role: "wall" };
  wall.material = interiorOnly;

  const lighting = cabinLighting(scene, [sun]);
  const parked = lighting.prepareStructure([wall]);
  expect(interiorOnly.environmentIntensity).toBe(0);
  expect(interiorOnly.clearCoat.isEnabled).toBe(false);

  parked.dispose();
  expect(interiorOnly.environmentIntensity).toBe(0.6);
  expect(interiorOnly.clearCoat.isEnabled).toBe(true);

  lighting.dispose();
  scene.dispose();
  engine.dispose();
});
