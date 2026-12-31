import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { castPrefabBeam } from "@sidereal/sim/prefab-beam";
import { castDrones, DRONES } from "@sidereal/sim/drones";
import { CLOSED_PASSAGES } from "@sidereal/sim/station-structure";
import { stationBeamModel } from "@sidereal/sim/station-walk";
import { afterEach, describe, expect, it } from "vitest";
import { RPG_BETA } from "../camera";
import { createCombatAim, deckAimOf } from "../combat-aim";
import { createStationDrones } from "../station-drones/view";
import { createStationView } from "./station-view";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

/** The player on Keystone's deck 2 with the camera of the game above them. */
function stand(
  x: number,
  y: number,
  options: Parameters<typeof createStationView>[3] = {},
  turn = Math.PI / 2,
) {
  const engine = new NullEngine({
    renderWidth: 1600,
    renderHeight: 900,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const ship = new TransformNode("ship", scene);
  const view = createStationView(
    scene,
    ship,
    { id: "k", planId: "keystone", planRevision: 3 },
    { passages: () => CLOSED_PASSAGES, ...options },
  );
  const camera = new ArcRotateCamera(
    "camera",
    turn,
    RPG_BETA,
    8 / Math.tan(0.25),
    new Vector3(x, 0.9, -y),
    scene,
  );
  camera.fov = 0.5;
  camera.getViewMatrix(true);
  scene.updateTransformMatrix(true);
  view.update({
    deck: 2,
    player: [x, y],
    toCamera: [Math.cos(turn), -Math.sin(turn)],
    people: [],
    dt: Infinity,
  });
  const canvas = {
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 1600,
      height: 900,
    }),
  } as HTMLCanvasElement;
  const people: AbstractMesh[] = [],
    broken = new Set<string>(),
    aim = createCombatAim(scene, canvas, ship, [], (mesh) =>
      people.includes(mesh),
    );
  const surface = (origin: Vector3, direction: Vector3) =>
    view.cursor(ship, 2, origin, direction, broken);
  aim.setSurface(surface);
  aim.setClear((origin, direction) =>
    view.cursorClear(ship, 2, origin, direction, broken),
  );
  /** The cursor on a place in the station, x east, y north, z up. */
  const at = (px: number, py: number, pz: number) => {
    const p = Vector3.Project(
      new Vector3(px, pz, -py),
      Matrix.IdentityReadOnly,
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(1600, 900),
    );
    aim.pointer(p.x, p.y);
    return aim.aim(x, y)!;
  };
  /** What the server makes of a shot at that aim. */
  const shot = (cursor: ReturnType<typeof at>) => {
    const { aimAngle, aimDistance, aimHeight } = deckAimOf(cursor),
      slope = (aimHeight - 1.3) / aimDistance,
      hit = castPrefabBeam(
        stationBeamModel(view.station, 2, CLOSED_PASSAGES)!,
        [x, y],
        aimAngle,
        aimDistance,
        undefined,
        slope,
        { brokenGlass: broken },
      );
    return { ...hit, height: 1.3 + slope * hit.distanceM };
  };
  cleanup.push(() => {
    aim.dispose();
    view.dispose();
    scene.dispose();
    engine.dispose();
  });
  return { scene, ship, view, camera, aim, at, shot, surface, people, broken };
}

describe("the cursor on a station", () => {
  // Behind the counter of the first lane; its near target stands at x 127.9.
  const lane = () => stand(121.8, 1.3);

  it("puts the aim on the range target it covers, not on the floor behind", () => {
    const { at, shot, aim, view } = lane();
    for (const height of [0.4, 1, 1.4, 1.75, 1.95]) {
      const cursor = at(127.9, 1.3, height),
        hit = shot(cursor);
      expect(cursor.surface).toBe(true);
      expect(cursor.height).toBeCloseTo(height, 2);
      expect(cursor.target.x).toBeCloseTo(127.9, 2);
      expect(hit).toMatchObject({
        kind: "object",
        targetId: "range:furnish:7",
      });
      expect(hit.height).toBeCloseTo(height, 2);
    }
    // #724: top edge of the 2 m target and the 0.9 m firing counter match drawn height.
    const model = stationBeamModel(view.station, 2, CLOSED_PASSAGES)!;
    const castAt = (dist: number, targetHeight: number) =>
      castPrefabBeam(
        model,
        [121.8, 1.3],
        Math.PI / 2,
        20,
        1.3,
        (targetHeight - 1.3) / dist,
      );
    expect(castAt(127.9 - 121.8, 1.95)).toMatchObject({
      kind: "object",
      targetId: "range:furnish:7",
    });
    expect(castAt(127.9 - 121.8, 2.05).targetId).not.toBe("range:furnish:7");
    expect(castAt(122.8 - 121.8, 0.85)).toMatchObject({
      kind: "object",
      targetId: "range:furnish:5",
    });
    expect(
      castPrefabBeam(model, [121.8, 1.3], Math.PI / 2, 20, 0.85),
    ).toMatchObject({
      kind: "object",
      targetId: "range:furnish:5",
    });
    expect(
      castPrefabBeam(model, [121.8, 1.3], Math.PI / 2, 20, 0.95).targetId,
    ).not.toBe("range:furnish:5");
    // Without the station's surfaces the cursor falls through to the floor.
    aim.setSurface(undefined);
    expect(at(127.9, 1.3, 1)).toMatchObject({ surface: false });
    expect(at(127.9, 1.3, 1).height).toBeCloseTo(0, 5);
  });
  it("follows the cursor up a side wall, near and far", () => {
    const { at, shot } = stand(118.4, 5.2);
    for (const [x, height] of [
      [122, 1.2],
      // Over the locker before the wall, which is 2.4 m high.
      [121.5, 3],
      [122, 0.5],
      [119, 3.4],
    ] as const) {
      const cursor = at(x, 7.875, height),
        hit = shot(cursor);
      expect(cursor.height).toBeCloseTo(height, 2);
      expect(hit).toMatchObject({ kind: "wall", targetId: "main@2:x8:116" });
      expect(hit.point[0]).toBeCloseTo(x, 1);
      expect(hit.height).toBeCloseTo(height, 1);
    }
  });
  it("hits a wall that the shot only grazes", () => {
    const { at, shot } = stand(118.4, 7);
    const cursor = at(131, 7.875, 2.75);
    expect(cursor.height).toBeCloseTo(2.75, 2);
    expect(shot(cursor).kind).toBe("wall");
  });
  it("looks through what is cut away and still finds the open floor", () => {
    const { at, view, surface } = stand(118.4, 5.2);
    // The south wall is between the player and the camera, so it is low.
    expect(at(120, 2.5, 0)).toMatchObject({ surface: false });
    const floor = at(125.5, 4.9, 0);
    expect(floor.height).toBeCloseTo(0, 5);
    expect(floor.target.x).toBeCloseTo(125.5, 3);
    // Rooms that are not in view catch nothing.
    expect(view.rooms.visible.has("arena")).toBe(false);
    expect(surface(new Vector3(140, 9, -20), new Vector3(0, -1, 0))).toBe(
      undefined,
    );
  });
  it("goes through an open door and stops at a shut one", () => {
    const door = { x: 116, y: 4 };
    for (const open of [false, true]) {
      const { at } = stand(119.5, 4, {
        passages: () => ({ doors: new Set(open ? ["gunsmith--range"] : []) }),
      });
      expect(at(door.x + 0.125, door.y, 1.2).surface).toBe(!open);
      // The wall over the door is there in both cases.
      expect(at(door.x + 0.125, door.y, 3.5).height).toBeCloseTo(3.5, 2);
    }
  });
  it("sees past the trunk of a tree, whose column stops shots", () => {
    const { at } = stand(134.5, 88);
    expect(at(134.5, 86.5, 0).height).toBeCloseTo(0, 5);
  });
  it("ends the laser where the shot of the server ends", () => {
    const { at, aim, view, ship, shot } = stand(122.3, 2);
    aim.setClip((origin, direction, range) =>
      view.beamClip(ship, 2, origin, direction, range),
    );
    // Past the divider of the lane for the muzzle, but not for the body.
    const cursor = at(118.8, 7.43, 2.2),
      hit = shot(cursor),
      [beam, dot] = aim.meshes;
    const muzzle = {
      position: new Vector3(121.8, 1.4, -2.75),
      direction: Vector3.Zero(),
    };
    const body = new Vector3(122.3, 1.3, -2);
    aim.update(true, muzzle, 0, 0, 0, 60, cursor.target);
    expect(Vector3.Distance(dot!.position, cursor.target)).toBeLessThan(0.1);
    aim.update(true, muzzle, 0, 0, 0, 60, cursor.target, body);
    expect(hit.kind).toBe("object");
    expect(dot!.position.x).toBeCloseTo(hit.point[0], 2);
    expect(-dot!.position.z).toBeCloseTo(hit.point[1], 2);
    expect(dot!.position.y).toBeCloseTo(hit.height, 2);
    // It ends behind the end of the barrel: no beam backwards, only the dot.
    expect([beam!.isEnabled(), dot!.isEnabled()]).toEqual([false, true]);
  });
});

it("aims at the drone under the cursor, at its height", () => {
  const { scene, ship, aim, at, shot, surface } = stand(134, 40);
  const drones = createStationDrones(scene, ship, {
    modelUrl: () => "",
    reach: () => 60,
  });
  const row = {
    id: "d",
    droneType: "trooper",
    x: 137,
    y: 46,
    yaw: 0,
    aim: 0,
    ducked: false,
    intent: "calm",
    health: 100,
    maxHealth: 100,
    guard: 0,
    shotSequence: 0,
    hitSequence: 0,
    raysJson: "[]",
  };
  drones.update([row], 1000, 0.016, { floorM: 0, far: false });
  const from = ({ x, y, z }: Vector3) => [x, -z, y] as const;
  aim.setSurface((origin, direction) => {
    const drone = drones.cursor(from(origin), from(direction))?.at;
    return drone ?? surface(origin, direction);
  });
  const { hoverM, radiusM } = DRONES.trooper;
  for (const height of [hoverM - 0.3, hoverM, hoverM + 0.3]) {
    const cursor = at(137, 46, height),
      { aimAngle, aimDistance, aimHeight } = deckAimOf(cursor);
    expect(cursor.height).toBeCloseTo(height, 2);
    expect(
      castDrones(
        [134, 40],
        aimAngle,
        shot(cursor).distanceM,
        [{ ...row, type: "trooper", intent: "calm" }],
        (aimHeight - 1.3) / aimDistance,
      )?.droneId,
    ).toBe("d");
  }
  // Beside it and over it the cursor is on something else.
  expect(at(137 + radiusM + 0.2, 46, hoverM).height).not.toBeCloseTo(hoverM, 1);
  // A shot over its head is not stopped by it.
  const flat = Math.hypot(3, 6),
    beam = (rise: number) =>
      drones.beam(134, 40, 3 / flat, 6 / flat, 60, 1.3, rise);
  expect(beam(0)).toBeCloseTo(flat - radiusM, 1);
  expect(beam(0.3)).toBeUndefined();
  drones.dispose();
});

it("aims at the glass of a rail, but at whoever is seen through it", () => {
  // Beside the stair well of the atrium; its west rail lies along x 143.
  const { scene, at, shot, people, broken } = stand(141.5, 96);
  const glass = at(143, 96, 0.5),
    hit = { kind: "glass", targetId: "rail:well:l1-stair-4:w:2" };
  expect(glass).toMatchObject({ surface: true, solid: true });
  expect(glass.height).toBeCloseTo(0.5, 2);
  expect(shot(glass)).toMatchObject(hit);
  // Over the handrail there is only floor.
  expect(at(143, 96, 1.3).surface).toBe(false);
  // Somebody behind the glass: the shot is meant for them, not for the rail.
  const body = CreateBox(
    "body",
    { width: 0.6, height: 1.8, depth: 0.1 },
    scene,
  );
  body.position.set(144, 0.9, -99.4);
  body.computeWorldMatrix(true);
  people.push(body);
  expect(at(144, 99, 0.6).target.z).toBeCloseTo(-99.35, 2);
  people.pop();
  // Once it is broken it is no longer in the way.
  broken.add(hit.targetId);
  expect(at(143, 96, 0.5).surface).toBe(false);
  expect(shot(glass)).not.toMatchObject(hit);
});

it("aims at the screen on a desk, not at the floor behind it", () => {
  const { at, shot } = stand(201, 95);
  const cursor = at(201, 96.74, 1.17);
  expect(cursor.solid).toBe(true);
  expect(shot(cursor)).toMatchObject({
    kind: "glass",
    targetId: "screen:page:ship-hall",
  });
});
