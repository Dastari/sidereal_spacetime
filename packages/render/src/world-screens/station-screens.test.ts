import { expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { STATION_AT_REST } from "@sidereal/content/station-panels";
import {
  signArrow,
  type StationFacing,
} from "@sidereal/content/station-wayfinding";
import { stationPageScreens } from "@sidereal/sim/page-screens";
import { stationStructure } from "@sidereal/sim/station-structure";
import { panelsNow } from "../station-signs/now";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  isBehindGlass,
  stationScreens,
} from "@sidereal/content/station-screens";
import { createStationView } from "../station/station-view";
import { attachStationScreens } from "./station-screens";

it("Keystone pages and public pictures point the way a sign facing their reader would", () => {
  const station = stationStructure("keystone", 3)!,
    pages = stationPageScreens(station),
    drill = panelsNow(
      station.plan,
      { ...STATION_AT_REST, level: "evacuation", drill: true },
      new Set(),
    ),
    alert = panelsNow(
      station.plan,
      { ...STATION_AT_REST, level: "alert", danger: ["atrium"] },
      new Set(),
    );
  expect(
    pages
      .filter((p) => p.page === "cameras")
      .map((p) => p.id)
      .sort(),
  ).toEqual([
    "screen-atrium-north",
    "screen-council-west",
    "screen-hq-north",
    "screen-hq-wall",
    "screen-ready-brief",
  ]);
  for (const page of pages) {
    const warning = drill.warning(page);
    expect(warning?.drill, page.id).toBe(true);
    if (page.page !== "cameras") continue;
    const at: [number, number] = [page.at[0], page.at[1]],
      way = drill.way(page.room, at)!;
    expect(way.aim, page.id).toBeDefined();
    // All five boards hang in the unturned wing.
    const facing = ((page.facingDeg / 90 + 2) % 4) as StationFacing;
    expect(warning?.arrow, page.id).toBe(signArrow(at, way.aim!, facing));
    expect(!!alert.warning(page), page.id).toBe(page.room === "atrium");
  }
});

it("a screen hangs there while its own wall stands, whatever the wall across does", () => {
  // Node has no canvas: the page is drawn into nothing.
  const g = new Proxy({}, { get: () => () => {}, set: () => true });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext = () => g;
    },
  );
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("station", scene),
    { id, revision } = KEYSTONE_PLAN,
    view = createStationView(scene, root, {
      ...{ id: "keystone-test", planId: id, planRevision: revision },
    }),
    camera = new ArcRotateCamera("player", 0, 1, 12, Vector3.Zero(), scene),
    screens = attachStationScreens(scene, root, view),
    wall = stationScreens(id).find((s) => s.id === "screen-hq-wall")!;
  camera.target.set(wall.at[0], wall.at[2], -wall.at[1]);
  camera.getViewMatrix(true);
  /** The player's camera stands on that side of the room. */
  const hangs = (toCamera: [number, number]) => {
    view.update({
      ...{ deck: 3, player: [88.5, 45.1], toCamera, people: [] },
      dt: Infinity,
    });
    screens.frame({ deck: 3, camera, feeds: [], nowMs: 0, dt: 0.1 });
    return scene
      .getTransformNodeByName(`world-screen:${wall.id}`)
      ?.isEnabled(false);
  };
  // It hangs on the west wall and looks east.
  expect(hangs([1, 0])).toBe(true);
  expect(hangs([-1, 0])).toBe(false);
  expect(hangs([0, -1])).toBe(true);
  screens.dispose();
  view.dispose();
  engine.dispose();
  vi.unstubAllGlobals();
});

it("lamps painted under a glass are covered, those round it are not", () => {
  const wall = stationScreens("keystone").find(
    (s) => s.id === "screen-hq-wall",
  )!;
  const [x, y, z] = wall.at;
  expect(isBehindGlass(wall, [x + 0.03, y + 1.2, z + 0.7])).toBe(true);
  // The strip under its frame, the board beside it, and a desk before it.
  expect(isBehindGlass(wall, [x + 0.03, y, z - 1])).toBe(false);
  expect(isBehindGlass(wall, [x, y + 3.4, z])).toBe(false);
  expect(isBehindGlass(wall, [x + 2.4, y, z])).toBe(false);
});
