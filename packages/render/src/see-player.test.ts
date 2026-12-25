import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { RPG_BETA } from "./camera";
import { setMeshRole, type MeshRole } from "./mesh-roles";
import {
  createSeePlayer,
  opensForPlayer,
  opensForShip,
  openedForShip,
  staysSolid,
  type SeeShip,
} from "./see-player";
import { createSight } from "./in-sight";
import { createShipArea } from "./see-ship";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";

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
test("a closed circle has no place, however the camera moves", async () => {
  const wall = box("wall", [8, 3, 0.2], [0, 1.5, -1.2]);
  await scene.whenReadyAsync();
  run(20);
  const sent = vi.spyOn(
    (wall.material as PBRMaterial)["_uniformBuffer"],
    "updateFloat4",
  );
  const places = () =>
    sent.mock.calls.filter(
      ([name]) => name === "seePlayer" || name === "seeShip",
    );
  camera.target.x += 3;
  expect(run(2).strength).toBe(0);
  const closed = places();
  expect(closed.length).toBeGreaterThan(1);
  expect(closed.every(([, ...at]) => at.every((v) => v === 0))).toBe(true);
  // Opened again, the first picture has the right place.
  wall.position.z = 1.2;
  run(20);
  scene.render();
  const { x, y, z } = new Vector3(0, 0.95, 0).subtract(camera.globalPosition);
  expect(places().at(-2)).toEqual(["seePlayer", x, y, z, 1]);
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

test("a station opens for the whole ship at its berth, but never for a wall of that ship", () => {
  const station = new TransformNode("station", scene);
  opensForShip(station);
  const roof = box("wall", [30, 1, 30], [0, 5, 12]),
    own = box("wall", [0.2, 1, 0.2], [6, 0.5, 6]);
  roof.parent = station;
  scene.render();
  const defines = (mesh: Mesh) => String(mesh.subMeshes[0]!.materialDefines);
  expect(defines(roof)).toMatch(/#define SEE_SHIP/);
  expect(defines(own)).not.toMatch(/#define SEE_SHIP/);
  const docked: SeeShip = {
      ...{ x: 0, z: 0, way: [1, 0], half: [6, 6], floor: 0 },
    },
    step = (ship?: typeof docked) =>
      player.update(feet, camera.globalPosition, 0.1, false, ship);
  // It takes a moment, stays without a new picture, and closes when the ship leaves.
  const settled = (ship?: typeof docked) =>
    [0, 1, 2, 3, 4, 5].map(() => step(ship)).lastIndexOf(true);
  expect(step(docked)).toBe(true);
  expect(settled(docked)).toBeLessThan(5);
  // The pointer finds what shows through it, far from the player too, and beside it still the roof.
  const seen = (x: number) =>
    createSight(scene)(
      camera.globalPosition,
      new Vector3(x, 0, 0).subtract(camera.globalPosition).normalize(),
    ).mesh;
  scene.render();
  expect(seen(5)).not.toBe(roof);
  expect(seen(14)).toBe(roof);
  expect(settled()).toBeGreaterThan(0);
});

test("a hangar opens for the ship in it, never a room beside it, and nobody looks through into space", () => {
  const plan = KEYSTONE_PLAN,
    [x0, y0, x1, y1] = plan.rooms.find(({ id }) => id === "refit")!.rect,
    root = new TransformNode("ship", scene);
  root.position.set(0, 0, 0);
  // Nose to the back wall, as wide as ships get in there.
  root.rotation.y = Math.PI / 2;
  const at = { x: 196, y: 38 },
    area = createShipArea()(
      root,
      { centerX: 0, centerY: 0, halfExtent: 20, halfX: 10, halfY: 20 },
      0,
      at,
      { plan, pose: { x: 0, y: 0, heading: 0 }, berthId: "REFIT" },
    );
  for (let i = 0; i < 9; i++)
    player.update(feet, new Vector3(9, 30, 9), 0.1, false, area);
  const inside = (x: number, y: number, padM = 0) =>
    x > x0 - padM && x < x1 + padM && y > y0 - padM && y < y1 + padM;
  for (const beta of [0.5, 0.85, 1.15])
    for (let turn = 0; turn < 8; turn++) {
      const a = (turn * Math.PI) / 4,
        eye = new Vector3(
          Math.cos(a) * Math.sin(beta) * 60,
          Math.cos(beta) * 60,
          Math.sin(a) * Math.sin(beta) * 60,
        );
      // Every place of the floor in and round the hangar.
      for (let x = x0 - 12; x < x1 + 12; x += 1.5)
        for (let y = y0 - 12; y < y1 + 12; y += 1.5) {
          const way = new Vector3(x - at.x, 0, at.y - y).subtract(eye),
            long = way.length(),
            to = openedForShip(scene, eye, way.scale(1 / long));
          if (Math.abs(x - at.x) < 20 && Math.abs(y - at.y) < 10)
            expect(to, `the ship at ${x}, ${y}`).toBeGreaterThan(0);
          if (!to) continue;
          // Where the opening ends one is in the hangar: over its floor or at the ship.
          const end = eye.add(way.scale(to / long));
          expect(inside(end.x + at.x, at.y - end.z), `${x}, ${y}`).toBe(true);
          // The floor itself is never opened.
          expect(end.y).toBeGreaterThan(0.5);
        }
    }
});
