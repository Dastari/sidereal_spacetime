import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { stationFloor } from "@sidereal/sim/station-floor-signs";
import { createStationView } from "../station/station-view";
import { createStationVessel } from "../station/vessel";
import { attachStationSigns } from "./attach";
import { createStationSigns, onceEach } from "./index";

/** A canvas that takes every call and draws nothing. */
const context = new Proxy({} as Record<PropertyKey, unknown>, {
  get: (target, key) =>
    Reflect.get(target, key) ??
    (/^create.*Gradient$/.test(String(key))
      ? () => ({ addColorStop() {} })
      : () => {}),
  set: (target, key, value) => Reflect.set(target, key, value),
});
let engine: NullEngine, scene: Scene;
beforeAll(() => {
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  scene = new Scene(engine);
});
afterAll(() => {
  engine.dispose();
  vi.unstubAllGlobals();
});

it("builds every sign of Keystone from all four sides, in few draw calls", () => {
  const warn = vi.spyOn(console, "warn");
  const signs = createStationSigns(scene, plan);
  for (const turn of [0, 1, 2, 3]) {
    signs.setView((turn * Math.PI) / 2);
    for (const deck of [1, 2, 3]) {
      for (const r of plan.rooms) signs.setRoomVisible(r.id, r.deck === deck);
      signs.setPeople([[134, 100]]);
      signs.update(turn + deck, false);
    }
  }
  // Every glow and every letter found room in the two shared pictures.
  expect(warn).not.toHaveBeenCalled();
  // What a player sees at once: the Atrium and all it opens on.
  const seen = ["atrium", "security", "arrivals", "promw", "row", "lobby"];
  signs.setView(0);
  for (const r of plan.rooms) signs.setRoomVisible(r.id, seen.includes(r.id));
  expect(signs.stats().meshes).toBeLessThanOrEqual(seen.length * 3 + 4);
  expect(signs.stats().triangles).toBeLessThan(60_000);
  const before = scene.meshes.length;
  const ways = stationWays(plan);
  signs.setGuide(
    stationGuide(
      ways,
      { wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
      "counter",
    ),
  );
  signs.setAlarm(new Set(["atrium", "promw"]));
  signs.setRoofVisible(true);
  expect(scene.meshes.length).toBeGreaterThan(before);
  signs.setDoorState("promw--guns", "locked");
  signs.setBerths([{ berthId: "N2", state: "docked", shipName: "Wren" }]);
  signs.update(50, true);
  signs.dispose();
  expect(scene.meshes.length).toBe(0);
  expect(scene.materials.length).toBe(0);
});

it("hangs on the rooms the player sees, and moves signs with cut walls", () => {
  const root = new TransformNode("root", scene);
  const view = createStationView(scene, root, {
    id: "keystone",
    planId: plan.id,
    planRevision: plan.revision,
  });
  const signs = attachStationSigns(scene, root, view);
  const drawn = () =>
    scene.meshes
      .filter((m) => m.isEnabled() && m.name.startsWith("station-wall-signs-"))
      .map((m) => m.name.slice("station-wall-signs-".length));
  const stand = (x: number, y: number, camera: [number, number]) => {
    const frame = {
      deck: 2,
      player: [x, y] as [number, number],
      toCamera: camera,
      people: [{ deck: 2, x, y }],
      dt: Infinity,
    };
    view.update(frame);
    signs.update(frame, 1, true);
  };
  // The camera stands to the south and looks at the north walls.
  stand(134, 100, [0, -1]);
  expect(view.rooms.visible.has("atrium")).toBe(true);
  expect(drawn()).toContain("atrium");
  // North of the Atrium its far wall is between the player and the camera.
  stand(134, 108, [0, -1]);
  expect(view.rooms.visible.has("security")).toBe(true);
  expect(drawn()).not.toContain("atrium");
  signs.dispose();
  view.dispose();
});

it("says each thing once when all print is turned to the camera", () => {
  const { prints } = stationFloor(plan);
  for (const view of [0, 1, 2, 3] as const) {
    const kept = onceEach(prints, view);
    expect(kept.length).toBeLessThan(prints.length);
    // Nothing is lost: what is left out has its like close by.
    for (const print of prints)
      expect(
        kept.some(
          (p) =>
            p.kind === print.kind &&
            p.code === print.code &&
            p.name === print.name &&
            Math.hypot(p.at[0] - print.at[0], p.at[1] - print.at[1]) < 9,
        ),
        print.id,
      ).toBe(true);
  }
});

it("comes to the player's station once the letters have loaded", async () => {
  let loaded = () => {};
  vi.stubGlobal("document", {
    fonts: { ready: new Promise<void>((done) => (loaded = done)) },
  });
  const own = new Scene(engine),
    root = new TransformNode("station", own);
  const vessel = createStationVessel(own, root, {
    id: "s",
    planId: plan.id,
    planRevision: plan.revision,
  });
  const camera = { alpha: Math.PI / 2 } as never,
    state = { constructionDeckId: "s/deck-2", reducedMotion: true },
    at = { localX: 134, localY: 80, heading: 0 };
  const signs = () =>
    own.meshes.filter((m) => m.name.startsWith("station-signs-"));
  vessel.update(state, at, camera, Infinity);
  expect(signs()).toHaveLength(0);
  loaded();
  await Promise.resolve();
  await Promise.resolve();
  // Attached late, they still learn the rooms in view and the walls cut low.
  expect(vessel.update(state, at, camera, 0.1)).toBe(true);
  expect(signs().some((m) => m.isEnabled())).toBe(true);
  expect(vessel.update(state, at, camera, 0.1)).toBe(false);
  // The way a kiosk lit comes and goes with the state of this player.
  const lit = stationGuide(
    stationWays(plan),
    { wing: "main", deck: 2, room: "atrium", at: [134, 80] },
    "arrivals",
  );
  const lines = () =>
    own.meshes.filter((m) => m.name.startsWith("station-guide-"));
  vessel.update({ ...state, stationGuide: lit }, at, camera, 0.1);
  expect(lines().length).toBeGreaterThan(1);
  vessel.update(state, at, camera, 0.1);
  expect(lines()).toHaveLength(0);
  vessel.dispose();
  expect(signs()).toHaveLength(0);
  own.dispose();
  vi.unstubAllGlobals();
});

it("turns every sign to the camera of the game, from all four sides", async () => {
  vi.stubGlobal("document", { fonts: { ready: Promise.resolve() } });
  const own = new Scene(engine),
    root = new TransformNode("station", own);
  const input = { id: "s", planId: plan.id, planRevision: plan.revision };
  const vessel = createStationVessel(own, root, input);
  await Promise.resolve();
  await Promise.resolve();
  for (const side of [0, 1, 2, 3]) {
    // Babylon puts an orbit camera at (cos alpha, sin alpha) from its target.
    const alpha = (side * Math.PI) / 2,
      to = [Math.cos(alpha), Math.sin(alpha)];
    vessel.update(
      { constructionDeckId: "s/deck-2" },
      { localX: 134, localY: 95, heading: 0 },
      { alpha } as never,
      Infinity,
    );
    const mesh = own.meshes.find(
      (m) => m.name === "station-signs-atrium" && m.isEnabled(),
    )!;
    const normals = mesh.getVerticesData(VertexBuffer.NormalKind)!;
    let seen = 0,
      away = 0;
    for (let i = 0; i < normals.length; i += 3) {
      const facing = normals[i]! * to[0]! + normals[i + 2]! * to[1]!;
      if (facing > 0.5) seen++;
      if (facing < -0.5) away++;
    }
    expect(seen).toBeGreaterThan(away * 5);
  }
  vessel.dispose();
  own.dispose();
  vi.unstubAllGlobals();
});
