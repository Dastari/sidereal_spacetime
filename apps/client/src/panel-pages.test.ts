import type { WirableCamera } from "@sidereal/canvas-ui/screens";
import { expect, test } from "vitest";
import { createPanelPages } from "./panel-pages";

test("a wall screen of a ship: its owner wires a camera to it, the crew only choose", () => {
  const all = [
      { id: "in:hold", name: "Hold" },
      { id: "cam:stern", name: "Stern, outside" },
    ],
    wired = new Set<string>();
  let owner = true,
    ship: object = {};
  const page = createPanelPages({
    station: () => undefined,
    here: () => ship,
    ...{ places: () => [], berths: () => undefined, guide() {}, change() {} },
    cameras: () => ({
      cameras: all.filter(({ id }) => wired.has(id)),
      state: "live",
    }),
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
  // In another ship its page begins again, and a ship has no map of a station.
  page("wall", "cameras")!.sheet().keys![0]!.run();
  ship = {};
  expect(sheet().title).toBe("Stern, outside");
  expect(page("other", "map")).toBeUndefined();
});
