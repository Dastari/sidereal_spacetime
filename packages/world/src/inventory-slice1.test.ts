import { describe, expect, it, vi } from "vitest";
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
vi.mock("./ship-feature-qualification", () => ({
  shipFeatureQualified: (feature: string) => feature === "passengers",
}));

import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { validateDefinition } from "@sidereal/sim/content-definitions";
import { SHIP_OPERATOR } from "./ship-operator";
import { onboardNewCharacter } from "./ship-policy";
import { ensureCanonicalSystem } from "./shared-world";
import { assignPrefabShip, prefabShipSpawner } from "./ship-assign";
import { stockShipCargo } from "./ship-cargo-operator";
import {
  grantShipPassenger,
  boardShipPassenger,
  revokeShipPassenger,
  expireShipPassengers,
} from "./construction-passenger-authority";
import {
  equipItem,
  unequipItem,
  moveItem,
  assignHotbar,
  activateHotbar,
  inventoryItemsView,
} from "./inventory";
import {
  dropItem,
  groundItemsView,
  visibleGroundItemsView,
  pickupGroundItem,
  splitStack,
  mergeStacks,
} from "./inventory-operations";
import { useInventoryItem } from "./inventory-consumables";
import { stepMedkits } from "./medkit-use";
import { ensureStarterAmmo } from "./personal-kit";
import { reload as reloadWeapon } from "./combat";
import { transferLiquid } from "./inventory-liquids";
import {
  legacyInventorySnapshot,
  moveScopedCargo,
  reachableCargoContainers,
  reachableCargoItems,
  setShipInventoryGrant,
  ownShipInventoryGrants,
} from "./scoped-inventory-authority";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { ownItemDefinitionPins } from "./item-definition-views";
import { ownItemEffects, ownItemRolls } from "./item-rolls";
import { lifecycleEvents } from "./lifecycle-test-tables";

type Row = Record<string, any>;
const PRIMARY: Record<string, string> = {
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipSystemsState: "shipId",
  shipSystemsDirty: "shipId",
  shipFurnishingState: "shipId",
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
  itemRoll: "itemId",
  itemEffect: "itemId",
  inventoryItemMembership: "itemId",
  instanceInventoryBinding: "placedObjectId",
  constructionInteractionBinding: "objectId",
  constructionPilotSeat: "characterId",
  shipZoneState: "shipId",
  pilotLayoutReceipt: "shipId",
  legacyBodyAlias: "legacyBodyId",
  couchSeat: "characterId",
  constructionPassengerVisit: "characterId",
  constructionFlightReview: "characterId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  weaponEnergy: "itemId",
  inventoryItemPin: "itemId",
  itemBinding: "itemId",
  combatActionPin: "characterId",
  crewWork: "characterId",
  combatAim: "characterId",
  combatAction: "characterId",
  medkitUse: "characterId",
  medkitWait: "characterId",
  characterVitals: "characterId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  shipOperatorOperation: "operationId",
  characterUniformIssue: "characterId",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleOutbox: "id",
  lifecycleCursor: "consumerId",
  evaBody: "characterId",
  evaAirlockCycle: "characterId",
  retiredIdentity: "source",
};
const FIELD: Record<string, string> = {
  by_owner: "owner",
  by_grantee: "granteeOwner",
  by_system: "systemId",
  by_ship: "shipId",
  by_root: "rootContainerId",
  by_deck: "deckId",
  by_instance: "instanceId",
  by_character: "characterId",
  by_principal: "principal",
  by_operation: "operationId",
  by_container: "containerId",
  by_kind: "kind",
};

const OWNER = "11".repeat(32);
const CREW = "22".repeat(32);
const STRANGER = "33".repeat(32);
const SERVER = "ff".repeat(32);

let seq = 0;
function makeDb() {
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: unknown }).toHexString === "function"
      ? (v as { toHexString(): string }).toHexString()
      : String(v);
  const db = new Proxy({} as Record<string, any>, {
    get(target, name: string) {
      if (target[name]) return target[name];
      const rows: Row[] = [];
      const pk = PRIMARY[name] ?? "id";
      target[name] = new Proxy(
        {
          rows,
          iter: () => rows.values(),
          count: () => BigInt(rows.length),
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
                Array.isArray(value)
                  ? rows.filter(
                      (r) =>
                        key(r.instanceId) === key(value[0]) &&
                        key(r.deckId) === key(value[1]),
                    )
                  : rows.filter((r) => key(r[column]) === key(value)),
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error("Missing row:" + name);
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
  let uuidSeq = 1 + ++seq * 100000;
  const raw = {
    db,
    sender: Identity.fromString(OWNER),
    databaseIdentity: Identity.fromString(SERVER),
    live: true,
    timestamp: { microsSinceUnixEpoch: 1_000_000_000n },
    newUuidV4: () => ({
      toString: () =>
        `99999999-9999-4999-8999-${(uuidSeq++).toString(16).padStart(12, "0")}`,
    }),
  };
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };
  const addSession = (hex: string, id = `sess-${hex.slice(0, 6)}`) => {
    db.authSession.insert({
      id,
      owner: Identity.fromString(hex),
      game: true,
      expiresMicros: 10n ** 18n,
    });
  };
  const publishItemRevision = (
    definitionId: string,
    revision: bigint,
    patch: Record<string, unknown>,
  ) => {
    const base = INVENTORY_DEFINITIONS.find((d) => d.id === definitionId)!;
    const validated = validateDefinition("item", definitionId, {
      ...base,
      ...patch,
    });
    if (!validated.ok) throw Error("Invalid test definition");
    db.contentDefinition.insert({
      definitionRef: `item:${definitionId}@${revision}`,
      kind: "item",
      definitionId,
      revision,
      status: "published",
      payloadJson: validated.canonical,
      sha256: validated.sha256,
    });
  };
  return { ctx: raw as any, raw, db, as, addSession, publishItemRevision };
}

async function setupWrenWithOwnerAndCrew() {
  await import("./prefab-ship-spawners");
  const f = makeDb();
  ensureCanonicalSystem(f.db as never);
  const wren = prefabShipSpawner("fed.s.wren")!;

  // Owner + Wren
  f.as(OWNER);
  f.addSession(OWNER);
  const ownerId = onboardNewCharacter(f.ctx, "Captain");
  f.as(SHIP_OPERATOR);
  assignPrefabShip(f.ctx, {
    operationId: "assign-owner-wren",
    characterId: ownerId,
    prefabId: "fed.s.wren",
    expectedCatalogRevision: wren.catalogRevision,
    spawnPoseJson: "",
    expectedCharacterShipId: "",
    allowLegacy: false,
  });
  const ownerShipId = f.db.character.id.find(ownerId).shipId as string;
  stockShipCargo(f.ctx, {
    operationId: "stock-owner-crate",
    dryRun: false,
    characterId: ownerId,
    shipId: ownerShipId,
    socketKey: "hold/cargo.standard.medium",
    containerName: "Hold crate",
    definitionIdsJson: JSON.stringify(["power-cell"]),
  });
  const crateId = f.db.instanceInventoryBinding.rows.find(
    (b: Row) =>
      b.instanceId === ownerShipId &&
      b.placedObjectId.endsWith("hold/cargo.standard.medium"),
  ).containerId as string;

  // Crew + nearby Wren (so boarding distance <= 50m)
  f.as(CREW);
  f.addSession(CREW);
  const crewId = onboardNewCharacter(f.ctx, "Engineer");
  f.as(SHIP_OPERATOR);
  const ownerMotion = f.db.shipWorldMotion.shipId.find(ownerShipId);
  assignPrefabShip(f.ctx, {
    operationId: "assign-crew-wren",
    characterId: crewId,
    prefabId: "fed.s.wren",
    expectedCatalogRevision: wren.catalogRevision,
    spawnPoseJson: JSON.stringify({
      kind: "at",
      systemId: ownerMotion.systemId,
      x: ownerMotion.x + 25,
      y: ownerMotion.y,
      heading: 0,
    }),
    expectedCharacterShipId: "",
    allowLegacy: false,
  });

  // Stranger on a distant ship (100m away)
  f.as(STRANGER);
  f.addSession(STRANGER);
  const strangerId = onboardNewCharacter(f.ctx, "Observer");
  f.as(SHIP_OPERATOR);
  assignPrefabShip(f.ctx, {
    operationId: "assign-stranger-wren",
    characterId: strangerId,
    prefabId: "fed.s.wren",
    expectedCatalogRevision: wren.catalogRevision,
    spawnPoseJson: JSON.stringify({
      kind: "at",
      systemId: ownerMotion.systemId,
      x: ownerMotion.x + 100,
      y: ownerMotion.y,
      heading: 0,
    }),
    expectedCharacterShipId: "",
    allowLegacy: false,
  });

  // Position owner at crate approach
  f.as(OWNER);
  const crateScope = f.db.inventoryContainerScope.containerId.find(crateId);
  f.db.character.id.update({
    ...f.db.character.id.find(ownerId),
    localX: crateScope.accessX,
    localY: crateScope.accessY,
  });

  const rev = (charId: string) =>
    f.db.inventoryState.characterId.find(charId).revision as bigint;
  const containerRev = (id: string) =>
    f.db.inventoryContainerScope.containerId.find(id).revision as bigint;
  const itemRev = (id: string) =>
    f.db.inventoryItemMembership.itemId.find(id).revision as bigint;
  const charItem = (charId: string, defId: string) =>
    f.db.inventoryItem.rows.find(
      (i: Row) => i.characterId === charId && i.definitionId === defId,
    );
  const charPockets = (charId: string) =>
    f.db.inventoryContainer.rows.find(
      (c: Row) => c.characterId === charId && c.carried && !c.parentItemId,
    );
  const charBag = (charId: string) => {
    const pack = f.db.inventoryItem.rows.find(
      (i: Row) => i.characterId === charId && i.equipmentSlot === "back",
    );
    return f.db.inventoryContainer.rows.find(
      (c: Row) => c.parentItemId === pack.id,
    );
  };

  // Helper to board crew onto owner's ship
  const boardCrew = () => {
    f.as(OWNER);
    const inst = f.db.constructionInstance.id.find(ownerShipId);
    const flight = f.db.constructionFlightBinding.shipId.find(ownerShipId);
    grantShipPassenger(f.ctx, {
      shipId: ownerShipId,
      granteeId: crewId,
      expectedInstanceRevision: inst.revision,
      expectedFlightRevision: flight.revision,
      durationSeconds: 600,
      operationId: "grant-pass-crew",
    });
    const passGrant = f.db.constructionPassengerGrant.rows.find(
      (g: Row) => g.granteeId === crewId,
    );
    f.as(CREW);
    const loc = f.db.constructionLocation.characterId.find(crewId);
    const adm = f.db.worldAdmission.characterId.find(crewId);
    boardShipPassenger(f.ctx, {
      grantId: passGrant.id,
      expectedGrantRevision: passGrant.revision,
      expectedVisitId: loc.visitId,
      expectedLocationRevision: loc.revision,
      expectedAdmissionRevision: adm.revision,
      operationId: "board-crew",
    });
    // Move crew next to crate approach
    f.db.character.id.update({
      ...f.db.character.id.find(crewId),
      localX: crateScope.accessX,
      localY: crateScope.accessY,
    });
    f.db.characterCargoReach?.id.delete(crewId);
    return passGrant;
  };

  return {
    f,
    ownerId,
    ownerShipId,
    crewId,
    strangerId,
    crateId,
    crateScope,
    rev,
    containerRev,
    itemRev,
    charItem,
    charPockets,
    charBag,
    boardCrew,
  };
}

describe("Slice 1 Part 1: item stacking, splitting, merging", () => {
  it.each(["quest", "lent:station", "bound"])(
    "keeps %s restrictions across stack edits",
    async (source) => {
      const s = await setupWrenWithOwnerAndCrew();
      const { f, ownerId } = s;
      f.as(OWNER);
      f.publishItemRevision("power-cell", 2n, { maxStack: 5 });
      const cell = s.charItem(ownerId, "power-cell");
      const pin = {
        ...f.db.inventoryItemPin.itemId.find(cell.id),
        itemRevision: 2n,
      };
      f.db.inventoryItemPin.itemId.update({
        ...pin,
        source: source === "bound" ? pin.source : source,
      });
      if (source === "bound")
        f.db.itemBinding.insert({
          itemId: cell.id,
          characterId: ownerId,
          cause: "purchase",
          boundMicros: 1n,
        });
      f.db.inventoryItem.id.update({ ...cell, quantity: 2 });
      splitStack(f.ctx, {
        itemId: cell.id,
        splitQuantity: 1,
        destinationContainerId: s.charPockets(ownerId).id,
        x: 0,
        y: 0,
        rotated: false,
        expectedRevision: s.rev(ownerId),
        operationId: "split-restricted",
      });
      const child = f.db.inventoryItem.rows.find(
        (i: Row) =>
          i.characterId === ownerId &&
          i.definitionId === "power-cell" &&
          i.id !== cell.id,
      );
      if (source === "bound") {
        expect(f.db.itemBinding.itemId.find(child.id)?.characterId).toBe(
          ownerId,
        );
        f.db.itemBinding.itemId.delete(cell.id);
      } else {
        expect(f.db.inventoryItemPin.itemId.find(child.id)?.source).toBe(
          source,
        );
        f.db.inventoryItemPin.itemId.update(pin);
      }
      expect(() =>
        mergeStacks(f.ctx, {
          sourceItemId: child.id,
          targetItemId: cell.id,
          expectedRevision: s.rev(ownerId),
          operationId: "merge-restricted",
        }),
      ).toThrow(/trade restrictions/);
    },
  );
  it("splits and merges stackable pinned items, preserves ItemPin, enforces pin match, cleans up hotbar/pin, and blocks equipping stacks", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId } = s;
    f.as(OWNER);
    f.publishItemRevision("power-cell", 2n, { maxStack: 5 });
    f.publishItemRevision("power-cell", 3n, { maxStack: 5 });

    const cell = s.charItem(ownerId, "power-cell");
    const pockets = s.charPockets(ownerId);
    // Pin cell to rev 2 with quantity 4
    f.db.inventoryItemPin.itemId.update({
      ...f.db.inventoryItemPin.itemId.find(cell.id),
      itemRevision: 2n,
    });
    f.db.inventoryItem.id.update({ ...cell, quantity: 4 });

    expect(
      inventoryItemsView(f.ctx).find((i) => i.id === cell.id)?.quantity,
    ).toBe(4);

    // Split 2 units into pockets
    const splitArgs = {
      itemId: cell.id,
      splitQuantity: 2,
      destinationContainerId: pockets.id,
      x: 0,
      y: 0,
      rotated: false,
      expectedRevision: s.rev(ownerId),
      operationId: "split-1",
    };
    splitStack(f.ctx, splitArgs);
    // Replay is idempotent
    splitStack(f.ctx, splitArgs);

    const updatedSource = f.db.inventoryItem.id.find(cell.id);
    expect(updatedSource.quantity).toBe(2);
    const child = f.db.inventoryItem.rows.find(
      (i: Row) =>
        i.characterId === ownerId &&
        i.definitionId === "power-cell" &&
        i.id !== cell.id,
    );
    expect(child).toMatchObject({
      containerId: pockets.id,
      x: 0,
      y: 0,
      quantity: 2,
    });
    // Exact ItemPin preserved on minted child UUID
    expect(f.db.inventoryItemPin.itemId.find(child.id)).toMatchObject({
      definitionId: "power-cell",
      itemRevision: 2n,
      weaponRevision: 0n,
    });
    // Lifecycle events recorded
    const eventsAfterSplit = lifecycleEvents(f.db as any);
    expect(
      eventsAfterSplit.some(
        (e) => e.objectId === cell.id && e.kind === "object.updated",
      ),
    ).toBe(true);
    expect(
      eventsAfterSplit.some(
        (e) => e.objectId === child.id && e.kind === "object.created",
      ),
    ).toBe(true);

    // Rejects invalid split quantities and non-stackable items
    expect(() =>
      splitStack(f.ctx, {
        itemId: cell.id,
        splitQuantity: 2,
        destinationContainerId: pockets.id,
        x: 1,
        y: 0,
        rotated: false,
        expectedRevision: s.rev(ownerId),
        operationId: "split-bad-qty",
      }),
    ).toThrow(/stack size minus 1/);
    const pistol = s.charItem(ownerId, "compact-pistol");
    expect(() =>
      splitStack(f.ctx, {
        itemId: pistol.id,
        splitQuantity: 1,
        destinationContainerId: pockets.id,
        x: 1,
        y: 0,
        rotated: false,
        expectedRevision: s.rev(ownerId),
        operationId: "split-nonstack",
      }),
    ).toThrow(/cannot be stacked/);

    // Rejects merge across different pinned revisions
    f.db.inventoryItemPin.itemId.update({
      ...f.db.inventoryItemPin.itemId.find(child.id),
      itemRevision: 3n,
    });
    expect(() =>
      mergeStacks(f.ctx, {
        sourceItemId: child.id,
        targetItemId: cell.id,
        expectedRevision: s.rev(ownerId),
        operationId: "merge-pin-mismatch",
      }),
    ).toThrow(/different definition revisions/);

    // Restore matching pin & assign child to hotbar before full merge
    f.db.inventoryItemPin.itemId.update({
      ...f.db.inventoryItemPin.itemId.find(child.id),
      itemRevision: 2n,
    });
    assignHotbar(f.ctx, {
      slot: 0,
      itemId: child.id,
      expectedRevision: s.rev(ownerId),
      operationId: "hotbar-child",
    });
    expect(f.db.inventoryHotbar.id.find(`${ownerId}:0`).itemId).toBe(child.id);

    // Full merge deletes source, cleans pin + hotbar, emits object.destroyed
    mergeStacks(f.ctx, {
      sourceItemId: child.id,
      targetItemId: cell.id,
      expectedRevision: s.rev(ownerId),
      operationId: "merge-full",
    });
    expect(f.db.inventoryItem.id.find(cell.id).quantity).toBe(4);
    expect(f.db.inventoryItem.id.find(child.id)).toBeUndefined();
    expect(f.db.inventoryItemPin.itemId.find(child.id)).toBeUndefined();
    expect(f.db.inventoryHotbar.id.find(`${ownerId}:0`).itemId).toBe("");
    expect(
      lifecycleEvents(f.db as any).some(
        (e) => e.objectId === child.id && e.kind === "object.destroyed",
      ),
    ).toBe(true);

    // Equipping a stackable hand item with quantity > 1 is refused
    f.publishItemRevision("medkit", 2n, { maxStack: 3 });
    const medkit = s.charItem(ownerId, "medkit");
    f.db.inventoryItemPin.itemId.update({
      ...f.db.inventoryItemPin.itemId.find(medkit.id),
      itemRevision: 2n,
    });
    f.db.inventoryItem.id.update({ ...medkit, quantity: 2 });
    expect(() =>
      equipItem(f.ctx, {
        itemId: medkit.id,
        expectedRevision: s.rev(ownerId),
        operationId: "equip-stack-fail",
      }),
    ).toThrow("Split stack before equipping");
  });
});

describe("Slice 1 Part 2: dedicated unequip + hotbar consumables", () => {
  it("unequips hand item and clears aim, refuses implicit ground drop for back, and supports consumable hotbar", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId } = s;
    f.as(OWNER);
    const pistol = s.charItem(ownerId, "compact-pistol");
    const cell = s.charItem(ownerId, "power-cell");
    const pack = f.db.inventoryItem.rows.find(
      (i: Row) => i.characterId === ownerId && i.equipmentSlot === "back",
    );
    const bag = s.charBag(ownerId);

    equipItem(f.ctx, {
      itemId: pistol.id,
      expectedRevision: s.rev(ownerId),
      operationId: "equip-pistol",
    });
    // A gun taken into the hands takes the first free place of the bar, once.
    const onBar = () =>
      f.db.inventoryHotbar.rows
        .filter((h: Row) => h.characterId === ownerId)
        .map((h: Row) => h.itemId);
    expect(onBar()).toEqual([pistol.id, "", "", "", ""]);
    f.db.combatAim.insert({
      characterId: ownerId,
      active: true,
      angle: 0.5,
      updatedMicros: f.raw.timestamp.microsSinceUnixEpoch,
    });

    // Dedicated unequip stows into backpack & clears combatAim
    unequipItem(f.ctx, {
      itemId: pistol.id,
      destinationContainerId: "",
      expectedRevision: s.rev(ownerId),
      operationId: "unequip-pistol",
    });
    expect(f.db.inventoryItem.id.find(pistol.id)).toMatchObject({
      equipmentSlot: "",
      containerId: bag.id,
    });
    expect(f.db.combatAim.characterId.find(ownerId).active).toBe(false);

    // moveItem out of hand also clears combatAim
    equipItem(f.ctx, {
      itemId: pistol.id,
      expectedRevision: s.rev(ownerId),
      operationId: "re-equip-pistol",
    });
    expect(onBar()).toEqual([pistol.id, "", "", "", ""]);
    f.db.combatAim.characterId.update({
      ...f.db.combatAim.characterId.find(ownerId),
      active: true,
    });
    moveItem(f.ctx, {
      itemId: pistol.id,
      containerId: s.charPockets(ownerId).id,
      x: 0,
      y: 0,
      rotated: false,
      expectedRevision: s.rev(ownerId),
      operationId: "move-from-hand",
    });
    expect(f.db.combatAim.characterId.find(ownerId).active).toBe(false);

    // Unequipping backpack without explicit container refuses when pockets cannot fit (never implicit drop!)
    expect(() =>
      unequipItem(f.ctx, {
        itemId: pack.id,
        destinationContainerId: "",
        expectedRevision: s.rev(ownerId),
        operationId: "unequip-pack-no-drop",
      }),
    ).toThrow("No room to unequip item");
    expect(f.db.storageBinding.rows).toHaveLength(0);

    // Hotbar allows power-cell (consumable without equipSlot), rejects resource-canister
    const canister = s.charItem(ownerId, "resource-canister");
    expect(() =>
      assignHotbar(f.ctx, {
        slot: 1,
        itemId: canister.id,
        expectedRevision: s.rev(ownerId),
        operationId: "hotbar-canister-fail",
      }),
    ).toThrow(/equippable or consumable/);

    equipItem(f.ctx, {
      itemId: pistol.id,
      expectedRevision: s.rev(ownerId),
      operationId: "equip-pistol-for-mag",
    });
    const sidearmMag = s.charItem(ownerId, "ammo-mag-sidearm");
    f.db.weaponEnergy.insert({
      itemId: pistol.id,
      energy: 20,
      checkpointMicros: f.raw.timestamp.microsSinceUnixEpoch,
      lastShotMicros: f.raw.timestamp.microsSinceUnixEpoch,
      revision: 1n,
      shotSequence: 1n,
      lastShotAngle: 0,
    });
    // Moved to another place, it changes places with what lies there.
    const lay = (slot: number, itemId: string) =>
      assignHotbar(f.ctx, {
        ...{ slot, itemId, expectedRevision: s.rev(ownerId) },
        operationId: `lay-${slot}-${itemId}`,
      });
    lay(2, sidearmMag.id);
    lay(2, pistol.id);
    expect(onBar().slice(0, 3)).toEqual([sidearmMag.id, "", pistol.id]);
    lay(0, pistol.id);
    lay(2, "");
    // Power cell refuses ballistic pistol even when activated from hotbar
    assignHotbar(f.ctx, {
      slot: 2,
      itemId: cell.id,
      expectedRevision: s.rev(ownerId),
      operationId: "hotbar-cell",
    });
    expect(() =>
      activateHotbar(f.ctx, {
        slot: 2,
        expectedRevision: s.rev(ownerId),
        operationId: "activate-cell-on-pistol",
      }),
    ).toThrow(/battery-powered/);
    expect(f.db.inventoryItem.id.find(cell.id)).toBeDefined();

    // Compatible sidearm magazine reloads ballistic pistol from hotbar and decrements stack (2 -> 1)
    assignHotbar(f.ctx, {
      slot: 3,
      itemId: sidearmMag.id,
      expectedRevision: s.rev(ownerId),
      operationId: "hotbar-sidearm-mag",
    });
    activateHotbar(f.ctx, {
      slot: 3,
      expectedRevision: s.rev(ownerId),
      operationId: "activate-sidearm-mag",
    });
    expect(f.db.weaponEnergy.itemId.find(pistol.id).energy).toBe(
      LAB_WEAPONS["compact-pistol"].capacity,
    );
    expect(f.db.inventoryItem.id.find(sidearmMag.id).quantity).toBe(1);
    expect(f.db.inventoryHotbar.id.find(`${ownerId}:3`).itemId).toBe(
      sidearmMag.id,
    );
  });
});

describe("Slice 1 Part 3: consumables and liquid transfer", () => {
  it("uses medkit and power-cell with stun/dead/reload/full/non-carried guards and stack decrement", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId } = s;
    f.as(OWNER);
    const now = f.raw.timestamp.microsSinceUnixEpoch;
    const medkit = s.charItem(ownerId, "medkit");
    const cell = s.charItem(ownerId, "power-cell");
    const pistol = s.charItem(ownerId, "compact-pistol");

    // Full health refused
    expect(() =>
      useInventoryItem(f.ctx, {
        itemId: medkit.id,
        targetItemId: "",
        expectedRevision: s.rev(ownerId),
        operationId: "medkit-full",
      }),
    ).toThrow(/full/);

    // Hurt character, then stunned -> refused
    f.db.characterVitals.insert({
      characterId: ownerId,
      health: 30,
      maxHealth: 100,
      state: "active",
      lastDamageMicros: now,
      downedUntilMicros: 0n,
      checkpointMicros: now,
      hitSequence: 1n,
      lastHitDamage: 70,
    });
    f.db.combatAction.insert({
      characterId: ownerId,
      shipId: s.ownerShipId,
      deckId: "",
      definitionId: "",
      mode: "",
      shotSequence: 0n,
      shotMicros: 0n,
      originX: 0,
      originY: 0,
      pointsJson: "[]",
      landX: 0,
      landY: 0,
      detonateMicros: 0n,
      detonated: false,
      blastRadiusM: 0,
      reloadSequence: 0n,
      reloadItemId: pistol.id,
      reloadUntilMicros: now + 2_000_000n,
      stunnedUntilMicros: now + 1_000_000n,
      stunSequence: 1n,
    });
    expect(() =>
      useInventoryItem(f.ctx, {
        itemId: medkit.id,
        targetItemId: "",
        expectedRevision: s.rev(ownerId),
        operationId: "medkit-stunned",
      }),
    ).toThrow(/stunned/);

    // Clear stun; test medkit stack decrements from 2 -> 1
    f.db.combatAction.characterId.update({
      ...f.db.combatAction.characterId.find(ownerId),
      stunnedUntilMicros: 0n,
    });
    f.publishItemRevision("medkit", 2n, { maxStack: 3 });
    f.db.inventoryItemPin.itemId.update({
      ...f.db.inventoryItemPin.itemId.find(medkit.id),
      itemRevision: 2n,
    });
    f.db.inventoryItem.id.update({ ...medkit, quantity: 2 });

    useInventoryItem(f.ctx, {
      itemId: medkit.id,
      targetItemId: "",
      expectedRevision: s.rev(ownerId),
      operationId: "medkit-heal-1",
    });
    // Accepted, but nothing is healed or used up until two seconds have passed.
    expect(f.db.characterVitals.characterId.find(ownerId).health).toBe(30);
    expect(f.db.inventoryItem.id.find(medkit.id).quantity).toBe(2);
    f.raw.timestamp.microsSinceUnixEpoch = now + 2_000_000n;
    stepMedkits(f.ctx);
    f.raw.timestamp.microsSinceUnixEpoch = now;
    expect(f.db.characterVitals.characterId.find(ownerId).health).toBe(80);
    expect(f.db.inventoryItem.id.find(medkit.id).quantity).toBe(1);
    expect(
      f.db.constructionFlightDirty.shipId.find(s.ownerShipId),
    ).toBeTruthy();

    // Add a carried battery weapon (`beam-rifle`) in pockets for battery recharge guards
    const pockets = s.charPockets(ownerId);
    const beamId = "carried-beam-rifle";
    f.db.inventoryItem.insert({
      id: beamId,
      characterId: ownerId,
      definitionId: "beam-rifle",
      containerId: pockets.id,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    f.db.inventoryItemMembership.insert({
      itemId: beamId,
      revision: 1n,
      containerId: pockets.id,
      rootContainerId: pockets.id,
      rootCharacterId: ownerId,
    });

    // Power cell refuses ballistic compact-pistol
    f.db.weaponEnergy.insert({
      itemId: pistol.id,
      energy: 10,
      checkpointMicros: now,
      lastShotMicros: now,
      revision: 1n,
      shotSequence: 1n,
      lastShotAngle: 0,
    });
    expect(() =>
      useInventoryItem(f.ctx, {
        itemId: cell.id,
        targetItemId: pistol.id,
        expectedRevision: s.rev(ownerId),
        operationId: "cell-rejects-ballistic",
      }),
    ).toThrow(/battery-powered/);

    // Mismatched carbine magazine refuses compact-pistol
    const carbineMag = s.charItem(ownerId, "ammo-mag-carbine");
    expect(() =>
      useInventoryItem(f.ctx, {
        itemId: carbineMag.id,
        targetItemId: pistol.id,
        expectedRevision: s.rev(ownerId),
        operationId: "carbine-mag-rejects-pistol",
      }),
    ).toThrow(/Incompatible magazine/);

    // Power cell refuses mid-reload battery weapon
    f.db.weaponEnergy.insert({
      itemId: beamId,
      energy: 10,
      checkpointMicros: now,
      lastShotMicros: now,
      revision: 1n,
      shotSequence: 1n,
      lastShotAngle: 0,
    });
    f.db.combatAction.characterId.update({
      ...f.db.combatAction.characterId.find(ownerId),
      reloadItemId: beamId,
      reloadUntilMicros: now + 2_000_000n,
    });
    expect(() =>
      useInventoryItem(f.ctx, {
        itemId: cell.id,
        targetItemId: beamId,
        expectedRevision: s.rev(ownerId),
        operationId: "cell-reloading",
      }),
    ).toThrow(/reloading/);

    // Clear reload -> power cell recharges carried battery weapon explicitly (+60)
    f.db.combatAction.characterId.update({
      ...f.db.combatAction.characterId.find(ownerId),
      reloadUntilMicros: 0n,
    });
    useInventoryItem(f.ctx, {
      itemId: cell.id,
      targetItemId: beamId,
      expectedRevision: s.rev(ownerId),
      operationId: "cell-ok",
    });
    expect(f.db.weaponEnergy.itemId.find(beamId).energy).toBe(70);
    expect(f.db.inventoryItem.id.find(cell.id)).toBeUndefined();

    // Compatible sidearm magazine reloads carried compact-pistol and decrements stack
    const sidearmMag = s.charItem(ownerId, "ammo-mag-sidearm");
    useInventoryItem(f.ctx, {
      itemId: sidearmMag.id,
      targetItemId: pistol.id,
      expectedRevision: s.rev(ownerId),
      operationId: "mag-reloads-pistol",
    });
    expect(f.db.weaponEnergy.itemId.find(pistol.id).energy).toBe(
      LAB_WEAPONS["compact-pistol"].capacity,
    );
    expect(f.db.inventoryItem.id.find(sidearmMag.id).quantity).toBe(1);
  });

  it("transfers liquid on both personal/legacy and ship-scoped instance roots with CAS, replay, and flight dirty", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId, crateId, ownerShipId } = s;
    f.as(OWNER);

    // Move owner's canister into ship crate, and add a second carried canister
    const canister = s.charItem(ownerId, "resource-canister");
    const shipReservoir = f.db.inventoryContainer.rows.find(
      (c: Row) => c.parentItemId === canister.id,
    );
    moveScopedCargo(f.ctx, {
      operationId: "move-canister-to-crate",
      itemId: canister.id,
      expectedItemRevision: s.itemRev(canister.id),
      sourceContainerId: canister.containerId,
      expectedSourceRevision: s.containerRev(canister.containerId),
      destinationContainerId: crateId,
      expectedDestinationRevision: s.containerRev(crateId),
      expectedCharacterRevision: s.rev(ownerId),
      x: 4,
      y: 4,
      rotated: false,
    });

    // Add a second carried canister into owner's pockets
    const pockets = s.charPockets(ownerId);
    const secondCanId = "carried-can-2";
    const secondResId = "carried-res-2";
    f.db.inventoryItem.insert({
      id: secondCanId,
      characterId: ownerId,
      definitionId: "resource-canister",
      containerId: pockets.id,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    f.db.inventoryContainer.insert({
      id: secondResId,
      characterId: ownerId,
      parentItemId: secondCanId,
      kind: "liquid",
      name: "Second reservoir",
      width: 0,
      height: 0,
      maxMassKg: 4,
      capacityLitres: 5,
      amountLitres: 1,
      liquidType: "fuel",
      shipId: ownerShipId,
      localX: 0,
      localY: 0,
      carried: false,
    });
    f.db.inventoryItemMembership.insert({
      itemId: secondCanId,
      revision: 1n,
      containerId: pockets.id,
      rootContainerId: pockets.id,
      rootCharacterId: ownerId,
    });
    f.db.inventoryContainerScope.insert({
      containerId: secondResId,
      rootContainerId: pockets.id,
      revision: 1n,
      rootKind: "character",
      rootCharacterId: ownerId,
      instanceId: "",
      deckId: "",
      placedObjectId: "",
      instanceRevision: 0n,
      definitionRevision: "legacy-inventory-v1",
      accessX: 0,
      accessY: 0,
      accessZ: 0,
      lifecycle: "active",
    });

    // Transfer 1.5L from ship-crate canister reservoir to carried canister reservoir
    const req = {
      sourceContainerId: shipReservoir.id,
      destinationContainerId: secondResId,
      litres: 1.5,
      expectedSourceRevision: s.containerRev(shipReservoir.id),
      expectedDestinationRevision: s.containerRev(secondResId),
      expectedCharacterRevision: s.rev(ownerId),
      operationId: "liq-scoped-1",
    };
    transferLiquid(f.ctx, req);
    expect(
      f.db.inventoryContainer.id.find(shipReservoir.id).amountLitres,
    ).toBeCloseTo(0.5);
    expect(
      f.db.inventoryContainer.id.find(secondResId).amountLitres,
    ).toBeCloseTo(2.5);
    expect(f.db.constructionFlightDirty.shipId.find(ownerShipId)).toBeTruthy();

    // Replay is idempotent
    const afterRev = s.rev(ownerId);
    transferLiquid(f.ctx, req);
    expect(s.rev(ownerId)).toBe(afterRev);

    // Stale revision rejected
    expect(() =>
      transferLiquid(f.ctx, { ...req, operationId: "liq-stale" }),
    ).toThrow(/revision-conflict/);

    // Personal-only liquid transfer between two carried reservoirs
    const thirdCanId = "carried-can-3";
    const thirdResId = "carried-res-3";
    f.db.inventoryItem.insert({
      id: thirdCanId,
      characterId: ownerId,
      definitionId: "resource-canister",
      containerId: pockets.id,
      equipmentSlot: "",
      x: 1,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    f.db.inventoryContainer.insert({
      id: thirdResId,
      characterId: ownerId,
      parentItemId: thirdCanId,
      kind: "liquid",
      name: "Third reservoir",
      width: 0,
      height: 0,
      maxMassKg: 4,
      capacityLitres: 5,
      amountLitres: 0,
      liquidType: "",
      shipId: ownerShipId,
      localX: 0,
      localY: 0,
      carried: false,
    });
    f.db.inventoryItemMembership.insert({
      itemId: thirdCanId,
      revision: 1n,
      containerId: pockets.id,
      rootContainerId: pockets.id,
      rootCharacterId: ownerId,
    });
    f.db.inventoryContainerScope.insert({
      containerId: thirdResId,
      rootContainerId: pockets.id,
      revision: 1n,
      rootKind: "character",
      rootCharacterId: ownerId,
      instanceId: "",
      deckId: "",
      placedObjectId: "",
      instanceRevision: 0n,
      definitionRevision: "legacy-inventory-v1",
      accessX: 0,
      accessY: 0,
      accessZ: 0,
      lifecycle: "active",
    });
    transferLiquid(f.ctx, {
      sourceContainerId: secondResId,
      destinationContainerId: thirdResId,
      litres: 1.0,
      expectedSourceRevision: s.containerRev(secondResId),
      expectedDestinationRevision: s.containerRev(thirdResId),
      expectedCharacterRevision: s.rev(ownerId),
      operationId: "liq-personal-1",
    });
    expect(
      f.db.inventoryContainer.id.find(secondResId).amountLitres,
    ).toBeCloseTo(1.5);
    expect(f.db.inventoryContainer.id.find(thirdResId)).toMatchObject({
      amountLitres: 1.0,
      liquidType: "fuel",
    });
  });
});

describe("Slice 1 Parts 4 & 5: shared ground drops, race-safe pickup, and crew container ACLs", () => {
  it("gates crew cargo and cross-actor ground pickup on accepted passenger visit + ship_inventory_grant, redacts identities, and handles nested backpack races", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId, crewId, strangerId, ownerShipId, crateId } = s;

    // Board crew onto owner's ship
    const passGrant = s.boardCrew();

    // Without ship_inventory_grant: crew sees NO ship cargo
    f.as(CREW);
    expect(reachableCargoContainers(f.ctx)).toEqual([]);
    expect(reachableCargoItems(f.ctx)).toEqual([]);

    // Owner grants ship_inventory_grant to crew
    f.as(OWNER);
    setShipInventoryGrant(f.ctx, {
      shipId: ownerShipId,
      granteeId: crewId,
      allow: true,
      durationSeconds: 300,
      expectedRevision: 0n,
      operationId: "inv-grant-1",
    });
    // Replay is idempotent
    setShipInventoryGrant(f.ctx, {
      shipId: ownerShipId,
      granteeId: crewId,
      allow: true,
      durationSeconds: 300,
      expectedRevision: 0n,
      operationId: "inv-grant-1",
    });
    const ownerGrantViews = ownShipInventoryGrants(f.ctx);
    expect(ownerGrantViews).toHaveLength(1);
    expect(ownerGrantViews[0]).toMatchObject({
      shipId: ownerShipId,
      granteeId: crewId,
      capability: "inventory.transfer",
      revoked: false,
      revision: 1n,
      issuedByYou: true,
    });
    // Redacts raw identities
    expect(Object.keys(ownerGrantViews[0]).sort()).toEqual([
      "capability",
      "expiresMicros",
      "granteeId",
      "id",
      "issuedByYou",
      "revision",
      "revoked",
      "shipId",
    ]);

    // Crew sees grant & now sees ship cargo and can transfer out of it
    f.as(CREW);
    expect(ownShipInventoryGrants(f.ctx)).toMatchObject([
      { shipId: ownerShipId, granteeId: crewId, issuedByYou: false },
    ]);
    expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(crateId);
    const crateCell = reachableCargoItems(f.ctx).find(
      (i) => i.containerId === crateId && i.definitionId === "power-cell",
    )!;
    expect(crateCell.quantity).toBe(1);
    moveScopedCargo(f.ctx, {
      operationId: "crew-take-crate-cell",
      itemId: crateCell.id,
      expectedItemRevision: crateCell.revision,
      sourceContainerId: crateId,
      expectedSourceRevision: s.containerRev(crateId),
      destinationContainerId: s.charPockets(crewId).id,
      expectedDestinationRevision: s.containerRev(s.charPockets(crewId).id),
      expectedCharacterRevision: s.rev(crewId),
      x: 0,
      y: 0,
      rotated: false,
    });
    expect(f.db.inventoryItem.id.find(crateCell.id).characterId).toBe(crewId);

    // No placement yet. A subsequent drop must become visible immediately.
    f.as(CREW);
    const furnishings = vi.spyOn(f.db.shipFurnishingState.shipId, "find");
    expect(visibleGroundItemsView(f.ctx)).toEqual([]);
    expect(furnishings).not.toHaveBeenCalled();
    furnishings.mockRestore();
    // Owner drops their equipped backpack (containing nested pistol/carbine/etc.) onto the deck
    f.as(OWNER);
    const ownerPack = f.db.inventoryItem.rows.find(
      (i: Row) => i.characterId === ownerId && i.equipmentSlot === "back",
    );
    const ownerPistol = s.charItem(ownerId, "compact-pistol");
    assignHotbar(f.ctx, {
      slot: 0,
      itemId: ownerPistol.id,
      expectedRevision: s.rev(ownerId),
      operationId: "owner-hotbar-pistol",
    });
    dropItem(f.ctx, {
      itemId: ownerPack.id,
      expectedRevision: s.rev(ownerId),
      operationId: "owner-drop-pack",
    });
    const ownGround = groundItemsView(f.ctx);
    expect(ownGround.map((g) => g.id)).toEqual([ownerPack.id]);
    expect(ownGround[0].quantity).toBe(1);

    // Stranger on another ship sees ZERO visible_ground_items and ZERO pins for owner's drop
    f.as(STRANGER);
    expect(visibleGroundItemsView(f.ctx)).toEqual([]);
    expect(
      ownItemDefinitionPins(f.ctx).some((p) => p.itemId === ownerPack.id),
    ).toBe(false);

    // Crew on deck sees visible_ground_items (redacting characterId/owner/shipId) + pin
    f.as(CREW);
    const sharedGround = visibleGroundItemsView(f.ctx);
    expect(sharedGround).toHaveLength(1);
    expect(sharedGround[0]).toMatchObject({
      id: ownerPack.id,
      definitionId: "field-pack",
      quantity: 1,
      reachable: true,
      instanceId: ownerShipId,
    });
    expect(Object.keys(sharedGround[0]).sort()).toEqual([
      "containerId",
      "containerRevision",
      "deckId",
      "definitionId",
      "elevationM",
      "grade",
      "id",
      "instanceId",
      "localX",
      "localY",
      "quantity",
      "reachable",
    ]);
    expect(
      ownItemDefinitionPins(f.ctx).some((p) => p.itemId === ownerPack.id),
    ).toBe(true);

    // Revoking ship_inventory_grant blocks crew cargo + cross-actor ground pickup immediately
    f.as(OWNER);
    setShipInventoryGrant(f.ctx, {
      shipId: ownerShipId,
      granteeId: crewId,
      allow: false,
      durationSeconds: 0,
      expectedRevision: 1n,
      operationId: "inv-grant-revoke",
    });
    f.as(CREW);
    expect(reachableCargoContainers(f.ctx)).toEqual([]);
    expect(visibleGroundItemsView(f.ctx)[0].reachable).toBe(false);
    expect(() =>
      pickupGroundItem(f.ctx, {
        itemId: ownerPack.id,
        containerId: sharedGround[0].containerId,
        expectedContainerRevision: sharedGround[0].containerRevision,
        destinationContainerId: "",
        expectedRevision: s.rev(crewId),
        operationId: "crew-pickup-denied",
      }),
    ).toThrow(/access required/);

    // Re-grant ship_inventory_grant (CAS expectedRevision: 2n)
    f.as(OWNER);
    setShipInventoryGrant(f.ctx, {
      shipId: ownerShipId,
      granteeId: crewId,
      allow: true,
      durationSeconds: 300,
      expectedRevision: 2n,
      operationId: "inv-grant-regrant",
    });

    // Crew drops their own backpack first so their back slot is free to pick up owner's nested backpack
    f.as(CREW);
    const crewPack = f.db.inventoryItem.rows.find(
      (i: Row) => i.characterId === crewId && i.equipmentSlot === "back",
    );
    dropItem(f.ctx, {
      itemId: crewPack.id,
      expectedRevision: s.rev(crewId),
      operationId: "crew-drop-own-pack",
    });

    const ownerRevBefore = s.rev(ownerId);
    pickupGroundItem(f.ctx, {
      itemId: ownerPack.id,
      containerId: sharedGround[0].containerId,
      expectedContainerRevision: sharedGround[0].containerRevision,
      destinationContainerId: "",
      expectedRevision: s.rev(crewId),
      operationId: "crew-pickup-owner-pack",
    });
    // Entire nested backpack subtree transferred to crew, old owner's hotbar cleared, wrapper deleted
    expect(f.db.inventoryItem.id.find(ownerPack.id)).toMatchObject({
      characterId: crewId,
      equipmentSlot: "back",
    });
    expect(f.db.inventoryItem.id.find(ownerPistol.id).characterId).toBe(crewId);
    expect(f.db.inventoryHotbar.id.find(`${ownerId}:0`).itemId).toBe("");
    expect(
      f.db.inventoryContainer.id.find(sharedGround[0].containerId),
    ).toBeUndefined();
    expect(s.rev(ownerId)).toBe(ownerRevBefore + 1n);
    expect(
      legacyInventorySnapshot(f.ctx, ownerId).items.some(
        (i) => i.id === ownerPack.id || i.id === ownerPistol.id,
      ),
    ).toBe(false);

    // Racing second actor (owner) attempting pickup of already-taken ground item gets clean error
    f.as(OWNER);
    expect(() =>
      pickupGroundItem(f.ctx, {
        itemId: ownerPack.id,
        containerId: sharedGround[0].containerId,
        expectedContainerRevision: sharedGround[0].containerRevision,
        destinationContainerId: "",
        expectedRevision: s.rev(ownerId),
        operationId: "owner-race-loser",
      }),
    ).toThrow("Ground item is no longer available");

    // Revoking passenger grant revokes cargo access even while ship_inventory_grant is active
    f.as(OWNER);
    revokeShipPassenger(f.ctx, {
      grantId: passGrant.id,
      expectedRevision: passGrant.revision,
      operationId: "revoke-passenger",
    });
    f.as(CREW);
    expect(reachableCargoContainers(f.ctx)).toEqual([]);

    // expireShipPassengers removes expired ship_inventory_grant rows
    f.as(SERVER);
    f.raw.timestamp.microsSinceUnixEpoch += 400_000_000n;
    expireShipPassengers(f.ctx);
    expect(f.db.shipInventoryGrant.rows).toHaveLength(0);
    expect(strangerId).toBeTruthy();
  });

  it("tells about the items in a crate only who may open it and reaches it, and its owner anywhere aboard", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId, crewId, ownerShipId, crateId } = s;
    const cell = f.db.inventoryItem.rows.find(
      (i: Row) => i.containerId === crateId,
    ).id as string;
    f.db.itemRoll.insert({
      itemId: cell,
      definitionId: "power-cell",
      quality: "rare",
      itemLevel: 1,
      statsJson: "{}",
      makerName: "",
      mark: 0,
      skin: "",
    });
    f.db.itemEffect.insert({ itemId: cell, effectsJson: "[]" });
    // Pins, rolls and effects follow one rule.
    const told = () => {
      const views = [
        ownItemDefinitionPins(f.ctx),
        ownItemRolls(f.ctx),
        ownItemEffects(f.ctx),
      ].map((rows) => rows.some((row) => row.itemId === cell));
      expect(new Set(views).size).toBe(1);
      return views[0];
    };
    const wren = prefabById("fed.s.wren")!;
    const stand = (id: string, roomId: string) => {
      const [x0, y0, x1, y1] = wren.rooms.find((r) => r.id === roomId)!.rect;
      const [localX, localY] = prefabToShipMetres(wren)([
        (x0 + x1) / 2,
        (y0 + y1) / 2,
      ]);
      f.db.character.id.update({
        ...f.db.character.id.find(id),
        localX,
        localY,
      });
      // What the sight row says is from before; without one the views use the position.
      f.db.characterSight.id.delete(id);
      f.db.characterCargoReach?.id.delete(id);
    };
    const allow = (allowed: boolean, revision: bigint) => {
      f.as(OWNER);
      setShipInventoryGrant(f.ctx, {
        shipId: ownerShipId,
        granteeId: crewId,
        allow: allowed,
        durationSeconds: allowed ? 300 : 0,
        expectedRevision: revision,
        operationId: `grant-${revision}`,
      });
      f.as(CREW);
    };

    f.as(STRANGER);
    expect(told()).toBe(false);
    f.as(OWNER);
    expect(told()).toBe(true);
    stand(ownerId, "bridge");
    expect(reachableCargoItems(f.ctx)).toEqual([]);
    expect(told()).toBe(true);

    // Aboard and beside the crate, but not allowed to open it.
    s.boardCrew();
    expect(told()).toBe(false);
    allow(true, 0n);
    expect(reachableCargoItems(f.ctx).map((i) => i.id)).toContain(cell);
    expect(told()).toBe(true);
    // Allowed, but too far away (#1786).
    stand(crewId, "engine");
    expect(reachableCargoItems(f.ctx)).toEqual([]);
    expect(told()).toBe(false);
    stand(crewId, "hold");
    expect(told()).toBe(true);
    allow(false, 1n);
    expect(told()).toBe(false);
  });

  it("enforces setShipInventoryGrant bounds: owner-only, distinct grantee, duration 1..3600, CAS, and per-ship cap <= 8", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId, crewId, ownerShipId } = s;

    // Non-owner rejected
    f.as(CREW);
    expect(() =>
      setShipInventoryGrant(f.ctx, {
        shipId: ownerShipId,
        granteeId: ownerId,
        allow: true,
        durationSeconds: 60,
        expectedRevision: 0n,
        operationId: "non-owner",
      }),
    ).toThrow(/Owned ship/);

    // Self-grant rejected
    f.as(OWNER);
    expect(() =>
      setShipInventoryGrant(f.ctx, {
        shipId: ownerShipId,
        granteeId: ownerId,
        allow: true,
        durationSeconds: 60,
        expectedRevision: 0n,
        operationId: "self-grant",
      }),
    ).toThrow(/distinct grantee/);

    // Duration out of 1..3600 rejected
    for (const durationSeconds of [0, 3601, -10])
      expect(() =>
        setShipInventoryGrant(f.ctx, {
          shipId: ownerShipId,
          granteeId: crewId,
          allow: true,
          durationSeconds,
          expectedRevision: 0n,
          operationId: `bad-dur-${durationSeconds}`,
        }),
      ).toThrow(/1-3600/);

    // Per-ship cap <= 8 enforced
    for (let i = 0; i < 8; i++) {
      const hex = (0x40 + i).toString(16).repeat(32);
      const cid = `guest-${i}`;
      f.db.character.insert({
        id: cid,
        owner: Identity.fromString(hex),
        name: `Guest ${i}`,
        shipId: "",
        localX: 0,
        localY: 0,
        connected: true,
        sprinting: false,
      });
      setShipInventoryGrant(f.ctx, {
        shipId: ownerShipId,
        granteeId: cid,
        allow: true,
        durationSeconds: 60,
        expectedRevision: 0n,
        operationId: `cap-${i}`,
      });
    }
    expect(() =>
      setShipInventoryGrant(f.ctx, {
        shipId: ownerShipId,
        granteeId: crewId,
        allow: true,
        durationSeconds: 60,
        expectedRevision: 0n,
        operationId: "cap-overflow",
      }),
    ).toThrow(/Per-ship inventory grant capacity/);
    // Somebody whose access was taken back takes no place away.
    setShipInventoryGrant(f.ctx, {
      shipId: ownerShipId,
      granteeId: "guest-3",
      allow: false,
      durationSeconds: 60,
      expectedRevision: 1n,
      operationId: "cap-back",
    });
    setShipInventoryGrant(f.ctx, {
      shipId: ownerShipId,
      granteeId: crewId,
      allow: true,
      durationSeconds: 60,
      expectedRevision: 0n,
      operationId: "cap-again",
    });
    expect(
      f.db.shipInventoryGrant.rows.map((g: any) => g.granteeId).sort(),
    ).toEqual(
      [crewId, ...[0, 1, 2, 4, 5, 6, 7].map((i) => `guest-${i}`)].sort(),
    );
  });

  it("idempotently grants compatible starter magazines once to pre-#312 starter characters without altering existing UUIDs", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId } = s;
    f.as(OWNER);

    // Simulate a pre-#312 live starter character: remove the new starter magazines & marker.
    const existingMags = f.db.inventoryItem.rows.filter(
      (i: Row) =>
        i.characterId === ownerId &&
        (i.definitionId === "ammo-mag-sidearm" ||
          i.definitionId === "ammo-mag-carbine"),
    );
    expect(existingMags.length).toBe(2);
    for (const mag of existingMags) {
      f.db.inventoryItem.id.delete(mag.id);
      f.db.inventoryItemPin.itemId.delete(mag.id);
      f.db.inventoryItemMembership.itemId.delete(mag.id);
    }
    const existingItemIdsBefore = f.db.inventoryItem.rows
      .filter((i: Row) => i.characterId === ownerId)
      .map((i: Row) => i.id)
      .sort();
    const revBefore = s.rev(ownerId);

    // Equip compact-pistol, spend 2 shots, then call reloadWeapon directly as a returning starter player.
    const pistol = s.charItem(ownerId, "compact-pistol");
    equipItem(f.ctx, {
      itemId: pistol.id,
      expectedRevision: revBefore,
      operationId: "equip-legacy-starter-pistol",
    });
    f.db.weaponEnergy.insert({
      itemId: pistol.id,
      energy: 84,
      checkpointMicros: f.raw.timestamp.microsSinceUnixEpoch,
      lastShotMicros: f.raw.timestamp.microsSinceUnixEpoch,
      revision: 1n,
      shotSequence: 2n,
      lastShotAngle: 0,
    });
    reloadWeapon(f.ctx, {
      itemId: pistol.id,
      expectedRevision: 1n,
      operationId: "legacy-starter-reload-1",
    });

    // Pistol reloaded to full capacity; starter magazines were granted once and 1 sidearm mag consumed (2 -> 1).
    expect(f.db.weaponEnergy.itemId.find(pistol.id).energy).toBe(
      LAB_WEAPONS["compact-pistol"].capacity,
    );
    const grantedSidearm = f.db.inventoryItem.rows.find(
      (i: Row) =>
        i.characterId === ownerId && i.definitionId === "ammo-mag-sidearm",
    );
    const grantedCarbine = f.db.inventoryItem.rows.find(
      (i: Row) =>
        i.characterId === ownerId && i.definitionId === "ammo-mag-carbine",
    );
    expect(grantedSidearm?.quantity).toBe(1);
    expect(grantedCarbine?.quantity).toBe(2);
    // Scoped inventory sidecar synced for every newly granted magazine.
    expect(
      f.db.inventoryItemMembership.itemId.find(grantedSidearm.id),
    ).toBeDefined();
    expect(
      f.db.inventoryItemMembership.itemId.find(grantedCarbine.id),
    ).toBeDefined();
    // Every pre-existing item UUID survived untouched.
    const survivingIds = f.db.inventoryItem.rows
      .filter((i: Row) => i.characterId === ownerId)
      .map((i: Row) => i.id);
    for (const id of existingItemIdsBefore) expect(survivingIds).toContain(id);

    // Even if the player later uses up all mags, ensureStarterAmmo is strictly one-time (never re-mints).
    f.db.inventoryItem.id.delete(grantedSidearm.id);
    f.db.inventoryItem.id.delete(grantedCarbine.id);
    expect(ensureStarterAmmo(f.ctx, ownerId)).toBe(false);
    expect(
      f.db.inventoryItem.rows.filter(
        (i: Row) =>
          i.characterId === ownerId &&
          (i.definitionId === "ammo-mag-sidearm" ||
            i.definitionId === "ammo-mag-carbine"),
      ),
    ).toHaveLength(0);
  });

  it("matches exact +60 power-cell refill amount between R reloadWeapon and useInventoryItem on battery weapons (#312)", async () => {
    const s = await setupWrenWithOwnerAndCrew();
    const { f, ownerId } = s;
    f.as(OWNER);
    const pockets = s.charPockets(ownerId);
    const beamId = "beam-parity-weapon";
    f.db.inventoryItem.insert({
      id: beamId,
      characterId: ownerId,
      definitionId: "beam-rifle",
      containerId: "",
      equipmentSlot: "hand",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    const cell = s.charItem(ownerId, "power-cell");
    f.db.inventoryItem.id.update({
      ...cell,
      containerId: pockets.id,
      x: 0,
      y: 0,
      quantity: 3,
    });
    f.db.weaponEnergy.insert({
      itemId: beamId,
      energy: 10,
      checkpointMicros: f.raw.timestamp.microsSinceUnixEpoch,
      lastShotMicros: f.raw.timestamp.microsSinceUnixEpoch,
      revision: 1n,
      shotSequence: 1n,
      lastShotAngle: 0,
    });

    // 1. R reloadWeapon consumes 1 power-cell and adds +60 (10 -> 70)
    reloadWeapon(f.ctx, {
      itemId: beamId,
      expectedRevision: 1n,
      operationId: "parity-reload-1",
    });
    expect(f.db.weaponEnergy.itemId.find(beamId).energy).toBe(70);
    expect(f.db.inventoryItem.id.find(cell.id).quantity).toBe(2);

    // 2. Advance past reloadMs; useInventoryItem consumes 1 power-cell and adds the exact same +60 (70 -> 130)
    f.raw.timestamp = {
      microsSinceUnixEpoch: f.raw.timestamp.microsSinceUnixEpoch + 3_000_000n,
    };
    useInventoryItem(f.ctx, {
      itemId: cell.id,
      targetItemId: beamId,
      expectedRevision: s.rev(ownerId),
      operationId: "parity-use-2",
    });
    expect(f.db.weaponEnergy.itemId.find(beamId).energy).toBe(130);
    expect(f.db.inventoryItem.id.find(cell.id).quantity).toBe(1);
  });
});
