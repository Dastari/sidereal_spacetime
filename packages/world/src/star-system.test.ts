import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { estimateFieldStats } from "@sidereal/sim/asteroid-fields";
import { SHIP_OPERATOR } from "./ship-operator";
import {
  followShip,
  harbourOf,
  openStarSystem,
  systemsWithShips,
} from "./star-system";
import { shipPlacesIn } from "./ship-motion";

function table(key: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  return {
    rows,
    iter: () => rows.values(),
    count: () => BigInt(rows.size),
    insert: (row: any) => void rows.set(row[key], row),
    [key]: {
      find: (id: string) => rows.get(id),
      update: (row: any) => void rows.set(row[key], row),
      delete: (id: string) => rows.delete(id),
    },
    ...Object.fromEntries(
      Object.entries(indexes).map(([name, field]) => [
        name,
        {
          filter: (value: any) =>
            [...rows.values()].filter((row) => row[field] === value),
        },
      ]),
    ),
  };
}
function world() {
  const bySystem = { by_system: "systemId" };
  const db: any = {
    worldSystem: table("id"),
    systemBody: table("id", bySystem),
    bodyWorldMotion: table("bodyId", bySystem),
    fieldAsteroid: table("id", bySystem),
    systemZone: table("id", bySystem),
    shipZoneState: table("shipId", bySystem),
    systemMapDefinition: table("id"),
    shipWorldMotion: table("shipId", bySystem),
    stationPlanHost: table("stationId", bySystem),
    worldAdmission: table("characterId", bySystem),
    evaBody: table("characterId"),
    transitGateStructure: table("gateId", bySystem),
    transitGateState: table("gateId", bySystem),
    shipOperatorOperation: table("operationId"),
  };
  db.worldSystem.insert({ id: HOME_SYSTEM });
  let n = 0;
  const ctx: any = {
    db,
    sender: Identity.fromString(SHIP_OPERATOR),
    timestamp: { microsSinceUnixEpoch: 1n },
  };
  return {
    db,
    ctx,
    open: (open: boolean) =>
      openStarSystem(ctx, {
        operationId: `open-system-${++n}`,
        key: "acubens",
        open,
      }),
    ship: (shipId: string, systemId: string) =>
      db.shipWorldMotion.insert({ shipId, systemId, x: 0, y: 0 }),
  };
}

test("an operator opens Acubens whole, and takes it away while nobody uses it", () => {
  const { db, ctx, open, ship } = world();
  ctx.sender = Identity.fromString("1".repeat(64));
  expect(() => open(true)).toThrow("operator");
  ctx.sender = Identity.fromString(SHIP_OPERATOR);
  open(true);
  expect(db.systemBody.rows.size).toBe(ACUBENS.bodies.length);
  expect(db.bodyWorldMotion.rows.size).toBe(ACUBENS.bodies.length);
  // Its rocks are worked out where a ship is, so none is stored. Ice is in most.
  expect(db.fieldAsteroid.rows.size).toBe(0);
  for (const field of ACUBENS.map.fields) {
    const { estimatedRocks, expectedUnitsPerCycle } = estimateFieldStats(
      field,
      ACUBENS.map.bodies,
    );
    expect(estimatedRocks).toBeGreaterThan(100);
    expect(expectedUnitsPerCycle["water-ice"]).toBeGreaterThan(10_000);
  }
  expect(() => open(true)).toThrow("open already");
  ship("s", ACUBENS.id);
  expect(() => open(false)).toThrow("still use");
  db.shipWorldMotion.rows.clear();
  open(false);
  for (const name of ["systemBody", "bodyWorldMotion", "fieldAsteroid"])
    expect(db[name].rows.size, name).toBe(0);
  expect([...db.worldSystem.rows.keys()]).toEqual([HOME_SYSTEM]);
});

test("a second system is stepped only while a ship is in it", () => {
  const { db, open, ship } = world();
  open(true);
  expect(systemsWithShips(db)).toEqual([HOME_SYSTEM]);
  ship("away", ACUBENS.id);
  expect(systemsWithShips(db)).toEqual([HOME_SYSTEM, ACUBENS.id]);
  // A ship that is away keeps its place at home, so it can come back.
  ship("here", HOME_SYSTEM);
  expect(shipPlacesIn(db, HOME_SYSTEM)).toBe(2);
  expect(shipPlacesIn(db, ACUBENS.id)).toBe(1);
});

test("a rescue leads to the own ship in whatever system it is, and home without one", () => {
  const { db, ctx, ship } = world();
  ship("mine", ACUBENS.id);
  db.worldAdmission.insert({
    characterId: "c",
    systemId: HOME_SYSTEM,
    revision: 1n,
  });
  followShip(ctx, "c", "gone");
  expect(db.worldAdmission.rows.get("c").systemId).toBe(HOME_SYSTEM);
  followShip(ctx, "c", "mine");
  expect(db.worldAdmission.rows.get("c")).toMatchObject({
    systemId: ACUBENS.id,
    revision: 2n,
  });
  expect(harbourOf(db, "mine")).toEqual({
    systemId: ACUBENS.id,
    x: ACUBENS.depot.x,
    y: ACUBENS.depot.y,
  });
  // The depot stands at the gate, also where somebody has put the gate since.
  const gate = {
    ...{ gateId: ACUBENS.depot.gateId, systemId: ACUBENS.id },
    ...{ x: ACUBENS.depot.x + 5_000, y: 7 },
  };
  db.transitGateStructure.insert(gate);
  expect(harbourOf(db, "mine")).toMatchObject({ x: gate.x, y: gate.y });
  expect(harbourOf(db, "gone")).toEqual({ systemId: HOME_SYSTEM, x: 0, y: 0 });
});

test("closing a system refuses while a live map edit or an in-flight ship uses it", () => {
  const { db, open } = world();
  open(true);
  // A ship mid-transit headed for Acubens still needs the system, even if the gate was disabled.
  db.transitGateState.insert({
    gateId: "gate-home",
    systemId: HOME_SYSTEM,
    originSystemId: HOME_SYSTEM,
    destinationSystemId: ACUBENS.id,
    phase: "transit",
  });
  expect(() => open(false)).toThrow("still use");
  db.transitGateState.rows.clear();
  // An edited live map (revision > 1) must not be wiped by closing the system.
  const map = db.systemMapDefinition.id.find(ACUBENS.id);
  db.systemMapDefinition.id.update({ ...map, revision: 2n });
  expect(() => open(false)).toThrow("edited live map");
  db.systemMapDefinition.id.update({ ...map, revision: 1n });
  open(false);
  expect([...db.worldSystem.rows.keys()]).toEqual([HOME_SYSTEM]);
});
