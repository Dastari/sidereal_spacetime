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
import { readFileSync } from "node:fs";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  prefabCargoGrids,
  readShipPrefab,
} from "@sidereal/content/ship-prefab";
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import { CREW_WARDROBE_KITS } from "@sidereal/content/crew-wardrobe";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { polygonTiles, volume } from "@sidereal/content/prefabs/builders";
import { evaBodyBlocked, evaExitThrough } from "@sidereal/sim/eva";
import {
  pressShipButton,
  openExteriorDoors,
  shipPrefabBinding,
  stepShipLogic,
} from "./ship-logic";
import {
  canOccupyDeck,
  sweepDeckCircle,
} from "@sidereal/sim/construction-collision";
import { tryStepOut } from "./eva";
import { SHIP_OPERATOR } from "./ship-operator";
import { PRESERVED_MAP_TABLES, WIPED_SHIP_TABLES } from "./ship-wipe";
import { onboardNewCharacter } from "./ship-policy";
import {
  installPrefabShip,
  trustedPrefabTemplate,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { stockShipCargo, issueEmptySocketStorage } from "./ship-cargo-operator";
import {
  clearConstructionCollisionCache,
  constructionCollision,
} from "./construction-doors";
import { compileShipFlight } from "./construction-flight-compilation";
import { readConstructionFlightInput } from "./construction-flight-input";
import {
  FED_WREN_PIN,
  FED_BASTION_PIN,
  FED_BASTION_REPAIR_PIN,
  FED_BASTION_R4_PIN,
  FED_WAYFARER_PIN,
  FED_WAYFARER_R1_PIN,
  FED_WAYFARER_R2_PIN,
  FED_WREN_R2_PIN,
  FED_WREN_R3_PIN,
  FED_WREN_R4_PIN,
  FED_WREN_R5_PIN,
  FED_WREN_R6_PIN,
  FED_WREN_R7_PIN,
  FED_WREN_R8_PIN,
  FED_WREN_R9_PIN,
  PREFAB_UPGRADE_SOURCES,
  RJ_MARAUDER_PIN,
  RJ_MARAUDER_R4_PIN,
  WREN_SUIT_LOCKER_SOCKET,
  type PinnedPrefabShip,
} from "./prefab-ship-pins";
import {
  UPGRADE_KEPT_SHIP_TABLES,
  UPGRADE_QUALIFIED_SHIP_TABLES,
  UPGRADE_PRESENCE_TABLES,
  UPGRADE_REBUILT_SHIP_TABLES,
  UPGRADE_REFUSED_SHIP_TABLES,
  upgradePrefabShip,
} from "./ship-upgrade";
import { buildSuitLockerPolicy } from "@sidereal/sim/inventory-slot-policy";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "@sidereal/sim/cargo-containers";
import {
  placeCargoContainer,
  resolveShipLocalCargoPlacement,
} from "./cargo-containers";
import { itemDefinitions } from "./item-definitions";
import { insertShipStock } from "./ship-cargo-operator";
import { stepShipSystems } from "./ship-systems";

const HEAVY = { timeout: 120_000 };
type Row = Record<string, any>;
const PRIMARY: Record<string, string> = {
  shipLogicState: "key",
  shipLogicTimer: "key",
  shipPowerInstallation: "shipId",
  shipFurnishingState: "shipId",
  shipBuildQueue: "shipId",
  shipBuildWake: "scheduledId",
  stationFreightOrigin: "freightId",
  characterHullPlan: "characterId",
  shipExterior: "shipId",
  shipPowerState: "shipId",
  shipGravityState: "shipId",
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
function fixture(sequence = 1) {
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

const OWNER = "04".repeat(32);
const legacy = (n: number) =>
  readShipPrefab(
    JSON.parse(
      readFileSync(
        new URL(`./fixtures/fed-s-wren-r${n}.prefab.json`, import.meta.url),
        "utf8",
      ),
    ),
  );

/** An owner aboard a Wren of the given pinned revision, hold crate and wall locker stocked. */
function liveWren(pin: PinnedPrefabShip, revision: number) {
  clearConstructionCollisionCache();
  const f = fixture();
  f.as(OWNER);
  const characterId = onboardNewCharacter(f.ctx, "Toby");
  f.as(SHIP_OPERATOR);
  const template = trustedPrefabTemplateFor(
    legacy(revision),
    prefabComponentCatalogFor(pin.catalogRevision),
  );
  expect(template.snapshot.sha256).toBe(pin.blueprintSha256);
  const { shipId, deckId } = installPrefabShip(
    f.ctx,
    f.db.character.id.find(characterId),
    { prefabId: "fed.s.wren", pose: { kind: "berth" } },
    { template },
  );
  // Personal containers follow their character aboard (as boardPrefabShip does).
  for (const c of f.db.inventoryContainer.rows)
    if (c.characterId === characterId) c.shipId = shipId;
  for (const [socketKey, kit, name] of [
    ["hold/cargo.standard.medium", "uniforms-and-tiers", "Storage crate"],
    ["bunks/shipyard.equipment.wall-locker", "role-sets", "Wall locker"],
  ] as const)
    stockShipCargo(f.ctx, {
      operationId: `stock-${kit}`,
      dryRun: false,
      characterId,
      shipId,
      socketKey,
      containerName: name,
      definitionIdsJson: JSON.stringify(CREW_WARDROBE_KITS[kit]),
    });
  return { f, characterId, shipId, deckId };
}

const heldInventory = (f: ReturnType<typeof fixture>, shipId: string) => {
  const containers = f.db.inventoryContainer.rows
    .filter((c: Row) => c.shipId === shipId)
    .map((c: Row) => c.id)
    .sort();
  const items = f.db.inventoryItem.rows
    .filter((i: Row) => containers.includes(i.containerId))
    .map((i: Row) => `${i.id}@${i.containerId}:${i.x},${i.y}`)
    .sort();
  return { containers, items };
};

const upgradeArgs = (
  shipId: string,
  pin: PinnedPrefabShip,
  over: Record<string, unknown> = {},
) => ({
  operationId: "upgrade-wren-r5-0001",
  dryRun: false,
  shipId,
  expectedSourceBlueprintSha256: pin.blueprintSha256,
  expectedInstanceRevision: 1n,
  targetPrefabId: "fed.s.wren",
  expectedTargetBlueprintSha256: FED_WREN_PIN.blueprintSha256,
  ...over,
});

test("upgrade table lists classify wiped per-ship tables once; the rest refuse", () => {
  const listed = [
    ...UPGRADE_REBUILT_SHIP_TABLES.map(([t]) => t),
    ...UPGRADE_REFUSED_SHIP_TABLES.map(([t]) => t),
    ...UPGRADE_KEPT_SHIP_TABLES,
    ...UPGRADE_QUALIFIED_SHIP_TABLES,
    ...UPGRADE_PRESENCE_TABLES,
  ];
  expect(new Set(listed).size).toBe(listed.length);
  // Every classified table is a wiped per-ship table. A wiped table added later without a
  // classification refuses the upgrade when it holds rows for the ship (planPrefabUpgrade).
  for (const t of listed) expect(WIPED_SHIP_TABLES, t).toContain(t);

  expect(PREFAB_UPGRADE_SOURCES).toEqual([
    FED_BASTION_R4_PIN,
    RJ_MARAUDER_R4_PIN,
    FED_WAYFARER_R1_PIN,
    FED_WAYFARER_R2_PIN,
    FED_WREN_R2_PIN,
    FED_WREN_R3_PIN,
    FED_WREN_R4_PIN,
    FED_WREN_R5_PIN,
    FED_WREN_R6_PIN,
    FED_WREN_R7_PIN,
    FED_WREN_R8_PIN,
    FED_WREN_R9_PIN,
  ]);
  expect(trustedPrefabTemplate("fed.s.wren").snapshot.sha256).toBe(
    FED_WREN_PIN.blueprintSha256,
  );
});

// Construction collision caches by instance id + revision, and every fixture mints the same ids
// for different source revisions, so each liveWren starts from an empty cache.
const upgradeCase = (pin: PinnedPrefabShip, revision: number) =>
  test(
    `a live Wren r${revision} upgrades to r10 in place: same ship, deck, pose, containers and items; the suit locker is stocked after`,
    HEAVY,
    () => {
      const { f, characterId, shipId, deckId } = liveWren(pin, revision);
      const before = heldInventory(f, shipId);
      // 18 + 27 stocked items and the owner's carried kit, in the crate, locker and pockets.
      const bound = f.db.instanceInventoryBinding.rows.map((b: Row) => ({
        ...b,
      }));
      expect(bound.map((b: Row) => b.placedObjectId).sort()).toEqual([
        `${shipId}:${deckId}:bunks/shipyard.equipment.wall-locker`,
        `${shipId}:${deckId}:hold/cargo.standard.medium`,
      ]);
      const stocked = (containerId: string) =>
        f.db.inventoryItem.rows.filter(
          (i: Row) => i.containerId === containerId,
        ).length;
      expect(bound.map((b: Row) => stocked(b.containerId)).sort()).toEqual([
        18, 27,
      ]);
      const motion = { ...f.db.shipWorldMotion.shipId.find(shipId) };
      const shipBefore = { ...f.db.ship.id.find(shipId) };
      const fittingIdsBefore = new Map(
        f.db.constructionFlightFitting.rows.map((row: Row) => [
          row.sourceDeviceId,
          row.id,
        ]),
      );

      // Dry run: a ledger row with the plan and nothing else.
      const quiet = f.snapshot(["shipOperatorOperation"]);
      upgradePrefabShip(
        f.ctx,
        upgradeArgs(shipId, pin, {
          operationId: "upgrade-dry-0001",
          dryRun: true,
        }),
      );
      expect(f.snapshot(["shipOperatorOperation"])).toBe(quiet);
      const plan = JSON.parse(
        f.db.shipOperatorOperation.operationId.find("upgrade-dry-0001")
          .summaryJson,
      );
      expect(plan.refusals).toEqual([]);
      expect(plan.sockets.map((s: Row) => s.socketKey).sort()).toEqual([
        "bunks/shipyard.equipment.wall-locker",
        "hold/cargo.standard.medium",
      ]);
      expect(plan.sockets.every((s: Row) => s.toAccessM)).toBe(true);

      // Apply.
      upgradePrefabShip(f.ctx, upgradeArgs(shipId, pin));
      for (const row of f.db.constructionFlightFitting.rows) {
        if (fittingIdsBefore.has(row.sourceDeviceId))
          expect(row.id).toBe(fittingIdsBefore.get(row.sourceDeviceId));
      }
      const instance = f.db.constructionInstance.id.find(shipId);
      expect(instance.blueprintSha256).toBe(FED_WREN_PIN.blueprintSha256);
      expect(instance.blueprintId).toBe("trusted-prefab:fed.s.wren:r10");
      expect(instance.revision).toBe(2n);
      expect(f.db.constructionDeck.rows.map((d: Row) => d.id)).toEqual([
        deckId,
      ]);
      expect(f.db.constructionFlightBinding.shipId.find(shipId)).toMatchObject({
        definitionSha256: FED_WREN_PIN.flightDefinitionSha256,
        instanceRevision: 2n,
        lifecycle: "active",
      });
      const ship = f.db.ship.id.find(shipId);
      expect(ship.name).toBe(shipBefore.name);
      expect(ship.owner.toHexString()).toBe(OWNER);
      expect(ship.revision).toBeGreaterThan(shipBefore.revision);
      expect(f.db.ship.rows).toHaveLength(1);
      const after = f.db.shipWorldMotion.shipId.find(shipId);
      for (const k of ["systemId", "x", "y", "heading"])
        expect(after[k], k).toBe(motion[k]);
      expect(f.db.gameShipAccess.shipId.find(shipId)).toMatchObject({
        characterId,
        instanceRevision: 2n,
        templateSha256: FED_WREN_PIN.blueprintSha256,
        lifecycle: "active",
      });
      expect(f.db.station.shipId.find(shipId).operational).toBe(true);
      expect(f.db.constructionFlightCompiled.shipId.find(shipId)).toMatchObject(
        { status: "ready", reason: "" },
      );

      // Every container and item kept its identity, container and grid position.
      expect(heldInventory(f, shipId)).toEqual(before);
      expect(
        f.db.instanceInventoryBinding.rows.map((b: Row) => ({ ...b })),
      ).toEqual(bound);
      // ...and the storage roots now sit at the r8 sockets with a qualified approach.
      const sockets = new Map(
        prefabCargoSockets(
          readShipPrefab(JSON.parse(instance.documentJson).prefab.document),
          0,
        ).map((s) => [s.key, s]),
      );
      const frame = constructionCollision(f.ctx, instance, deckId);
      for (const b of bound) {
        const key = b.placedObjectId.split(":").slice(2).join(":");
        const container = f.db.inventoryContainer.id.find(b.containerId);
        expect([container.localX, container.localY]).toEqual(
          sockets.get(key)!.centreM,
        );
        for (const scope of f.db.inventoryContainerScope.rows.filter(
          (s: Row) => s.rootContainerId === b.containerId,
        )) {
          expect(scope).toMatchObject({
            instanceId: shipId,
            deckId,
            placedObjectId: b.placedObjectId,
            instanceRevision: 2n,
            lifecycle: "active",
          });
          expect(
            canOccupyDeck(
              frame,
              {
                shipId,
                deckId,
                position: [scope.accessX, scope.accessY],
              },
              0.3,
            ),
          ).toBe(true);
        }
      }
      // The owner stands at the r8 spawn with the next-revision game-ship access allowed.
      const actor = f.db.character.id.find(characterId);
      expect(actor.shipId).toBe(shipId);
      expect(
        canOccupyDeck(
          frame,
          { shipId, deckId, position: [actor.localX, actor.localY] },
          0.3,
        ),
      ).toBe(true);
      expect(
        f.db.constructionLocation.characterId.find(characterId),
      ).toMatchObject({ instanceId: shipId, deckId });
      // Before-images of everything deleted or updated are archived under the operation.
      const archived = f.db.shipWipeArchive.rows.filter(
        (r: Row) => r.operationId === "upgrade-wren-r5-0001",
      );
      expect(archived.map((r: Row) => r.tableName)).toEqual(
        expect.arrayContaining([
          "constructionInstance",
          "ship",
          "inventoryContainer",
          "inventoryContainerScope",
          "character",
        ]),
      );
      // Replaying the operation is a no-op; reusing its ID for another request is refused.
      const done = f.snapshot();
      upgradePrefabShip(f.ctx, upgradeArgs(shipId, pin));
      expect(f.snapshot()).toBe(done);
      expect(() =>
        upgradePrefabShip(
          f.ctx,
          upgradeArgs(shipId, pin, { expectedInstanceRevision: 2n }),
        ),
      ).toThrow("different ship maintenance request");
      // A second upgrade to the same target is refused: the ship already has it.
      expect(() =>
        upgradePrefabShip(
          f.ctx,
          upgradeArgs(shipId, pin, {
            operationId: "upgrade-wren-r5-0002",
            expectedInstanceRevision: 2n,
          }),
        ),
      ).toThrow("already has the target revision");

      // The upgrade adds the suit locker empty (issue stock is for new ships only); the operator
      // then stocks the EVA suit into it beside the full crate and locker (scripts/ship_cargo.py).
      expect(
        f.db.instanceInventoryBinding.rows.some((b: Row) =>
          b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
        ),
      ).toBe(false);
      stockShipCargo(f.ctx, {
        operationId: "stock-eva-suit",
        dryRun: false,
        characterId,
        shipId,
        socketKey: WREN_SUIT_LOCKER_SOCKET,
        containerName: "EVA suit locker",
        definitionIdsJson: JSON.stringify(CREW_WARDROBE_KITS["eva-suit"]),
      });
      const suitBinding = f.db.instanceInventoryBinding.rows.find((b: Row) =>
        b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
      );
      expect(
        f.db.inventoryItem.rows
          .filter((i: Row) => i.containerId === suitBinding.containerId)
          .map((i: Row) => i.definitionId)
          .sort(),
      ).toEqual([...CREW_WARDROBE_KITS["eva-suit"]].sort());
      const suitScope = f.db.inventoryContainerScope.containerId.find(
        suitBinding.containerId,
      );
      expect(
        canOccupyDeck(
          constructionCollision(f.ctx, instance, deckId),
          { shipId, deckId, position: [suitScope.accessX, suitScope.accessY] },
          0.3,
        ),
      ).toBe(true);
    },
  );

upgradeCase(FED_WREN_R3_PIN, 3);
upgradeCase(FED_WREN_R2_PIN, 2);

test(
  "S4-1: install queues a systems compile; the in-place upgrade rebuilds it at the new revision",
  HEAVY,
  () => {
    const { f, shipId } = liveWren(FED_WREN_R4_PIN, 4);
    expect(f.db.shipSystemsDirty.shipId.find(shipId)).toMatchObject({
      reason: "install",
    });
    stepShipSystems(f.ctx);
    const r4 = { ...f.db.shipSystemsState.shipId.find(shipId) };
    expect(r4).toMatchObject({
      prefabRevision: 4,
      instanceRevision: 1n,
      catalog: FED_WREN_R4_PIN.catalogRevision,
    });
    upgradePrefabShip(f.ctx, upgradeArgs(shipId, FED_WREN_R4_PIN));
    // The rebuilt row was archived and deleted; the reinstall queued a refit compile.
    expect(f.db.shipSystemsState.shipId.find(shipId)).toBeUndefined();
    expect(f.db.shipSystemsDirty.shipId.find(shipId)).toMatchObject({
      reason: "refit",
    });
    stepShipSystems(f.ctx);
    const r5 = f.db.shipSystemsState.shipId.find(shipId);
    expect(r5).toMatchObject({
      prefabRevision: trustedPrefabTemplate("fed.s.wren").prefab.revision,
      instanceRevision: 2n,
      catalog: FED_WREN_PIN.catalogRevision,
    });
    expect(r5.inputHash).not.toBe(r4.inputHash);
  },
);

test(
  "a stocked prefab ship compiles flight with its storage payload at the sockets",
  HEAVY,
  () => {
    const { f, shipId } = liveWren(FED_WREN_R3_PIN, 3);
    const bare = { ...f.db.constructionFlightCompiled.shipId.find(shipId) };
    expect(bare.status).toBe("ready");
    compileShipFlight(f.db as never, shipId, (id) =>
      readConstructionFlightInput(f.ctx, id),
    );
    const stocked = f.db.constructionFlightCompiled.shipId.find(shipId);
    expect(stocked.reason).toBe("");
    expect(stocked.status).toBe("ready");
    // 45 wardrobe items now fly with the ship.
    expect(stocked.massKg).toBeGreaterThan(bare.massKg);
    const input = readConstructionFlightInput(f.ctx, shipId) as unknown as {
      cargo?: { containerId: string; position: readonly number[] }[];
    };
    const containers = new Map(
      f.db.inventoryContainer.rows.map((c: Row) => [c.id, c]),
    );
    for (const b of f.db.instanceInventoryBinding.rows) {
      const c = containers.get(b.containerId) as Row;
      const mass = JSON.stringify(input).includes(b.containerId);
      expect(mass, b.placedObjectId).toBe(true);
      expect(c.shipId).toBe(shipId);
    }
  },
);

test("refuses unsafe upgrades and changes nothing", HEAVY, () => {
  const { f, characterId, shipId } = liveWren(FED_WREN_R3_PIN, 3);
  const refused = (
    mutate: () => void,
    undo: () => void,
    reason: string,
    over: Record<string, unknown> = {},
  ) => {
    mutate();
    const before = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, upgradeArgs(shipId, FED_WREN_R3_PIN, over)),
    ).toThrow(reason);
    expect(f.snapshot()).toBe(before);
    undo();
  };
  const station = f.db.station.shipId.find(shipId);
  refused(
    () => f.db.station.id.update({ ...station, occupantId: characterId }),
    () => f.db.station.id.update(station),
    "pilot station is occupied",
  );
  const motion = f.db.shipWorldMotion.shipId.find(shipId);
  refused(
    () => f.db.shipWorldMotion.shipId.update({ ...motion, vx: 3 }),
    () => f.db.shipWorldMotion.shipId.update(motion),
    "ship is moving",
  );
  refused(
    () => undefined,
    () => undefined,
    "instance revision is 1, not 7",
    { expectedInstanceRevision: 7n },
  );
  refused(
    () => undefined,
    () => undefined,
    "source blueprint differs",
    { expectedSourceBlueprintSha256: FED_WREN_R2_PIN.blueprintSha256 },
  );
  const [binding] = f.db.instanceInventoryBinding.rows;
  const renamed = binding.placedObjectId.replace(
    "hold/cargo.standard.medium",
    "hold/cargo.standard.medium#9",
  );
  refused(
    () => {
      f.db.instanceInventoryBinding.delete(binding);
      f.db.instanceInventoryBinding.insert({
        ...binding,
        placedObjectId: renamed,
      });
    },
    () => {
      f.db.instanceInventoryBinding.placedObjectId.delete(renamed);
      f.db.instanceInventoryBinding.insert(binding);
    },
    "has no equivalent in the target revision",
  );
  f.db.character.insert({
    id: "passenger",
    owner: Identity.fromString("07".repeat(32)),
    name: "Guest",
    shipId,
    localX: 0,
    localY: 0,
    connected: false,
  });
  refused(
    () => undefined,
    () => f.db.character.id.delete("passenger"),
    "other characters are aboard",
  );
  refused(
    () =>
      f.db.shipInventoryGrant.insert({
        id: `${shipId}:guest:inventory.transfer`,
        shipId,
        owner: Identity.fromString(OWNER),
        granteeId: "guest",
        granteeOwner: Identity.fromString("07".repeat(32)),
        capability: "inventory.transfer",
        expiresMicros: 999_000_000n,
        revoked: false,
        revision: 1n,
      }),
    () =>
      f.db.shipInventoryGrant.id.delete(`${shipId}:guest:inventory.transfer`),
    "shipInventoryGrant",
  );
  // Only the deployment operator may upgrade.
  f.as(OWNER);
  expect(() =>
    upgradePrefabShip(f.ctx, upgradeArgs(shipId, FED_WREN_R3_PIN)),
  ).toThrow("Deployment operator required");
});

upgradeCase(FED_WREN_R4_PIN, 4);
upgradeCase(FED_WREN_R5_PIN, 5);
upgradeCase(FED_WREN_R6_PIN, 6);
upgradeCase(FED_WREN_R7_PIN, 7);

upgradeCase(FED_WREN_R8_PIN, 8);
upgradeCase(FED_WREN_R9_PIN, 9);

test(
  "r9 occupied EVA suit locker survives r10 upgrade with all item pins, grid positions, and updated bow pilot station",
  { timeout: 60_000 },
  () => {
    const { f, characterId, shipId } = liveWren(FED_WREN_R9_PIN, 9);
    stockShipCargo(f.ctx, {
      operationId: "stock-preserved-r9-suit",
      dryRun: false,
      characterId,
      shipId,
      socketKey: WREN_SUIT_LOCKER_SOCKET,
      containerName: "EVA suit locker",
      definitionIdsJson: JSON.stringify(CREW_WARDROBE_KITS["eva-suit"]),
    });
    const binding = {
      ...f.db.instanceInventoryBinding.rows.find((b: Row) =>
        b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
      ),
    };
    const inventory = heldInventory(f, shipId);
    // Existing r9 stays pinned before explicit upgrade.
    expect(f.db.constructionInstance.id.find(shipId).blueprintSha256).toBe(
      FED_WREN_R9_PIN.blueprintSha256,
    );
    upgradePrefabShip(f.ctx, upgradeArgs(shipId, FED_WREN_R9_PIN));
    expect(f.db.constructionInstance.id.find(shipId).blueprintSha256).toBe(
      FED_WREN_PIN.blueprintSha256,
    );
    expect(f.db.constructionInstance.id.find(shipId).blueprintId).toBe(
      "trusted-prefab:fed.s.wren:r10",
    );
    expect(heldInventory(f, shipId)).toEqual(inventory);
    expect(
      f.db.instanceInventoryBinding.rows.filter((b: Row) =>
        b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
      ),
    ).toEqual([binding]);
    // Authoritative pilot station moves cleanly to r10 bow helm ([0, 4.0] ship-local).
    const station = f.db.station.rows.find((s: Row) => s.shipId === shipId);
    expect([station.localX, station.localY]).toEqual([0, 4]);
  },
);

test(
  "r8 occupied EVA suit locker survives r10 upgrade with all item pins and grid positions",
  { timeout: 60_000 },
  () => {
    const { f, characterId, shipId } = liveWren(FED_WREN_R8_PIN, 8);
    f.db.shipGravityState.insert({
      shipId,
      enabled: false,
      revision: 3n,
      updatedMicros: 123000000n,
    });
    stockShipCargo(f.ctx, {
      operationId: "stock-preserved-r8-suit",
      dryRun: false,
      characterId,
      shipId,
      socketKey: WREN_SUIT_LOCKER_SOCKET,
      containerName: "EVA suit locker",
      definitionIdsJson: JSON.stringify(CREW_WARDROBE_KITS["eva-suit"]),
    });
    const binding = {
      ...f.db.instanceInventoryBinding.rows.find((b: Row) =>
        b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
      ),
    };
    const items = f.db.inventoryItem.rows
      .filter((i: Row) => i.containerId === binding.containerId)
      .map((i: Row) => ({ ...i }));
    expect(items).toHaveLength(CREW_WARDROBE_KITS["eva-suit"]!.length);
    const suitIds = new Set(items.map((i: Row) => i.id));
    const pins = f.db.inventoryItemPin.rows
      .filter((p: Row) => suitIds.has(p.itemId))
      .map((p: Row) => ({ ...p }));
    expect(pins).toHaveLength(items.length);
    const inventory = heldInventory(f, shipId);
    upgradePrefabShip(f.ctx, upgradeArgs(shipId, FED_WREN_R8_PIN));
    expect(heldInventory(f, shipId)).toEqual(inventory);
    expect(f.db.shipGravityState.shipId.find(shipId)).toMatchObject({
      enabled: false,
      revision: 3n,
    });
    const after = f.db.instanceInventoryBinding.rows.filter((b: Row) =>
      b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
    );
    expect(after).toEqual([binding]);
    expect(
      f.db.inventoryItem.rows.filter(
        (i: Row) => i.containerId === binding.containerId,
      ),
    ).toEqual(items);
    expect(
      f.db.inventoryItemPin.rows.filter((p: Row) => suitIds.has(p.itemId)),
    ).toEqual(pins);
    expect(
      f.db.inventoryContainerScope.rows.find(
        (s: Row) => s.rootContainerId === binding.containerId,
      ),
    ).toMatchObject({
      instanceId: shipId,
      instanceRevision: 2n,
      lifecycle: "active",
    });
  },
);

test(
  "authored Wayfarer profile1 gets working access in place without losing inventory or matching flight fitting UUIDs",
  HEAVY,
  () => {
    clearConstructionCollisionCache();
    const f = fixture();
    f.as(OWNER);
    const characterId = onboardNewCharacter(f.ctx, "Access qualification");
    f.as(SHIP_OPERATOR);
    const source = readShipPrefab(
      JSON.parse(
        readFileSync(
          new URL("../../content/src/wayfarer-prefab.v1.json", import.meta.url),
          "utf8",
        ),
      ),
    );
    const catalog = prefabComponentCatalogFor(
      FED_WAYFARER_R1_PIN.catalogRevision,
    );
    const template = trustedPrefabTemplateFor(source, catalog);
    expect(template.snapshot.sha256).toBe(FED_WAYFARER_R1_PIN.blueprintSha256);
    const { shipId, deckId } = installPrefabShip(
      f.ctx,
      f.db.character.id.find(characterId),
      { prefabId: source.id, pose: { kind: "berth" } },
      { template },
    );
    for (const container of f.db.inventoryContainer.rows)
      if (container.characterId === characterId) container.shipId = shipId;
    for (const socket of prefabCargoSockets(source, 0, catalog))
      issueEmptySocketStorage(f.ctx, shipId, socket.key, socket.designId);
    const inventory = heldInventory(f, shipId);
    const fittings = new Map(
      f.db.constructionFlightFitting.rows
        .filter((r: Row) => r.shipId === shipId)
        .map((r: Row) => [r.sourceDeviceId, r.id]),
    );
    const motion = { ...f.db.shipWorldMotion.shipId.find(shipId) };
    const args = {
      operationId: "upgrade-authored-access-0001",
      dryRun: true,
      shipId,
      expectedSourceBlueprintSha256: template.snapshot.sha256,
      expectedInstanceRevision: 1n,
      targetPrefabId: source.id,
      expectedTargetBlueprintSha256: FED_WAYFARER_PIN.blueprintSha256,
    };
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    upgradePrefabShip(f.ctx, {
      ...args,
      dryRun: false,
      operationId: "upgrade-authored-access-0002",
    });
    expect(heldInventory(f, shipId)).toEqual(inventory);
    expect(f.db.constructionDeck.id.find(deckId)?.instanceId).toBe(shipId);
    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_WAYFARER_PIN.blueprintSha256,
    });
    expect(
      JSON.parse(f.db.constructionInstance.id.find(shipId).documentJson).prefab
        .document.authoredGameplay.revision,
    ).toBe(3);
    for (const row of f.db.constructionFlightFitting.rows.filter(
      (r: Row) => r.shipId === shipId,
    ))
      if (fittings.has(row.sourceDeviceId))
        expect(row.id).toBe(fittings.get(row.sourceDeviceId));
    const after = f.db.shipWorldMotion.shipId.find(shipId);
    expect([after.x, after.y, after.heading]).toEqual([
      motion.x,
      motion.y,
      motion.heading,
    ]);
    const ledger = f.db.shipOperatorOperation.rows.length;
    upgradePrefabShip(f.ctx, {
      ...args,
      dryRun: false,
      operationId: "upgrade-authored-access-0002",
    });
    expect(f.db.shipOperatorOperation.rows.length).toBe(ledger);
  },
);

function furnishedWayfarer(dx = 0, customOverrides?: FurnishingOverrides) {
  clearConstructionCollisionCache();
  const f = fixture();
  f.as(OWNER);
  const characterId = onboardNewCharacter(
    f.ctx,
    "Furnishing migration qualification",
  );
  f.as(SHIP_OPERATOR);
  const source = readShipPrefab(
    JSON.parse(
      readFileSync(
        new URL("../../content/src/wayfarer-prefab.v1.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  const catalog = prefabComponentCatalogFor(
    FED_WAYFARER_R1_PIN.catalogRevision,
  );
  const template = trustedPrefabTemplateFor(source, catalog);
  const { shipId, deckId } = installPrefabShip(
    f.ctx,
    f.db.character.id.find(characterId),
    { prefabId: source.id, pose: { kind: "berth" } },
    { template },
  );
  const overrides = customOverrides ?? {
    Quarters_A_poster_planet: {
      dx,
      dy: 0,
      yaw: 0,
      snap: false,
      deleted: false,
    },
  };
  const furnishing = {
    shipId,
    revision: 31n,
    overridesJson: JSON.stringify(overrides),
  };
  f.db.shipFurnishingState.insert(furnishing);
  for (const c of f.db.inventoryContainer.rows)
    if (c.characterId === characterId) c.shipId = shipId;
  for (const socket of prefabCargoSockets(source, 0, catalog, overrides))
    issueEmptySocketStorage(f.ctx, shipId, socket.key, socket.designId);
  const args = {
    operationId: "furnished-wayfarer-dryrun-0001",
    dryRun: true,
    shipId,
    expectedSourceBlueprintSha256: template.snapshot.sha256,
    expectedInstanceRevision: 1n,
    targetPrefabId: source.id,
    expectedTargetBlueprintSha256: FED_WAYFARER_PIN.blueprintSha256,
  };
  return { f, characterId, shipId, deckId, furnishing, overrides, args };
}

test(
  "native refit carries nonempty furnishing state through effective sockets/collision, preserving UUIDs and chosen plan",
  HEAVY,
  () => {
    const { f, shipId, furnishing, overrides, args } = furnishedWayfarer();
    const inventory = heldInventory(f, shipId);
    const fittings = f.db.constructionFlightFitting.rows.map((r: Row) => [
      r.sourceDeviceId,
      r.id,
    ]);
    const station = f.db.station.shipId.find(shipId).id;
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    expect(plan.furnishingState).toMatchObject({
      present: true,
      sourceRevision: { $bigint: "31" },
      targetRevision: { $bigint: "31" },
      overrideCount: 1,
      sourceOverridesJson: furnishing.overridesJson,
      targetOverridesJson: furnishing.overridesJson,
      rebasedKeys: [],
      relocatedKeys: [],
      qualified: true,
      preservedUnchanged: true,
    });
    upgradePrefabShip(f.ctx, {
      ...args,
      dryRun: false,
      operationId: "furnished-wayfarer-apply-0001",
      fromDryRunOperationId: args.operationId,
    });
    expect(f.db.shipFurnishingState.shipId.find(shipId)).toEqual(furnishing);
    expect(heldInventory(f, shipId)).toEqual(inventory);
    expect(f.db.station.shipId.find(shipId).id).toBe(station);
    for (const [sourceDeviceId, id] of fittings)
      expect(
        f.db.constructionFlightFitting.rows.find(
          (r: Row) => r.sourceDeviceId === sourceDeviceId,
        )?.id,
      ).toBe(id);
    const target = trustedPrefabTemplate("fed.m.wayfarer").prefab;
    const targetSockets = prefabCargoSockets(
      target,
      0,
      prefabComponentCatalogFor(FED_WAYFARER_PIN.catalogRevision),
      overrides,
    );
    for (const socket of targetSockets) {
      const planned = plan.sockets.find((s: Row) => s.socketKey === socket.key);
      const c = f.db.inventoryContainer.id.find(planned.containerId);
      expect([c.localX, c.localY]).toEqual(socket.centreM);
      const scope = f.db.inventoryContainerScope.containerId.find(c.id);
      expect([scope.accessX, scope.accessY, scope.accessZ]).toEqual(
        planned.toAccessM,
      );
      const frame = constructionCollision(
        f.ctx,
        f.db.constructionInstance.id.find(shipId),
        scope.deckId,
      );
      expect(
        canOccupyDeck(
          frame,
          {
            shipId,
            deckId: scope.deckId,
            position: [scope.accessX, scope.accessY],
          },
          0.3,
        ),
      ).toBe(true);
    }
  },
);

test(
  "unsafe nonempty furnishing target refuses before any authoritative apply writes",
  HEAVY,
  () => {
    const { f, shipId, args } = furnishedWayfarer();
    const row = f.db.shipFurnishingState.shipId.find(shipId);
    f.db.shipFurnishingState.shipId.update({
      ...row,
      overridesJson: JSON.stringify({
        Cargo_crate_white_blue: {
          dx: 32,
          dy: 0,
          yaw: 0,
          snap: false,
          deleted: false,
        },
      }),
    });
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(
      plan.refusals.some(
        (r: string) =>
          r.startsWith("furnishing carry-over unsafe:") ||
          r === "target prefab spawn is not standable",
      ),
    ).toBe(true);
    const before = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...args,
        dryRun: false,
        operationId: "furnished-wayfarer-refused-0001",
        fromDryRunOperationId: args.operationId,
      }),
    ).toThrow();
    expect(f.snapshot()).toBe(before);
  },
);

test(
  "chosen furnishing dry-run rejects changed state at unchanged construction revision",
  HEAVY,
  () => {
    const { f, shipId, args } = furnishedWayfarer();
    upgradePrefabShip(f.ctx, args);
    expect(
      JSON.parse(
        f.db.shipOperatorOperation.operationId.find(args.operationId)
          .summaryJson,
      ).refusals,
    ).toEqual([]);
    const row = f.db.shipFurnishingState.shipId.find(shipId);
    f.db.shipFurnishingState.shipId.update({
      ...row,
      revision: row.revision + 1n,
    });
    const before = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...args,
        dryRun: false,
        operationId: "furnished-wayfarer-stale-0001",
        fromDryRunOperationId: args.operationId,
      }),
    ).toThrow("Furnishing state changed since the chosen dry-run");
    expect(f.snapshot()).toBe(before);
    expect(f.db.constructionInstance.id.find(shipId).revision).toBe(1n);
  },
);

test(
  "mapped furnishing migration archives one row revision and preserves absolute placement without losing any override",
  HEAVY,
  () => {
    const source: FurnishingOverrides = {
      Quarters_A_poster_planet: {
        dx: 0,
        dy: 0,
        yaw: 0,
        snap: false,
        deleted: false,
      },
      Hydroponics_cabinet_dark: {
        dx: 0.6,
        dy: -0.5,
        yaw: 0,
        snap: true,
        deleted: false,
      },
    };
    const { f, shipId, args } = furnishedWayfarer(0.05, source);
    const original = f.db.shipFurnishingState.shipId.find(shipId);
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    const migration = plan.furnishingState;
    expect(migration.sourceRevision).toEqual({ $bigint: "31" });
    expect(migration.targetRevision).toEqual({ $bigint: "32" });
    expect(migration.rebasedKeys).toEqual(["Hydroponics_cabinet_dark"]);
    expect(migration.relocatedKeys).toEqual([]);
    const target = JSON.parse(migration.targetOverridesJson);
    expect(target).toEqual({
      ...source,
      Hydroponics_cabinet_dark: {
        ...source.Hydroponics_cabinet_dark,
        dx: 0,
        dy: 0,
      },
    });
    const inventory = heldInventory(f, shipId);
    upgradePrefabShip(f.ctx, {
      ...args,
      dryRun: false,
      operationId: "furnished-mapped-apply-0001",
      fromDryRunOperationId: args.operationId,
    });
    expect(f.db.shipFurnishingState.shipId.find(shipId)).toEqual({
      ...original,
      revision: 32n,
      overridesJson: migration.targetOverridesJson,
    });
    expect(heldInventory(f, shipId)).toEqual(inventory);
    const archived = f.db.shipWipeArchive.rows.filter(
      (r: Row) => r.tableName === "shipFurnishingState",
    );
    expect(archived).toHaveLength(1);
    expect(JSON.parse(archived[0].rowJson)).toMatchObject({
      overridesJson: original.overridesJson,
      revision: { $bigint: "31" },
    });
  },
);

test.each(["raw-json", "row-removed"])(
  "chosen dry-run rejects furnishing %s changes even at the same construction revision",
  HEAVY,
  (mode) => {
    const { f, shipId, args } = furnishedWayfarer();
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    const row = f.db.shipFurnishingState.shipId.find(shipId);
    if (mode === "row-removed") f.db.shipFurnishingState.shipId.delete(shipId);
    else
      f.db.shipFurnishingState.shipId.update({
        ...row,
        overridesJson: row.overridesJson + " ",
      });
    const before = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...args,
        dryRun: false,
        operationId: "furnished-stale-state-apply-0001",
        fromDryRunOperationId: args.operationId,
      }),
    ).toThrow(/changed since the chosen dry-run/);
    expect(f.snapshot()).toBe(before);
  },
);

test(
  "a furnishing upgrade refuses missing or another principal's chosen dry-run before any authoritative writes",
  HEAVY,
  () => {
    const { f, args } = furnishedWayfarer();
    upgradePrefabShip(f.ctx, args);
    const apply = {
      ...args,
      dryRun: false,
      operationId: "furnished-wrong-plan-apply-0001",
    };
    const before = f.snapshot();
    expect(() => upgradePrefabShip(f.ctx, apply)).toThrow(
      /chosen matching operator dry-run/,
    );
    expect(f.snapshot()).toBe(before);
    const prior = f.db.shipOperatorOperation.operationId.find(args.operationId);
    f.db.shipOperatorOperation.operationId.update({
      ...prior,
      principal: Identity.fromString(OWNER),
    });
    const unauthorized = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...apply,
        fromDryRunOperationId: args.operationId,
      }),
    ).toThrow(/chosen matching operator dry-run/);
    expect(f.snapshot()).toBe(unauthorized);
  },
);

test.each(["socket-approach", "ground-drop", "inventory-grid"])(
  "chosen furnishing dry-run rejects changed %s effects before writes",
  HEAVY,
  (mode) => {
    const { f, shipId, args } = furnishedWayfarer();
    let ground: Row | undefined;
    if (mode === "ground-drop") {
      const base = f.db.inventoryContainer.rows[0];
      ground = {
        ...base,
        id: "ground-plan-container",
        shipId,
        characterId: undefined,
        parentItemId: undefined,
        carried: false,
        localX: 0,
        localY: 0,
      };
      f.db.inventoryContainer.insert(ground);
      f.db.storageBinding.insert({
        id: "ground-plan-storage",
        containerId: ground!.id,
        placementId: "ground:qualification",
      });
    }
    if (mode === "inventory-grid") {
      const root = f.db.instanceInventoryBinding.rows.find(
        (b: Row) => b.instanceId === shipId,
      ).containerId;
      const item = {
        ...f.db.inventoryItem.rows[0],
        id: "chosen-plan-grid-item",
        containerId: root,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
      };
      f.db.inventoryItem.insert(item);
      f.db.inventoryItemMembership.insert({
        itemId: item.id,
        revision: 1n,
        containerId: root,
        rootContainerId: root,
        rootCharacterId: "",
      });
    }
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    if (mode === "socket-approach") {
      const scope = f.db.inventoryContainerScope.rows.find(
        (r: Row) => r.rootKind === "instance",
      );
      f.db.inventoryContainerScope.containerId.update({
        ...scope,
        accessX: scope.accessX + 0.01,
      });
    } else if (mode === "ground-drop")
      f.db.inventoryContainer.id.update({ ...ground, localX: 0.01 });
    else {
      const item = f.db.inventoryItem.id.find("chosen-plan-grid-item");
      expect(item).toBeTruthy();
      f.db.inventoryItem.id.update({ ...item, x: item.x + 1 });
    }
    const before = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...args,
        dryRun: false,
        operationId: "furnished-effects-stale-apply-0001",
        fromDryRunOperationId: args.operationId,
      }),
    ).toThrow(/target effects changed since the chosen dry-run/);
    expect(f.snapshot()).toBe(before);
  },
);

test(
  "current chamber profile upgrades to hull fields preserving inventory, fittings and furnishing state",
  HEAVY,
  async () => {
    clearConstructionCollisionCache();
    const { WAYFARER_ACCESS_SOURCE: source } =
      await import("@sidereal/content/wayfarer-access-profile");
    const f = fixture();
    f.as(OWNER);
    const characterId = onboardNewCharacter(f.ctx, "Field refit qualification");
    f.as(SHIP_OPERATOR);
    const catalog = prefabComponentCatalogFor(
      FED_WAYFARER_R2_PIN.catalogRevision,
    );
    const template = trustedPrefabTemplateFor(source, catalog);
    expect(template.snapshot.sha256).toBe(FED_WAYFARER_R2_PIN.blueprintSha256);
    const { shipId, deckId } = installPrefabShip(
      f.ctx,
      f.db.character.id.find(characterId),
      { prefabId: source.id, pose: { kind: "berth" } },
      { template },
    );
    for (const container of f.db.inventoryContainer.rows)
      if (container.characterId === characterId) container.shipId = shipId;
    for (const socket of prefabCargoSockets(source, 0, catalog))
      issueEmptySocketStorage(f.ctx, shipId, socket.key, socket.designId);
    const furnishing = {
      shipId,
      revision: 12n,
      overridesJson: JSON.stringify({
        Quarters_A_poster_planet: {
          dx: 0,
          dy: 0,
          yaw: 0,
          snap: false,
          deleted: false,
        },
      }),
    };
    f.db.shipFurnishingState.insert(furnishing);
    const inventory = heldInventory(f, shipId);
    const fittings = new Map(
      f.db.constructionFlightFitting.rows
        .filter((r: Row) => r.shipId === shipId)
        .map((r: Row) => [r.sourceDeviceId, r.id]),
    );
    const motion = { ...f.db.shipWorldMotion.shipId.find(shipId) };
    const args = {
      operationId: "field-door-r2-dryrun",
      dryRun: true,
      shipId,
      expectedSourceBlueprintSha256: FED_WAYFARER_R2_PIN.blueprintSha256,
      expectedInstanceRevision: 1n,
      targetPrefabId: source.id,
      expectedTargetBlueprintSha256: FED_WAYFARER_PIN.blueprintSha256,
    };
    upgradePrefabShip(f.ctx, args);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    expect(plan.furnishingState.preservedUnchanged).toBe(true);
    upgradePrefabShip(f.ctx, {
      ...args,
      operationId: "field-door-r2-apply",
      dryRun: false,
      fromDryRunOperationId: args.operationId,
    });
    expect(f.db.shipFurnishingState.shipId.find(shipId)).toEqual(furnishing);
    expect(heldInventory(f, shipId)).toEqual(inventory);
    expect(f.db.constructionDeck.id.find(deckId).instanceId).toBe(shipId);
    const after = JSON.parse(
      f.db.constructionInstance.id.find(shipId).documentJson,
    ).prefab.document;
    expect(after.authoredGameplay.revision).toBe(3);
    expect(
      after.logic.devices.some((d: Row) => d.kind === "airlock-controller"),
    ).toBe(false);
    for (const row of f.db.constructionFlightFitting.rows.filter(
      (r: Row) => r.shipId === shipId,
    ))
      if (fittings.has(row.sourceDeviceId))
        expect(row.id).toBe(fittings.get(row.sourceDeviceId));
    const finalMotion = f.db.shipWorldMotion.shipId.find(shipId);
    expect([finalMotion.x, finalMotion.y, finalMotion.heading]).toEqual([
      motion.x,
      motion.y,
      motion.heading,
    ]);
  },
);

test(
  "Marauder r4 upgrades to working hatches and keeps what is on board (#527)",
  HEAVY,
  () => {
    clearConstructionCollisionCache();
    const f = fixture(120_000);
    f.as(OWNER);
    const characterId = onboardNewCharacter(f.ctx, "Marauder qualification");
    f.as(SHIP_OPERATOR);
    const source = structuredClone(
      trustedPrefabTemplate(RJ_MARAUDER_PIN.prefabId).prefab,
    );
    source.revision = 4;
    delete source.logic;
    source.edges.find((e) => e.id === "d-cargo")!.type = "door.standard";
    const plate = source.volumes.find((v) => v.id === "plate-s")!;
    Object.assign(
      plate,
      volume(
        "plate-s",
        "plate",
        "wing",
        polygonTiles([
          [6, -2],
          [10, -2],
          [12, 0],
          [6, 0],
        ]),
      ),
    );
    const catalog = prefabComponentCatalogFor(
      RJ_MARAUDER_R4_PIN.catalogRevision,
    );
    const template = trustedPrefabTemplateFor(source, catalog);
    expect(template.snapshot.sha256).toBe(RJ_MARAUDER_R4_PIN.blueprintSha256);
    const { shipId } = installPrefabShip(
      f.ctx,
      f.db.character.id.find(characterId),
      { prefabId: source.id, pose: { kind: "berth" } },
      { template },
    );
    expect(shipPrefabBinding(f.ctx.db, shipId)!.logic).toBeNull();
    for (const socket of prefabCargoSockets(source, 0, catalog, {}))
      issueEmptySocketStorage(f.ctx, shipId, socket.key, socket.designId);
    const inventory = heldInventory(f, shipId);
    const args = upgradeArgs(shipId, RJ_MARAUDER_R4_PIN, {
      operationId: "marauder-r5-dryrun",
      dryRun: true,
      targetPrefabId: source.id,
      expectedTargetBlueprintSha256: RJ_MARAUDER_PIN.blueprintSha256,
    });
    upgradePrefabShip(f.ctx, args);
    const summary = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(summary.refusals).toEqual([]);
    upgradePrefabShip(f.ctx, {
      ...args,
      dryRun: false,
      operationId: "marauder-r5-apply",
      fromDryRunOperationId: args.operationId,
    });
    expect(heldInventory(f, shipId)).toEqual(inventory);
    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: RJ_MARAUDER_PIN.blueprintSha256,
    });
    // The hold is a lock now: a button shuts its inner door and opens the hull.
    const binding = shipPrefabBinding(f.ctx.db, shipId)!;
    expect(openExteriorDoors(f.ctx.db, binding).size).toBe(0);
    const panel = binding.logic!.panels.find(
      (p) => p.deviceId === "cargo-inside",
    )!;
    f.as(OWNER);
    f.db.character.id.update({
      ...f.db.character.id.find(characterId),
      shipId,
      connected: true,
      localX: panel.front[0],
      localY: panel.front[1],
    });
    pressShipButton(f.ctx, { shipId, deviceId: panel.deviceId }, () => false);
    f.ctx.timestamp.microsSinceUnixEpoch += 3_000_000n;
    stepShipLogic(f.ctx);
    expect([...openExteriorDoors(f.ctx.db, binding)]).toEqual(["cargo-door"]);
  },
);

test.each([false, true])(
  "Bastion r4 upgrades with both cargo wings and a clear EVA exit (moved crate %s)",
  HEAVY,
  (moved) => {
    clearConstructionCollisionCache();
    // Keep this instance distinct from the Wren/Wayfarer logic binding cache.
    const f = fixture(moved ? 110_000 : 100_000);
    f.as(OWNER);
    const characterId = onboardNewCharacter(f.ctx, "Bastion qualification");
    f.as(SHIP_OPERATOR);
    const source = structuredClone(
      trustedPrefabTemplate(FED_BASTION_PIN.prefabId).prefab,
    );
    source.revision = 4;
    delete source.logic;
    source.volumes.splice(
      0,
      1,
      volume(
        "hull",
        "hull",
        "deck",
        polygonTiles([
          [0, 0],
          [30, 0],
          [36, 3],
          [36, 9],
          [30, 12],
          [0, 12],
        ]),
        { spine: true },
      ),
      volume(
        "pod-s",
        "hull",
        "pod",
        polygonTiles([
          [6, -4],
          [21, -4],
          [25, 0],
          [6, 0],
        ]),
        { logo: false },
      ),
      volume(
        "pod-p",
        "hull",
        "pod",
        polygonTiles([
          [6, 12],
          [25, 12],
          [21, 16],
          [6, 16],
        ]),
        { logo: false },
      ),
    );
    source.rooms = source.rooms.filter((r) => !r.cargoGrid);
    source.edges = source.edges.filter((e) => !e.id.startsWith("d-cargo-"));
    const quarters = source.edges.find((e) => e.id === "d-q1")!;
    quarters.a = [7, 7];
    quarters.b = [9, 7];
    source.mounts.find((m) => m.id === "bunk-1")!.at = [6.5, 10.5];
    const hydro = source.edges.find((e) => e.id === "d-hydro")!;
    hydro.a = [18, 7];
    hydro.b = [20, 7];
    expect(prefabCargoGrids(source)).toEqual([]);
    const catalog = prefabComponentCatalogFor(
      FED_BASTION_R4_PIN.catalogRevision,
    );
    const template = trustedPrefabTemplateFor(source, catalog);
    expect(template.snapshot.sha256).toBe(FED_BASTION_R4_PIN.blueprintSha256);
    const { shipId, deckId } = installPrefabShip(
      f.ctx,
      f.db.character.id.find(characterId),
      { prefabId: source.id, pose: { kind: "berth" } },
      { template },
    );
    for (const c of f.db.inventoryContainer.rows)
      if (c.characterId === characterId) c.shipId = shipId;
    const previous: FurnishingOverrides = moved
      ? {
          "cargo:1": {
            dx: 2.5,
            dy: 1.5,
            yaw: 0,
            snap: true,
            deleted: false,
            lift: 0,
          },
        }
      : {};
    if (moved)
      f.db.shipFurnishingState.insert({
        shipId,
        revision: 1n,
        overridesJson: JSON.stringify(previous),
      });
    const beforeSockets = prefabCargoSockets(source, 0, catalog, previous);
    for (const socket of beforeSockets)
      issueEmptySocketStorage(f.ctx, shipId, socket.key, socket.designId);
    const inventory = heldInventory(f, shipId);
    const args = upgradeArgs(shipId, FED_BASTION_R4_PIN, {
      operationId: "bastion-r5-dryrun",
      dryRun: true,
      targetPrefabId: source.id,
      expectedTargetBlueprintSha256: FED_BASTION_PIN.blueprintSha256,
    });
    upgradePrefabShip(f.ctx, args);
    const summary = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(args.operationId).summaryJson,
    );
    expect(summary.refusals).toEqual([]);
    upgradePrefabShip(f.ctx, {
      ...args,
      dryRun: false,
      operationId: "bastion-r5-apply",
      fromDryRunOperationId: args.operationId,
    });
    expect(heldInventory(f, shipId)).toEqual(inventory);
    const instance = f.db.constructionInstance.id.find(shipId);
    expect(instance).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_BASTION_PIN.blueprintSha256,
    });
    expect(f.db.constructionDeck.id.find(deckId).instanceId).toBe(shipId);
    const binding = shipPrefabBinding(f.ctx.db, shipId)!;
    if (moved) {
      const saved = f.db.shipFurnishingState.shipId.find(shipId);
      const afterSockets = prefabCargoSockets(
        binding.doc,
        0,
        catalog,
        JSON.parse(saved.overridesJson),
      );
      const original = beforeSockets.find((s) => s.sourceId === "cargo:1")!;
      const current = afterSockets.find((s) => s.key === original.key)!;
      expect(current.centreM[0]).toBeCloseTo(original.centreM[0], 6);
      expect(current.centreM[1]).toBeCloseTo(original.centreM[1], 6);
    }
    const floor = constructionCollision(f.ctx, instance, deckId);
    const toShip = prefabToShipMetres(binding.doc);
    const grids = prefabCargoGrids(binding.doc);
    expect(grids).toEqual([
      { room: "cargo-s", deck: 0, rect: [7, -3.5, 17, -1.5] },
      { room: "cargo-p", deck: 0, rect: [7, 13.5, 20, 15.5] },
    ]);
    for (const {
      rect: [x0, y0, x1, y1],
    } of grids) {
      for (let x = x0 + 0.25; x < x1; x += 0.5)
        for (let y = y0 + 0.25; y < y1; y += 0.5)
          expect(
            canOccupyDeck(
              floor,
              { shipId, deckId, position: toShip([x, y]) },
              0.3,
            ),
            `grid ${x},${y}`,
          ).toBe(true);
    }
    // Walk from the central corridor through both doors, along each aisle and onto its grid.
    const follow = (
      start: [number, number],
      ...waypoints: [number, number][]
    ) => {
      let position = toShip(start);
      for (const point of waypoints) {
        const target = toShip(point);
        const step = sweepDeckCircle(
          floor,
          { shipId, deckId, position },
          [target[0] - position[0], target[1] - position[1]],
          0.3,
        );
        expect(step.position[0], JSON.stringify(point)).toBeCloseTo(
          target[0],
          4,
        );
        expect(step.position[1], JSON.stringify(point)).toBeCloseTo(
          target[1],
          4,
        );
        position = [...step.position];
      }
    };
    follow([14, 6], [14, -0.75], [7.5, -0.75], [7.5, -3], [16.5, -3]);
    follow([20, 6], [20, 12.75], [7.5, 12.75], [7.5, 15], [19.5, 15]);
    // The aft cabin's new approach passes between the fuel tank and the bulkhead.
    follow([9.4, 6], [9.4, 10.55], [7.5, 10.55]);
    const hatch = binding.eva.entries.find((e) => e.id === "lock")!;
    const walk = () =>
      sweepDeckCircle(
        constructionCollision(f.ctx, instance, deckId),
        { shipId, deckId, position: [0, hatch.hatch[1]] },
        [7, 0],
        0.3,
      ).position;
    const threshold = walk();
    expect(threshold[0]).toBeCloseTo(hatch.hatch[0] - 0.3, 4);
    expect(
      evaExitThrough(
        binding.eva,
        threshold,
        hatch.normal,
        openExteriorDoors(f.ctx.db, binding),
      ),
    ).toBeUndefined();
    for (const panel of binding.logic!.panels) {
      if (panel.side === "exterior")
        expect(evaBodyBlocked(binding.eva, panel.front, new Set())).toBe(false);
      else
        expect(
          canOccupyDeck(
            constructionCollision(f.ctx, instance, deckId),
            { shipId, deckId, position: panel.front },
            0.3,
          ),
        ).toBe(true);
    }
    const actor = () => f.db.character.id.find(characterId);
    f.as(OWNER);
    const panel = binding.logic!.panels.find(
      (p) => p.deviceId === "btn-lock-in",
    )!;
    f.db.character.id.update({
      ...actor(),
      connected: true,
      localX: panel.front[0],
      localY: panel.front[1],
    });
    pressShipButton(f.ctx, { shipId, deviceId: panel.deviceId }, () => false);
    expect(walk()[0]).toBeLessThan(1);
    f.ctx.timestamp.microsSinceUnixEpoch += 3_000_000n;
    stepShipLogic(f.ctx);
    const open = openExteriorDoors(f.ctx.db, binding);
    expect(evaExitThrough(binding.eva, threshold, hatch.normal, open)?.id).toBe(
      "lock",
    );
    f.db.character.id.update({
      ...actor(),
      localX: threshold[0],
      localY: threshold[1],
    });
    expect(tryStepOut(f.ctx, actor(), { dx: 1, dy: 0 })).toBe(true);
    expect(
      f.db.constructionLocation.characterId.find(characterId),
    ).toBeUndefined();
    expect(f.db.evaBody.characterId.find(characterId)).toMatchObject({
      phase: "local",
      anchorShipId: shipId,
      localX: threshold[0],
      localY: threshold[1],
    });
    for (let i = 0; i <= 60; i++)
      expect(
        evaBodyBlocked(
          binding.eva,
          [threshold[0] + i / 10, threshold[1]],
          open,
        ),
      ).toBe(false);
  },
);

test(
  "explicit Bastion repair refit retains every installed device and adds one powered large roof bay",
  HEAVY,
  () => {
    clearConstructionCollisionCache();
    const f = fixture(165_000);
    f.as(OWNER);
    const characterId = onboardNewCharacter(f.ctx, "Repair trial");
    f.as(SHIP_OPERATOR);
    const prefabId = FED_BASTION_PIN.prefabId;
    const { shipId, deckId } = installPrefabShip(
      f.ctx,
      f.db.character.id.find(characterId),
      { prefabId, pose: { kind: "berth" } },
    );
    for (const c of f.db.inventoryContainer.rows)
      if (c.characterId === characterId) c.shipId = shipId;
    const original = [...f.db.shipPowerDevice.by_ship.filter(shipId)];
    expect(original.length).toBeGreaterThan(0);
    const stock = heldInventory(f, shipId);
    const args = upgradeArgs(shipId, FED_BASTION_PIN, {
      operationId: "repair-r6-plan",
      dryRun: true,
      targetPrefabId: prefabId,
      expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    upgradePrefabShip(f.ctx, args);
    expect(
      JSON.parse(
        f.db.shipOperatorOperation.operationId.find(args.operationId)
          .summaryJson,
      ).refusals,
    ).toEqual([]);
    const apply = {
      ...args,
      dryRun: false,
      operationId: "repair-r6-apply",
      fromDryRunOperationId: args.operationId,
    };
    upgradePrefabShip(f.ctx, apply);
    upgradePrefabShip(f.ctx, apply);
    expect(heldInventory(f, shipId)).toEqual(stock);
    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    expect(f.db.constructionDeck.id.find(deckId).instanceId).toBe(shipId);
    const devices = [...f.db.shipPowerDevice.by_ship.filter(shipId)];
    expect(devices).toHaveLength(original.length + 1);
    expect(devices).toEqual(expect.arrayContaining(original));
    expect(
      devices.find((d) => d.mountId === "mount:repair")?.definition,
    ).toContain("/drone-bay.lg@");
    expect(trustedPrefabTemplate(prefabId).prefab.revision).toBe(5);
  },
);

/** Place a Bastion r5 with a floor crate, stacked crate, half-full propellant tank, and stocked suit locker (#432). */
function bastionWithPlacedCargo(sequence = 175_000) {
  clearConstructionCollisionCache();
  const f = fixture(sequence);
  f.as(OWNER);
  const characterId = onboardNewCharacter(f.ctx, "Cargo upgrade trial");
  f.as(SHIP_OPERATOR);
  const prefabId = FED_BASTION_PIN.prefabId;
  const { shipId, deckId } = installPrefabShip(
    f.ctx,
    f.db.character.id.find(characterId),
    { prefabId, pose: { kind: "berth" } },
  );
  for (const c of f.db.inventoryContainer.rows)
    if (c.characterId === characterId) c.shipId = shipId;
  f.as(OWNER);
  f.db.authSession.insert({
    id: "owner-game",
    owner: Identity.fromString(OWNER),
    game: true,
    expiresMicros: 10n ** 18n,
  });
  f.db.character.id.update({
    ...f.db.character.id.find(characterId),
    connected: true,
  });
  // 1. Floor crate + 2. Stacked crate directly on top on the starboard cargo grid.
  placeCargoContainer(f.ctx, {
    shipId,
    deckId,
    sizeClass: "cargo-crate-medium",
    x: 8,
    y: -3,
    quarterTurns: 0,
    label: "Base crate",
    expectedRevision: f.db.ship.id.find(shipId).revision,
    operationId: "base-crate-1",
  });
  placeCargoContainer(f.ctx, {
    shipId,
    deckId,
    sizeClass: "cargo-crate-flat",
    x: 8,
    y: -3,
    quarterTurns: 0,
    label: "Stacked flat crate",
    expectedRevision: f.db.ship.id.find(shipId).revision,
    operationId: "stacked-crate-1",
  });
  const baseCrate = f.db.shipCargoContainer.rows.find(
    (c: Row) => c.label === "Base crate",
  );
  const stackedCrate = f.db.shipCargoContainer.rows.find(
    (c: Row) => c.label === "Stacked flat crate",
  );
  expect(baseCrate.baseZM).toBe(0);
  expect(stackedCrate.baseZM).toBeGreaterThan(0);

  // 3. Partially filled finite suit propellant tank in the airlock.
  const tankId = f.ctx.newUuidV4().toString();
  const tankSpec = cargoContainerSpec("suit-propellant-tank")!;
  const tankSize = cargoFootprintForRotation(tankSpec, 1)!;
  const tankPlaced = resolveShipLocalCargoPlacement(f.ctx, {
    containerId: tankId,
    shipId,
    deckId,
    x: 24,
    y: 4,
    width: tankSize.width,
    height: tankSize.height,
    baseZM: 0,
    heightM: tankSpec.heightM,
    quarterTurns: 1,
    existingOnDeck: [...f.db.shipCargoContainer.by_ship.filter(shipId)],
  });
  f.db.shipCargoContainer.insert({
    id: tankId,
    shipId,
    deckId,
    sizeClass: "suit-propellant-tank",
    x: 24,
    y: 4,
    baseZM: 0,
    quarterTurns: 1,
    label: "Suit propellant tank",
    revision: 3n,
    updatedMicros: 123000000n,
  });
  f.db.inventoryContainer.insert({
    id: tankId,
    characterId: "",
    parentItemId: "",
    kind: "liquid",
    name: "Suit propellant tank",
    width: tankSpec.gridWidth,
    height: tankSpec.gridHeight,
    maxMassKg: tankSpec.maxMassKg,
    capacityLitres: tankSpec.reservoir!.capacityLitres,
    amountLitres: 73.5,
    liquidType: tankSpec.reservoir!.liquidType,
    shipId,
    localX: tankPlaced.centreM[0],
    localY: tankPlaced.centreM[1],
    carried: false,
  });
  f.db.inventoryContainerScope.insert({
    containerId: tankId,
    rootContainerId: tankId,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: shipId,
    deckId,
    placedObjectId: `cargo:${tankId}`,
    instanceRevision: 1n,
    definitionRevision: "cargo-container:suit-propellant-tank",
    accessX: tankPlaced.accessPointM[0],
    accessY: tankPlaced.accessPointM[1],
    accessZ: tankPlaced.accessPointM[2],
    lifecycle: "active",
    revision: 1n,
  });

  // 4. Stocked wall suit locker with slot policy along the airlock aft wall.
  const lockerId = f.ctx.newUuidV4().toString();
  const lockerSpec = cargoContainerSpec("suit-locker-wall")!;
  const lockerSize = cargoFootprintForRotation(lockerSpec, 3)!;
  const lockerPlaced = resolveShipLocalCargoPlacement(f.ctx, {
    containerId: lockerId,
    shipId,
    deckId,
    x: 21,
    y: 3,
    width: lockerSize.width,
    height: lockerSize.height,
    baseZM: 0,
    heightM: lockerSpec.heightM,
    quarterTurns: 3,
    existingOnDeck: [...f.db.shipCargoContainer.by_ship.filter(shipId)],
  });
  f.db.shipCargoContainer.insert({
    id: lockerId,
    shipId,
    deckId,
    sizeClass: "suit-locker-wall",
    x: 21,
    y: 3,
    baseZM: 0,
    quarterTurns: 3,
    label: "Suit locker 1",
    revision: 2n,
    updatedMicros: 123000000n,
  });
  const lockerContainer = {
    id: lockerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Suit locker 1",
    width: lockerSpec.gridWidth,
    height: lockerSpec.gridHeight,
    maxMassKg: lockerSpec.maxMassKg,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId,
    localX: lockerPlaced.centreM[0],
    localY: lockerPlaced.centreM[1],
    carried: false,
  };
  const lockerScopeBase = {
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: shipId,
    deckId,
    placedObjectId: `cargo:${lockerId}`,
    instanceRevision: 1n,
    definitionRevision: "cargo-container:suit-locker-wall",
    accessX: lockerPlaced.accessPointM[0],
    accessY: lockerPlaced.accessPointM[1],
    accessZ: lockerPlaced.accessPointM[2],
    lifecycle: "active",
  };
  f.db.inventoryContainer.insert(lockerContainer);
  f.db.inventoryContainerScope.insert({
    ...lockerScopeBase,
    containerId: lockerId,
    rootContainerId: lockerId,
    revision: 1n,
  });
  const policy = buildSuitLockerPolicy("suit-locker-glass");
  f.db.inventoryContainerSlotPolicy.insert({
    containerId: lockerId,
    instanceId: shipId,
    fixtureKind: policy.policy.fixtureKind,
    policyJson: JSON.stringify(policy.policy),
    revision: 1n,
  });
  const defs = itemDefinitions(f.ctx);
  insertShipStock(f.ctx, defs, lockerContainer, lockerScopeBase, [
    {
      definitionId: CREW_WARDROBE_KITS["eva-suit"]![0]!,
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    },
  ]);
  f.as(SHIP_OPERATOR);
  return {
    f,
    shipId,
    deckId,
    prefabId,
    baseCrateId: baseCrate.id as string,
    stackedCrateId: stackedCrate.id as string,
    tankId,
    lockerId,
  };
}

test(
  "compatible prefab upgrade preserves placed crates, stacked supports, finite tank fluids, and locker slot policy (#432)",
  HEAVY,
  () => {
    const {
      f,
      shipId,
      deckId,
      prefabId,
      baseCrateId,
      stackedCrateId,
      tankId,
      lockerId,
    } = bastionWithPlacedCargo(175_000);
    const cargoBefore = f.db.shipCargoContainer.rows.map((r: Row) => ({
      ...r,
    }));
    const policyBefore = {
      ...f.db.inventoryContainerSlotPolicy.containerId.find(lockerId),
    };
    const inventoryBefore = heldInventory(f, shipId);
    const dryArgs = upgradeArgs(shipId, FED_BASTION_PIN, {
      operationId: "cargo-upgrade-dry-1",
      dryRun: true,
      targetPrefabId: prefabId,
      expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    const beforeDry = f.snapshot(["shipOperatorOperation"]);
    upgradePrefabShip(f.ctx, dryArgs);
    expect(f.snapshot(["shipOperatorOperation"])).toBe(beforeDry);
    const plan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(dryArgs.operationId)
        .summaryJson,
    );
    expect(plan.refusals).toEqual([]);
    expect(plan.placedCargo).toHaveLength(4);
    expect(
      plan.placedCargo.find((c: Row) => c.containerId === stackedCrateId)
        .supportingIds,
    ).toEqual([baseCrateId]);
    expect(
      plan.placedCargo.find((c: Row) => c.containerId === lockerId)
        .hasSlotPolicy,
    ).toBe(true);

    const applyArgs = {
      ...dryArgs,
      dryRun: false,
      operationId: "cargo-upgrade-apply-1",
      fromDryRunOperationId: dryArgs.operationId,
    };
    upgradePrefabShip(f.ctx, applyArgs);
    const afterApply = f.snapshot();
    // Idempotent replay is a strict no-op.
    upgradePrefabShip(f.ctx, applyArgs);
    expect(f.snapshot()).toBe(afterApply);

    expect(f.db.constructionInstance.id.find(shipId)).toMatchObject({
      revision: 2n,
      blueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    expect(f.db.shipCargoContainer.rows).toEqual(cargoBefore);
    expect(heldInventory(f, shipId)).toEqual(inventoryBefore);
    expect(f.db.inventoryContainer.id.find(tankId)).toMatchObject({
      kind: "liquid",
      amountLitres: 73.5,
      liquidType: "suit-propellant",
    });
    expect(
      f.db.inventoryContainerSlotPolicy.containerId.find(lockerId),
    ).toEqual(policyBefore);
    const frame = constructionCollision(
      f.ctx,
      f.db.constructionInstance.id.find(shipId),
      deckId,
    );
    for (const id of [baseCrateId, stackedCrateId, tankId, lockerId]) {
      const scope = f.db.inventoryContainerScope.containerId.find(id);
      expect(scope).toMatchObject({
        instanceId: shipId,
        deckId,
        placedObjectId: `cargo:${id}`,
        instanceRevision: 2n,
        lifecycle: "active",
      });
      expect(
        canOccupyDeck(
          frame,
          { shipId, deckId, position: [scope.accessX, scope.accessY] },
          0.3,
        ),
        id,
      ).toBe(true);
    }
    // Flight compile remains ready and includes the preserved tank & cargo mass.
    compileShipFlight(f.db as never, shipId, (id) =>
      readConstructionFlightInput(f.ctx, id),
    );
    expect(f.db.constructionFlightCompiled.shipId.find(shipId)).toMatchObject({
      status: "ready",
      reason: "",
    });
  },
);

test(
  "incompatible placed cargo, broken stacks, and post-dry-run fluid changes refuse atomically (#432)",
  HEAVY,
  () => {
    const { f, shipId, prefabId, baseCrateId, stackedCrateId, tankId } =
      bastionWithPlacedCargo(180_000);
    // 1. Stale dry-run check when tank contents change between dry-run and apply.
    const dryArgs = upgradeArgs(shipId, FED_BASTION_PIN, {
      operationId: "cargo-stale-dry",
      dryRun: true,
      targetPrefabId: prefabId,
      expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    upgradePrefabShip(f.ctx, dryArgs);
    f.db.inventoryContainer.id.update({
      ...f.db.inventoryContainer.id.find(tankId),
      amountLitres: 50,
    });
    const beforeStale = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...dryArgs,
        dryRun: false,
        operationId: "cargo-stale-apply",
        fromDryRunOperationId: dryArgs.operationId,
      }),
    ).toThrow("changed since the chosen dry-run");
    expect(f.snapshot()).toBe(beforeStale);

    // 2. Broken support stack (upper crate lifted with no support underneath) refuses in dry-run and apply.
    const stacked = f.db.shipCargoContainer.id.find(stackedCrateId);
    f.db.shipCargoContainer.id.update({ ...stacked, x: 10 });
    const badStackDry = upgradeArgs(shipId, FED_BASTION_PIN, {
      operationId: "cargo-bad-stack-dry",
      dryRun: true,
      targetPrefabId: prefabId,
      expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    upgradePrefabShip(f.ctx, badStackDry);
    const stackPlan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(badStackDry.operationId)
        .summaryJson,
    );
    expect(
      stackPlan.refusals.some((r: string) =>
        r.includes("support stack is not preserved"),
      ),
    ).toBe(true);
    const beforeStackApply = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...badStackDry,
        dryRun: false,
        operationId: "cargo-bad-stack-apply",
      }),
    ).toThrow("support stack is not preserved");
    expect(f.snapshot()).toBe(beforeStackApply);
    f.db.shipCargoContainer.id.update(stacked);

    // 3. Crate placed into a wall/void refuses with a plain conflict message and zero writes.
    const base = f.db.shipCargoContainer.id.find(baseCrateId);
    f.db.shipCargoContainer.id.update({ ...base, x: 0, y: 0 });
    const wallDry = upgradeArgs(shipId, FED_BASTION_PIN, {
      operationId: "cargo-wall-dry",
      dryRun: true,
      targetPrefabId: prefabId,
      expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
    });
    upgradePrefabShip(f.ctx, wallDry);
    const wallPlan = JSON.parse(
      f.db.shipOperatorOperation.operationId.find(wallDry.operationId)
        .summaryJson,
    );
    expect(
      wallPlan.refusals.some((r: string) => r.startsWith("placed cargo ")),
    ).toBe(true);
    const beforeWallApply = f.snapshot();
    expect(() =>
      upgradePrefabShip(f.ctx, {
        ...wallDry,
        dryRun: false,
        operationId: "cargo-wall-apply",
      }),
    ).toThrow("placed cargo ");
    expect(f.snapshot()).toBe(beforeWallApply);
  },
);
