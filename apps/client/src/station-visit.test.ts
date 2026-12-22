import { expect, it } from "vitest";
import { stationAction } from "./station-visit";

const station = {
  stationId: "s",
  planId: "keystone",
  planRevision: 1,
  name: "Keystone",
  x: 1000,
  y: 0,
  heading: Math.PI / 2,
};
it("offers the station from a ship nearby and the way back at a collar", () => {
  // Turned a quarter: 220 m along +Y and 144 m along -X from its origin.
  const from = (x: number, y: number) =>
    stationAction({ ship: { x, y }, stations: [station] })?.label;
  expect(from(1200, 100)).toBe("Go to Keystone");
  expect(from(1260, 100)).toBeUndefined();
  expect(from(700, 100)).toBe("Go to Keystone");
  const at = (x: number, y: number, deck = 2) =>
    stationAction({ here: { station, deck, x, y }, stations: [station] })?.kind;
  expect(at(100, 136)).toBe("leave");
  expect(at(100, 136, 3)).toBeUndefined();
  expect(at(130, 80)).toBeUndefined();
});
