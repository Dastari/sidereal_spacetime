import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", () => ({
  SenderError: class extends Error {},
  table: () => ({}),
  t: new Proxy(
    {},
    {
      get: () => () => ({
        primaryKey() {
          return this;
        },
        unique() {
          return this;
        },
      }),
    },
  ),
}));

import {
  applyShipVoxelDamage,
  ownShipVoxelDamage,
  repairShipVoxel,
} from "./ship-voxel-damage";
import { VOXEL_MAX_CELLS_PER_HIT } from "@sidereal/sim/ship-voxel-damage";

function mockTable(indexes: Record<string, string> = {}, primary = "id") {
  const rows: any[] = [];
  const result: any = {
    rows,
    count: () => BigInt(rows.length),
    iter: () => rows.values(),
    insert: (r: any) => {
      if (rows.some((x) => x[primary] === r[primary]))
        throw Error("duplicate primary key");
      rows.push({ ...r });
      return r;
    },
    delete: (r: any) => {
      const i = rows.findIndex((x) => x[primary] === r[primary]);
      if (i < 0) return false;
      rows.splice(i, 1);
      return true;
    },
  };
  result[primary] = {
    find: (id: string) => rows.find((r) => r[primary] === id),
    update: (r: any) => {
      const i = rows.findIndex((x) => x[primary] === r[primary]);
      if (i < 0) throw Error("missing");
      rows[i] = { ...r };
    },
    delete: (id: string) => {
      const i = rows.findIndex((x) => x[primary] === id);
      if (i >= 0) rows.splice(i, 1);
    },
  };
  for (const [name, column] of Object.entries(indexes)) {
    result[name] = {
      filter: (v: any) => rows.filter((r) => String(r[column]) === String(v)),
      find: (v: any) => rows.find((r) => String(r[column]) === String(v)),
    };
  }
  return result;
}

function fixture() {
  const alice = Identity.fromString("a".repeat(64));
  const bob = Identity.fromString("b".repeat(64));
  const charlie = Identity.fromString("c".repeat(64));

  const db: any = {
    ship: mockTable({ by_owner: "owner" }),
    constructionInstance: mockTable({ by_owner: "owner" }),
    constructionDeck: mockTable({ by_instance: "instanceId" }),
    character: mockTable({ by_owner: "owner", by_ship: "shipId" }),
    characterVitals: mockTable({}, "characterId"),
    constructionLocation: mockTable(
      { by_instance: "instanceId" },
      "characterId",
    ),
    constructionPassengerVisit: mockTable({ by_ship: "shipId" }, "characterId"),
    evaBody: mockTable({}, "characterId"),
    shipWorldMotion: mockTable({}, "shipId"),
    shipVoxelDamage: mockTable({ by_ship: "shipId" }),
    shipVoxelRepairReceipt: mockTable(
      { by_principal: "principal" },
      "operationId",
    ),
  };

  // Seed ship-A owned by Alice, ship-B owned by Bob.
  db.ship.insert({
    id: "ship-a",
    owner: alice,
    name: "Wren A",
    revision: 1n,
    x: 100,
    y: 200,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 10000,
    thrustN: 1000,
    turnAcceleration: 1,
    tick: 1n,
  });
  db.shipWorldMotion.insert({
    shipId: "ship-a",
    systemId: "canonical",
    x: 100,
    y: 200,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    serverTick: 1n,
  });
  db.ship.insert({
    id: "ship-b",
    owner: bob,
    name: "Wren B",
    revision: 1n,
    x: -100,
    y: -200,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 10000,
    thrustN: 1000,
    turnAcceleration: 1,
    tick: 1n,
  });
  db.constructionDeck.insert({
    id: "deck-a-0",
    instanceId: "ship-a",
    sourceDeckId: "deck-0",
    name: "Main deck",
    elevation: 0,
    ceiling: 3,
  });
  db.constructionDeck.insert({
    id: "deck-a-2",
    instanceId: "ship-a",
    sourceDeckId: "deck-2",
    name: "Deck 3",
    elevation: 5.5,
    ceiling: 2.75,
  });

  // Alice aboard ship-a at (1.0, 0.0).
  db.character.insert({
    id: "char-alice",
    owner: alice,
    name: "Alice",
    shipId: "ship-a",
    localX: 1.0,
    localY: 0.0,
    connected: true,
    sprinting: false,
  });
  db.constructionLocation.insert({
    characterId: "char-alice",
    visitId: "v-a",
    instanceId: "ship-a",
    deckId: "deck-a-0",
    returnShipId: "ship-a",
    returnX: 0,
    returnY: 0,
    revision: 1n,
  });

  // Bob aboard ship-b at (0, 0).
  db.character.insert({
    id: "char-bob",
    owner: bob,
    name: "Bob",
    shipId: "ship-b",
    localX: 0,
    localY: 0,
    connected: true,
    sprinting: false,
  });

  // Charlie visiting aboard ship-a as an occupant/passenger at (1.0, 0.0).
  db.character.insert({
    id: "char-charlie",
    owner: charlie,
    name: "Charlie",
    shipId: "ship-a",
    localX: 1.0,
    localY: 0.0,
    connected: true,
    sprinting: false,
  });
  db.constructionPassengerVisit.insert({
    characterId: "char-charlie",
    shipId: "ship-a",
  });

  const makeCtx = (sender: Identity) =>
    ({
      db,
      sender,
      timestamp: { microsSinceUnixEpoch: 500_000n },
    }) as any;

  return {
    db,
    alice,
    bob,
    charlie,
    ctxAlice: makeCtx(alice),
    ctxBob: makeCtx(bob),
    ctxCharlie: makeCtx(charlie),
  };
}

test("applyShipVoxelDamage persists capped 1/16 m breach cells and ownShipVoxelDamage filters strictly by ownership/occupancy", () => {
  const f = fixture();

  // Unknown ship is rejected.
  expect(() =>
    applyShipVoxelDamage(f.ctxAlice, "ship-unknown", {
      deckIndex: 0,
      x: 0,
      y: 0,
      z: 0.5,
      radiusM: 0.25,
      damage: 0.5,
    }),
  ).toThrow(/Unknown ship/);

  // Non-finite coords rejected.
  expect(() =>
    applyShipVoxelDamage(f.ctxAlice, "ship-a", {
      deckIndex: 0,
      x: Number.POSITIVE_INFINITY,
      y: 0,
      z: 0.5,
      radiusM: 0.25,
      damage: 0.5,
    }),
  ).toThrow(/finite/);

  // Apply radial blast on ship-a.
  const hitA = applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.0,
    y: 0.0,
    z: 0.5,
    radiusM: 0.15,
    damage: 0.7,
  });
  expect(hitA.affectedCount).toBeGreaterThan(0);
  expect(hitA.affectedCount).toBeLessThanOrEqual(VOXEL_MAX_CELLS_PER_HIT);

  // Apply large blast on ship-b; capped cleanly at VOXEL_MAX_CELLS_PER_HIT.
  const hitB = applyShipVoxelDamage(f.ctxBob, "ship-b", {
    deckIndex: 0,
    x: 0,
    y: 0,
    z: 0.5,
    radiusM: 2.0,
    damage: 1.0,
  });
  expect(hitB.affectedCount).toBe(VOXEL_MAX_CELLS_PER_HIT);
  expect(hitB.breachedCount).toBeGreaterThan(0);

  // Alice sees ONLY ship-a damage.
  const aliceRows = ownShipVoxelDamage(f.ctxAlice);
  expect(aliceRows.length).toBe(hitA.affectedCount);
  expect(aliceRows.every((r) => r.shipId === "ship-a")).toBe(true);

  // Charlie (occupying ship-a as passenger) sees ship-a damage, NOT ship-b.
  const charlieRows = ownShipVoxelDamage(f.ctxCharlie);
  expect(charlieRows.length).toBe(hitA.affectedCount);
  expect(charlieRows.every((r) => r.shipId === "ship-a")).toBe(true);

  // Bob sees ONLY ship-b damage, never leaking ship-a!
  const bobRows = ownShipVoxelDamage(f.ctxBob);
  expect(bobRows.length).toBe(hitB.affectedCount);
  expect(bobRows.every((r) => r.shipId === "ship-b")).toBe(true);

  // If Charlie exits to EVA, Charlie no longer occupies ship-a so sees [].
  f.db.evaBody.insert({
    characterId: "char-charlie",
    phase: "free",
    systemId: "canonical",
    x: 100,
    y: 200,
    localX: 0,
    localY: 0,
    anchorShipId: "",
  });
  expect(ownShipVoxelDamage(f.ctxCharlie)).toEqual([]);
});

test("repairShipVoxel enforces alive, access/occupancy, 4.0 m reach, CAS, idempotency and deletes row at integrity 1.0", () => {
  const f = fixture();
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.0,
    y: 0.0,
    z: 0.5,
    radiusM: 0.08,
    damage: 0.7,
    maxCells: 1,
  });
  const damaged = f.db.shipVoxelDamage.rows[0];
  expect(damaged).toBeTruthy();
  expect(damaged.integrity).toBeLessThan(1);
  expect(damaged.revision).toBe(1n);

  // Bob (neither owns nor occupies ship-a) cannot repair ship-a.
  expect(() =>
    repairShipVoxel(f.ctxBob, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.3,
      expectedRevision: 1n,
      operationId: "bob-repair-1",
    }),
  ).toThrow(/ownership or occupancy/i);

  // Dead actor cannot repair.
  f.db.characterVitals.insert({
    characterId: "char-alice",
    health: 0,
    maxHealth: 100,
    state: "dead",
    lastDamageMicros: 1n,
    downedUntilMicros: 9999999n,
    checkpointMicros: 1n,
    hitSequence: 1n,
    lastHitDamage: 100,
  });
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.3,
      expectedRevision: 1n,
      operationId: "dead-repair-1",
    }),
  ).toThrow(/dead/i);
  f.db.characterVitals.characterId.update({
    ...f.db.characterVitals.characterId.find("char-alice"),
    health: 100,
    state: "active",
  });

  // Actor further than 4.0 m away cannot repair.
  f.db.character.id.update({
    ...f.db.character.id.find("char-alice"),
    localX: 6.0,
    localY: 0.0,
  });
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.3,
      expectedRevision: 1n,
      operationId: "far-repair-1",
    }),
  ).toThrow(/4\.0 m/);

  // Move back within 4.0 m (at 1.0, 0.0).
  f.db.character.id.update({
    ...f.db.character.id.find("char-alice"),
    localX: 1.0,
    localY: 0.0,
  });

  // Stale CAS revision fails.
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.3,
      expectedRevision: 0n,
      operationId: "stale-rev-1",
    }),
  ).toThrow(/revision conflict/i);

  // Partial repair succeeds and increments revision (1 -> 2).
  const initialIntegrity = damaged.integrity;
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.25,
    expectedRevision: 1n,
    operationId: "repair-op-1",
  });
  const afterPartial = f.db.shipVoxelDamage.id.find(damaged.id);
  expect(afterPartial.revision).toBe(2n);
  expect(afterPartial.integrity).toBeCloseTo(initialIntegrity + 0.25, 6);

  // Replaying same operationId with same payload is an idempotent no-op.
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.25,
    expectedRevision: 1n,
    operationId: "repair-op-1",
  });
  expect(f.db.shipVoxelDamage.id.find(damaged.id).revision).toBe(2n);

  // Reusing same operationId with a different amount fails.
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.5,
      expectedRevision: 2n,
      operationId: "repair-op-1",
    }),
  ).toThrow(/different request/i);

  // Full repair restores integrity to 1.0 and deletes the row!
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.9,
    expectedRevision: 2n,
    operationId: "repair-op-2",
  });
  expect(f.db.shipVoxelDamage.id.find(damaged.id)).toBeUndefined();
  expect(ownShipVoxelDamage(f.ctxAlice)).toEqual([]);

  // Replaying the full repair operationId after deletion stays an idempotent no-op!
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.9,
    expectedRevision: 2n,
    operationId: "repair-op-2",
  });
  expect(f.db.shipVoxelDamage.rows).toHaveLength(0);
});

test("repairShipVoxel supports EVA exterior hull repairs within 4.0 m and rejects distant EVA repairs", () => {
  const f = fixture();
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 2.0,
    y: 1.0,
    z: 0.5,
    radiusM: 0.08,
    damage: 0.8,
    maxCells: 1,
  });
  const damaged = f.db.shipVoxelDamage.rows[0];
  // Put Alice in free EVA at world (103.0, 201.0) -> ship-local (3.0, 1.0), ~1.0 m from voxel.
  f.db.evaBody.insert({
    characterId: "char-alice",
    phase: "free",
    systemId: "canonical",
    x: 103.0,
    y: 201.0,
    localX: 0,
    localY: 0,
    anchorShipId: "",
  });

  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.3,
    expectedRevision: 1n,
    operationId: "eva-repair-close",
  });
  expect(f.db.shipVoxelDamage.id.find(damaged.id).revision).toBe(2n);

  // Move EVA 10 m away -> rejected.
  f.db.evaBody.characterId.update({
    ...f.db.evaBody.characterId.find("char-alice"),
    x: 112.0,
    y: 201.0,
  });
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.5,
      expectedRevision: 2n,
      operationId: "eva-repair-far",
    }),
  ).toThrow(/4\.0 m/);
});
