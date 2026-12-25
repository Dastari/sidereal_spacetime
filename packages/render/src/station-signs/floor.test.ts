import { expect, it } from "vitest";
import { FACING_DIR, stationFloor } from "@sidereal/sim/station-floor-signs";
import { stationStructure } from "@sidereal/sim/station-structure";
import { seenUpright } from "./floor";

it("no words on the floor stand on their head with north up, and each arrow still points the same way", () => {
  const { plan, furnish } = stationStructure("keystone", 1)!;
  const { prints } = stationFloor(plan, furnish);
  const south = prints.filter((p) => p.facing === 2);
  expect(south.length).toBeGreaterThan(0);
  for (const print of prints) {
    const { facing, arrow } = seenUpright(print);
    expect(FACING_DIR[facing][1]).toBeGreaterThanOrEqual(0);
    if (print.arrow !== undefined)
      expect((arrow! + facing * 2) % 8).toBe(
        (print.arrow + print.facing * 2) % 8,
      );
  }
});
