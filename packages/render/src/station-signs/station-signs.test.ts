import { stationSignKit } from "@sidereal/canvas-ui/screens";
import * as wayfinding from "@sidereal/content/station-wayfinding";
import { stationDoorSigns } from "@sidereal/content/station-wayfinding";
import { wingToStation } from "@sidereal/sim/station-structure";
import type { StationNow } from "@sidereal/content/station-panels";
import { panelsNow } from "./now";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { STATION_AT_REST } from "@sidereal/content/station-panels";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { afterEach, expect, it, vi } from "vitest";
import { stageSignTextures } from "./atlas";
import { createStationSigns } from "./index";

/** A canvas that draws nothing. */
const pen: unknown = new Proxy(
  {},
  {
    get: (_pen, name) =>
      name === "measureText"
        ? () => ({ width: 1 })
        : String(name).startsWith("create")
          ? () => ({ addColorStop() {} })
          : () => {},
    set: () => true,
  },
);
afterEach(() => vi.unstubAllGlobals());

function sceneOf() {
  const canvas = () => ({ width: 1, height: 1, getContext: () => pen });
  const engine = new NullEngine();
  vi.stubGlobal("document", { createElement: canvas });
  engine.createCanvas = canvas as unknown as typeof engine.createCanvas;
  return new Scene(engine);
}

it("prepares one sign texture per turn and releases an interrupted visit", async () => {
  const scene = sceneOf();
  vi.useFakeTimers();
  try {
    vi.stubGlobal("document", {
      ...document,
      fonts: { ready: Promise.resolve() },
    });
    const failed = vi.fn();
    const named = (name: string) =>
      scene.textures.filter((t) => t.name === name);
    const first = stageSignTextures(scene, failed);
    await Promise.resolve();
    expect(named("station-sign-atlas")).toHaveLength(0);
    vi.advanceTimersToNextTimer();
    expect(named("station-sign-atlas")).toHaveLength(1);
    expect(first.ready).toBeUndefined();
    first.dispose();
    vi.runOnlyPendingTimers();
    expect(named("station-sign-atlas")).toHaveLength(0);
    expect(named("station-floor-wear")).toHaveLength(0);

    const next = stageSignTextures(scene, failed);
    await Promise.resolve();
    vi.advanceTimersToNextTimer();
    vi.advanceTimersToNextTimer();
    expect(failed).not.toHaveBeenCalled();
    expect(next.ready).toBeDefined();
    const signs = createStationSigns(scene, KEYSTONE_PLAN, {
      textures: next.ready,
    });
    expect(named("station-sign-atlas")).toEqual([next.ready!.texture]);
    expect(named("station-floor-wear")).toEqual([next.ready!.wear]);
    signs.dispose();
    expect(named("station-sign-atlas")).toHaveLength(0);
    expect(named("station-floor-wear")).toHaveLength(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    scene.getEngine().dispose();
  }
});

it("routes the overhead and door panels only once across floor, walls and display", () => {
  const scene = sceneOf();
  const overhead = vi.spyOn(wayfinding, "stationSigns"),
    doors = vi.spyOn(wayfinding, "stationDoorSigns");
  try {
    const signs = createStationSigns(scene, { ...KEYSTONE_PLAN });
    signs.dispose();
    expect(overhead).toHaveBeenCalledTimes(1);
    expect(doors).toHaveBeenCalledTimes(1);
  } finally {
    overhead.mockRestore();
    doors.mockRestore();
    vi.unstubAllGlobals();
    scene.getEngine().dispose();
  }
});

it("prepares the lit route behind the hatch before a destination is set", async () => {
  const scene = sceneOf();
  const parent = new TransformNode("staged", scene);
  parent.setEnabled(false);
  const signs = createStationSigns(scene, KEYSTONE_PLAN, { parent });
  const strip = scene.getMeshByName("guide-preparation")!;
  const check = vi.spyOn(strip, "isReady").mockReturnValue(true);
  for (let i = 0; i < 4; i++) {
    scene.onAfterRenderObservable.notifyObservers(scene);
    await Promise.resolve();
  }
  expect(check).toHaveBeenCalledWith(true);
  expect(strip.material?.name).toBe("station-guide-line");
  parent.setEnabled(true);
  expect(strip.isEnabled()).toBe(false);
  signs.dispose();
  expect(strip.isDisposed()).toBe(true);
  vi.unstubAllGlobals();
  scene.getEngine().dispose();
});

it("turns every panel red and back again, also where nobody was when it began", () => {
  const signs = createStationSigns(sceneOf(), KEYSTONE_PLAN),
    from = { deck: 2, at: [134, 118] as [number, number] };
  let at = 0;
  const pass = () => {
    for (const end = at + 2; at < end; at += 0.05) signs.update(at, false);
    return signs.stats().triangles;
  };
  const look = (room: string) => {
    for (const one of ["arrivals", "wharf"])
      signs.setRoomVisible(one, one === room);
    return pass();
  };
  const wharf = look("wharf"),
    arrivals = look("arrivals");
  signs.setStation(
    { ...STATION_AT_REST, level: "evacuation", drill: true },
    from,
  );
  expect(pass()).not.toBe(arrivals);
  expect(look("wharf")).not.toBe(wharf);
  signs.setStation(STATION_AT_REST, from);
  expect(pass()).toBe(wharf);
  expect(look("arrivals")).toBe(arrivals);
  signs.dispose();
});

it("a closed shop keeps its neon; one that nobody may enter loses it until it is over", () => {
  const scene = sceneOf(),
    signs = createStationSigns(scene, KEYSTONE_PLAN, {
      signKit: stationSignKit,
    });
  signs.setRoomVisible("promw", true);
  let at = 0;
  const neon = () => {
    for (const end = at + 2; at < end; at += 0.05) signs.update(at, false);
    return scene.meshes
      .filter(({ name }) => name.startsWith("station-neon-promw"))
      .reduce((n, mesh) => n + mesh.getTotalVertices(), 0);
  };
  const glow = () =>
    scene.meshes
      .filter(
        (m) =>
          m.name.startsWith("station-neon-promw") && m.name.endsWith("-halo"),
      )
      .flatMap((m) => Array.from(m.getVerticesData("color")!))
      .reduce((sum, c) => sum + c, 0);
  const lit = neon(),
    bright = glow();
  const guns = (why: "closed" | "locked") =>
    signs.setStation({
      ...STATION_AT_REST,
      level: "notice",
      closed: [{ place: "guns", why }],
    });
  guns("closed");
  expect(neon()).toBe(lit);
  expect(glow()).toBeLessThan(bright);
  guns("locked");
  const less = neon();
  expect(less).toBeGreaterThan(0);
  expect(less).toBeLessThan(lit);
  signs.setStation(STATION_AT_REST);
  expect(neon()).toBe(lit);
  signs.dispose();
});

it("identifies only public places on guides and shows the safe lift stop", () => {
  const guides = wayfinding.stationSigns(KEYSTONE_PLAN);
  const panels = (now: Partial<StationNow>) =>
    panelsNow(KEYSTONE_PLAN, { ...STATION_AT_REST, ...now }, new Set());
  const alert = panels({ level: "alert", danger: ["secoff", "promw"] });
  const staff = panels({ level: "alert", danger: ["secoff"] });
  const notice = panels({
    level: "notice",
    closed: [{ place: "exchange", why: "locked" }],
  });
  const places = guides.map((g) => notice.guide(g).strip?.place);
  expect(places).toContain("Freight exchange");
  expect(places).toContain(undefined);
  for (const g of guides) {
    expect(alert.guide(g).strip).toEqual({
      level: "alert",
      place: "Market Row",
    });
    expect(staff.guide(g).strip).toEqual({ level: "alert", place: undefined });
  }
  expect(
    panels({ level: "evacuation", danger: ["atrium"] }).way("wlobby", [134, 93])
      ?.toDeck,
  ).toBe(3);
});

it("the shop neon leaves and returns with its own page during the wave", () => {
  const scene = sceneOf(),
    signs = createStationSigns(scene, KEYSTONE_PLAN, {
      signKit: stationSignKit,
    });
  signs.setRoomVisible("arrivals", true);
  signs.setRoomVisible("promw", true);
  signs.update(1, true);
  const panel = () => scene.getMeshByName("station-signs-promw")!;
  const neon = () =>
    scene.meshes.some(
      (m) => m.name.startsWith("station-neon-promw") && m.isEnabled(),
    );
  const before = panel();
  expect(neon()).toBe(true);
  signs.setStation(
    { ...STATION_AT_REST, level: "evacuation" },
    { deck: 2, at: [134, 118] },
  );
  signs.update(2, true);
  expect(neon()).toBe(panel() === before);
  signs.update(3, true);
  expect(neon()).toBe(false);
  const exit = panel();
  signs.setStation(STATION_AT_REST, { deck: 2, at: [134, 118] });
  signs.update(4, true);
  expect(neon()).toBe(panel() !== exit);
  signs.update(5, true);
  expect(neon()).toBe(true);
  signs.dispose();
});

it("only makes the panel colours a room has used and reuses them after flicker", () => {
  const scene = sceneOf(),
    signs = createStationSigns(scene, KEYSTONE_PLAN);
  const paint = (level: string) =>
    scene.getMaterialByName("station-sign-panel-" + level);
  signs.setRoomVisible("arrivals", true);
  signs.update(1, true);
  expect(paint("mains")).toBeTruthy();
  expect(paint("low")).toBeNull();
  expect(paint("emergency")).toBeNull();
  const dim = () =>
    signs.setLight(new Map([["arrivals", { shown: "low", level: "low" }]]));
  dim();
  const low = paint("low");
  expect(low).toBeTruthy();
  signs.setLight(new Map());
  dim();
  expect(paint("low")).toBe(low);
  signs.dispose();
  expect(paint("low")).toBeNull();
  vi.unstubAllGlobals();
  scene.getEngine().dispose();
});

it("knows where the sign of the next door is, on its whole wall and on its cut one", () => {
  const signs = createStationSigns(sceneOf(), KEYSTONE_PLAN),
    door = stationDoorSigns(KEYSTONE_PLAN).find(
      ({ door }) => door === "arrivals--wharf",
    )!,
    wing = KEYSTONE_PLAN.wings.find(({ id }) => id === door.wing)!,
    at = wingToStation(wing, door.at),
    floor = (door.deck - 2) * KEYSTONE_PLAN.deckPitchM;
  expect(signs.doorBoard("arrivals", at)).toBeUndefined();
  signs.setRoomVisible("arrivals", true);
  for (let t = 0; t < 2; t += 0.05) signs.update(t, false);
  const board = signs.doorBoard("arrivals", at)!,
    heights = board.map(({ y }) => y - floor);
  expect(Math.min(...heights)).toBeGreaterThan(2.4);
  expect(Math.max(...heights)).toBeLessThan(4.6);
  for (const { x, z } of board)
    expect(Math.hypot(x - at[0], -z - at[1])).toBeLessThan(5);
  expect(signs.doorBoard("arrivals", [at[0] + 90, at[1]])).toBeUndefined();
  signs.dispose();
});
