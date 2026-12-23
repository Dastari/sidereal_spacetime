import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import { shipBerths } from "@sidereal/sim/station-docking";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import { stationRoofFields } from "./roof-fields";

it("knows the roof that carries each name and code", () => {
  const fields = stationRoofFields(KEYSTONE_PLAN),
    codes =
      shipBerths(KEYSTONE_PLAN).filter(({ kind }) => kind !== "bay").length +
      stationAirlocks(KEYSTONE_PLAN).length +
      stationRoofPrints(KEYSTONE_PLAN).length;
  // A code beside the station would stand over nothing.
  expect(fields).toHaveLength(codes);
  for (const { room, at } of fields) {
    const [x0, y0, x1, y1] = KEYSTONE_PLAN.rooms.find(
      ({ id }) => id === room,
    )!.rect;
    expect(at[0]).toBeGreaterThan(x0);
    expect(at[0]).toBeLessThan(x1);
    expect(at[1]).toBeGreaterThan(y0);
    expect(at[1]).toBeLessThan(y1);
  }
});
