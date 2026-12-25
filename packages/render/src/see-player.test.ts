import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { RPG_BETA } from "./camera";
import { setMeshRole, type MeshRole } from "./mesh-roles";
import {
  createSeePlayer,
  deckInView,
  opensForPlayer,
  opensOverShip,
  staysSolid,
} from "./see-player";
import { createSight } from "./in-sight";
import { prefabById } from "@sidereal/content/prefabs";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";

let engine: NullEngine, scene: Scene, camera: ArcRotateCamera;
let player: ReturnType<typeof createSeePlayer>;
const feet = Vector3.Zero();
beforeEach(() => {
  engine = new NullEngine();
  // As in the game: everything is drawn around the camera.
  scene = new Scene(engine, { useFloatingOrigin: true });
  scene.useRightHandedSystem = true;
  player = createSeePlayer(scene);
  // The camera stands on the +Z side, as on a station with north up.
  const target = new Vector3(0, 0.8, 0);
  camera = new ArcRotateCamera("game", Math.PI / 2, RPG_BETA, 20, target);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});
function box(
  role: MeshRole,
  [w, h, d]: [number, number, number],
  [x, y, z]: [number, number, number],
) {
  const mesh = CreateBox(role, { width: w, height: h, depth: d }, scene);
  mesh.position.set(x, y, z);
  mesh.material = new PBRMaterial(role, scene);
  return setMeshRole(mesh, role);
}
/** A quarter of a second at 60 frames, or as many frames as asked. */
function run(frames = 15, still = false) {
  let changed = false;
  for (let i = 0; i < frames; i++) {
    scene.render();
    changed = player.update(feet, camera.globalPosition, 1 / 60, still);
  }
  return { strength: player.strength, changed };
}

test("a wall in front of the player opens in about a fifth of a second and closes again", () => {
  const wall = box("wall", [8, 3, 0.2], [0, 1.5, 1.2]);
  const early = run(6).strength;
  expect(early).toBeGreaterThan(0);
  expect(early).toBeLessThan(0.5);
  expect(run(12)).toEqual({ strength: 1, changed: false });
  wall.position.z = -1.2;
  expect(run(3).strength).toBe(1);
  expect(run(18).strength).toBe(0);
});
test("a wall right beside the player opens too, one right behind them does not", () => {
  const wall = box("wall", [8, 3, 0.1], [0, 1.5, 0.4]);
  expect(run(20).strength).toBe(1);
  wall.position.z = -0.4;
  expect(run(25).strength).toBe(0);
});
test("the ground, people, doors and low walls never open it", () => {
  const ground = CreateGround("floor", { width: 20, height: 20 }, scene);
  ground.material = new PBRMaterial("floor", scene);
  // A floor can share its mesh with the walls: the rays start above it.
  setMeshRole(ground, "wall");
  box("crew", [1, 2, 0.4], [0, 1, 1.2]);
  box("effect", [8, 3, 0.2], [0, 1.5, 1.4]);
  staysSolid(box("wall", [2, 2.2, 0.1], [0, 1.1, 1.6]));
  // What is left of a cut wall reaches to the knees in this view.
  box("wall", [8, 1.1, 0.2], [0, 0.55, 1.8]);
  expect(run(20).strength).toBe(0);
});
test("a thin post does not open it, but a machine does", () => {
  const thing = box("equipment", [0.12, 3, 0.12], [0, 1.5, 1.2]);
  expect(run(20).strength).toBe(0);
  thing.scaling.x = 12;
  expect(run(20).strength).toBe(1);
});
test("large merged batches are searched too", () => {
  const parts = Array.from({ length: 60 }, (_, i) =>
    box("wall", [1, 3, 0.2], [i - 30, 1.5, 1.2]),
  );
  const wall = Mesh.MergeMeshes(parts, true)!;
  setMeshRole(wall, "wall");
  expect(wall.getTotalIndices()).toBeGreaterThan(1536);
  expect(run(20).strength).toBe(1);
});
test("every draw gets the circle, also with frozen paint", () => {
  const wall = box("wall", [8, 3, 0.2], [0, 1.5, 1.2]);
  scene.render();
  wall.material!.freeze();
  const sent = vi.spyOn(
    (wall.material as PBRMaterial)["_uniformBuffer"],
    "updateFloat4",
  );
  run(20);
  sent.mockClear();
  scene.render();
  const { x, y, z } = new Vector3(0, 0.95, 0).subtract(camera.globalPosition);
  expect(z).toBeLessThan(-5);
  expect(sent).toHaveBeenCalledWith("seePlayer", x, y, z, 1);
});
test("reduced motion switches it at once, and without a body it is off", () => {
  box("wall", [8, 3, 0.2], [0, 1.5, 1.2]);
  expect(run(3, true).strength).toBe(1);
  expect(player.update(undefined, camera.globalPosition, 1 / 60)).toBe(true);
  expect(player.active).toBe(false);
});
test("only paint of this scene gets the code", () => {
  const other = new Scene(engine);
  for (const [where, has] of [
    [scene, true],
    [other, false],
  ] as const)
    expect(
      !!new PBRMaterial("paint", where).pluginManager?.getPlugin("SeePlayer"),
    ).toBe(has);
  other.dispose();
  expect(opensForPlayer({ metadata: { role: "hull" } })).toBe(true);
  expect(opensForPlayer({ metadata: { role: "planet" } })).toBe(false);
  expect(
    opensForPlayer({ metadata: { role: "effect", seePlayer: true } }),
  ).toBe(true);
});
test("the roof of a station makes way for the deck of the player's ship, and only there", () => {
  const roof = box("remote", [60, 0.4, 60], [0, 4, 0]),
    floor = box("floor", [4, 0.2, 8], [6, -0.1, 0]),
    root = new TransformNode("ship", scene),
    deck = deckInView(prefabById("fed.m.wayfarer-plan")!, root, {
      position: Vector3.Zero(),
    }),
    /** What the camera sees over a place of the floor. */
    seen = (x: number, z: number) => {
      scene.render();
      const way = new Vector3(x, 0, z).subtract(camera.globalPosition);
      return createSight(scene)(camera.globalPosition, way.normalize()).mesh;
    };
  opensOverShip(roof);
  // Longer than wide, with its bow along Z.
  expect(deck.half[1]).toBeGreaterThan(deck.half[0]);
  deck.at.x = 6;
  deck.at.z = 0;
  expect(seen(6, 0)).toBe(roof);
  expect(player.showShip(deck, 1)).toBe(true);
  expect(player.active).toBe(true);
  expect(seen(6, 0)).toBe(floor);
  expect(seen(6 - deck.half[0] - 4, 0)).toBe(roof);
  // Turned by a quarter it opens across.
  root.rotation.y = Math.PI / 2;
  const turned = deckInView(prefabById("fed.m.wayfarer-plan")!, root, {
    position: Vector3.Zero(),
  });
  player.showShip(turned, 1);
  expect(seen(deck.half[1] - 0.5, 0)).not.toBe(roof);
  expect(seen(0, deck.half[1] - 0.5)).toBe(roof);
  // Nobody aboard: the roof is whole again.
  player.showShip(undefined, 1);
  expect(player.active).toBe(false);
  expect(seen(6, 0)).toBe(roof);
});
