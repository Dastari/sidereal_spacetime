/** The game opens when everything in the scene is ready. The engine calls a
 * drawn picture ready after its first update, also one that is out of sight. */
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { afterEach, expect, it, vi } from "vitest";
import { createStationDockingView } from "../station-docking";
import { createArenaDrones } from "../station-drones";
import { createStationExteriors } from "./exterior";
import { createStationVessel } from "./vessel";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("has drawn every picture of Keystone when somebody enters", async () => {
  // A canvas that takes every call and draws nothing.
  const context = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      Reflect.get(target, key) ??
      (/^create.*Gradient$/.test(String(key))
        ? () => ({ addColorStop() {} })
        : () => {}),
  });
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  const ready = Promise.resolve();
  vi.stubGlobal("document", {
    fonts: { ready, load: () => new Promise(() => {}) },
    removeEventListener() {},
  });
  const engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  const drawn = vi.spyOn(DynamicTexture.prototype, "update");
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new ArcRotateCamera("c", 0, 1, 20, Vector3.Zero(), scene);
  const root = new TransformNode("ship", scene);

  const pose = { id: "k", planId: "keystone", planRevision: 1 };
  const vessel = createStationVessel(scene, root, pose);
  expect(vessel.settled()).toBe(false);
  await ready;
  const at = { localX: 134, localY: 100, heading: 0 };
  vessel.update(
    { constructionDeckId: stationDeckId("k", 2) },
    at,
    camera,
    Infinity,
  );
  expect(vessel.settled()).toBe(true);
  createArenaDrones(scene, root, () => vessel).update([], 0, 0.016, 8);
  const world = { x: 0, y: 0, heading: 0 },
    origin = { x: 0, y: 0 };
  createStationDockingView(scene).update(
    {
      revision: "r1",
      stationId: "k",
      plan,
      pose: world,
      traffic: { taken: new Set(), closed: new Set() },
      ships: [],
      inside: true,
    },
    origin,
    0,
  );
  createStationExteriors(scene).update(
    [{ ...pose, ...world }],
    origin,
    undefined,
    camera,
    720,
  );

  const pictures = scene.textures.filter(
    (texture) => texture instanceof DynamicTexture,
  );
  // Signs, floor wear, neon, berth numbers and the arena's board.
  expect(pictures.length).toBeGreaterThanOrEqual(4);
  const finished = new Set<unknown>(drawn.mock.contexts);
  expect(
    pictures.filter((texture) => !finished.has(texture)).map((t) => t.name),
  ).toEqual([]);
  engine.dispose();
});
