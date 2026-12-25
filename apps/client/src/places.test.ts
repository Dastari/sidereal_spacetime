import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { gateParts } from "@sidereal/sim/jump-gate";
import {
  STATION_DOCKING,
  stationOutlineDistance,
  worldToStation,
} from "@sidereal/sim/station-docking";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
import { courseTo, placesOf } from "./places";

const gate = {
  gateId: "g",
  systemId: "home",
  name: "Gate",
  look: "halves",
  x: 9000,
  y: 0,
  heading: 1,
};
const keystone = {
  stationId: "k",
  systemId: "home",
  planId: "keystone",
  planRevision: 1,
  name: "Keystone",
  x: 24_800_000,
  y: 300,
  heading: 0.4,
};
const rows = {
  stations: [
    keystone,
    ...gateParts("g", GATE_LOOKS.halves!, gate).map((part) => ({
      ...keystone,
      ...part,
      name: "Gate",
    })),
  ],
  gates: [gate, { ...gate, gateId: "far", systemId: "other" }],
};

it("names each station and each jump gate of this system once, at any distance", () => {
  expect(placesOf(rows, "home").map(({ id, kind }) => [id, kind])).toEqual([
    ["k", "station"],
    ["g", "gate"],
  ]);
});

it("stops where a pilot may ask for a berth, outside the station and its quiet zone", () => {
  const { plan } = stationStructure("keystone", 1)!;
  for (const ship of [
    { x: 0, y: 0 },
    { x: 24_800_100, y: 9000 },
  ]) {
    const { x, y } = courseTo(rows, "k", ship)!,
      away = stationOutlineDistance(plan, worldToStation(keystone, [x, y]));
    expect(away).toBeGreaterThan(STATION_DOCKING.noWeaponsM);
    expect(away).toBeLessThan(STATION_DOCKING.requestRangeM);
    expect(courseTo(rows, "k", { x, y })).toBeUndefined();
  }
});
