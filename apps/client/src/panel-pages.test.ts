import type { WirableCamera } from "@sidereal/canvas-ui/screens";
import { expect, test } from "vitest";
import { stationPageScreens } from "@sidereal/sim/page-screens";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createPanelPages } from "./panel-pages";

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
