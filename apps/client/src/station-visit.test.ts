import { expect, it } from "vitest";
import { stationAction } from "./station-visit";

const station = { stationId: "s", planId: "keystone", planRevision: 1 };
it("offers the shuttle at the berth boards, and nowhere else (#772)", () => {
  const at = (x: number, y: number, deck = 2) =>
    stationAction({ station, deck, x, y })?.label;
  // The Wharf's two boards and the one in the Arrivals hall.
  expect(at(122, 133)).toBe("Shuttle to your ship");
  expect(at(127, 135)).toBe("Shuttle to your ship");
  expect(at(181, 132)).toBe("Shuttle to your ship");
  expect(at(121, 112)).toBe("Shuttle to your ship");
  expect(at(122, 133, 3)).toBeUndefined();
  expect(at(134, 137)).toBeUndefined();
  expect(at(100, 136)).toBeUndefined();
});
