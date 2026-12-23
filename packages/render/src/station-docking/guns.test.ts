import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { afterEach, beforeEach, expect, it } from "vitest";
import { fleetModel } from "../prefab-ship/fleet-components";
import { stationGunOrigins } from "../station-gun-origins";
import { createStationGuns } from "./guns";

let engine: NullEngine, scene: Scene, root: TransformNode;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  root = new TransformNode("station", scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
const box = async (_: Scene, name: string) => {
  const mesh = MeshBuilder.CreateBox(name, {}, scene);
  mesh.isVisible = false;
  return [mesh];
};
const settle = () => new Promise((done) => setTimeout(done));
const id = "gun-4-laser",
  { rest } = stationGunOrigins(plan).get(id)!;
const turn = () =>
  scene.getTransformNodeByName(`station-gun:${id}`)!.rotation.y - rest;

it("puts a copy of one model on every mount, and takes all of it away", async () => {
  const guns = createStationGuns(scene, root, plan, box);
  expect(guns.update(0, false)).toBe(false);
  await settle();
  expect(guns.update(0.05, false)).toBe(true);
  expect(guns.update(0.1, false)).toBe(false);
  // Six arms with three weapons: 18 copies of three models.
  expect(scene.meshes.filter((m) => m.isAnInstance)).toHaveLength(18);
  expect(scene.meshes.filter((m) => !m.isAnInstance)).toHaveLength(3);
  guns.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
});

it("leaves nothing behind when the station goes before its models arrive", async () => {
  const guns = createStationGuns(scene, root, plan, box);
  guns.dispose();
  await settle();
  expect(scene.meshes).toHaveLength(0);
});

it("turns a gun the short way to its target, and back after the fight", async () => {
  const guns = createStationGuns(scene, root, plan, box);
  await settle();
  guns.update(0, false);
  guns.aim(new Map([[id, 2 * Math.PI - 0.5]]), 0);
  for (let t = 0; t <= 1; t += 0.05) guns.update(t, false);
  expect(turn()).toBeCloseTo(-0.5, 2);
  for (let t = 1; t <= 16; t += 0.05) guns.update(t, false);
  expect(turn()).toBeCloseTo(0, 2);
  // Without motion it simply looks there.
  guns.aim(new Map([[id, 1]]), 16);
  guns.update(16.05, true);
  expect(turn()).toBeCloseTo(1);
});

it("has a pinned model for every weapon of Keystone", () => {
  const components = new Set(
    [...stationGunOrigins(plan).values()].map((o) => o.component),
  );
  expect(components.size).toBe(3);
  for (const component of components)
    expect(fleetModel(component), component).toBeDefined();
});
