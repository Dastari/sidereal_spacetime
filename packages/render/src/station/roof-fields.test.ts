import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { KEYSTONE_SERVICES } from "@sidereal/content/station-services";
import { stationAirlocks } from "@sidereal/sim/station-airlock";
import { shipBerths } from "@sidereal/sim/station-docking";
import { stationRoofPrints } from "@sidereal/sim/station-wall-signs";
import { compileStation } from "@sidereal/sim/station-structure";
import { cellsUnder, roofCells } from "../station-kit/roof-tiles";
import {
  isOnRoof,
  stationRoofPylons,
  stationRoofs,
  batteriesOver,
} from "./exterior";
import {
  stationRoofFields,
  stationRoofMounts,
  stationRoofBatteries,
} from "./roof-fields";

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

it("stands every shield emitter on whole tiles of a roof, in one cell of its plates, clear of glass and of what is written there", () => {
  const station = compileStation(KEYSTONE_PLAN),
    fields = stationRoofFields(KEYSTONE_PLAN),
    pylons = stationRoofPylons(KEYSTONE_PLAN);
  expect(pylons).toHaveLength(
    KEYSTONE_SERVICES.equipment.filter(({ component }) =>
      component.startsWith("shield-emitter."),
    ).length,
  );
  for (const pylon of pylons) {
    const { at, width, depth } = pylon,
      name = `${pylon.room} ${at}`,
      under = stationRoofs(station).filter(
        ({ room, rect: [x0, y0, x1, y1] }) =>
          isOnRoof(station, pylon, room) &&
          at[0] - width / 2 >= x0 + 1 &&
          at[1] - depth / 2 >= y0 + 1 &&
          at[0] + width / 2 <= x1 - 1 &&
          at[1] + depth / 2 <= y1 - 1,
      );
    expect(under, name).toHaveLength(1);
    const { room, rect } = under[0]!,
      cells = roofCells(
        rect[2] - rect[0],
        rect[3] - rect[1],
        room.kind === "bay",
      ),
      cellsOf = (field: typeof pylon) =>
        cellsUnder(cells, [
          field.at[0] - field.width / 2 - rect[0],
          field.at[1] - field.depth / 2 - rect[1],
          field.at[0] + field.width / 2 - rect[0],
          field.at[1] + field.depth / 2 - rect[1],
        ]),
      [i, j, n, m] = cellsOf(pylon);
    expect(Number.isInteger(at[0] - width / 2), name).toBe(true);
    expect(Number.isInteger(at[1] - depth / 2), name).toBe(true);
    expect(room.roof, name).not.toBe("glass");
    expect([n, m], name).toEqual([1, 1]);
    for (const field of fields.filter((f) => isOnRoof(station, f, room))) {
      const [a, b, c, d] = cellsOf(field);
      expect(
        i >= a && i < a + c && j >= b && j < b + d,
        `${name} under what is written at ${field.at}`,
      ).toBe(false);
    }
  }
});

it("gives no place on a roof to two things", () => {
  const fields = [
    ...stationRoofMounts(KEYSTONE_PLAN),
    ...stationRoofFields(KEYSTONE_PLAN),
  ];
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

it("stands every battery on level, solid roof, also where it reaches over several rooms", () => {
  const station = compileStation(KEYSTONE_PLAN),
    roofs = stationRoofs(station),
    batteries = stationRoofBatteries(KEYSTONE_PLAN);
  expect(batteries.length).toBeGreaterThan(0);
  for (const battery of batteries) {
    const { room, at, width, depth } = battery,
      over = roofs.filter(
        (roof) => batteriesOver(station, [battery], roof).length,
      ),
      name = `${room} ${at}`;
    expect(
      over.reduce(
        (sum, { rect: [x0, y0, x1, y1] }) =>
          sum +
          (Math.min(x1, at[0] + width / 2) - Math.max(x0, at[0] - width / 2)) *
            (Math.min(y1, at[1] + depth / 2) - Math.max(y0, at[1] - depth / 2)),
        0,
      ),
      name,
    ).toBeCloseTo(width * depth, 6);
    expect(new Set(over.map((roof) => roof.room.deck)).size, name).toBe(1);
    for (const roof of over) expect(roof.room.roof, name).not.toBe("glass");
  }
});
