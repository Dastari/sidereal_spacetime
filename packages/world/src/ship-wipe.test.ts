import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));
import { sweepShipState } from "./ship-removal";
import { SHIP_OPERATOR } from "./ship-operator";
import { ensureCanonicalSystem } from "./shared-world";
import { stockShipCargo } from "./ship-cargo-operator";
import "./prefab-ship-spawners";
import { WREN_SUIT_LOCKER_SOCKET } from "./prefab-ship-pins";
import {
  REMOVED_SHIP_TABLES,
  PRESERVED_MAP_TABLES,
  WIPED_SHIP_TABLES,
  wipePlayerShips,
} from "./ship-wipe";
import {
  createShiplessCharacter,
  onboardNewCharacter,
  setStarterPrefab,
  starterPrefabId,
} from "./ship-policy";
import {
  assignPrefabShip,
  prefabShipSpawner,
  registerPrefabShipSpawner,
} from "./ship-assign";

type Row = Record<string, any>;
let fixtureSequence = 0;
const PRIMARY: Record<string, string> = {
  salvageExpirySchedule: "salvageId",
  salvageIntake: "salvageId",
  shipLastShot: "shipId",
  shipWoundDue: "shipId",
  interactionObjectPin: "objectId",
  stationPlanHost: "stationId",
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipGravityState: "shipId",
  personalStarterReceipt: "owner",
  shipSystemsState: "shipId",
  shipSystemsDirty: "shipId",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleCursor: "consumerId",
  gameShipAccess: "shipId",
  shipWorldMotion: "shipId",
  shipIssue: "shipId",
  shipPlace: "shipId",
  shipCell: "shipId",
  spaceContacts: "observerId",
  shipPowerLevel: "shipId",
  shipBurnerShown: "shipId",
  shipFuelShown: "shipId",
  shipTanksShown: "shipId",
  shipJetsShown: "shipId",
  shipEnginesShown: "shipId",
  shipRunning: "shipId",
  shipCharge: "shipId",
  shipRunningOrder: "shipId",
  scannerSight: "observerId",
  bodyWorldMotion: "bodyId",
  worldAdmission: "characterId",
  characterWallet: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionFlightStation: "stationId",
  constructionLocation: "characterId",
  input: "characterId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  instanceInventoryBinding: "placedObjectId",
  constructionInteractionBinding: "objectId",
  constructionPilotSeat: "characterId",
  shipZoneState: "shipId",
  pilotLayoutReceipt: "shipId",
  legacyBodyAlias: "legacyBodyId",
  constructionStairWalk: "characterId",
  constructionStairReservation: "stairId",
  constructionTraversal: "characterId",
  constructionTraversalReservation: "linkId",
  couchSeat: "characterId",
  constructionPassengerVisit: "characterId",
  constructionFlightReview: "characterId",
  constructionReviewOrigin: "characterId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  weaponEnergy: "itemId",
  inventoryItemPin: "itemId",
  combatActionPin: "characterId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  shipOperatorOperation: "operationId",
  characterUniformIssue: "characterId",
};
const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_system: "systemId",
  by_ship: "shipId",
  by_root: "rootContainerId",
  by_deck: "deckId",
  by_instance: "instanceId",
  by_character: "characterId",
  by_principal: "principal",
  by_operation: "operationId",
};

function fixture() {
  const tables = new Map<string, Row[]>();
  const key = (v: unknown) => String(v);
  const db = new Proxy({} as Record<string, any>, {
    get(target, name: string) {
      if (target[name]) return target[name];
      const rows: Row[] = [];
      tables.set(name, rows);
      const pk = PRIMARY[name] ?? "id";
      target[name] = new Proxy(
        {
          rows,
          iter: () => rows.values(),
          count: () => BigInt(rows.length),
          delete: (row: Row) => {
            const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
            if (at < 0) return false;
            rows.splice(at, 1);
            return true;
          },
          insert: (row: Row) => {
            if (rows.some((r) => key(r[pk]) === key(row[pk])))
              throw Error("Duplicate row:" + name);
            rows.push({ ...row });
            return row;
          },
        },
        {
          get(t, index: string) {
            if (index in t) return (t as any)[index];
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) =>
                rows.find((r) => key(r[column]) === key(value)),
              filter: (value: unknown) =>
                rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error("Missing row");
                rows[at] = { ...row };
              },
              delete: (value: unknown) => {
                const at = rows.findIndex((r) => key(r[column]) === key(value));
                if (at >= 0) rows.splice(at, 1);
              },
            };
          },
        },
      );
      return target[name];
    },
  });
  let sequence = 1 + ++fixtureSequence * 100000;
  const raw = {
    db,
    sender: Identity.fromString("04".repeat(32)),
    live: true,
    timestamp: { microsSinceUnixEpoch: 123000000n },
    newUuidV4: () => ({
      toString: () =>
        `55555555-5555-4555-8555-${(sequence++).toString(16).padStart(12, "0")}`,
    }),
  };
  const ctx = raw as any;
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
    return raw.sender;
  };
  const snapshot = () =>
    JSON.stringify(
      [...tables]
        .filter(([, rows]) => rows.length)
        .sort(([a], [b]) => a.localeCompare(b)),
      (_, v) =>
        typeof v === "bigint"
          ? v.toString()
          : v && typeof v.toHexString === "function"
            ? v.toHexString()
            : v,
    );
  // Touch every table once so snapshots compare equal sets of names.
  for (const name of [...WIPED_SHIP_TABLES, ...PRESERVED_MAP_TABLES])
    void db[name];
  return { ctx, raw, db, tables, as, snapshot };
}

// Item rows in one personal kit: the pack, what is in it, and the clothes being worn.
const KIT = 11;
const OWNER_A = "04".repeat(32);
const OWNER_B = "05".repeat(32);

/** Two operator-assigned prefab Wrens, plus a stocked hold crate with one more cargo item,
 * a deck crate with a hotbar item and a ground binding, and a Studio-style test instance
 * without a ship row. */
function seeded() {
  const f = fixture();
  ensureCanonicalSystem(f.db as never);
  const wren = prefabShipSpawner("fed.s.wren")!;
  const aboardWren = (owner: string, name: string) => {
    f.as(owner);
    const characterId = onboardNewCharacter(f.ctx, name);
    f.as(SHIP_OPERATOR);
    assignPrefabShip(f.ctx, {
      operationId: `assign-wren-${name}`,
      characterId,
      prefabId: "fed.s.wren",
      expectedCatalogRevision: wren.catalogRevision,
      spawnPoseJson: "",
      expectedCharacterShipId: "",
      allowLegacy: false,
    });
    return { actor: f.db.character.id.find(characterId) };
  };
  const a = aboardWren(OWNER_A, "Alpha");
  const b = aboardWren(OWNER_B, "Beta");
  // Operator-stocked hold crate (one stocked item) on Alpha's Wren.
  stockShipCargo(f.ctx, {
    operationId: "stock-alpha-crate",
    dryRun: false,
    characterId: a.actor.id,
    shipId: a.actor.shipId,
    socketKey: "hold/cargo.standard.medium",
    containerName: "Storage crate",
    definitionIdsJson: JSON.stringify(["crew-medic-chest"]),
  });
  // Seeding ledger rows are not under test; each test inspects only its own operations.
  f.db.shipOperatorOperation.rows.length = 0;
  f.as(OWNER_B);
  const personalA = f.db.inventoryItem.rows
    .filter((r: Row) => r.characterId === a.actor.id)
    .map((r: Row) => r.id)
    .sort();
  const cargoGrid = f.db.inventoryContainer.id.find(
    f.db.instanceInventoryBinding.rows.find((b: Row) =>
      b.placedObjectId.endsWith(":hold/cargo.standard.medium"),
    )?.containerId,
  );
  expect(cargoGrid).toBeTruthy();
  // Each Wren r8 was issued with the EVA suit (4 items; the jetpack has nested storage) in its
  // suit locker: ship cargo the wipe removes with the ship.
  const lockers = f.db.instanceInventoryBinding.rows
    .filter((b: Row) =>
      b.placedObjectId.endsWith(":" + WREN_SUIT_LOCKER_SOCKET),
    )
    .map((b: Row) => b.containerId);
  expect(lockers).toHaveLength(2);
  const issuedGear = f.db.inventoryItem.rows
    .filter((i: Row) => lockers.includes(i.containerId))
    .map((i: Row) => i.id as string);
  expect(issuedGear).toHaveLength(8);
  const bottles = f.db.inventoryItem.rows
    .filter((i: Row) => i.definitionId === "fire-extinguisher")
    .map((i: Row) => i.id);
  expect(bottles).toHaveLength(4);
  const stockedItem = f.db.inventoryItem.rows.find(
    (i: Row) => i.containerId === cargoGrid.id,
  ).id as string;
  f.db.inventoryItem.insert({
    id: "cargo-item",
    characterId: a.actor.id,
    definitionId: "power-cell",
    containerId: cargoGrid.id,
    equipmentSlot: "",
    x: 13,
    y: 12,
    rotated: false,
  });
  f.db.inventoryItemMembership.insert({
    itemId: "cargo-item",
    revision: 1n,
    containerId: cargoGrid.id,
    rootContainerId: cargoGrid.id,
    rootCharacterId: "",
  });
  f.db.inventoryContainer.insert({
    id: "deck-crate",
    characterId: a.actor.id,
    parentItemId: "",
    kind: "grid",
    name: "Dropped crate",
    width: 4,
    height: 4,
    maxMassKg: 50,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: a.actor.shipId,
    localX: 1,
    localY: 1,
    carried: false,
  });
  f.db.inventoryItem.insert({
    id: "crate-item",
    characterId: a.actor.id,
    definitionId: "medkit",
    containerId: "deck-crate",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
  });
  f.db.storageBinding.insert({
    id: "ground-binding",
    characterId: a.actor.id,
    containerId: "deck-crate",
    placementId: "ground:1",
  });
  f.db.inventoryHotbar.insert({
    id: `${a.actor.id}:9`,
    characterId: a.actor.id,
    slot: 9,
    itemId: "crate-item",
  });
  f.db.weaponEnergy.insert({ itemId: "crate-item", energy: 1 });
  f.db.constructionInstance.insert({
    id: "studio-test-instance",
    owner: Identity.fromString("06".repeat(32)),
    workspaceId: "studio",
    blueprintId: "bp",
    blueprintSha256: "abc",
    name: "Test ship",
    revision: 1n,
  });
  f.db.shipGravityState.insert({
    shipId: a.actor.shipId,
    enabled: false,
    revision: 1n,
    updatedMicros: 123000000n,
  });
  f.db.systemMapDefinition.insert({ id: "map", json: "{}" });
  f.db.fieldAsteroid.insert({ id: "rock" });
  return {
    f,
    a,
    b,
    personalA,
    stockedItem,
    issuedGear: [...issuedGear, ...bottles],
  };
}

const counts = (f: ReturnType<typeof fixture>) => ({
  ships: f.db.ship.rows.length,
  instances: f.db.constructionInstance.rows.length,
  characters: f.db.character.rows.length,
});
const mapState = (f: ReturnType<typeof fixture>) =>
  JSON.stringify(
    PRESERVED_MAP_TABLES.map((t) => [t, f.db[t].rows]),
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
  );

/** Minimal non-legacy prefab stand-in: boards the existing character with the
 * rows the interface contract requires (no Wayfarer involved). */
const TEST_PREFAB = "test.s.probe";
const REV = "ship-components.v1:test";
let probeSequence = 0;
function probeSpawn(ctx: any, actor: any, request: any) {
  const shipId = `probe-ship-${++probeSequence}`,
    deckId = `probe-deck-${probeSequence}`;
  const pose =
    request.pose.kind === "at"
      ? request.pose
      : { systemId: "canonical", x: 100 * probeSequence, y: 0, heading: 0 };
  ctx.db.ship.insert({
    id: shipId,
    owner: actor.owner,
    name: request.name + " Probe",
    revision: 1n,
  });
  ctx.db.shipWorldMotion.insert({
    shipId,
    systemId: pose.systemId,
    x: pose.x,
    y: pose.y,
    heading: pose.heading,
  });
  ctx.db.character.id.update({ ...actor, shipId, localX: 1, localY: 2 });
  ctx.db.constructionLocation.insert({
    characterId: actor.id,
    instanceId: shipId,
    deckId,
  });
  ctx.db.input.insert({ characterId: actor.id, dx: 0, dy: 0 });
  ctx.db.worldAdmission.insert({
    characterId: actor.id,
    owner: actor.owner,
    shipId,
    systemId: pose.systemId,
  });
  ctx.db.gameShipAccess.insert({
    shipId,
    instanceId: shipId,
    owner: actor.owner,
    characterId: actor.id,
    deckId,
    lifecycle: "active",
  });
  return { shipId, deckId };
}
registerPrefabShipSpawner({
  prefabId: TEST_PREFAB,
  catalogRevision: REV,
  blueprintSha256: "f".repeat(64),
  legacy: false,
  description: "unit-test prefab",
  spawn: probeSpawn,
});
/** A spawner flagged legacy: the reducers refuse it without an explicit opt-in. No
 * legacy ship is registered in production since the Wayfarer was retired. */
const TEST_LEGACY = "test.legacy";
const LEGACY_REV = "legacy-test";
registerPrefabShipSpawner({
  prefabId: TEST_LEGACY,
  catalogRevision: LEGACY_REV,
  blueprintSha256: "d".repeat(64),
  legacy: true,
  description: "unit-test legacy stand-in",
  spawn: probeSpawn,
});

test("starter prefab defaults to none; only the operator changes it; legacy needs explicit opt-in", () => {
  const f = fixture();
  expect(starterPrefabId(f.ctx)).toBe("");
  const set = (
    operationId: string,
    prefabId: string,
    rev: string,
    allowLegacy = false,
  ) =>
    setStarterPrefab(f.ctx, {
      operationId,
      prefabId,
      expectedCatalogRevision: rev,
      allowLegacy,
    });
  expect(() => set("policy-0000001", TEST_PREFAB, REV)).toThrow(
    "Deployment operator",
  );
  f.as(SHIP_OPERATOR);
  expect(() => set("policy-0000001", "missing-prefab", REV)).toThrow(
    "Unknown prefab",
  );
  expect(() => set("policy-0000001", TEST_PREFAB, "stale")).toThrow(
    "catalog revision",
  );
  expect(() => set("policy-0000001", TEST_LEGACY, LEGACY_REV)).toThrow(
    "legacy ship",
  );
  set("policy-0000001", TEST_PREFAB, REV);
  expect(starterPrefabId(f.ctx)).toBe(TEST_PREFAB);
  const before = f.snapshot();
  set("policy-0000001", TEST_PREFAB, REV);
  expect(f.snapshot()).toBe(before);
  expect(() => set("policy-0000001", "", "")).toThrow(
    "different ship maintenance request",
  );
  set("policy-0000002", "", "");
  expect(starterPrefabId(f.ctx)).toBe("");
});

test("new players are shipless with the personal kit by default", () => {
  const f = fixture();
  f.as(OWNER_A);
  const id = onboardNewCharacter(f.ctx, "  Nova  ");
  const actor = f.db.character.id.find(id);
  expect(actor).toMatchObject({
    name: "Nova",
    shipId: "",
    localX: 0,
    localY: 0,
  });
  expect(f.db.ship.rows).toEqual([]);
  expect(f.db.constructionInstance.rows).toEqual([]);
  expect(
    f.db.inventoryItem.rows.filter((r: Row) => r.characterId === id),
  ).toHaveLength(KIT);
  expect(f.db.inventoryContainer.rows.every((c: Row) => c.shipId === "")).toBe(
    true,
  );
  expect(() => createShiplessCharacter(f.ctx, "Again")).toThrow(
    "already has a character",
  );
});

test("a configured non-legacy starter prefab boards new players through the spawner", () => {
  const f = fixture();
  f.as(SHIP_OPERATOR);
  setStarterPrefab(f.ctx, {
    operationId: "policy-0000001",
    prefabId: TEST_PREFAB,
    expectedCatalogRevision: REV,
    allowLegacy: false,
  });
  f.as(OWNER_B);
  const id = onboardNewCharacter(f.ctx, "Rook");
  const actor = f.db.character.id.find(id);
  expect(actor.shipId).toMatch(/^probe-ship-/);
  expect(f.db.gameShipAccess.shipId.find(actor.shipId)).toMatchObject({
    characterId: id,
    lifecycle: "active",
  });
  expect(
    f.db.inventoryContainer.rows
      .filter((c: Row) => c.characterId === id)
      .every((c: Row) => c.shipId === actor.shipId),
  ).toBe(true);
  expect(f.db.constructionInstance.rows).toEqual([]);
});

test("dry-run reports counts and a per-item manifest and changes nothing but its ledger row", () => {
  const { f, stockedItem, issuedGear } = seeded();
  const args = {
    operationId: "wipe-dry-0001",
    dryRun: true,
    expectedShips: 0,
    expectedInstances: 0,
    expectedCharacters: 0,
  };
  expect(() => wipePlayerShips(f.ctx, args)).toThrow("Deployment operator");
  f.as(SHIP_OPERATOR);
  const before = f.snapshot();
  wipePlayerShips(f.ctx, args);
  const ledger = f.db.shipOperatorOperation.rows;
  expect(ledger).toHaveLength(1);
  const summary = JSON.parse(ledger[0].summaryJson);
  expect(summary.counts).toEqual({
    ships: 2,
    instances: 3,
    characters: 2,
    personalItemsPreserved: 2 * KIT,
    personalContainersPreserved: 6,
  });
  expect(summary.expectedCountsMatch).toBe(false);
  expect(summary.deleteRows.inventoryItem).toBe(3 + issuedGear.length);
  // The stocked hold crate, the dropped deck crate, and per Wren the suit locker, the jetpack storage
  // the place at the tank and two extinguisher holders.
  expect(summary.deleteRows.inventoryContainer).toBe(2 + 2 * 5);
  expect(summary.deleteRows.ship).toBe(2);
  expect(
    summary.archivedInventory.map((r: Row) => [r.itemId, r.reason]).sort(),
  ).toEqual(
    [
      ["cargo-item", "ship-cargo-container"],
      ["crate-item", "ground-drop-on-ship-deck"],
      [stockedItem, "ship-cargo-container"],
      ...issuedGear.map((id: string) => [id, "ship-cargo-container"]),
    ].sort(),
  );
  expect(summary.starterPrefabId).toBe("");
  expect(summary.characters.map((c: Row) => c.archivedItems).sort()).toEqual([
    0, 2,
  ]);
  f.db.shipOperatorOperation.rows.length = 0;
  expect(f.snapshot()).toBe(before);
});

test("operator counts only orphan ship state, then archives once, with no names in the report", () => {
  const f = fixture(),
    { db } = f;
  db.ship.insert({ id: "alive" });
  db.stationPlanHost.insert({ stationId: "port" });
  db.interactionObject.insert({ id: "seat", shipId: "alive" });
  for (const objectId of ["seat", "lost-chair"])
    db.interactionObjectPin.insert({ objectId });
  for (const shipId of ["alive", "gone"]) db.shipLastShot.insert({ shipId });
  for (const shipId of ["alive", "gone"]) {
    db.shipOrdnanceOwner.insert({ id: "rocket-" + shipId, shipId });
    db.shipWoundDue.insert({ shipId });
    db.shieldImpactDue.insert({ id: "shield-" + shipId, shipId });
  }
  db.shieldImpact.insert({ id: "hit", shipId: "station:port" });
  db.placedGear.insert({ id: "gear", shipId: "port" });
  db.shipPropellant.insert({ id: "tank", shipId: "gone" });
  db.shipWake.insert({ id: "wake", characterId: "captain" });
  const args = {
    operationId: "sweep-state-001",
    dryRun: true,
    expectedRows: 0,
  };
  f.as(OWNER_A);
  expect(() => sweepShipState(f.ctx, args)).toThrow("Deployment operator");
  f.as(SHIP_OPERATOR);
  const before = f.snapshot();
  const report = sweepShipState(f.ctx, args);
  expect(JSON.parse(report)).toMatchObject({
    total: 6,
    tables: {
      shipLastShot: 1,
      shipOrdnanceOwner: 1,
      shipWoundDue: 1,
      shieldImpactDue: 1,
      shipPropellant: 1,
      interactionObjectPin: 1,
      placedGear: 0,
      shieldImpact: 0,
    },
  });
  expect(report).not.toMatch(/gone|alive|port|lost-chair|captain/);
  expect(f.snapshot()).toBe(before);
  const apply = { ...args, dryRun: false, expectedRows: 6 };
  expect(() => sweepShipState(f.ctx, { ...apply, expectedRows: 2 })).toThrow(
    "count changed",
  );
  expect(f.snapshot()).toBe(before);
  expect(sweepShipState(f.ctx, apply)).toBe(report);
  expect(sweepShipState(f.ctx, apply)).toBe(report);
  expect(db.shipWipeArchive.rows).toHaveLength(6);
  expect(db.shipOrdnanceOwner.rows).toEqual([
    { id: "rocket-alive", shipId: "alive" },
  ]);
  expect(db.shipWoundDue.rows).toEqual([{ shipId: "alive" }]);
  expect(db.shipLastShot.rows).toEqual([{ shipId: "alive" }]);
  expect(db.interactionObjectPin.rows).toEqual([{ objectId: "seat" }]);
  expect(db.shipWake.rows).toHaveLength(1);
  expect(JSON.parse(sweepShipState(f.ctx, args)).total).toBe(0);
});

test("apply refuses a legacy starter or stale counts, then wipes all ships and preserves characters, personal kit and map", () => {
  const { f, a, personalA, stockedItem, issuedGear } = seeded();
  f.as(SHIP_OPERATOR);
  const expected = {
    expectedShips: 2,
    expectedInstances: 3,
    expectedCharacters: 2,
  };
  // A pending parcel and its inventory root are archived together.
  f.db.inventoryContainer.insert({
    ...f.db.inventoryContainer.id.find("deck-crate"),
    id: "parcel-root",
    characterId: "",
  });
  f.db.inventoryItem.insert({
    ...f.db.inventoryItem.id.find("crate-item"),
    id: "parcel-item",
    characterId: "",
    containerId: "parcel-root",
  });
  f.db.salvageContainer.insert({
    id: "floor:piece",
    shipId: a.actor.shipId,
    containerId: "parcel-root",
  });
  f.db.salvageExpirySchedule.insert({
    salvageId: "floor:piece",
    expiresMicros: 2n ** 62n,
  });
  f.db.salvageIntake.insert({
    salvageId: "floor:piece",
    shipId: a.actor.shipId,
  });
  f.db.shipLastShot.insert({ shipId: a.actor.shipId });
  f.db.shipOrdnanceOwner.insert({ id: "rocket", shipId: a.actor.shipId });
  f.db.shipWoundDue.insert({ shipId: a.actor.shipId });
  f.db.shieldImpactDue.insert({ id: "deflected", shipId: a.actor.shipId });
  const actorsBefore = f.db.character.rows.map((r: Row) => ({ ...r }));
  const map = mapState(f);
  setStarterPrefab(f.ctx, {
    operationId: "policy-legacy-01",
    prefabId: TEST_LEGACY,
    expectedCatalogRevision: LEGACY_REV,
    allowLegacy: true,
  });
  expect(() =>
    wipePlayerShips(f.ctx, {
      operationId: "wipe-apply-0001",
      dryRun: false,
      ...expected,
    }),
  ).toThrow("legacy starter is configured");
  setStarterPrefab(f.ctx, {
    operationId: "policy-none-001",
    prefabId: "",
    expectedCatalogRevision: "",
    allowLegacy: false,
  });
  expect(() =>
    wipePlayerShips(f.ctx, {
      operationId: "wipe-apply-0001",
      dryRun: false,
      ...expected,
      expectedShips: 3,
    }),
  ).toThrow("run a new dry-run");
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0001",
    dryRun: false,
    ...expected,
  });

  for (const table of REMOVED_SHIP_TABLES)
    expect([table, f.db[table].rows]).toEqual([table, []]);
  expect(counts(f)).toEqual({ ships: 0, instances: 0, characters: 2 });
  expect(mapState(f)).toBe(map);
  for (const before of actorsBefore) {
    const now = f.db.character.id.find(before.id);
    expect(now).toMatchObject({
      id: before.id,
      name: before.name,
      shipId: "",
      localX: 0,
      localY: 0,
    });
    expect(now.owner.toHexString()).toBe(before.owner.toHexString());
  }
  expect(
    f.db.inventoryItem.rows
      .filter((r: Row) => r.characterId === a.actor.id)
      .map((r: Row) => r.id)
      .sort(),
  ).toEqual(personalA);
  expect(f.db.inventoryItem.rows).toHaveLength(2 * KIT);
  expect(f.db.inventoryContainer.rows).toHaveLength(6);
  expect(f.db.inventoryContainer.rows.every((c: Row) => c.shipId === "")).toBe(
    true,
  );
  expect(
    f.db.inventoryHotbar.rows.some((h: Row) => h.itemId === "crate-item"),
  ).toBe(false);
  expect(f.db.storageBinding.rows).toEqual([]);
  expect(f.db.weaponEnergy.rows).toEqual([]);
  expect(f.db.inventoryItemMembership.rows).toHaveLength(2 * KIT);
  expect(f.db.inventoryContainerScope.rows).toHaveLength(6);
  // Seeding (operator assignment) archives its own rows; inspect only this wipe.
  const archived = f.db.shipWipeArchive.rows.filter(
    (r: Row) => r.operationId === "wipe-apply-0001",
  );
  const archivedItems = archived
    .filter(
      (r: Row) => r.tableName === "inventoryItem" && r.action === "deleted",
    )
    .map((r: Row) => JSON.parse(r.rowJson).id)
    .sort();
  expect(
    archived.filter((r: Row) => r.tableName === "salvageContainer"),
  ).toHaveLength(1);
  expect(archivedItems).toEqual(
    [
      "cargo-item",
      "crate-item",
      "parcel-item",
      stockedItem,
      ...issuedGear,
    ].sort(),
  );
  expect(archived.filter((r: Row) => r.tableName === "ship")).toHaveLength(2);
  expect(
    archived.filter(
      (r: Row) => r.tableName === "character" && r.action === "updated",
    ),
  ).toHaveLength(2);
  expect(
    JSON.parse(archived.find((r: Row) => r.tableName === "ship").rowJson).owner,
  ).toHaveProperty("$identity");

  const after = f.snapshot();
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0001",
    dryRun: false,
    ...expected,
  });
  expect(f.snapshot()).toBe(after);
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0002",
    dryRun: false,
    expectedShips: 0,
    expectedInstances: 0,
    expectedCharacters: 2,
  });
  expect(counts(f)).toEqual({ ships: 0, instances: 0, characters: 2 });
});

test("operator assigns a registered prefab (id, catalog revision, spawn pose) to an awaiting character only", () => {
  const { f, a, b, personalA } = seeded();
  f.as(SHIP_OPERATOR);
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0001",
    dryRun: false,
    expectedShips: 2,
    expectedInstances: 3,
    expectedCharacters: 2,
  });
  const pose = {
    kind: "at",
    systemId: "canonical",
    x: 1234.5,
    y: -50,
    heading: 0.5,
  };
  const args = {
    operationId: "assign-0001",
    characterId: a.actor.id,
    prefabId: TEST_PREFAB,
    expectedCatalogRevision: REV,
    spawnPoseJson: JSON.stringify(pose),
    expectedCharacterShipId: "",
    allowLegacy: false,
  };
  f.as(OWNER_A);
  expect(() => assignPrefabShip(f.ctx, args)).toThrow("Deployment operator");
  f.as(SHIP_OPERATOR);
  expect(() =>
    assignPrefabShip(f.ctx, { ...args, prefabId: "missing-prefab" }),
  ).toThrow("Unknown prefab ship");
  expect(() =>
    assignPrefabShip(f.ctx, { ...args, expectedCatalogRevision: "old" }),
  ).toThrow("catalog revision");
  expect(() =>
    assignPrefabShip(f.ctx, {
      ...args,
      prefabId: TEST_LEGACY,
      expectedCatalogRevision: LEGACY_REV,
    }),
  ).toThrow("legacy ship being removed");
  expect(() =>
    assignPrefabShip(f.ctx, { ...args, spawnPoseJson: '{"kind":"at","x":1}' }),
  ).toThrow("Spawn pose");
  assignPrefabShip(f.ctx, args);
  const actor = f.db.character.id.find(a.actor.id);
  expect(actor.shipId).toMatch(/^probe-ship-/);
  expect(actor.name).toBe("Alpha");
  expect(actor.owner.toHexString()).toBe(OWNER_A);
  expect(f.db.shipWorldMotion.shipId.find(actor.shipId)).toMatchObject({
    x: 1234.5,
    y: -50,
    heading: 0.5,
  });
  expect(f.db.ship.id.find(actor.shipId).owner.toHexString()).toBe(OWNER_A);
  expect(f.db.gameShipAccess.shipId.find(actor.shipId)).toMatchObject({
    characterId: a.actor.id,
    lifecycle: "active",
  });
  expect(
    f.db.inventoryItem.rows
      .filter((r: Row) => r.characterId === a.actor.id)
      .map((r: Row) => r.id)
      .sort(),
  ).toEqual(personalA);
  expect(
    f.db.inventoryContainer.rows
      .filter((c: Row) => c.characterId === a.actor.id)
      .every((c: Row) => c.shipId === actor.shipId),
  ).toBe(true);
  expect(f.db.character.id.find(b.actor.id).shipId).toBe("");
  const ledger = JSON.parse(
    f.db.shipOperatorOperation.operationId.find("assign-0001").summaryJson,
  );
  expect(ledger).toMatchObject({
    prefabId: TEST_PREFAB,
    catalogRevision: REV,
    legacy: false,
    pose: { x: 1234.5 },
  });
  const after = f.snapshot();
  assignPrefabShip(f.ctx, args);
  expect(f.snapshot()).toBe(after);
  expect(() =>
    assignPrefabShip(f.ctx, { ...args, operationId: "assign-0002" }),
  ).toThrow("Character ship changed");
  expect(() =>
    assignPrefabShip(f.ctx, {
      ...args,
      operationId: "assign-0003",
      expectedCharacterShipId: actor.shipId,
    }),
  ).toThrow("already has a ship");
});

test("a legacy spawner is reachable only with an explicit operator opt-in", () => {
  const { f, a } = seeded();
  f.as(SHIP_OPERATOR);
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0001",
    dryRun: false,
    expectedShips: 2,
    expectedInstances: 3,
    expectedCharacters: 2,
  });
  assignPrefabShip(f.ctx, {
    operationId: "assign-legacy-1",
    characterId: a.actor.id,
    prefabId: TEST_LEGACY,
    expectedCatalogRevision: LEGACY_REV,
    spawnPoseJson: "",
    expectedCharacterShipId: "",
    allowLegacy: true,
  });
  const actor = f.db.character.id.find(a.actor.id);
  expect(actor.shipId).toMatch(/^probe-ship-/);
  expect(
    f.db.inventoryItem.rows.filter((r: Row) => r.characterId === a.actor.id),
  ).toHaveLength(KIT);
});

test("a spawner that ignores the requested pose is rolled back by the reducer checks", () => {
  const { f, b } = seeded();
  f.as(SHIP_OPERATOR);
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0001",
    dryRun: false,
    expectedShips: 2,
    expectedInstances: 3,
    expectedCharacters: 2,
  });
  registerPrefabShipSpawner({
    prefabId: "test.s.liar",
    catalogRevision: REV,
    blueprintSha256: "e".repeat(64),
    legacy: false,
    description: "ignores pose",
    spawn(ctx: any, actor: any) {
      ctx.db.ship.insert({
        id: "liar",
        owner: actor.owner,
        name: "Liar",
        revision: 1n,
      });
      ctx.db.shipWorldMotion.insert({
        shipId: "liar",
        systemId: "canonical",
        x: 0,
        y: 0,
        heading: 0,
      });
      ctx.db.character.id.update({ ...actor, shipId: "liar" });
      ctx.db.constructionLocation.insert({
        characterId: actor.id,
        instanceId: "liar",
        deckId: "d",
      });
      ctx.db.worldAdmission.insert({ characterId: actor.id, shipId: "liar" });
      ctx.db.gameShipAccess.insert({
        shipId: "liar",
        owner: actor.owner,
        characterId: actor.id,
        lifecycle: "active",
      });
      return { shipId: "liar", deckId: "d" };
    },
  });
  expect(() =>
    assignPrefabShip(f.ctx, {
      operationId: "assign-liar-01",
      characterId: b.actor.id,
      prefabId: "test.s.liar",
      expectedCatalogRevision: REV,
      spawnPoseJson: JSON.stringify({
        kind: "at",
        systemId: "canonical",
        x: 9,
        y: 9,
        heading: 0,
      }),
      expectedCharacterShipId: "",
      allowLegacy: false,
    }),
  ).toThrow("requested pose");
});

test("operator assigns the owner-picked Wren prefab: owned ship, active access, boarded, personal kit intact", async () => {
  await import("./prefab-ship-spawners");
  const { OWNER_STARTER_PREFAB_ID, prefabShipSpawner } =
    await import("./ship-assign");
  const { f, a, personalA } = seeded();
  f.as(SHIP_OPERATOR);
  wipePlayerShips(f.ctx, {
    operationId: "wipe-apply-0001",
    dryRun: false,
    expectedShips: 2,
    expectedInstances: 3,
    expectedCharacters: 2,
  });
  const wren = prefabShipSpawner(OWNER_STARTER_PREFAB_ID)!;
  expect(wren).toMatchObject({ prefabId: "fed.s.wren-plan", legacy: false });
  assignPrefabShip(f.ctx, {
    operationId: "assign-wren-01",
    characterId: a.actor.id,
    prefabId: "fed.s.wren-plan",
    expectedCatalogRevision: wren.catalogRevision,
    spawnPoseJson: "",
    expectedCharacterShipId: "",
    allowLegacy: false,
  });
  const actor = f.db.character.id.find(a.actor.id);
  const instance = f.db.constructionInstance.id.find(actor.shipId);
  expect(instance.blueprintId).toMatch(/^trusted-prefab:fed\.s\.wren-plan:/);
  expect(instance.blueprintSha256).toBe(wren.blueprintSha256);
  expect(f.db.ship.id.find(actor.shipId).name).toBe("Teal");
  expect(f.db.ship.id.find(actor.shipId).owner.toHexString()).toBe(OWNER_A);
  expect(f.db.gameShipAccess.shipId.find(actor.shipId)).toMatchObject({
    characterId: a.actor.id,
    lifecycle: "active",
  });
  expect(
    f.db.constructionFlightBinding.shipId.find(actor.shipId).lifecycle,
  ).toBe("active");
  expect(f.db.station.shipId.find(actor.shipId).operational).toBe(true);
  expect(
    f.db.inventoryItem.rows
      .filter((r: Row) => r.characterId === a.actor.id)
      .map((r: Row) => r.id)
      .sort(),
  ).toEqual(personalA);
  expect(f.db.ship.rows).toHaveLength(1);
});

test("ship wipe archives and deletes shipInventoryGrant rows with other ship-scoped tables", () => {
  const { f, a } = seeded();
  const grantId = `${a.actor.shipId}:guest:inventory.transfer`;
  f.db.shipInventoryGrant.insert({
    id: grantId,
    shipId: a.actor.shipId,
    owner: Identity.fromString(OWNER_A),
    granteeId: "guest",
    granteeOwner: Identity.fromString(OWNER_B),
    capability: "inventory.transfer",
    expiresMicros: 999_000_000n,
    revoked: false,
    revision: 1n,
  });
  f.as(SHIP_OPERATOR);
  wipePlayerShips(f.ctx, {
    operationId: "wipe-grants-0001",
    dryRun: false,
    expectedShips: 2,
    expectedInstances: 3,
    expectedCharacters: 2,
  });
  expect(f.db.shipInventoryGrant.rows).toHaveLength(0);
  expect(
    f.db.shipWipeArchive.rows.some(
      (r: Row) =>
        r.operationId === "wipe-grants-0001" &&
        r.tableName === "shipInventoryGrant",
    ),
  ).toBe(true);
});
