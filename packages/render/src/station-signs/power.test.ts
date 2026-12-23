import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KEYSTONE_PLAN as plan } from "@sidereal/content/station-plan";
import {
  createStationPowerLights,
  type StationRoomLight,
} from "../station-power-lights";
import type * as Neon from "./neon";
import type * as Overhead from "./overhead";
import { createStationSigns, type StationSignsOptions } from "./index";

const seen = vi.hoisted(() => ({
  doors: new Map<string, string>(),
  neon: new Map<string, boolean>(),
  drawn: 0,
}));
vi.mock("./overhead", async (original) => {
  const real = await original<typeof Overhead>();
  const doorSign: typeof real.doorSign = (...args) => {
    seen.doors.set(`${args[1].from} > ${args[1].to}`, args[4].state);
    seen.drawn++;
    real.doorSign(...args);
  };
  return { ...real, doorSign };
});
vi.mock("./neon", async (original) => {
  const real = await original<typeof Neon>();
  const createNeonRoom: typeof real.createNeonRoom = (...args) => {
    for (const sign of args[2]) seen.neon.set(sign.text, sign.lit!);
    const made = real.createNeonRoom(...args);
    return {
      ...made,
      setLit(id, lit) {
        const sign = args[2].find((s) => s.id === id);
        if (sign) seen.neon.set(sign.text, lit);
        made.setLit(id, lit);
      },
    };
  };
  return { ...real, createNeonRoom };
});

let engine: NullEngine, scene: Scene;
beforeEach(() => {
  seen.doors.clear();
  seen.neon.clear();
  const context: object = new Proxy(
    {},
    { get: () => () => context, set: () => true },
  );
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
afterEach(() => {
  engine.dispose();
  vi.unstubAllGlobals();
});
function make(options?: StationSignsOptions) {
  const signs = createStationSigns(scene, plan, options);
  for (const { id } of plan.rooms) signs.setRoomVisible(id, true);
  signs.update(1, true);
  return signs;
}
const lit = (
  rooms: readonly string[],
  level: StationRoomLight["level"],
  shown = level,
) => new Map(rooms.map((room) => [room, { shown, level }]));
const glow = (mesh: string) =>
  (scene.getMeshByName(mesh)!.material as StandardMaterial).emissiveColor.r;

it("says over a shop that it has no power, and puts its neon out", () => {
  const signs = make();
  expect(seen.doors.get("row > engines")).toBe("open");
  expect(seen.doors.get("engines > row")).toBe("open");
  expect(seen.neon.get("THRUST")).toBe(true);
  // With little power there is light, but no trade.
  for (const level of ["low", "emergency"] as const) {
    signs.setLight(lit(["row", "engines"], level));
    signs.update(2, true);
    expect(seen.doors.get("row > engines")).toBe("no-power");
    expect(seen.doors.get("engines > row")).toBe("way-out");
    expect(seen.neon.get("THRUST")).toBe(false);
    expect(seen.doors.get("promw > guns")).toBe("open");
    // Not a shop: people walk through as ever.
    expect(seen.doors.get("row > hall")).toBe("open");
    signs.setLight(new Map());
    signs.update(3, true);
    expect(seen.doors.get("row > engines")).toBe("open");
    expect(seen.neon.get("THRUST")).toBe(true);
  }
});
it("says no power only of the shop: a locked door stays locked", () => {
  const signs = make();
  signs.setWays({
    doorShut: (_, from) => from === "row",
    gateShut: () => false,
  });
  signs.setLight(lit(["engines"], "emergency"));
  signs.update(2, true);
  expect(seen.doors.get("row > engines")).toBe("locked");
  signs.setWays({ doorShut: () => false, gateShut: () => false });
  signs.update(3, true);
  expect(seen.doors.get("row > engines")).toBe("no-power");
});
it("says closed over a shop that is shut", () => {
  make({ shutShops: new Set(["engines"]) });
  expect(seen.doors.get("row > engines")).toBe("closed");
  expect(seen.doors.get("engines > row")).toBe("way-out");
  expect(seen.neon.get("THRUST")).toBe(false);
});
it("dims the signs of a dark room, but not the lines on its floor", () => {
  const signs = make();
  const [panel, floor] = ["station-signs-row", "station-paint-row"];
  const [full, paint] = [glow(panel), glow(floor)];
  signs.setLight(lit(["row"], "low"));
  const low = glow(panel);
  expect(low).toBeLessThan(full);
  signs.setLight(lit(["row"], "emergency"));
  expect(glow(panel)).toBeLessThan(low);
  expect(glow(panel)).toBeGreaterThan(0);
  expect(glow(floor)).toBe(paint);
  expect(glow("station-signs-street")).toBe(full);
  // A sign that is made again keeps the light of its room.
  signs.setWays({ doorShut: () => true, gateShut: () => false });
  signs.update(2, true);
  expect(glow(panel)).toBeLessThan(low);
  signs.setLight(new Map());
  expect(glow(panel)).toBe(full);
});
it("follows the flicker of the lamps without making a sign again", () => {
  const signs = make();
  signs.setLight(lit(["row", "engines"], "emergency"));
  signs.update(2, true);
  const { drawn } = seen;
  for (const shown of ["mains", "emergency", "mains"] as const)
    signs.setLight(lit(["row", "engines"], "emergency", shown));
  signs.update(3, true);
  expect(seen.drawn).toBe(drawn);
});
it("gets the light of every room from the lamps, once for each change", () => {
  const lights = createStationPowerLights(plan, { light: () => {} });
  const ships = [
    { sectionId: "ships", level: "off", motion: false, sinceMicros: 1n },
  ] as const;
  lights.update([], 0.016);
  const before = lights.rooms();
  expect(before.get("engines")).toEqual({ shown: "mains", level: "mains" });
  lights.update([], 0.016);
  expect(lights.rooms()).toBe(before);
  for (let t = 0; t < 2; t += 0.016) lights.update(ships, 0.016);
  const after = lights.rooms();
  expect(after.get("engines")).toEqual({
    shown: "emergency",
    level: "emergency",
  });
  expect(after.get("guns")).toEqual(before.get("guns"));
  lights.update(ships, 0.016);
  expect(lights.rooms()).toBe(after);
});
