import type { DbConnection } from "@sidereal/net";
import { berthDoorstep } from "@sidereal/sim/station-doorstep";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
import { boardingAhead } from "./station-boarding";

const table = (key: string, rows: object[] = []) => ({
  iter: () => rows.values(),
  [key]: {
    find: (id: unknown) =>
      rows.find((row) => (row as Record<string, unknown>)[key] === id),
  },
});
const doorstep = berthDoorstep(stationStructure("keystone", 1)!, "N2")!;
const ship = {
  instanceId: "wren",
  documentJson: "{doc}",
  furnishingsJson: "{}",
  furnishingRevision: 1n,
  deckId: "main",
};
function world(o: {
  phase?: string;
  ashore?: readonly number[];
  connected?: boolean;
}) {
  const [localX, localY] = o.ashore ?? [0, 0];
  const claim = { shipId: "wren", stationId: "keystone", berthId: "N2" };
  return {
    ownCharacters: table("id", [
      {
        id: "me",
        connected: o.connected ?? true,
        shipId: o.ashore ? "keystone" : "wren",
        localX,
        localY,
      },
    ]),
    ownStationVisit: table(
      "characterId",
      o.ashore
        ? [{ characterId: "me", stationId: "keystone", returnShipId: "wren" }]
        : [],
    ),
    ownStationBerth: table(
      "shipId",
      o.phase ? [{ ...claim, phase: o.phase }] : [],
    ),
    visibleStations: table("stationId", [
      {
        stationId: "keystone",
        planId: "keystone",
        planRevision: 1,
        factionId: "federation",
        heading: 0.6,
        revision: 7n,
      },
    ]),
  } as unknown as DbConnection["db"];
}

it("asks for the station's files with the berth, and for its rooms with the clamps", () => {
  expect(boardingAhead(world({}))).toBeUndefined();
  expect(boardingAhead(world({ phase: "hold" }))).toBeUndefined();
  expect(boardingAhead(world({ phase: "departing" }))).toBeUndefined();
  const way = boardingAhead(world({ phase: "assigned" }))!;
  expect([way.files, way.ahead]).toEqual([true, undefined]);
  for (const phase of ["clamping", "docked", "releasing"]) {
    const { files, ahead } = boardingAhead(world({ phase }))!;
    expect(files).toBe(true);
    expect(ahead).toEqual({
      input: {
        station: {
          id: "keystone",
          planId: "keystone",
          planRevision: 1,
          factionId: "federation",
        },
      },
      at: { deck: 2, x: doorstep[0], y: doorstep[1], heading: 0.6 },
    });
  }
  expect(
    boardingAhead(world({ phase: "docked", connected: false })),
  ).toBeUndefined();
});

it("keeps the ship they left for somebody ashore, and loads it again near the hatch only", () => {
  const [x, y] = doorstep;
  const near = boardingAhead(
    world({ phase: "docked", ashore: [x, y - 10] }),
    ship,
  )!;
  expect(near.ahead).toEqual({
    begin: true,
    input: { construction: ship, authoredFlightEffects: true },
  });
  const far = boardingAhead(
    world({ phase: "docked", ashore: [x, y - 90] }),
    ship,
  )!;
  expect(far.ahead).toMatchObject({ begin: false, input: near.ahead!.input });
  expect(far.key).not.toBe(near.key);
});

it("does not take another ship for the one at the berth", () => {
  const ashore = world({ phase: "docked", ashore: doorstep });
  for (const left of [undefined, { ...ship, instanceId: "heron" }])
    expect(boardingAhead(ashore, left)).toEqual({ key: "files", files: true });
});
