import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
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
  const mounts =
    KEYSTONE_PLAN.outside!.filter(
      ({ kind, mount }) => kind === "turret" && !mount,
    ).length +
    KEYSTONE_SERVICES.equipment.filter(
      ({ mount, arm }) => mount === "roof" && !arm,
    ).length;
  // A code beside the station would stand over nothing.
  expect(fields).toHaveLength(codes + mounts);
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

it("gives no place on a roof to two things", () => {
  const fields = stationRoofFields(KEYSTONE_PLAN);
  fields.forEach((a, i) => {
    for (const b of fields.slice(i + 1))
      expect(
        a.room !== b.room ||
          Math.abs(a.at[0] - b.at[0]) >= (a.width + b.width) / 2 - 0.01 ||
          Math.abs(a.at[1] - b.at[1]) >= (a.depth + b.depth) / 2 - 0.01,
        `${a.room} ${a.at} and ${b.at}`,
      ).toBe(true);
  });
});
