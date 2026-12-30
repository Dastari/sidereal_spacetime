import type { DbConnection } from "@sidereal/net";
import { berthDoorstep } from "@sidereal/sim/station-doorstep";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
import {
  asPrepared,
  boardingAhead,
  ownShipAhead,
  ownShipDoor,
} from "./station-boarding";

const table = (key: string, rows: object[] = []) => ({
  iter: () => rows.values(),
  [key]: {
    find: (id: unknown) =>
      rows.find((row) => (row as Record<string, unknown>)[key] === id),
  },
});
const doorstep = berthDoorstep(stationStructure("keystone", 3)!, "N2")!;
const ship = {
  instanceId: "wren",
  documentJson: "{doc}",
  furnishingsJson: "{}",
  furnishingRevision: 1n,
  deckId: "main",
};
function world(o: {
  phase?: string;
  paint?: string;
  ashore?: readonly number[];
  connected?: boolean;
  /** Floating here, in the station frame. */
  floats?: readonly [number, number];
}) {
  const [localX, localY] = o.ashore ?? [0, 0];
  const claim = {
    shipId: "wren",
    stationId: "keystone",
    berthId: "N2",
    entryId: "outer",
  };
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
    ownShips: table("id", [{ id: "wren" }]),
    ownEvaBody: table(
      "characterId",
      o.floats
        ? [
            {
              characterId: "me",
              systemId: "sol",
              x: o.floats[0] * Math.cos(0.6) - o.floats[1] * Math.sin(0.6),
              y: o.floats[0] * Math.sin(0.6) + o.floats[1] * Math.cos(0.6),
            },
          ]
        : [],
    ),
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
        planRevision: 3,
        factionId: "federation",
        paint: o.paint,
        systemId: "sol",
        x: 0,
        y: 0,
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
  expect(way.files).toMatchObject({ planId: "keystone" });
  expect(way.ahead).toBeUndefined();
  for (const phase of ["clamping", "docked", "releasing"]) {
    const { files, ahead } = boardingAhead(world({ phase }))!;
    expect(files).toMatchObject({ planId: "keystone" });
    expect(ahead).toEqual({
      input: {
        station: {
          id: "keystone",
          planId: "keystone",
          planRevision: 3,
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

it("refreshes the room ahead when its finish changes without changing faction or plan", () => {
  const ahead = (paint: string) =>
    boardingAhead(world({ phase: "docked", paint }))!;
  const before = ahead("industrial");
  const after = ahead("riftjack");
  expect(after.key).not.toEqual(before.key);
  expect(after.ahead?.input.station?.factionId).toBe("riftjack");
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

it("makes their ship ready for somebody who loads the page ashore", () => {
  const ashore = world({ phase: "docked", ashore: doorstep });
  Object.assign(ashore, {
    ownConstructionInstances: table("id", [
      { ...ship, id: "wren", spawnDeckId: "main", revision: 2n },
    ]),
  });
  const ready = boardingAhead(ashore)!;
  expect(ready.ahead).toMatchObject({
    begin: true,
    entryDoor: "outer",
    input: { construction: ship },
  });
  // Refitting can change a room without changing the document length.
  Object.assign(ashore, {
    ownConstructionInstances: table("id", [
      { ...ship, id: "wren", spawnDeckId: "main", revision: 3n },
    ]),
  });
  expect(boardingAhead(ashore)!.key).not.toBe(ready.key);
  Object.assign(ashore, { ownShips: table("id") });
  expect(boardingAhead(ashore)!.ahead?.entryDoor).toBeUndefined();
  Object.assign(ashore, {
    ownShips: table("id", [{ id: "wren" }]),
    ownConstructionInstances: table("id"),
  });
  const cached = boardingAhead(ashore, ship)!;
  expect(cached.ahead?.entryDoor).toBeUndefined();
  expect(cached.key).not.toBe(ready.key);
});

it("does not take another ship for the one at the berth", () => {
  const ashore = world({ phase: "docked", ashore: doorstep });
  for (const left of [undefined, { ...ship, instanceId: "heron" }])
    expect(boardingAhead(ashore, left)).toMatchObject({
      key: "files",
      files: { planId: "keystone" },
    });
  // Its hatch is where the marker leads, for as long as the clamps hold it.
  const [x, y] = doorstep;
  expect(ownShipDoor(ashore)).toEqual({ deck: 2, x, y });
  for (const phase of ["departing", undefined])
    expect(ownShipDoor(world({ phase, ashore: doorstep }))).toBeUndefined();
});

it("makes the room behind the nearest hatch ready for somebody who floats there (#772)", () => {
  const south = berthDoorstep(stationStructure("keystone", 3)!, "EVA-S")!;
  const near = boardingAhead(world({ floats: [59, 5] }))!;
  expect(near.files).toMatchObject({ planId: "keystone", planRevision: 3 });
  expect(near.ahead).toMatchObject({
    input: { station: { id: "keystone" } },
    at: { deck: 2, x: south[0], y: south[1], heading: 0.6 },
  });
  // The same while they drift about.
  expect(boardingAhead(world({ floats: [62, 0] }))!.key).toBe(near.key);
  expect(boardingAhead(world({ floats: [59, -60] }))).toBeUndefined();
});

/** A ship at (0, 0) and a station of a player `away` metres from it. */
const atLock = (o: {
  away: number;
  joined?: boolean;
  /** The server has given the inside of the station: the player may enter. */
  mayEnter?: boolean;
  aboard?: string;
}) => {
  const row = (id: string) => ({
    ...{ id, revision: 1n, documentJson: `{${id}}`, spawnDeckId: id + "/main" },
    ...{ furnishingsJson: "{}", furnishingRevision: 0n },
  });
  const db = world({}) as unknown as Record<string, unknown>;
  return {
    ...db,
    ownCharacters: table("id", [
      { id: "me", connected: true, shipId: o.aboard ?? "wren" },
    ]),
    ownShips: table("id", [{ id: "wren" }]),
    // The server tells of the ship one is aboard, and of a station that one may enter.
    ownConstructionInstances: table("id", [
      ...(o.aboard === "quiet" ? [] : [row("wren")]),
      ...(o.mayEnter === false ? [] : [row("quiet")]),
    ]),
    visibleShipMotion: table("shipId", [
      { shipId: "wren", systemId: "sol", x: 0, y: 0 },
    ]),
    visibleOwnStations: table("shipId", [
      { shipId: "quiet", systemId: "sol", x: o.away, y: 0 },
    ]),
    ownShipDockingLinks: table(
      "id",
      o.joined
        ? [{ id: "l", shipAId: "quiet", shipBId: "wren", state: "docked" }]
        : [],
    ),
    visibleShipDockingLinks: table("id"),
  } as unknown as DbConnection["db"];
};

it("makes the rooms behind a collar ready before the hatches open, both ways", () => {
  const ahead = (o: Parameters<typeof atLock>[0]) => {
    const way = boardingAhead(
      atLock(o),
      undefined,
      new Map([["wren", ship]]),
    )?.ahead;
    return way && [way.input.construction!.instanceId, way.begin];
  };
  expect(ahead({ away: 2_000 })).toBeUndefined();
  // Far off it is not loaded, and close by it is there before the collars close.
  expect(ahead({ away: 300 })).toEqual(["quiet", false]);
  expect(ahead({ away: 60 })).toEqual(["quiet", true]);
  expect(ahead({ away: 20, joined: true })).toEqual(["quiet", true]);
  expect(ahead({ away: 20, joined: true, aboard: "quiet" })).toEqual([
    "wren",
    true,
  ]);
  expect(ahead({ away: 20, joined: true, mayEnter: false })).toBeUndefined();
});

it("shows the vessel as it was made ready, though a guest now sees more of it", () => {
  const { input } = boardingAhead(atLock({ away: 20, joined: true }))!.ahead!,
    now = {
      ...input.construction!,
      ...{ documentJson: "{quiet, lock}", visitId: "v" },
    };
  expect(asPrepared(now, input.construction)).toEqual({
    ...input.construction,
    visitId: "v",
  });
  expect(asPrepared(now, ship)).toBe(now);
  expect(asPrepared(now, undefined)).toBe(now);
});

it("keeps the own ship in EVA while near or docked, drops it only when far away, and prepares again from 60 m or when a door opens", () => {
  const evaWorld = (o: {
    evaAt: [number, number];
    owned?: boolean;
    doorOpen?: boolean;
    dockedAtStation?: boolean;
  }) =>
    ({
      ownCharacters: table("id", [
        { id: "me", connected: true, shipId: "wren", localX: 0, localY: 0 },
      ]),
      ownEvaBody: table("characterId", [
        {
          characterId: "me",
          systemId: "sol",
          x: o.evaAt[0],
          y: o.evaAt[1],
          exitShipId: "wren",
        },
      ]),
      ownShips: table(
        "id",
        o.owned === false ? [] : [{ id: "wren", systemId: "sol", x: 0, y: 0 }],
      ),
      visibleShipMotion: table("shipId", [
        { shipId: "wren", systemId: "sol", x: 0, y: 0 },
      ]),
      ownStationVisit: table("characterId"),
      ownConstructionLocation: table("characterId"),
      ownStationBerth: table(
        "shipId",
        o.dockedAtStation
          ? [
              {
                shipId: "wren",
                stationId: "keystone",
                berthId: "N2",
                phase: "docked",
              },
            ]
          : [],
      ),
      visibleStations: table("stationId", [
        {
          stationId: "keystone",
          planId: "keystone",
          planRevision: 3,
          factionId: "federation",
          systemId: "sol",
          x: 0,
          y: 0,
          heading: 0,
          revision: 1n,
        },
      ]),
      visibleShipLogic: table(
        "key",
        o.doorOpen
          ? [{ key: "wren:door", shipId: "wren", kind: "door", open: true }]
          : [],
      ),
    }) as unknown as DbConnection["db"];

  // Near the ship (<= 60 m): kept AND begins preparing if not already parked.
  const near = ownShipAhead(evaWorld({ evaAt: [45, 0] }), ship);
  expect(near?.own).toMatchObject({ ownerShipId: "wren", begin: true });

  // Mid distance (60-400 m, door closed): stays kept without starting a fresh load.
  const mid = ownShipAhead(evaWorld({ evaAt: [180, 0] }), ship);
  expect(mid?.own).toMatchObject({ ownerShipId: "wren", begin: false });

  // Exterior door opens at mid distance: starts preparing immediately.
  const doorOpen = ownShipAhead(
    evaWorld({ evaAt: [180, 0], doorOpen: true }),
    ship,
  );
  expect(doorOpen?.own).toMatchObject({ ownerShipId: "wren", begin: true });

  // Really far away (>= 400 m) and not docked near player: released for memory limits.
  expect(ownShipAhead(evaWorld({ evaAt: [450, 0] }), ship)).toBeUndefined();

  // Never caches a non-owned visitor ship.
  expect(
    ownShipAhead(evaWorld({ evaAt: [10, 0], owned: false }), ship),
  ).toBeUndefined();

  // Ashore on a station: always kept and prepares quietly even far from the hatch.
  const ashore = world({
    phase: "docked",
    ashore: [0, 0],
  }) as unknown as Record<string, unknown>;
  ashore.ownShips = table("id", [{ id: "wren", systemId: "sol", x: 0, y: 0 }]);
  expect(
    ownShipAhead(ashore as unknown as DbConnection["db"], ship)?.own,
  ).toMatchObject({
    ownerShipId: "wren",
    begin: true,
  });
});
