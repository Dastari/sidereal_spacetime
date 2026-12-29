import { writeShipMotion } from "./ship-motion";
import { expect, test, vi } from "vitest";
import { Identity } from "spacetimedb";
import { readFileSync } from "node:fs";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live: boolean }) => {
    if (!ctx.live) throw Error("Live game required");
  },
  canReadGame: (ctx: { live: boolean }) => ctx.live,
}));
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { SHIP_OPERATOR } from "./ship-operator";
import { PRESERVED_MAP_TABLES, WIPED_SHIP_TABLES } from "./ship-wipe";
import { onboardNewCharacter } from "./ship-policy";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import {
  FED_BASTION_REPAIR_PIN,
  FED_WAYFARER_PIN,
  FED_WREN_PIN,
  FED_WREN_R8_PIN,
} from "./prefab-ship-pins";
import { clearConstructionCollisionCache } from "./construction-doors";
import {
  planPrefabReplacement,
  REPLACEABLE_PINS,
  replacedShipName,
  replacePrefabShip,
} from "./ship-replace";
import { prefabById } from "@sidereal/content/prefabs";
import { shipName } from "@sidereal/content/display-names";
import { installFactionFleet } from "./faction-fleet";
import {
  FEDERATION_FLEET_PINS,
  FEDERATION_FLEET_PIN_SET,
} from "./faction-fleet-pins";
import "./prefab-ship-spawners";
const HEAVY = { timeout: 120_000 };
type Row = Record<string, any>;
const PRIMARY: Record<string, string> = {
  stationBerthClaim: "shipId",
  stationFreightOrigin: "freightId",
  characterHullPlan: "characterId",
  shipFurnishingState: "shipId",
  shipBuildQueue: "shipId",
  shipBuildWake: "scheduledId",
  shipExterior: "shipId",
  shipIssue: "shipId",
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipSystemsDirty: "shipId",
  shipSystemsState: "shipId",
  componentCatalogSnapshot: "pin",
  personalStarterReceipt: "owner",
  gameShipAccess: "shipId",
  shipWorldMotion: "shipId",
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
  couchSeat: "characterId",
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
  by_container: "containerId",
};

/** In-memory tables with the SpacetimeDB accessor shape (copied from ship-wipe.test.ts). */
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
            if (index === "count") return () => BigInt(rows.length);
            if (index === "by_cell")
              return {
                filter: ([systemId, cellX, cellY]: [string, bigint, bigint]) =>
                  rows.filter(
                    (r) =>
                      r.systemId === systemId &&
                      r.cellX === cellX &&
                      r.cellY === cellY,
                  ),
              };
            if (index === "by_revision")
              return {
                filter: () =>
                  [...rows].sort((a, b) =>
                    a.revision < b.revision
                      ? -1
                      : a.revision > b.revision
                        ? 1
                        : 0,
                  ),
              };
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
  let sequence = 1;
  const raw = {
    db,
    sender: Identity.fromString("04".repeat(32)),
    live: true,
    timestamp: { microsSinceUnixEpoch: 123000000n },
    newUuidV4: () => ({
      toString: () =>
        `66666666-6666-4666-8666-${(sequence++).toString(16).padStart(12, "0")}`,
    }),
  };
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };
  for (const name of [...WIPED_SHIP_TABLES, ...PRESERVED_MAP_TABLES])
    void db[name];
  const json = (v: unknown) =>
    JSON.stringify(v, (_, x) =>
      typeof x === "bigint"
        ? x.toString()
        : x && typeof x.toHexString === "function"
          ? x.toHexString()
          : x,
    );
  const snapshot = (skip: readonly string[] = []) =>
    json(
      [...tables]
        .filter(([name, rows]) => rows.length && !skip.includes(name))
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  return { ctx: raw as any, db, as, snapshot, json };
}

function sourceShip() {
  clearConstructionCollisionCache();
  const f = fixture();
  const characterId = onboardNewCharacter(f.ctx, "Owner");
  f.as(SHIP_OPERATOR);
  const old = readShipPrefab(
    JSON.parse(
      readFileSync(
        new URL("./fixtures/fed-s-wren-r8.prefab.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  const template = trustedPrefabTemplateFor(
    old,
    prefabComponentCatalogFor(FED_WREN_R8_PIN.catalogRevision),
  );
  const { shipId, deckId } = installPrefabShip(
    f.ctx,
    f.db.character.id.find(characterId),
    { prefabId: old.id, pose: { kind: "berth" } },
    { template },
  );
  f.db.character.id.update({
    ...f.db.character.id.find(characterId),
    connected: false,
  });
  const args = {
    operationId: "replace-test-0001",
    dryRun: false,
    characterId,
    shipId,
    expectedSourceBlueprintSha256: FED_WREN_R8_PIN.blueprintSha256,
    expectedInstanceRevision: 1n,
    targetPrefabId: FED_WREN_PIN.prefabId,
    expectedTargetCatalogRevision: FED_WREN_PIN.catalogRevision,
    expectedTargetBlueprintSha256: FED_WREN_PIN.blueprintSha256,
    discardShipStorage: true,
  };
  return { f, args, shipId, deckId, characterId };
}
test(
  "additive install preserves current actor, admission, pilot/input and personal inventory",
  HEAVY,
  () => {
    const { f, characterId, shipId } = sourceShip();
    const tables = [
      "character",
      "constructionLocation",
      "worldAdmission",
      "input",
      "inputControl",
      "constructionPilotSeat",
      "couchSeat",
      "inventoryItem",
      "inventoryContainer",
      "personalStarterReceipt",
    ];
    const before = f.json(tables.map((name) => [...f.db[name].iter()]));
    const source = f.json(f.db.ship.id.find(shipId));
    const result = installPrefabShip(
      f.ctx,
      f.db.character.id.find(characterId),
      {
        prefabId: FED_WREN_PIN.prefabId,
        pose: {
          kind: "at",
          systemId: f.db.shipWorldMotion.shipId.find(shipId).systemId,
          x: 200,
          y: 200,
          heading: 0.5,
        },
      },
      { boardActor: false },
    );
    expect(result.shipId).not.toBe(shipId);
    expect(f.json(tables.map((name) => [...f.db[name].iter()]))).toBe(before);
    expect(f.json(f.db.ship.id.find(shipId))).toBe(source);
    expect(f.db.gameShipAccess.shipId.find(result.shipId).characterId).toBe(
      characterId,
    );
    expect(
      f.db.ship.id
        .find(result.shipId)
        .owner.isEqual(f.db.character.id.find(characterId).owner),
    ).toBe(true);
  },
);
test(
  "the fleet installs atomically without boarding; exact replay creates no duplicates",
  HEAVY,
  () => {
    const { f, characterId, shipId } = sourceShip();
    const before = f.json({
      actor: f.db.character.id.find(characterId),
      location: f.db.constructionLocation.characterId.find(characterId),
      admission: f.db.worldAdmission.characterId.find(characterId),
      input: f.db.input.characterId.find(characterId),
    });
    const count = f.db.ship.rows.length;
    const request = {
      operationId: "fleet-test-0001",
      characterId,
      expectedShipId: shipId,
      expectedInstanceRevision: 1n,
      expectedFleetPinSet: FEDERATION_FLEET_PIN_SET,
    };
    installFactionFleet(f.ctx, request);
    expect(f.db.ship.rows.length).toBe(count + 4);
    expect(
      f.json({
        actor: f.db.character.id.find(characterId),
        location: f.db.constructionLocation.characterId.find(characterId),
        admission: f.db.worldAdmission.characterId.find(characterId),
        input: f.db.input.characterId.find(characterId),
      }),
    ).toBe(before);
    const snapshot = f.snapshot();
    installFactionFleet(f.ctx, request);
    expect(f.snapshot()).toBe(snapshot);
    expect(() =>
      installFactionFleet(f.ctx, { ...request, expectedInstanceRevision: 2n }),
    ).toThrow("different");
  },
);
test(
  "replacement preserves personal kit, unrelated actor/world, ship/deck ids, and replay is a no-op",
  HEAVY,
  () => {
    const { f, args, shipId, deckId, characterId } = sourceShip();
    f.db.character.insert({
      id: "unrelated",
      owner: Identity.fromString("ab".repeat(32)),
      name: "Other",
      shipId: "",
      localX: 0,
      localY: 0,
      connected: false,
      sprinting: false,
    });
    // Historical dropped roots retain a shipId but remain private character
    // inventory; they must survive rather than becoming disposable ship cargo.
    f.db.inventoryContainer.insert({
      ...f.db.inventoryContainer.rows[0],
      id: "legacy-private-root",
      shipId,
      characterId,
      parentItemId: "",
      kind: "grid",
      carried: false,
    });
    f.db.inventoryContainerScope.insert({
      containerId: "legacy-private-root",
      rootContainerId: "legacy-private-root",
      rootKind: "legacy-private",
      rootCharacterId: characterId,
      instanceId: "",
    });
    const legacyPrivate = f.json(
      f.db.inventoryContainer.id.find("legacy-private-root"),
    );
    // Another player who sees the ship: the new one drops their contacts until the next step.
    f.db.spaceContacts.insert({
      observerId: "unrelated-ship",
      systemId: f.db.shipWorldMotion.shipId.find(shipId).systemId,
      shipsJson: JSON.stringify([shipId]),
      nearJson: "[]",
      bodiesJson: "[]",
    });
    const personal = f.json(f.db.inventoryItem.rows),
      actors = f.json(
        f.db.character.rows.filter((r: Row) => r.id !== characterId),
      );
    replacePrefabShip(f.ctx, args);
    expect(f.db.character.id.find(characterId).shipId).toBe(shipId);
    expect(f.db.constructionDeck.id.find(deckId).instanceId).toBe(shipId);
    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_WREN_PIN.blueprintSha256,
    });
    expect(f.json(f.db.inventoryItem.rows)).toBe(personal);
    expect(f.json(f.db.inventoryContainer.id.find("legacy-private-root"))).toBe(
      legacyPrivate,
    );
    expect(
      f.json(f.db.character.rows.filter((r: Row) => r.id !== characterId)),
    ).toBe(actors);
    const done = f.snapshot();
    replacePrefabShip(f.ctx, args);
    expect(f.snapshot()).toBe(done);
    expect(() =>
      replacePrefabShip(f.ctx, { ...args, discardShipStorage: false }),
    ).toThrow("different ship maintenance request");
  },
);
test(
  "dry-run only records the plan and validates explicit loss, source revision, target pin, and disconnect",
  HEAVY,
  () => {
    const { f, args } = sourceShip();
    const before = f.snapshot(["shipOperatorOperation"]);
    replacePrefabShip(f.ctx, { ...args, dryRun: true });
    expect(f.snapshot(["shipOperatorOperation"])).toBe(before);
    for (const override of [
      { discardShipStorage: false },
      { expectedInstanceRevision: 2n },
      { expectedTargetBlueprintSha256: "0".repeat(64) },
    ])
      expect(() =>
        planPrefabReplacement(f.ctx, { ...args, ...override }),
      ).toThrow();
    f.db.character.id.update({
      ...f.db.character.id.find(args.characterId),
      connected: true,
    });
    expect(() => planPrefabReplacement(f.ctx, args)).toThrow("disconnect");
  },
);
test(
  "operator replacement refuses unauthorized sender and other passengers before changing state",
  HEAVY,
  () => {
    const { f, args, shipId } = sourceShip();
    f.as("ab".repeat(32));
    const before = f.snapshot();
    expect(() => replacePrefabShip(f.ctx, args)).toThrow("Deployment operator");
    expect(f.snapshot()).toBe(before);
    f.as(SHIP_OPERATOR);
    f.db.character.insert({
      id: "passenger",
      owner: Identity.fromString("ab".repeat(32)),
      name: "Other",
      shipId,
      localX: 0,
      localY: 0,
      connected: false,
      sprinting: false,
    });
    const occupied = f.snapshot();
    expect(() => replacePrefabShip(f.ctx, args)).toThrow("other characters");
    expect(f.snapshot()).toBe(occupied);
  },
);
test(
  "only source-instance storage is discarded, including nested items, while carried roots stay exact",
  HEAVY,
  () => {
    const { f, args, shipId, deckId } = sourceShip();
    f.db.inventoryContainer.insert({
      id: "cargo",
      shipId,
      characterId: "",
      parentItemId: "",
      revision: 1n,
    });
    f.db.inventoryContainer.insert({
      id: "nested",
      shipId,
      characterId: "",
      parentItemId: "bag",
      revision: 1n,
    });
    for (const id of ["cargo", "nested"])
      f.db.inventoryContainerScope.insert({
        containerId: id,
        rootContainerId: "cargo",
        rootKind: "instance",
        rootCharacterId: "",
        instanceId: shipId,
        deckId,
      });
    for (const [id, containerId] of [
      ["bag", "cargo"],
      ["nested-item", "nested"],
    ]) {
      f.db.inventoryItem.insert({
        id,
        containerId,
        characterId: "",
        definitionId: "test",
        revision: 1n,
      });
      f.db.inventoryItemMembership.insert({
        itemId: id,
        containerId,
        rootContainerId: "cargo",
        rootCharacterId: "",
      });
      f.db.inventoryItemPin.insert({ itemId: id, definitionRef: "test@1" });
    }
    f.db.instanceInventoryBinding.insert({
      placedObjectId: "cargo-placement",
      containerId: "cargo",
      instanceId: shipId,
      deckId,
    });
    const p = planPrefabReplacement(f.ctx, args);
    expect(p.summary.discardedContainers).toBe(2);
    expect(p.summary.discardedItems).toBe(2);
    replacePrefabShip(f.ctx, args);
    expect(f.db.inventoryContainer.id.find("cargo")).toBeUndefined();
    expect(f.db.inventoryContainer.id.find("nested")).toBeUndefined();
    expect(f.db.inventoryItem.id.find("bag")).toBeUndefined();
    expect(f.db.inventoryItemPin.itemId.find("bag")).toBeUndefined();
    expect(
      f.db.shipWipeArchive.rows.some(
        (r: Row) => r.tableName === "inventoryItem",
      ),
    ).toBe(true);
  },
);

test(
  "foreign containment scope and moving source refuse without deleting anything",
  HEAVY,
  () => {
    const { f, args, shipId, deckId } = sourceShip();
    f.db.inventoryContainerScope.insert({
      containerId: "foreign-root",
      rootContainerId: "foreign-root",
      rootKind: "character",
      rootCharacterId: "other",
      instanceId: shipId,
      deckId,
    });
    const before = f.snapshot();
    expect(() => replacePrefabShip(f.ctx, args)).toThrow("instance-rooted");
    expect(f.snapshot()).toBe(before);
    f.db.inventoryContainerScope.containerId.delete("foreign-root");
    f.db.shipWorldMotion.shipId.update({
      ...f.db.shipWorldMotion.shipId.find(shipId),
      vx: 1,
    });
    const moving = f.snapshot();
    expect(() => replacePrefabShip(f.ctx, args)).toThrow("stationary");
    expect(f.snapshot()).toBe(moving);
  },
);

test(
  "trusted empty storage binding has qualified access, no items, and an idempotent binding",
  HEAVY,
  async () => {
    const { f, shipId } = sourceShip();
    const { issueEmptySocketStorage } = await import("./ship-cargo-operator");
    const before = f.db.inventoryItem.rows.length;
    const id = issueEmptySocketStorage(
      f.ctx,
      shipId,
      "hold/cargo.standard.medium",
      "Small crate",
    );
    const once = f.snapshot();
    expect(
      issueEmptySocketStorage(
        f.ctx,
        shipId,
        "hold/cargo.standard.medium",
        "Small crate",
      ),
    ).toBe(id);
    expect(f.snapshot()).toBe(once);
    expect(f.db.inventoryItem.rows.length).toBe(before);
    expect(f.db.inventoryContainerScope.containerId.find(id)).toMatchObject({
      instanceId: shipId,
      rootKind: "instance",
      lifecycle: "active",
    });
  },
);

test(
  "a second real installed ship and its actor remain byte-identical",
  HEAVY,
  () => {
    const { f, args } = sourceShip();
    f.as("ab".repeat(32));
    const otherActor = onboardNewCharacter(f.ctx, "Other owner");
    f.as(SHIP_OPERATOR);
    const other = installPrefabShip(f.ctx, f.db.character.id.find(otherActor), {
      prefabId: FED_WREN_PIN.prefabId,
      pose: { kind: "berth" },
    });
    const otherIds = new Set([
      other.shipId,
      other.deckId,
      otherActor,
      ...f.db.station.rows
        .filter((r: Row) => r.shipId === other.shipId)
        .map((r: Row) => r.id),
      ...f.db.interactionObject.rows
        .filter((r: Row) => r.shipId === other.shipId)
        .map((r: Row) => r.id),
    ]);
    const snapshotOther = () =>
      f.json(
        [...WIPED_SHIP_TABLES, "character"].map((t) => [
          t,
          f.db[t].rows.filter((r: Row) =>
            Object.values(r).some((v) => otherIds.has(v as string)),
          ),
        ]),
      );
    const before = snapshotOther();
    replacePrefabShip(f.ctx, args);
    expect(snapshotOther()).toBe(before);
  },
);

test(
  "actual cross-prefab Wren to authored Wayfarer install is active with eleven empty stores and two emergency cylinders",
  HEAVY,
  () => {
    const { f, args, shipId, deckId } = sourceShip();
    replacePrefabShip(f.ctx, {
      ...args,
      targetPrefabId: FED_WAYFARER_PIN.prefabId,
      expectedTargetCatalogRevision: FED_WAYFARER_PIN.catalogRevision,
      expectedTargetBlueprintSha256: FED_WAYFARER_PIN.blueprintSha256,
    });
    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_WAYFARER_PIN.blueprintSha256,
    });
    expect(f.db.constructionFlightBinding.shipId.find(shipId)).toMatchObject({
      lifecycle: "active",
      definitionSha256: FED_WAYFARER_PIN.flightDefinitionSha256,
    });
    const bindings = f.db.instanceInventoryBinding.rows.filter(
      (r: Row) => r.instanceId === shipId,
    );
    expect(bindings).toHaveLength(13);
    for (const binding of bindings) {
      expect(binding.deckId).toBe(deckId);
      expect(
        f.db.inventoryContainer.id.find(binding.containerId),
      ).toMatchObject({ shipId, characterId: "" });
      expect(
        f.db.inventoryItem.rows.filter(
          (r: Row) => r.containerId === binding.containerId,
        ),
      ).toHaveLength(
        binding.placedObjectId.endsWith("/extinguisher-holder") ? 1 : 0,
      );
    }
  },
);

test(
  "source replacement cycle clears furnishing overrides while retaining ship identity and archives",
  HEAVY,
  () => {
    const { f, args, shipId } = sourceShip();
    const change = (pin: typeof FED_WAYFARER_PIN, op: string) => {
      const source = f.db.constructionInstance.id.find(shipId);
      replacePrefabShip(f.ctx, {
        ...args,
        operationId: op,
        expectedSourceBlueprintSha256: source.blueprintSha256,
        expectedInstanceRevision: source.revision,
        targetPrefabId: pin.prefabId,
        expectedTargetCatalogRevision: pin.catalogRevision,
        expectedTargetBlueprintSha256: pin.blueprintSha256,
      });
    };
    change(FED_WAYFARER_PIN, "source-cycle-wayfarer-1");
    const overlay = {
      shipId,
      revision: 9n,
      overridesJson: JSON.stringify({
        Lounge_coffee_table: {
          dx: 1,
          dy: 0,
          yaw: 0,
          snap: false,
          deleted: false,
        },
      }),
    };
    f.db.shipFurnishingState.insert(overlay);
    change(FED_WREN_PIN, "source-cycle-wren");
    expect(f.db.shipFurnishingState.shipId.find(shipId)).toBeUndefined();
    expect(
      f.db.shipWipeArchive.rows.some(
        (r: Row) =>
          r.tableName === "shipFurnishingState" &&
          r.rowJson.includes("Lounge_coffee_table"),
      ),
    ).toBe(true);
    change(FED_WAYFARER_PIN, "source-cycle-wayfarer-2");
    expect(f.db.shipFurnishingState.shipId.find(shipId)).toBeUndefined();
    expect(f.db.constructionInstance.id.find(shipId).revision).toBe(4n);
  },
);

/** A character with its own ship and the four fleet ships parked round it. */
function parkedFleet() {
  const { f, args, characterId, shipId: ownShipId } = sourceShip();
  installFactionFleet(f.ctx, {
    operationId: "fleet-for-replace-1",
    characterId,
    expectedShipId: ownShipId,
    expectedInstanceRevision: 1n,
    expectedFleetPinSet: FEDERATION_FLEET_PIN_SET,
  });
  // The owner is in the game, on the other ship.
  f.db.character.id.update({
    ...f.db.character.id.find(characterId),
    connected: true,
  });
  // What that ship sees round it, remembered from the last world step.
  f.db.spaceContacts.insert({
    observerId: ownShipId,
    systemId: f.db.shipWorldMotion.shipId.find(ownShipId).systemId,
    ...{ shipsJson: "[]", nearJson: "[]", bodiesJson: "[]" },
  });
  const pin = FEDERATION_FLEET_PINS.find(
    (p) => p.prefabId === "fed.m.heron-fleet",
  )!;
  const shipId: string = f.db.constructionInstance.rows.find((r: Row) =>
    r.blueprintId.includes(pin.prefabId),
  ).id;
  return {
    f,
    characterId,
    ownShipId,
    shipId,
    args: {
      ...args,
      operationId: "replace-parked-0001",
      shipId,
      expectedSourceBlueprintSha256: pin.blueprintSha256,
    },
  };
}
const dryRun = (args: ReturnType<typeof parkedFleet>["args"], id = "a") => ({
  ...args,
  operationId: "replace-parked-dry-" + id,
  dryRun: true,
});

test(
  "a parked fleet ship is replaced where it stands, and its owner and the other ships are untouched",
  HEAVY,
  () => {
    const { f, args, shipId, ownShipId, characterId } = parkedFleet();
    // Both have flown, the parked ship first, and it lies turned: its motion row gets a new number.
    for (const [id, heading] of [
      [shipId, 2.25],
      [ownShipId, 0],
    ] as const) {
      const { motionId: _, ...row } = f.db.shipWorldMotion.shipId.find(id);
      writeShipMotion(f.db, { ...row, heading }, true);
    }
    expect(() => replacePrefabShip(f.ctx, args)).toThrow("dry run first");
    replacePrefabShip(f.ctx, dryRun(args));
    const told = JSON.parse(
      f.db.shipOperatorOperation.operationId.find("replace-parked-dry-a")
        .summaryJson,
    );
    expect(told.parked).toBe(true);
    const suits = told.stored.find(({ name }: Row) => name === "Suit locker");
    expect(Object.keys(suits.goods).length).toBeGreaterThan(0);

    const elsewhere = () =>
      f.json([
        ...[
          "character",
          "constructionLocation",
          "worldAdmission",
          "input",
          "constructionPilotSeat",
        ].map((name) => [...f.db[name].iter()]),
        f.db.ship.rows.filter((r: Row) => r.id !== shipId),
        f.db.constructionInstance.rows.filter((r: Row) => r.id !== shipId),
        f.db.inventoryItem.rows.filter(
          (r: Row) => r.characterId === characterId,
        ),
      ]);
    const before = elsewhere(),
      pose = f.db.shipWorldMotion.shipId.find(shipId),
      ships = f.db.ship.rows.length;
    replacePrefabShip(f.ctx, args);
    expect(elsewhere()).toBe(before);
    expect(f.db.ship.rows).toHaveLength(ships);
    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_WREN_PIN.blueprintSha256,
    });
    const { systemId, x, y, heading } = pose;
    expect(f.db.shipWorldMotion.shipId.find(shipId)).toMatchObject({
      ...{ systemId, x, y, heading },
    });
    expect(f.db.gameShipAccess.shipId.find(shipId)).toMatchObject({
      characterId,
      lifecycle: "active",
    });
    // The same command again does nothing.
    const done = f.snapshot();
    replacePrefabShip(f.ctx, args);
    expect(f.snapshot()).toBe(done);
  },
);

test(
  "an owner who is on a station keeps their way into the game, and comes back to the new entrance",
  HEAVY,
  () => {
    const { f, args, shipId, characterId } = parkedFleet();
    f.db.worldAdmission.characterId.update({
      ...f.db.worldAdmission.characterId.find(characterId),
      shipId,
    });
    f.db.stationVisit.insert({
      ...{ characterId, stationId: "port", visitId: "visit", revision: 1n },
      ...{ returnShipId: shipId, returnX: -999, returnY: -999 },
    });
    const admission = f.json(f.db.worldAdmission.characterId.find(characterId));
    replacePrefabShip(f.ctx, dryRun(args));
    replacePrefabShip(f.ctx, args);
    expect(f.json(f.db.worldAdmission.characterId.find(characterId))).toBe(
      admission,
    );
    const { spawnX, spawnY } = f.db.constructionInstance.id.find(shipId);
    expect(f.db.stationVisit.characterId.find(characterId)).toMatchObject({
      ...{ returnX: spawnX, returnY: spawnY },
    });
  },
);

test(
  "a parked ship is not replaced with people aboard, on its hull, or while a station holds it",
  HEAVY,
  () => {
    const { f, args, shipId, characterId } = parkedFleet();
    replacePrefabShip(f.ctx, dryRun(args));
    const refused = (reason: string, set: () => void, undo: () => void) => {
      set();
      const before = f.snapshot();
      expect(() => replacePrefabShip(f.ctx, args)).toThrow(reason);
      expect(f.snapshot()).toBe(before);
      undo();
    };
    const row = (table: string, value: Row, reason: string) =>
      refused(
        reason,
        () => f.db[table].insert(value),
        () => f.db[table].delete(value),
      );
    row(
      "character",
      { ...f.db.character.id.find(characterId), id: "guest", shipId },
      "aboard",
    );
    // Its own owner counts too while walking through it as a visitor.
    const home = f.db.constructionLocation.characterId.find(characterId);
    refused(
      "aboard",
      () =>
        f.db.constructionLocation.characterId.update({
          ...home,
          instanceId: shipId,
        }),
      () => f.db.constructionLocation.characterId.update(home),
    );
    row("evaBody", { id: "eva", anchorShipId: shipId }, "on the hull");
    row("evaTetherLink", { id: "rope", targetId: shipId }, "tied to it");
    row(
      "constructionPilotSeat",
      { characterId: "guest", instanceId: shipId },
      "pilot seat",
    );
    row(
      "stationBerthClaim",
      { id: shipId, shipId, phase: "docked" },
      "station berth",
    );
    refused(
      "ownership",
      () =>
        f.db.gameShipAccess.shipId.update({
          ...f.db.gameShipAccess.shipId.find(shipId),
          characterId: "somebody-else",
        }),
      () =>
        f.db.gameShipAccess.shipId.update({
          ...f.db.gameShipAccess.shipId.find(shipId),
          characterId,
        }),
    );
    replacePrefabShip(f.ctx, args);
    expect(f.db.constructionInstance.id.find(shipId).revision).toBe(2n);
  },
);

test(
  "goods that came aboard after the dry run stop the replacement until it is run again",
  HEAVY,
  () => {
    const { f, args, shipId } = parkedFleet();
    replacePrefabShip(f.ctx, dryRun(args));
    const container = f.db.inventoryContainer.rows.find(
      (r: Row) => r.shipId === shipId,
    );
    const { rootContainerId } = f.db.inventoryContainerScope.containerId.find(
      container.id,
    );
    f.db.inventoryItem.insert({
      id: "late-ore",
      characterId: "",
      definitionId: "iron-ore",
      containerId: container.id,
      quantity: 40,
    });
    f.db.inventoryItemMembership.insert({
      itemId: "late-ore",
      containerId: container.id,
      rootContainerId,
    });
    expect(() => replacePrefabShip(f.ctx, args)).toThrow("changed since");
    f.ctx.timestamp = { microsSinceUnixEpoch: 124000000n };
    replacePrefabShip(f.ctx, dryRun(args, "b"));
    const again = JSON.parse(
      f.db.shipOperatorOperation.operationId.find("replace-parked-dry-b")
        .summaryJson,
    );
    expect(f.json(again.stored)).toContain('"iron-ore":40');
    replacePrefabShip(f.ctx, args);
    expect(f.db.inventoryItem.id.find("late-ore")).toBeUndefined();
    expect(f.json(f.db.shipWipeArchive.rows)).toContain("late-ore");
  },
);

test(
  "a larger ship does not take a place that would reach into its neighbour",
  HEAVY,
  () => {
    const { f, args, shipId, ownShipId } = parkedFleet();
    const large = FEDERATION_FLEET_PINS.find(
      (p) => p.prefabId === "fed.l.albatross-fleet",
    )!;
    const at = f.db.shipWorldMotion.shipId.find(shipId);
    const own = f.db.shipWorldMotion.shipId.find(ownShipId);
    // Beside the Heron with a little room to spare, but not enough for an Albatross.
    f.db.shipWorldMotion.shipId.update({
      ...own,
      x: at.x + 26 * Math.cos(at.heading),
      y: at.y + 26 * Math.sin(at.heading),
      heading: at.heading,
    });
    const target = {
      ...args,
      targetPrefabId: large.prefabId,
      expectedTargetCatalogRevision: large.catalogRevision,
      expectedTargetBlueprintSha256: large.blueprintSha256,
    };
    expect(() => replacePrefabShip(f.ctx, dryRun(target))).toThrow("too near");
    f.db.shipWorldMotion.shipId.update(own);
    replacePrefabShip(f.ctx, dryRun(target));
  },
);

test("a replaced ship takes the name of its new design, unless its owner named it", () => {
  const db = (named: boolean) =>
      ({
        editReceipt: { iter: () => (named ? [{ shipId: "s" }] : []) },
      }) as never,
    next = (name: string, named = false) =>
      replacedShipName(db(named), { id: "s", name }, "au.s.lumen-plan");
  const lumen = shipName(prefabById("au.s.lumen-plan")!);
  expect(lumen).not.toBe("Lumen");
  // The names of the old design, before and after the renaming (#899).
  expect(next("Wren")).toBe(lumen);
  expect(next("Teal")).toBe(lumen);
  expect(next("Teal", true)).toBe("Teal");
  expect(next("Second Chance")).toBe("Second Chance");
});

test("a Bastion with the roof repair bay can be replaced too", () => {
  expect(REPLACEABLE_PINS).toContain(FED_BASTION_REPAIR_PIN);
});
