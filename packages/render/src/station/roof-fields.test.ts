import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import { shipBerths } from "@sidereal/sim/station-docking";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { compileStation } from "@sidereal/sim/station-structure";
import { isOnRoof, stationRoofPylons, stationRoofs } from "./exterior";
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

it("stands every shield emitter on whole tiles of one roof, clear of its edge, of glass and of all that is written there", () => {
  const station = compileStation(KEYSTONE_PLAN),
    fields = stationRoofFields(KEYSTONE_PLAN),
    pylons = stationRoofPylons(KEYSTONE_PLAN);
  expect(pylons).toHaveLength(
    KEYSTONE_SERVICES.equipment.filter(({ component }) =>
      component.startsWith("shield-emitter."),
    ).length,
  );
  for (const { room, at, width, depth } of pylons) {
    const [x0, y0, x1, y1] = [
        at[0] - width / 2,
        at[1] - depth / 2,
        at[0] + width / 2,
        at[1] + depth / 2,
      ],
      under = stationRoofs(station).filter(
        ({ rect: [a, b, c, d] }) =>
          x0 >= a + 1 && y0 >= b + 1 && x1 <= c - 1 && y1 <= d - 1,
      );
    expect([x0, y0].every(Number.isInteger), `${room} ${at}`).toBe(true);
    expect(under, `${room} ${at}`).toHaveLength(1);
    expect(isOnRoof(station, { room }, under[0]!.room), room).toBe(true);
    expect(under[0]!.room.roof, room).not.toBe("glass");
    for (const field of fields.filter((f) =>
      isOnRoof(station, f, under[0]!.room),
    ))
      expect(
        Math.abs(field.at[0] - at[0]) > (field.width + width) / 2 ||
          Math.abs(field.at[1] - at[1]) > (field.depth + depth) / 2,
        `${room} ${at} beside what is written at ${field.at}`,
      ).toBe(true);
  }
});
