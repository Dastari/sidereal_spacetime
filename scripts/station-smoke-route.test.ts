import { expect, it } from "vitest";
import { stationStructure } from "../packages/sim/src/station-structure";
import { roundFurniture } from "./station-smoke-route";

const station = stationStructure("keystone", 1)!;
it("walks round the seats of the Arrivals hall and straight where nothing stands", () => {
  // Two rows of seats stand at 117.7, 122.7.
  const route = roundFurniture(station, 2, [118, 126], [118, 119]);
  expect(route.length).toBeGreaterThan(1);
  expect(route.at(-1)![0]).toBeCloseTo(118, 0);
  expect(route.at(-1)![1]).toBeCloseTo(119, 0);
  expect(roundFurniture(station, 2, [128.5, 122], [128.5, 112])).toEqual([
    [128.5, 112],
  ]);
});
