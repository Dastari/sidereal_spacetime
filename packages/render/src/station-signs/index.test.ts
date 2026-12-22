import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  stationGuide,
  stationWays,
} from "@sidereal/content/station-wayfinding";
import { createStationSigns } from "./index";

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
  signs.setDoorState("promw--guns", "locked");
  signs.update(50, true);
  expect(scene.meshes.length).toBeGreaterThan(before);
  signs.dispose();
  expect(scene.meshes.length).toBe(0);
  expect(scene.materials.length).toBe(0);
});
