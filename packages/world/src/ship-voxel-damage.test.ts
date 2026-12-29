import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);

// What a guest sees, who is not crew: "ship-crew-access.test.ts".
vi.mock("./ship-crew-access", async (original) => {
  const real = await original<typeof import("./ship-crew-access")>();
  const crew = (id: string) => id === "char-charlie";
  const mayAboard: typeof real.mayAboard = (ctx, id, ship, right, now) =>
    right === "repair" ? crew(id) : real.mayAboard(ctx, id, ship, right, now);
  return {
    ...real,
    mayAboard,
    isShipCrew: (_ctx: unknown, actor: { id: string }) => crew(actor.id),
  };
});

import {
  applyShipVoxelDamage,
  ownShipVoxelDamage,
  repairShipVoxel,
} from "./ship-voxel-damage";
import { gridCorner, WREN_PLAN_JSON } from "./grid-storage-test-fixture";
import { lifecycleEvents, lifecycleTestTables } from "./lifecycle-test-tables";
import { hullPiece, pieceShed } from "./scrap";
import WREN_R2 from "./fixtures/fed-s-wren-r2.prefab.json";
import {
  VOXEL_MAX_CELLS_PER_HIT,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";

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
    inventoryContainer: mockTable({ by_character: "characterId" }),
    inventoryItem: mockTable({ by_container: "containerId" }),
    inventoryState: mockTable({}, "characterId"),
    shipRepairBay: mockTable({ by_ship: "shipId" }, "deviceId"),
    shipCargoContainer: mockTable({ by_ship: "shipId" }),
    shipInventoryGrant: mockTable({ by_grantee: "granteeOwner" }),
    shipPieceShed: mockTable({ by_ship: "shipId" }, "key"),
    prefabShipPin: mockTable({}, "pin"),
    ...lifecycleTestTables(),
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

  // Give Alice a carried pack with patch kits by default for reach/CAS/EVA tests.
  db.inventoryContainer.insert({
    id: "pack-alice",
    characterId: "char-alice",
    parentItemId: "",
    kind: "grid",
    name: "Pack",
    width: 6,
    height: 6,
    maxMassKg: 50,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "",
    localX: 0,
    localY: 0,
    carried: true,
  });
  db.inventoryItem.insert({
    id: "kits-alice",
    characterId: "char-alice",
    definitionId: "patch-kit",
    containerId: "pack-alice",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 5,
  });
  db.inventoryState.insert({
    characterId: "char-alice",
    revision: 1n,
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

  // Charlie (crew of ship-a) sees ship-a damage, NOT ship-b.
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

test("repairShipVoxel takes patch kits once on success, nothing on refusal, and follows bag -> repair bay -> crate priority", () => {
  const f = fixture();
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.0,
    y: 0.0,
    z: 0.5,
    radiusM: 0.08,
    damage: 0.8,
    maxCells: 1,
  });
  const damaged = f.db.shipVoxelDamage.rows[0];

  // Clear Alice's bag -> refusal takes nothing and leaves voxel untouched.
  f.db.inventoryItem.id.delete("kits-alice");
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.25,
      expectedRevision: 1n,
      operationId: "no-kits-1",
    }),
  ).toThrow(/Need 1 patch kit to repair \(have 0\)/);
  expect(f.db.shipVoxelDamage.id.find(damaged.id)?.revision).toBe(1n);
  expect(f.db.shipVoxelRepairReceipt.rows).toHaveLength(0);

  // Seed 1 kit in Alice's bag, 1 in ship's repair bay, 2 in ship cargo crate.
  f.db.inventoryItem.insert({
    id: "bag-kit",
    characterId: "char-alice",
    definitionId: "patch-kit",
    containerId: "pack-alice",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  });
  f.db.shipRepairBay.insert({
    deviceId: "bay-1",
    shipId: "ship-a",
    mountId: "mount:bay-1",
    enabled: true,
    revision: 1n,
    stateJson: JSON.stringify({
      stock: { "patch-kit": 1 },
      bench: { facility: "fabricator_sm" },
    }),
  });
  f.db.constructionInstance.insert({
    id: "ship-a",
    owner: f.alice,
    documentJson: WREN_PLAN_JSON,
    // Its own revision: the ship plan is kept by id and revision.
    revision: 11n,
  });
  f.db.shipCargoContainer.insert({
    id: "crate-1",
    shipId: "ship-a",
    deckId: "deck-a-0",
    sizeClass: "cargo-crate-small",
    ...gridCorner(f.db, "ship-a"),
    quarterTurns: 0,
    label: "Hold",
    revision: 1n,
    updatedMicros: 1n,
  });
  f.db.inventoryContainer.insert({
    id: "crate-1",
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Hold",
    width: 8,
    height: 4,
    maxMassKg: 500,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "ship-a",
    localX: 0,
    localY: 0,
    carried: false,
  });
  f.db.inventoryItem.insert({
    id: "crate-kit",
    characterId: "",
    definitionId: "patch-kit",
    containerId: "crate-1",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 2,
  });

  // Refused repair (stale revision) takes NOTHING from bag, bay, or crate.
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.25,
      expectedRevision: 99n,
      operationId: "stale-takes-nothing",
    }),
  ).toThrow(/revision conflict/i);
  expect(f.db.inventoryItem.id.find("bag-kit")?.quantity).toBe(1);
  expect(
    JSON.parse(f.db.shipRepairBay.deviceId.find("bay-1").stateJson).stock[
      "patch-kit"
    ],
  ).toBe(1);
  expect(f.db.inventoryItem.id.find("crate-kit")?.quantity).toBe(2);

  // 1st repair takes from bag first; replaying same opId takes nothing.
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.2,
    expectedRevision: 1n,
    operationId: "take-bag-1",
  });
  expect(f.db.inventoryItem.id.find("bag-kit")).toBeUndefined();
  expect(
    JSON.parse(f.db.shipRepairBay.deviceId.find("bay-1").stateJson).stock[
      "patch-kit"
    ],
  ).toBe(1);
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.2,
    expectedRevision: 1n,
    operationId: "take-bag-1",
  });
  expect(
    JSON.parse(f.db.shipRepairBay.deviceId.find("bay-1").stateJson).stock[
      "patch-kit"
    ],
  ).toBe(1);

  // 2nd repair (bag empty) takes from repair bay stock.
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.2,
    expectedRevision: 2n,
    operationId: "take-bay-2",
  });
  expect(
    JSON.parse(f.db.shipRepairBay.deviceId.find("bay-1").stateJson).stock[
      "patch-kit"
    ],
  ).toBeUndefined();
  expect(f.db.shipRepairBay.deviceId.find("bay-1").revision).toBe(2n);
  expect(f.db.inventoryItem.id.find("crate-kit")?.quantity).toBe(2);

  // Passenger Charlie without a cargo grant cannot draw from ship crates.
  expect(() =>
    repairShipVoxel(f.ctxCharlie, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.2,
      expectedRevision: 3n,
      operationId: "charlie-no-grant",
    }),
  ).toThrow(/Need 1 patch kit to repair \(have 0\)/);
  expect(f.db.inventoryItem.id.find("crate-kit")?.quantity).toBe(2);

  // Grant Charlie ship cargo access -> Charlie can use the ship crate's patch kit.
  f.db.shipInventoryGrant.insert({
    id: "grant-charlie",
    shipId: "ship-a",
    granteeOwner: f.charlie,
    granteeId: "char-charlie",
    capability: "inventory.transfer",
    revoked: false,
    expiresMicros: 999_999_999n,
  });
  repairShipVoxel(f.ctxCharlie, {
    shipId: "ship-a",
    deckIndex: damaged.deckIndex,
    vx: damaged.vx,
    vy: damaged.vy,
    vz: damaged.vz,
    amount: 0.2,
    expectedRevision: 3n,
    operationId: "charlie-from-crate",
  });
  expect(f.db.inventoryItem.id.find("crate-kit")?.quantity).toBe(1);
  expect(f.db.shipCargoContainer.id.find("crate-1").revision).toBe(2n);
  // Every consumption path (bag, repair bay, crate) recorded a lifecycle audit event.
  const auditIds = new Set(lifecycleEvents(f.db).map((e) => e.objectId));
  expect(auditIds.has("bag-kit")).toBe(true);
  expect(auditIds.has("bay-1")).toBe(true);
  expect(auditIds.has("crate-kit")).toBe(true);
});

test("consumePatchKits uses inventoryItem.by_container and never scans inventoryItem.iter() for an empty crate", () => {
  const f = fixture();
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.0,
    y: 0.0,
    z: 0.5,
    radiusM: 0.08,
    damage: 0.5,
    maxCells: 1,
  });
  const damaged = f.db.shipVoxelDamage.rows[0];
  f.db.inventoryItem.id.delete("kits-alice");
  f.db.shipCargoContainer.insert({
    id: "empty-crate",
    shipId: "ship-a",
    deckId: "deck-a-0",
    sizeClass: "cargo-crate-small",
    x: 0,
    y: 0,
    quarterTurns: 0,
    label: "Empty",
    revision: 1n,
    updatedMicros: 1n,
  });
  f.db.inventoryContainer.insert({
    id: "empty-crate",
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Empty",
    width: 4,
    height: 4,
    maxMassKg: 500,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "ship-a",
    localX: 0,
    localY: 0,
    carried: false,
  });
  const iterSpy = vi.fn(() => {
    throw new Error("inventoryItem.iter() must not be called");
  });
  f.db.inventoryItem.iter = iterSpy;
  expect(() =>
    repairShipVoxel(f.ctxAlice, {
      shipId: "ship-a",
      deckIndex: damaged.deckIndex,
      vx: damaged.vx,
      vy: damaged.vy,
      vz: damaged.vz,
      amount: 0.2,
      expectedRevision: 1n,
      operationId: "empty-crate-no-scan",
    }),
  ).toThrow(/Need 1 patch kit to repair \(have 0\)/);
  expect(iterSpy).not.toHaveBeenCalled();
});

test("repairShipVoxel calls forgetShed only when a hull edge metre is whole and kits spent exceed its scrap", () => {
  const f = fixture();
  f.db.constructionInstance.insert({
    id: "ship-a",
    owner: f.alice,
    documentJson: JSON.stringify({
      prefab: { document: WREN_R2, catalog: "ship-components-v1@1" },
    }),
    revision: 10n,
  });

  // Two damaged voxels in the same hull edge metre, plus a shed record with 1 kg alloy-sheet scrap.
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.0,
    y: 0.0,
    z: 0.5,
    radiusM: 0.02,
    damage: 0.8,
    maxCells: 1,
  });
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.125,
    y: 0.0,
    z: 0.5,
    radiusM: 0.02,
    damage: 0.8,
    maxCells: 1,
  });
  const [v1, v2] = f.db.shipVoxelDamage.rows;
  const [x1, y1] = voxelToMetresCenter(v1);
  const piece = hullPiece(WREN_R2 as any, [x1, y1]);
  expect(
    hullPiece(
      WREN_R2 as any,
      voxelToMetresCenter(v2).slice(0, 2) as [number, number],
    ),
  ).toBe(piece);

  // Seed scrap of 1 alloy-sheet (1 kg, 5 cr). 1 kit = 1 kg (6 cr), so 1 kit is NOT > 1 kg; 2 kits IS > 1 kg.
  f.db.shipPieceShed.insert({
    key: `ship-a|${piece}`,
    shipId: "ship-a",
    piece,
    cells: 2,
    billJson: JSON.stringify({ "alloy-sheet": 1 }),
    kitsSpent: 0,
  });

  // Repairing first voxel leaves v2 damaged -> metre is NOT whole yet; shed stays with kitsSpent=1.
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: v1.deckIndex,
    vx: v1.vx,
    vy: v1.vy,
    vz: v1.vz,
    amount: 1,
    expectedRevision: 1n,
    operationId: "shed-1",
  });
  expect(pieceShed(f.db, "ship-a", piece)).toEqual({ "alloy-sheet": 1 });
  expect(f.db.shipPieceShed.key.find(`ship-a|${piece}`).kitsSpent).toBe(1);

  // Repairing second voxel makes the metre whole with 2 kits spent (2 kg, 12 cr > 1 kg, 5 cr) -> forgetShed!
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: v2.deckIndex,
    vx: v2.vx,
    vy: v2.vy,
    vz: v2.vz,
    amount: 1,
    expectedRevision: 1n,
    operationId: "shed-2",
  });
  expect(pieceShed(f.db, "ship-a", piece)).toEqual({});

  // Now test when kits spent do NOT exceed scrap: 1 voxel damaged, 3 kg scrap, 1 kit spent -> kept!
  applyShipVoxelDamage(f.ctxAlice, "ship-a", {
    deckIndex: 0,
    x: 1.0,
    y: 0.0,
    z: 0.5,
    radiusM: 0.02,
    damage: 0.8,
    maxCells: 1,
  });
  const v3 = f.db.shipVoxelDamage.rows[0];
  f.db.shipPieceShed.insert({
    key: `ship-a|${piece}`,
    shipId: "ship-a",
    piece,
    cells: 16,
    billJson: JSON.stringify({ "alloy-sheet": 3 }),
    kitsSpent: 0,
  });
  repairShipVoxel(f.ctxAlice, {
    shipId: "ship-a",
    deckIndex: v3.deckIndex,
    vx: v3.vx,
    vy: v3.vy,
    vz: v3.vz,
    amount: 1,
    expectedRevision: 1n,
    operationId: "shed-3-underpaid",
  });
  expect(pieceShed(f.db, "ship-a", piece)).toEqual({ "alloy-sheet": 3 });
});
