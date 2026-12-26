import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { STATION_AT_REST } from "@sidereal/content/station-panels";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { afterEach, expect, it, vi } from "vitest";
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
    signs = createStationSigns(scene, KEYSTONE_PLAN);
  signs.setRoomVisible("promw", true);
  let at = 0;
  const neon = () => {
    for (const end = at + 2; at < end; at += 0.05) signs.update(at, false);
    return scene.meshes
      .filter(({ name }) => name.startsWith("station-neon-promw"))
      .reduce((n, mesh) => n + mesh.getTotalVertices(), 0);
  };
  const lit = neon();
  const guns = (why: "closed" | "locked") =>
    signs.setStation({
      ...STATION_AT_REST,
      level: "notice",
      closed: [{ place: "guns", why }],
    });
  guns("closed");
  expect(neon()).toBe(lit);
  guns("locked");
  const less = neon();
  expect(less).toBeGreaterThan(0);
  expect(less).toBeLessThan(lit);
  signs.setStation(STATION_AT_REST);
  expect(neon()).toBe(lit);
  signs.dispose();
});
