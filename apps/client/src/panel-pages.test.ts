import type { WirableCamera } from "@sidereal/canvas-ui/screens";
import { SHIP_PLANS } from "@sidereal/content/prefabs";
import { expect, test } from "vitest";
import {
  shipPageScreens,
  stationPageScreens,
} from "@sidereal/sim/page-screens";
import { stationStructure } from "@sidereal/sim/station-structure";
import {
  consoleSiblings,
  createPageScreens,
  nearestLookedGlass,
  nextConsoleGlass,
  pageScreenThing,
  pageScreenTip,
  readPageThing,
} from "./page-screens";
import { readObjectTip } from "./object-tip";
import { createPanelPages } from "./panel-pages";
import { shipPanelCameras, shipWirableCameras } from "./ship-screens";

test("a wall screen of a ship: its owner wires a camera to it, the crew only choose", () => {
  const all = [
      { id: "in:hold", name: "Hold" },
      { id: "cam:stern", name: "Stern, outside" },
    ],
    wired = new Set<string>();
  let owner = true,
    still = false,
    pictured = true,
    ship: object = {};
  const page = createPanelPages({
    station: () => undefined,
    here: () => ship,
    ...{ places: () => [], berths: () => undefined, guide() {}, change() {} },
    cameras: () => ({
      cameras: all.filter(({ id }) => wired.has(id)),
      state: "live",
    }),
    still: () => still,
    pictured: () => pictured,
    choose() {},
    wirable: (): WirableCamera[] =>
      owner ? all.map((c) => ({ ...c, wired: wired.has(c.id) })) : [],
    wire: (_screen, id, on) => void (on ? wired.add(id) : wired.delete(id)),
  });
  const sheet = () => page("wall", "cameras")!.sheet(),
    keys = () => sheet().keys?.map(({ id }) => id);
  owner = false;
  expect(keys()).toEqual([]);
  owner = true;
  expect(keys()).toEqual(["wire"]);
  sheet().keys![0]!.run();
  expect(sheet().tiles?.map(({ label }) => label)).toEqual([
    "Hold",
    "Stern, outside",
  ]);
  sheet().tiles![1]!.run!();
  page("wall", "cameras")!.back!();
  expect(sheet().title).toBe("Stern, outside");
  expect(sheet().headline).toBe("Live");
  still = true;
  expect(sheet().headline).toBe("Still picture");
  // The camera sends, and its picture is not on the glass yet.
  pictured = false;
  expect(sheet().headline).toBe("Connecting");
  pictured = true;
  // In another ship its page begins again, and a ship has no map of a station.
  page("wall", "cameras")!.sheet().keys![0]!.run();
  ship = {};
  expect(sheet().title).toBe("Stern, outside");
  expect(page("other", "map")).toBeUndefined();
});

test("the map on every panel leads to public places, from rooms for staff as well", () => {
  const station = stationStructure("keystone", 3)!,
    places = stationPageScreens(station).filter(
      ({ page, reachM }) => page === "map" && reachM > 0,
    ),
    page = createPanelPages({
      station: () => station,
      here: () => station,
      ...{ places: () => places, berths: () => undefined },
      ...{ guide() {}, change() {}, cameras: () => undefined, choose() {} },
      ...{ wirable: () => [], wire() {} },
    });
  for (const room of new Set(places.map((place) => place.room))) {
    const map = page(places.find((place) => place.room === room)!.id, "map")!;
    expect(map.sheet().headline, room).not.toBe("Station");
    expect(map.sheet().extra?.length, room).toBeGreaterThan(0);
    map.sheet().keys![0]!.run();
    const areas = map.sheet().tiles!;
    expect(areas.length, room).toBeGreaterThan(0);
    areas[0]!.run!();
    for (const { id } of map.sheet().tiles!)
      expect(station.rooms.get(id)?.access, `${room} ${id}`).toBe("public");
  }
});

test("bridge desk camera glasses open the cameras page with rights enforcement and no dead wire control", () => {
  const albatross = SHIP_PLANS.find((p) => p.name === "Albatross")!;
  const row = { shipId: "ship-1", out: "", insideScreens: [], panels: [] };
  const states = { inside: "live" as const, outside: "live" as const };
  // Guest (no server row): no access and no camera names disclosed.
  expect(
    shipPanelCameras(albatross, undefined, states, "post-s/watch"),
  ).toBeUndefined();
  expect(shipWirableCameras(albatross, undefined, "post-s/watch")).toEqual([]);
  // Owner / crew: desk camera glasses list available ship cameras, default to slot 0, and cannot be wired.
  const watch = shipPanelCameras(albatross, row, states, "post-s/watch");
  expect(watch).toBeDefined();
  expect(watch!.cameras.length).toBeGreaterThan(1);
  expect(watch!.chosen).toBeTruthy();
  expect(watch!.state).toBe("live");
  expect(shipWirableCameras(albatross, row, "post-s/watch")).toEqual([]);
  // Power glass is not a camera screen.
  expect(
    shipPanelCameras(albatross, row, states, "post-s/side"),
  ).toBeUndefined();
});

test("multi-glass console helpers group sibling glasses on ships and stations and find the nearest looked-at glass", () => {
  const albatross = SHIP_PLANS.find((p) => p.name === "Albatross")!;
  const shipPlaces = shipPageScreens(albatross);
  expect(consoleSiblings(shipPlaces, "post-s/watch").map((p) => p.id)).toEqual([
    "post-s/watch",
    "page:post-s/side",
  ]);
  expect(nextConsoleGlass(shipPlaces, "post-s/watch", 1)?.id).toBe(
    "page:post-s/side",
  );
  expect(nextConsoleGlass(shipPlaces, "page:post-s/side", 1)?.id).toBe(
    "post-s/watch",
  );
  expect(
    consoleSiblings(shipPlaces, "post-front/main").map((p) => p.id),
  ).toEqual(["post-front/port", "post-front/main", "post-front/starboard"]);

  // Standing before post-s looking toward starboard (+X -> facing = +PI/2): finds nearest looked-at glass.
  const watch = shipPlaces.find((p) => p.id === "post-s/watch")!;
  const looked = nearestLookedGlass(
    shipPlaces,
    { x: watch.at[0] - 0.9, y: watch.at[1] },
    Math.PI / 2,
    () => true,
  );
  expect(looked?.id).toBe("post-s/watch");
  // Facing aft-port (-3*PI/4) away from all bridge consoles: selects nothing.
  expect(
    nearestLookedGlass(
      shipPlaces,
      { x: watch.at[0] - 0.9, y: watch.at[1] },
      (-3 * Math.PI) / 4,
      () => true,
    ),
  ).toBeUndefined();

  // Keystone multi-glass consoles (power-console + console.desk.2) group cleanly; reach-0 decorative displays do not.
  const keystone = stationPageScreens(stationStructure("keystone", 3)!);
  expect(
    consoleSiblings(keystone, "console:power-console-hall").map((p) => p.id),
  ).toEqual(["console:power-console-hall", "console:power-console-hall:map"]);
  expect(
    consoleSiblings(keystone, "device:traffic:0:0").map((p) => p.id),
  ).toEqual(["device:traffic:0:0", "device:traffic:0:1"]);
  const decorative = keystone.find((p) => p.reachM === 0);
  expect(decorative).toBeDefined();
  expect(consoleSiblings(keystone, decorative!.id)).toEqual([]);
});

test("distant viewers see normal permitted screen output with blocked input and bottom HUD range feedback only (#3147)", () => {
  const nelcynda = stationStructure("nelcynda", 3)!;
  const pierMap = stationPageScreens(nelcynda).find(
    (p) => p.room === "pier" && p.page === "map" && p.reachM > 0,
  )!;
  expect(pierMap).toBeDefined();

  // Far away: external reach is separate from in-device blocks, HUD tip says "Too far away" and blocks execution.
  const farTip = pageScreenTip(pierMap, { distanceM: 4.5 });
  expect(readPageThing(farTip)).toEqual({
    id: pierMap.id,
    panel: `screen|${pierMap.id}|map|map`,
    usable: false,
    outOfReach: true,
    blocked: undefined,
  });
  const farHud = readObjectTip({
    near: [farTip],
    object: (id) => (id === farTip.id ? farTip : undefined),
    actor: { pose: "standing" },
    at: { x: pierMap.at[0], y: pierMap.at[1] - 4.5 },
    facing: 0,
    pointer: farTip.id,
    mode: "pointer",
  });
  expect(farHud?.rows).toMatchObject([
    { id: "use-screen", allowed: false, why: "Too far away" },
  ]);
  expect(farHud?.commands.size).toBe(0);

  // Close up: usable, HUD tip enables command and opens the screen.
  const nearTip = pageScreenTip(pierMap, { distanceM: 1.1 });
  expect(readPageThing(nearTip)).toEqual({
    id: pierMap.id,
    panel: `screen|${pierMap.id}|map|map`,
    usable: true,
    outOfReach: false,
    blocked: undefined,
  });
  const nearHud = readObjectTip({
    near: [nearTip],
    object: (id) => (id === nearTip.id ? nearTip : undefined),
    actor: { pose: "standing" },
    at: { x: pierMap.at[0], y: pierMap.at[1] - 1.1 },
    facing: 0,
    pointer: nearTip.id,
    mode: "pointer",
  });
  expect(nearHud?.rows).toMatchObject([{ id: "use-screen", allowed: true }]);
  expect(nearHud?.commands.get("use-screen")).toEqual({
    kind: "panel",
    panel: `screen|${pierMap.id}|map|map`,
  });

  // In-device/access blocks stay distinct from viewer distance.
  const restricted = pageScreenTip(pierMap, {
    distanceM: 0.9,
    blocked: true,
    refusal: "Go to the counter",
  });
  expect(readPageThing(restricted)).toMatchObject({
    usable: false,
    outOfReach: false,
    blocked: "Go to the counter",
  });

  // Physical glass ignores pointer/wheel input when inactive (stand === "window") and accepts input when used close up.
  const inputs: unknown[] = [];
  const host = {
    input: (event: unknown) => inputs.push(event),
    cursor: () => "pointer",
    key: () => false,
    pad() {},
    ui: {
      width: 320,
      height: 180,
      scale: 1,
      invalidate() {},
    },
  };
  const pages = createPageScreens({
    view: () => ({
      pageScreenPoint: () => ({ x: 40, y: 40 }),
      pageScreenDrawing: () => host,
      pageScreenWarning: () => undefined,
      pageScreenHigh: () => 240,
      shipObjectAt: () => pageScreenThing(pierMap.id),
    }),
    leave() {},
    reducedMotion: () => true,
    goods: () => [],
  });
  const panels = createPanelPages({
    station: () => nelcynda,
    here: () => nelcynda,
    places: () => [pierMap],
    berths: () => undefined,
    cameras: () => undefined,
    choose() {},
    wirable: () => [],
    wire() {},
    guide() {},
    change() {},
  });
  const mapSource = panels(pierMap.id, "map")!;
  // Ordinary room output shows the map with no distance text or locked button.
  expect(mapSource.room()).toMatchObject({ title: "Map", whole: true });
  expect(mapSource.room().closed).toBeUndefined();
  expect(JSON.stringify(mapSource.sheet())).not.toMatch(/Too far|Use it/i);

  pages.open(pierMap.id, mapSource);
  pages.stand("window");
  pages.near.pointer("down", { button: 0, clientX: 40, clientY: 40 });
  pages.near.wheel({ clientX: 40, clientY: 40 }, 1);
  expect(pages.near.cursor()).toBe("default");
  expect(inputs).toEqual([{ kind: "leave" }]);

  // Close-up ("used"): pointer and wheel reach the glass cleanly.
  inputs.length = 0;
  pages.stand("used");
  pages.near.pointer("down", { button: 0, clientX: 40, clientY: 40 });
  pages.near.wheel({ clientX: 40, clientY: 40 }, 1);
  expect(pages.near.cursor()).toBe("pointer");
  expect(inputs).toEqual([
    {
      kind: "down",
      x: 40,
      y: 40,
      button: 0,
      pointerType: undefined,
      pointerId: undefined,
    },
    { kind: "wheel", x: 40, y: 40, by: 1 },
  ]);

  // Restricted camera screen preserves access gate ("No access" / closed: true).
  const restrictedCam = panels("screen-restricted", "cameras")!;
  expect(restrictedCam.room()).toMatchObject({
    title: "Cameras",
    closed: true,
  });
  expect(restrictedCam.sheet()).toMatchObject({
    id: "closed",
    figure: { art: "lock", value: "No access" },
  });
});
