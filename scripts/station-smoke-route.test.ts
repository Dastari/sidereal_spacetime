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

it("goes through a door, never through the window beside it", () => {
  const route = [
    [123.2, 129.5],
    ...roundFurniture(station, 2, [123.2, 129.5], [123.2, 121.5]),
  ] as const;
  expect(route.at(-1)![1]).toBeCloseTo(121.5, 0);
  route.forEach((b, i) => {
    const a = route[i - 1];
    if (!a || a[1] > 128 === b[1] > 128) return;
    const x = a[0] + ((128 - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    expect(x).toBeGreaterThan(115.3);
    expect(x).toBeLessThan(120.7);
  });
});
