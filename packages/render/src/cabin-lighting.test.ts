import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { cabinLighting } from "./cabin-lighting";
import { ShipFinishes, hasShipFinishes } from "./prefab-ship/ship-finishes";

test("cutaway sunlight and world illumination stay outside, even when shadows are off", () => {
  const e = new NullEngine(),
    scene = new Scene(e);
  const sun = new DirectionalLight("sun", Vector3.Down(), scene);
  const ambient = new HemisphericLight("sky", Vector3.Up(), scene);
  const wall = CreateBox("wall", {}, scene),
    drive = CreateBox("engine", {}, scene),
    crew = CreateBox("crew", {}, scene);
  wall.metadata = { sheltered: true };
  const suit = new PBRMaterial("suit", scene);
  suit.environmentIntensity = 1.8;
  crew.material = suit;
  const scope = cabinLighting(scene, [sun, ambient]);
  scope.structure([wall, drive]);
  scope.actors([crew]);
  scene.shadowsEnabled = false;
  scope.update(true);
  expect(suit.environmentIntensity).toBe(0);
  for (const m of [crew, wall])
    expect(m.lightSources.map((l) => l.name)).toEqual(["cabin-ceiling"]);
  expect(drive.lightSources.map((l) => l.name)).toEqual(["sun", "sky"]);
  scope.update(false);
  expect(crew.lightSources).toContain(sun);
  expect(suit.environmentIntensity).toBe(1.8);
  scope.update(true);
  scope.actors([]);
  scope.update(true);
  expect(crew.lightSources).toContain(ambient);
  expect(suit.environmentIntensity).toBe(1.8);
  scene.dispose();
  e.dispose();
});
test("the same paint remains reflective on other ships and follows cabin power", () => {
  const e = new NullEngine(),
    scene = new Scene(e);
  const wall = CreateBox("GEO-partitions", {}, scene),
    ship = CreateBox("outside", {}, scene);
  const paint = new PBRMaterial("trim", scene);
  wall.material = ship.material = paint;
  const scope = cabinLighting(scene, []);
  scope.structure([wall]);
  scope.update(true);
  expect(paint.environmentIntensity).toBe(1);
  expect((wall.material as PBRMaterial).environmentIntensity).toBe(0);
  paint.emissiveIntensity = 0.21;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect((wall.material as PBRMaterial).emissiveIntensity).toBe(0.21);
  // A dark ship's lamps change colour too.
  paint.emissiveColor.set(0.05, 0.26, 0.85);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect((wall.material as PBRMaterial).emissiveColor.b).toBe(0.85);
  scope.structure([]);
  scope.update(false);
  expect(wall.material).toBe(paint);
  scene.dispose();
  e.dispose();
});
test("sheltered surfaces use the base finish while the exterior keeps its clear coat", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const paint = new PBRMaterial("polymer", scene);
  paint.clearCoat.isEnabled = true;
  paint.metadata = { moldedFinish: "plastic-light" };
  const floor = CreateBox("GEO-deck", {}, scene),
    hull = CreateBox("exterior", {}, scene);
  floor.material = hull.material = paint;
  const lights = cabinLighting(scene, []);
  lights.structure([floor, hull]);
  lights.update(true);
  const inside = floor.material as PBRMaterial;
  expect(inside.clearCoat.isEnabled).toBe(false);
  expect(paint.clearCoat.isEnabled).toBe(true);
  lights.actors([]);
  lights.update(true);
  lights.update(false);
  expect(inside.clearCoat.isEnabled).toBe(true);
  lights.update(true);
  inside.clearCoat.isEnabled = false;
  inside.environmentIntensity = 0.6;
  lights.refresh();
  lights.update(true);
  lights.update(false);
  expect(inside.clearCoat.isEnabled).toBe(false);
  expect(inside.environmentIntensity).toBe(0.6);
  scene.dispose();
  engine.dispose();
});

test("disabled deck banks keep their cabin finish across flight/EVA toggles while EVA crew restores exterior lighting", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const sun = new DirectionalLight("sun", Vector3.Down(), scene);
  const deckBank = new TransformNode("authored-template:test:deck", scene);
  const deckFloor = CreateBox("deck-floor", {}, scene);
  deckFloor.parent = deckBank;
  deckFloor.metadata = { sheltered: true, role: "floor" };
  const deckMat = new PBRMaterial("deck-paint", scene);
  deckMat.clearCoat.isEnabled = true;
  deckFloor.material = deckMat;

  const crew = CreateBox("crew", {}, scene);
  const crewMat = new PBRMaterial("crew-suit", scene);
  crewMat.clearCoat.isEnabled = true;
  crewMat.environmentIntensity = 1.4;
  crew.material = crewMat;

  const scope = cabinLighting(scene, [sun]);
  scope.structure([deckFloor]);
  scope.actors([crew]);
  scope.update(true);
  expect(deckMat.clearCoat.isEnabled).toBe(false);
  expect(crewMat.clearCoat.isEnabled).toBe(false);
  deckMat.freeze();

  // Switching to top-down/EVA disables the deck bank while crew remains enabled outside.
  deckBank.setEnabled(false);
  scope.update(false);
  expect(deckMat.clearCoat.isEnabled).toBe(false);
  expect(deckMat.isFrozen).toBe(true);
  expect(crewMat.clearCoat.isEnabled).toBe(true);
  expect(crewMat.environmentIntensity).toBe(1.4);
  expect(crew.lightSources).toContain(sun);

  // Returning to interior re-enables deck bank without ever flipping deck clearcoat.
  deckBank.setEnabled(true);
  scope.update(true);
  expect(deckMat.clearCoat.isEnabled).toBe(false);
  expect(deckMat.isFrozen).toBe(true);
  expect(crewMat.clearCoat.isEnabled).toBe(false);
  scene.dispose();
  engine.dispose();
});

test("detachStructure and attachStructure preserve cloned cabin materials across EVA return and dispose on discard", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const wall = CreateBox("GEO-partitions", {}, scene),
    outside = CreateBox("outside", {}, scene);
  const shared = new PBRMaterial("shared-trim", scene);
  wall.material = outside.material = shared;

  const scope = cabinLighting(scene, []);
  scope.structure([wall]);
  scope.update(true);
  const cloned = wall.material as PBRMaterial;
  expect(cloned).not.toBe(shared);

  const parked = scope.detachStructure();
  scope.update(false);
  expect(wall.material).toBe(cloned);
  expect(scene.materials).toContain(cloned);

  // Reattaching on EVA return reuses the exact compiled material clone.
  scope.attachStructure(parked);
  scope.update(true);
  expect(wall.material).toBe(cloned);

  // Detaching and discarding cleans up the clone and restores the source material.
  const discarded = scope.detachStructure();
  discarded.dispose();
  expect(wall.material).toBe(shared);
  expect(scene.materials).not.toContain(cloned);
  scene.dispose();
  engine.dispose();
});
test("a part inside keeps its finishes when it shares its material with a part outside", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const fan = CreateBox("fan", {}, scene),
    turret = CreateBox("turret", {}, scene);
  const solid = new PBRMaterial("solid", scene);
  new ShipFinishes(solid);
  fan.metadata = { sheltered: true };
  fan.material = turret.material = solid;
  const scope = cabinLighting(scene, []);
  scope.structure([fan]);
  scope.update(true);
  expect(fan.material).not.toBe(solid);
  expect(hasShipFinishes(fan.material as PBRMaterial)).toBe(true);
  scene.dispose();
  engine.dispose();
});
test("a dark ship's rooms fall to low blue light and only people get a thin rim", () => {
  const e = new NullEngine(),
    scene = new Scene(e);
  const wall = CreateBox("wall", {}, scene),
    crew = CreateBox("crew", {}, scene),
    mate = CreateBox("mate", {}, scene),
    door = CreateBox("access-door:port:leaf", {}, scene);
  wall.metadata = { sheltered: true };
  door.metadata = { role: "equipment", authoredAccessDoor: { id: "port" } };
  const sun = new DirectionalLight("sun", Vector3.Down(), scene);
  const lit = () => door.lightSources.map((l) => l.name);
  const scope = cabinLighting(scene, [sun]);
  scope.structure([wall, door]);
  scope.actors([crew]);
  scope.update(true);
  scope.dim(0);
  expect(scene.getLightByName("cabin-rim")).toBeNull();
  const fill = scene.getLightByName("cabin-ceiling") as HemisphericLight;
  const normal = fill.intensity;
  scope.dim(1);
  expect(fill.intensity).toBeLessThan(normal);
  expect(crew.lightSources.map((l) => l.name)).toContain("cabin-rim");
  expect(wall.lightSources.map((l) => l.name)).not.toContain("cabin-rim");
  scope.actors([crew, mate]);
  scope.update(true);
  expect(mate.lightSources.map((l) => l.name)).toContain("cabin-rim");
  // The outer doors follow the room. Otherwise they stand in full sun between dark walls.
  expect(lit()).toEqual(["cabin-ceiling"]);
  // Also after a walk outside.
  const parked = scope.detachStructure();
  scope.update(true);
  expect(lit()).toEqual(["sun"]);
  scope.attachStructure(parked);
  scope.update(true);
  expect(lit()).toEqual(["cabin-ceiling"]);
  scope.dim(0);
  scope.update(true);
  expect(lit()).toEqual(["sun"]);
  expect(fill.intensity).toBe(normal);
  expect(scene.getLightByName("cabin-rim")!.isEnabled()).toBe(false);
  scene.dispose();
  e.dispose();
});
