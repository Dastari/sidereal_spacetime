import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  STATION_WALL_HALF_M,
  stationStructure,
} from "@sidereal/sim/station-structure";
import { afterEach, beforeEach, expect, it } from "vitest";
import { quietMeshes } from "../shader-keeping";
import { createRoomFade, ROOM_FADE_S } from "./room-fade";

const station = stationStructure("keystone", 3)!;
let engine: NullEngine, scene: Scene;
let fade: ReturnType<typeof createRoomFade>;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  fade = createRoomFade(scene, new TransformNode("station", scene), station);
  fade.update(new Set(["ring", "v-atrium"]), "ring", Infinity);
});
afterEach(() => engine.dispose());
const boxes = () =>
  scene.meshes
    .filter((m) => m.name === "station-room-fade" && m.isEnabled())
    .map((m) => +m.visibility.toFixed(2));

it("shows the first rooms at once", () => {
  expect([...fade.visible]).toEqual(["ring", "v-atrium"]);
  expect(boxes()).toEqual([]);
});
it("brings a room in and lets it go in a quarter of a second, and turns round half way", () => {
  const both = new Set(["ring", "v-atrium", "view"]),
    one = new Set(["ring", "v-atrium"]);
  expect(fade.update(both, "ring", ROOM_FADE_S / 4)).toBe(true);
  const { visible } = fade;
  expect(visible.has("view")).toBe(true);
  expect(boxes()).toEqual([0.75]);
  fade.update(both, "ring", ROOM_FADE_S / 4);
  expect(fade.visible).toBe(visible);
  expect(boxes()).toEqual([0.5]);
  fade.update(one, "ring", ROOM_FADE_S / 4);
  expect(boxes()).toEqual([0.75]);
  expect(fade.visible).toBe(visible);
  fade.update(one, "ring", ROOM_FADE_S);
  expect(fade.visible.has("view")).toBe(false);
  expect(boxes()).toEqual([]);
  expect(fade.update(one, "ring", 1)).toBe(false);
});
it("never covers the room of the player", () => {
  fade.update(new Set(["view", "ring"]), "view", 0.01);
  expect(fade.visible.has("view")).toBe(true);
  // Only the hole is going, and there is nothing in a hole to cover.
  expect(boxes()).toEqual([]);
});
it("covers the room, its outer walls, the edge of its floor and what hangs above", () => {
  fade.update(new Set(["ring", "atrium"]), "ring", 0.1);
  const mesh = scene.meshes.find((m) => m.isEnabled())!,
    { minimumWorld, maximumWorld } = (mesh.computeWorldMatrix(true),
    mesh.getBoundingInfo()).boundingBox;
  for (const [low, high, from, to] of [
    [minimumWorld.x, maximumWorld.x, 116, 152],
    [minimumWorld.z, maximumWorld.z, -100, -60],
  ] as const) {
    expect(low).toBeLessThan(from - STATION_WALL_HALF_M);
    expect(low).toBeGreaterThan(from - 0.3);
    expect(high).toBeGreaterThan(to + STATION_WALL_HALF_M);
    expect(high).toBeLessThan(to + 0.3);
  }
  expect(minimumWorld.y).toBeCloseTo(-1, 1);
  expect(maximumWorld.y).toBeGreaterThan(4);
});
it("leaves the wall to a room that shows alone", () => {
  // The gallery lies south of the ring, with a wall between them.
  fade.update(new Set(["ring", "v-atrium", "view"]), "ring", 0.1);
  const mesh = scene.meshes.find((m) => m.isEnabled())!,
    { minimumWorld, maximumWorld } = (mesh.computeWorldMatrix(true),
    mesh.getBoundingInfo()).boundingBox;
  // North is -z. The south wall has nothing behind it.
  expect(minimumWorld.z).toBeCloseTo(-54, 1);
  expect(maximumWorld.z).toBeGreaterThan(-46 + STATION_WALL_HALF_M);
});

it("darkens no room of the player that lies behind the one that goes", () => {
  // The gallery lies south of the ring.
  const [x, , z] = [134, 0, -54];
  const covers = (alpha: number) => {
    scene.activeCamera?.dispose();
    scene.activeCamera = new ArcRotateCamera(
      ...(["camera", alpha, 0.95, 33] as const),
      ...([new Vector3(x, 0, z), scene] as const),
    );
    scene.activeCamera.getViewMatrix(true);
    fade.update(new Set(["ring", "v-atrium"]), "ring", Infinity);
    fade.update(new Set(["ring", "v-atrium", "view"]), "ring", 0.1);
    return scene.meshes.find((m) => m.isEnabled())!.material!.name;
  };
  // From the south the camera looks at the ring through the gallery, from the north past the ring.
  expect(covers(Math.PI / 2)).toBe("station-room-fade-before");
  expect(covers(-Math.PI / 2)).toBe("station-room-fade");
});
it("has its shaders prepared again after another choice of smoothing, until it goes", () => {
  const probes = quietMeshes(scene);
  expect(probes.length).toBeGreaterThan(1);
  expect(probes.every(({ name }) => name.startsWith("station-room-fade"))).toBe(
    true,
  );
  fade.dispose();
  expect(quietMeshes(scene)).toEqual([]);
});
