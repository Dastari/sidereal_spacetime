import { expect, it } from "vitest";
import {
  holdsPile,
  isPartOf,
  leftOut,
  placeOnScreen,
  underPanels,
} from "./target-view";

it("takes the parts of the target, not the sky around it or its neighbour", () => {
  const gate = { x: 100, y: 0, z: 0, radius: 50 };
  expect(isPartOf(gate, { x: 120, y: 5, z: 10 }, 20)).toBe(true);
  expect(isPartOf(gate, { x: 100, y: 0, z: 0 }, 5000)).toBe(false);
  expect(isPartOf(gate, { x: 220, y: 0, z: 0 }, 10)).toBe(false);
});

it("leaves out the sky and the signs that show a pilot the way, not the station", () => {
  expect(leftOut("nebula-bank")).toBe(true);
  expect(leftOut("station-berth-numbers")).toBe(true);
  expect(leftOut("station-dock-solids")).toBe(false);
});

it("shows a wreck although all wrecks of a livery are one mesh", () => {
  expect(holdsPile("salvage", "salvage-hull")).toBe(true);
  expect(holdsPile("ship", "salvage-hull")).toBe(false);
  expect(holdsPile("salvage", "prefab-ship-hull")).toBe(false);
});

it("puts the picture where the window has its hole, also when it is scrolled", () => {
  const screen = { w: 1000, h: 500 },
    at = { x: 100, y: 50, w: 200, h: 100 },
    whole = placeOnScreen(at, at, screen)!;
  // The layer maps the whole screen to [0, 1] from the bottom left; the picture must span its box.
  const u = (x: number) => (x / screen.w) * whole.u.scale + whole.u.offset,
    v = (y: number) => (1 - y / screen.h) * whole.v.scale + whole.v.offset;
  expect([u(100), u(300), v(150), v(50)].map((n) => +n.toFixed(9))).toEqual([
    0, 1, 0, 1,
  ]);
  const half = placeOnScreen(at, { x: 0, y: 100, w: 400, h: 300 }, screen)!;
  expect(half.scale.y).toBeCloseTo(whole.scale.y / 2);
  expect(half.v).toEqual(whole.v);
  expect(
    placeOnScreen(at, { x: 0, y: 200, w: 400, h: 100 }, screen),
  ).toBeUndefined();
});

it("lies over the aim lines and under the panels", () => {
  const own = { name: "target-view" },
    layers = [
      { name: "last-picture" },
      { name: "game-interface-marks" },
      { name: "game-interface" },
      own,
    ];
  underPanels(layers, own);
  expect(layers.map(({ name }) => name)).toEqual([
    "last-picture",
    "game-interface-marks",
    "target-view",
    "game-interface",
  ]);
  const alone = [{ name: "other" }, own];
  underPanels(alone, own);
  expect(alone[0]).toBe(own);
});
