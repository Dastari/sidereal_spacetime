import { newMapZone } from "@sidereal/content/zones";
import { expect, test } from "vitest";
import { createHarmQuestion } from "./star-radiation";

const area = (look: string) => [
  {
    ...newMapZone("a"),
    ...{ name: "Somewhere", shape: "ellipsoid" as const, x: 1000, y: 0 },
    ...{ width: 800, length: 800, depth: 800, height: 0, ambience: { look } },
  },
];

test("the pilot is asked before the autopilot flies into a field that hurts", () => {
  const ask = createHarmQuestion(),
    ship = { x: 0, y: 0 },
    inside = { x: 1000, y: 0 },
    storm = area("plasma-storm");
  expect(ask(inside, ship, storm, 0)).toContain("Somewhere");
  // The same order again is the yes, but only soon, and only to the same place.
  expect(ask(inside, ship, storm, 3_000)).toBeUndefined();
  expect(ask(inside, ship, storm, 4_000)).toBeTruthy();
  expect(ask({ x: 1200, y: 0 }, ship, storm, 5_000)).toBeTruthy();
  expect(ask({ x: 1200, y: 0 }, ship, storm, 60_000)).toBeTruthy();
  // Nothing to ask: outside, already in it, or a field that does no harm.
  expect(ask({ x: 0, y: 900 }, ship, storm, 0)).toBeUndefined();
  expect(ask({ x: 1200, y: 0 }, inside, storm, 0)).toBeUndefined();
  expect(ask(inside, ship, area("grey-fog"), 0)).toBeUndefined();
});
