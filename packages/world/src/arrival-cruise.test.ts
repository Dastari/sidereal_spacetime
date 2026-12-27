import { expect, test } from "vitest";
import { LET_GO, runDownM } from "@sidereal/sim/supercruise";
import { cruiseDestination } from "./arrival-cruise";
test("manual travel stages only the predicted exit after letting go", () => {
  const row = { systemId: "a", speed: 160000, reason: "", ending: "" };
  const ship = { systemId: "a", x: 0, y: 5, heading: Math.PI / 2 };
  const route = () =>
    cruiseDestination({ row, ship, ceiling: 200 } as Parameters<
      typeof cruiseDestination
    >[0]);
  expect(route()).toBeUndefined();
  row.ending = LET_GO;
  expect(route()?.x).toBeCloseTo(-runDownM(row.speed, 200));
  expect(route()?.y).toBeCloseTo(5);
  row.ending = "Hit";
  expect(route()).toBeUndefined();
});
