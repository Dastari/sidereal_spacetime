import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WebGL2ShaderProcessor } from "@babylonjs/core/Engines/WebGL/webGL2ShaderProcessors";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Scene } from "@babylonjs/core/scene";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import "@babylonjs/core/Shaders/default.vertex";
import "@babylonjs/core/Shaders/default.fragment";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { RPG_BETA } from "./camera";
import { setMeshRole, type MeshRole } from "./mesh-roles";
import {
  bodyInPicture,
  createSeePlayer,
  opensForPlayer,
  opensForShip,
  openedForShip,
  staysSolid,
  type SeeShip,
} from "./see-player";
import { createSight } from "./in-sight";
import { asteroidMaterial, asteroidMesh } from "./environment/asteroid-field";
import { createShipArea } from "./see-ship";
import { createStationGlow, stationGlowCards } from "./station/glow-cards";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";

let engine: NullEngine, scene: Scene, camera: ArcRotateCamera;
let player: ReturnType<typeof createSeePlayer>;
const feet = Vector3.Zero();
beforeEach(() => {
  feet.setAll(0);
  engine = new NullEngine();
  // As every browser of the game.
  Object.defineProperty(engine, "supportsUniformBuffers", { value: true });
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
test("the room that somebody builds in opens, and closes again when they leave", () => {
  const room = { x: 2, z: 1, way: [1, 0], half: [3, 4], floor: 0 } as const,
    build = (area?: typeof room) => {
      for (let i = 0; i < 20; i++) {
        scene.render();
        player.update(
          ...([feet, camera.globalPosition, 1 / 60, false] as const),
          ...([undefined, false, area] as const),
        );
      }
      scene.render();
      return sent("seeRoom");
    },
    eye = camera.globalPosition;
  box("wall", [8, 2.8, 0.2], [0, 1.4, 5]);
  expect(build(room)).toEqual(
    [2 - eye.x, -eye.y, 1 - eye.z, 1].map(Math.fround),
  );
  expect(sent("seeRoomBox")).toEqual([1, 0, 3, 4]);
  expect(build()).toEqual([0, 0, 0, 0]);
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
/** What the shader reads of the circle. */
function sent(name: string) {
  const block = scene.getSceneUniformBuffer(),
    at = block["_uniformLocations"][name] as number;
  return [...block.getData().slice(at, at + 4)];
}
/** Which paint is sent to the graphics card again. */
const paintSent = () => {
  const send = vi.spyOn(engine, "updateUniformBuffer");
  return () => {
    const own = scene.materials.map((m) => m["_uniformBuffer"]?.getBuffer());
    return send.mock.calls.filter(([buffer]) => own.includes(buffer)).length;
  };
};
test("a walk with the circle open sends its place once, and no paint again", async () => {
  const walls = [0, 1, 2].map((i) =>
    box("wall", [8, 3, 0.2], [0, 1.5, 1.2 + i * 0.1]),
  );
  await scene.whenReadyAsync();
  walls[0]!.material!.freeze();
  run(20);
  const paint = paintSent();
  for (let i = 0; i < 5; i++) {
    feet.x += 0.2;
    camera.target.x += 0.25;
    expect(run(1).strength).toBe(1);
    scene.render();
    const { x, y, z } = feet
      .add(new Vector3(0, 0.95, 0))
      .subtract(camera.globalPosition);
    expect(sent("seePlayer")).toEqual([x, y, z, 1].map(Math.fround));
  }
  expect(paint()).toBe(0);
});
test("every other view of the scene has the circle too, measured from its own eye", async () => {
  const wall = box("wall", [8, 3, 0.2], [0, 1.5, 1.2]),
    second = new ArcRotateCamera("second", 0, 1, 9, new Vector3(5, 0, 0)),
    view = new RenderTargetTexture("view", 16, scene);
  view.activeCamera = second;
  view.renderList = [wall];
  scene.customRenderTargets.push(view);
  let mine: number[] = [];
  view.onAfterRenderObservable.add(() => (mine = sent("seePlayer")));
  await scene.whenReadyAsync();
  run(20);
  scene.render();
  const from = ({ globalPosition: eye }: ArcRotateCamera) =>
    [-eye.x, 0.95 - eye.y, -eye.z, 1].map(Math.fround);
  expect(mine).toEqual(from(second));
  expect(sent("seePlayer")).toEqual(from(camera));
});
test("a closed circle has no place, however the camera moves", async () => {
  const wall = box("wall", [8, 3, 0.2], [0, 1.5, -1.2]);
  await scene.whenReadyAsync();
  run(20);
  const paint = paintSent();
  camera.target.x += 3;
  expect(run(2).strength).toBe(0);
  expect(sent("seePlayer")).toEqual([0, 0, 0, 0]);
  expect(sent("seeShip")).toEqual([0, 0, 0, 0]);
  // Opening and closing sends no paint either.
  wall.position.z = 1.2;
  run(20);
  scene.render();
  expect(sent("seePlayer")[3]).toBe(1);
  expect(paint()).toBe(0);
});
describe("on a spacewalk the camera looks down on the body", () => {
  /** What the circle does within a third of a second. */
  const walk = (above: "flat" | "upright" | false = "flat") => {
    camera.beta = 0.22;
    for (let i = 0; i < 20; i++) {
      scene.render();
      const eye = camera.globalPosition;
      player.update(feet, eye, 1 / 60, false, undefined, above);
    }
    return player.strength;
  };
  test("a roof over them opens, one under them or beside them does not", () => {
    const roof = box("remote", [6, 0.4, 6], [0, 3, 0]);
    expect(walk()).toBe(1);
    // The deck of a gun platform, right on the back of the floating body.
    roof.position.y = 1.55 - 0.2;
    expect(walk()).toBe(1);
    roof.position.y = -1;
    expect(walk()).toBe(0);
    roof.position.set(5, 3, 0);
    expect(walk()).toBe(0);
  });
  test("a hull beside an upright body opens when it hides the legs", () => {
    // It stands out over the body from the side of the camera.
    const eye = camera.globalPosition,
      side = Math.sign(eye.z || 1);
    const hull = box("hull", [6, 0.4, 2], [0, 1.4, side * 1.1]);
    expect(walk("upright")).toBe(1);
    hull.position.z = side * 1.6;
    expect(walk("upright")).toBe(0);
  });
  test("the pointer finds what shows through it, and beside the circle the roof", () => {
    const roof = box("remote", [9, 0.4, 9], [0, 3, 0]);
    walk();
    const seen = (x: number) => {
      const eye = camera.globalPosition;
      const way = new Vector3(x, 3, 0).subtract(eye).normalize();
      return createSight(scene)(eye, way).mesh;
    };
    expect(seen(0)).not.toBe(roof);
    expect(seen(3)).toBe(roof);
  });
  test("a part drawn as many copies opens too", () => {
    const ring = box("equipment", [3, 0.4, 3], [0, 0, 0]);
    const copies = [-9, 0, 9].flatMap((x) => [
      ...Matrix.Translation(x, 3, 0).asArray(),
    ]);
    // A stand-in card knows no copies by itself.
    engine.getCaps().instancedArrays = true;
    ring.thinInstanceSetBuffer("matrix", new Float32Array(copies), 16);
    ring.thinInstanceRefreshBoundingInfo();
    expect(walk()).toBe(1);
  });
  test("a rock opens, the sky and its dust stay", () => {
    const sky = box("environment", [30, 1, 30], [0, 5, 0]);
    expect(walk()).toBe(0);
    sky.dispose();
    const [positions, indices, normals, colors] = [
      [-3, 0, -3, 3, 0, -3, 3, 0, 3, -3, 0, 3],
      [0, 1, 2, 0, 2, 3],
      [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      Array(16).fill(1),
    ];
    const rock = asteroidMesh(
      { positions, indices, normals, colors } as never,
      asteroidMaterial(scene),
    );
    rock.position.y = 3;
    expect(walk()).toBe(1);
  });
});
test("it looks for the body on a spacewalk too, where no rooms are presented", () => {
  const eva = { eva: true, interior: false, roomsPresented: false };
  expect(bodyInPicture({ ...eva, away: false })).toBe(true);
  expect(bodyInPicture({ ...eva, away: true })).toBe(false);
  expect(bodyInPicture({ ...eva, eva: false, away: false })).toBe(false);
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

test("reading a resting ship's opening leaves its children current, even after a same-frame turn", () => {
  const root = new TransformNode("ship", scene),
    hull = CreateBox("hull", {}, scene),
    area = createShipArea(),
    frame = { centerX: 2, centerY: 0, halfExtent: 4 };
  const pad = new TransformNode("pad", scene);
  root.parent = pad;
  hull.parent = root;
  const first = area(root, frame, 0);
  hull.computeWorldMatrix();
  scene.incrementRenderId();
  expect(area(root, frame, 0)).toBe(first);
  expect(hull.isSynchronized()).toBe(true);
  // A move after that read cannot wait for the next render id.
  root.position.set(3, 1, 4);
  root.rotation.y = Math.PI / 2;
  const moved = area(root, frame, 0);
  expect(moved.x).toBeCloseTo(3);
  expect(moved.z).toBeCloseTo(2);
  expect(moved.floor).toBe(1);
  expect(hull.isSynchronized()).toBe(false);
  hull.computeWorldMatrix();
  expect(area(root, frame, 0)).toBe(moved);
  expect(hull.isSynchronized()).toBe(true);
  pad.position.y = -3;
  expect(area(root, frame, 0).floor).toBe(-2);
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

test("the glow on a station roof follows the opening in that roof and comes back after departure", () => {
  const station = new TransformNode("station", scene);
  station.position.x = 3;
  opensForShip(station);
  const glow = createStationGlow(scene, station);
  glow.set([
    stationGlowCards(
      [
        {
          at: [0, 4, 0],
          u: [1, 0, 0],
          v: [0, 0.1, 0],
          round: false,
          slot: "emit_a",
          row: 0,
        },
      ],
      () => [1, 0.5, 0.1],
    ),
  ]);
  scene.render();
  const effect = glow.mesh!.material!.getEffect()!,
    set = vi.spyOn(effect, "setVector4"),
    clear = vi.spyOn(effect, "setFloat4");
  player.update(undefined, camera.globalPosition, 1, true, {
    x: 4,
    z: 0,
    floor: -2,
    way: [1, 0],
    half: [6, 4],
  });
  scene.render();
  expect(set).toHaveBeenCalledWith(
    "shipAt",
    expect.objectContaining({ x: 1, y: -2, w: 1 }),
  );
  player.update(undefined, camera.globalPosition, 1, true);
  scene.render();
  expect(clear).toHaveBeenCalledWith("shipAt", 0, 0, 0, 0);
  glow.dispose();
});

test("in WebGL2 both halves of a program end the block of the scene with a semicolon", async () => {
  // The way the source goes in the browser. A stand-in card compiles nothing, so nothing else says it.
  Object.assign(engine, { _shaderProcessor: new WebGL2ShaderProcessor() });
  const wall = CreateBox("wall", {}, scene),
    part = wall.subMeshes[0]!,
    paint = new StandardMaterial("wall", scene);
  wall.material = paint;
  paint.isReadyForSubMesh(wall, part);
  const program = part.effect as unknown as {
    _vertexSourceCode: string;
    _fragmentSourceCode: string;
  };
  await vi.waitFor(() => expect(program._fragmentSourceCode).toBeTruthy());
  for (const code of [program._vertexSourceCode, program._fragmentSourceCode])
    expect(code).toMatch(
      /uniform Scene\s*\{[^}]*mat4 inverseProjection;\s*(?:vec4 viewportInfo;\s*)?vec4 seePlayer;[^}]*\}\s*;/,
    );
});

test("shared cutout text keeps language and material records separate", () => {
  const fragment = (language: ShaderLanguage) =>
    new PBRMaterial("paint", scene)
      .pluginManager!.getPlugin("SeePlayer")!
      .getCustomCode("fragment", language)!;
  const first = fragment(ShaderLanguage.GLSL);
  const original = first.CUSTOM_FRAGMENT_MAIN_BEGIN;
  expect(original).toContain("gl_FragCoord");
  first.CUSTOM_FRAGMENT_MAIN_BEGIN = "changed by caller";
  expect(fragment(ShaderLanguage.WGSL).CUSTOM_FRAGMENT_MAIN_BEGIN).toContain(
    "fragmentInputs.position",
  );
  expect(fragment(ShaderLanguage.GLSL).CUSTOM_FRAGMENT_MAIN_BEGIN).toBe(
    original,
  );
});
