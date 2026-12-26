import { expect, test, vi } from "vitest";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import {
  itemDefinitionTestTables,
  lifecycleEvents,
  lifecycleTestTables,
} from "./lifecycle-test-tables";
import { fixture, other, owner } from "./shared-world-test-fixture";
import { gridCorner, WREN_PLAN_JSON } from "./grid-storage-test-fixture";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { consumeShipStores } from "./ship-manifest";

vi.mock("spacetimedb/server", async () => ({
  ...(await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
  t: (await import("spacetimedb")).t,
}));

const ammo = shipAmmoItemId("pd-20mm");
const shipId = "ship1";
const deckId = "main";
const instanceId = shipId;
const characterId = "actor1";
const systemId = "system";
const placedObjectId = "locker-socket";

function table(key: string, index?: [string, string]) {
  type Row = Record<string, unknown>;
  const rows = new Map<unknown, Row>();
  const put = (row: Row) => rows.set(row[key], row);
  return {
    [key]: {
      find: (id: string) => rows.get(id),
      update: put,
      delete: (id: string) => rows.delete(id),
    },
    insert: put,
    ...(index && {
      [index[0]]: {
        *filter(value: string) {
          for (const row of rows.values())
            if (row[index[1]] === value) yield row;
        },
      },
    }),
  };
}

function stores() {
  const { db, ctx } = fixture();
  Object.assign(db, lifecycleTestTables(), itemDefinitionTestTables(), {
    constructionDeck: table("id"),
    gameShipAccess: table("shipId"),
    evaBody: table("characterId"),
    inventoryContainer: table("id", ["by_parent_item", "parentItemId"]),
    inventoryContainerScope: table("containerId", [
      "by_root",
      "rootContainerId",
    ]),
    inventoryItem: table("id"),
    inventoryItemMembership: table("itemId", ["by_container", "containerId"]),
    shipCargoContainer: table("id", ["by_ship", "shipId"]),
    instanceInventoryBinding: table("placedObjectId", [
      "by_instance",
      "instanceId",
    ]),
    stationConveyorParcelItem: table("itemId"),
    weaponEnergy: table("itemId"),
    constructionFlightDirty: table("shipId"),
  });
  db.constructionInstance.insert({
    id: shipId,
    owner,
    workspaceId: GAME_OWNED_TEMPLATE_NAMESPACE,
    revision: 3n,
    blueprintId: "trusted-prefab:wren@3",
    blueprintSha256: "pin",
    documentJson: WREN_PLAN_JSON,
  });
  db.constructionDeck.insert({ id: deckId, instanceId });
  db.constructionDeck.insert({ id: "hold", instanceId });
  db.constructionLocation.insert({ characterId, instanceId, deckId });
  db.gameShipAccess.insert({
    shipId,
    instanceId,
    deckId,
    characterId,
    owner,
    instanceRevision: 3n,
    templateSha256: "pin",
    lifecycle: "active",
  });
  db.shipWorldMotion.insert({ shipId, systemId });
  db.worldAdmission.insert({ shipId, systemId, characterId, owner });
  db.constructionFlightBinding.insert({ shipId });

  function storage(id: string, rootContainerId = id, parentItemId = "") {
    const placed = rootContainerId === "crate";
    db.inventoryContainer.insert({
      id,
      kind: "grid",
      name: id.toUpperCase(),
      parentItemId,
      characterId: "",
      shipId,
      carried: !!parentItemId,
    });
    db.inventoryContainerScope.insert({
      containerId: id,
      rootContainerId,
      instanceId,
      rootKind: "instance",
      lifecycle: "active",
      rootCharacterId: "",
      revision: 2n,
      instanceRevision: 3n,
      deckId: placed && !parentItemId ? "hold" : deckId,
      placedObjectId: placed ? "cargo:crate" : placedObjectId,
    });
  }
  function item(
    id: string,
    containerId: string,
    quantity = 1,
    definitionId = ammo,
  ) {
    const { rootContainerId } =
      db.inventoryContainerScope.containerId.find(containerId);
    db.inventoryItem.insert({
      id,
      definitionId,
      quantity,
      containerId,
      equipmentSlot: "",
      characterId: "",
    });
    db.inventoryItemMembership.insert({
      itemId: id,
      containerId,
      rootContainerId,
      rootCharacterId: "",
      revision: 4n,
    });
    db.inventoryItemPin.insert({
      itemId: id,
      definitionId,
      itemRevision: 1n,
      weaponRevision: 0n,
    });
  }
  db.instanceInventoryBinding.insert({
    placedObjectId,
    containerId: "locker",
    instanceId,
    deckId,
  });
  db.shipCargoContainer.insert({
    id: "crate",
    shipId,
    deckId: "hold",
    sizeClass: "cargo-crate-small",
    ...gridCorner(db as any, shipId),
    quarterTurns: 0,
    revision: 7n,
  });
  storage("locker");
  storage("crate");
  item("bag", "crate", 1, "backpack");
  storage("pouch", "crate", "bag");
  item("a", "locker", 3);
  item("b", "pouch", 5);
  item("c", "pouch", 2);
  item("tool", "crate", 1, "scanner");
  const context = ctx() as unknown as Parameters<typeof consumeShipStores>[0];
  const debit = (quantity: number) =>
    consumeShipStores(context, shipId, ammo, quantity);
  return { db, context, storage, item, debit };
}

test("personal, loose, foreign and stale items cannot be spent", () => {
  const { db, storage, item, debit } = stores();
  for (const id of ["ground", "pockets", "foreign"]) {
    storage(id);
    item(id + "-stack", id, 20);
  }
  db.inventoryContainerScope.containerId.find("ground").rootKind =
    "legacy-private";
  db.inventoryContainerScope.containerId.find("pockets").rootKind = "character";
  db.shipCargoContainer.insert({ id: "foreign", shipId: "other", deckId });
  db.inventoryItemMembership.itemId.find("b").rootCharacterId = "actor2";
  db.inventoryItem.id.find("c").containerId = "ground";
  db.inventoryItem.id.find("tool").equipmentSlot = "hand";
  db.inventoryContainerScope.containerId.find("locker").instanceRevision = 1n;
  expect(() => debit(1)).toThrow("Insufficient");
});

test("insufficient or invalid requests and container items cause no partial writes", () => {
  const { db, debit, context } = stores();
  const items = () =>
    ["a", "b", "bag", "c", "tool"].map((id) => ({
      ...db.inventoryItem.id.find(id),
    }));
  const before = items();
  for (const q of [0, -1, 1.25, NaN, Infinity, 11])
    expect(() => debit(q)).toThrow();
  expect(() => consumeShipStores(context, shipId, "scanner", 1)).toThrow();
  db.inventoryItem.id.find("bag").definitionId = ammo;
  expect(() => debit(9)).toThrow("unavailable");
  db.inventoryItem.id.find("bag").definitionId = "backpack";
  db.stationConveyorParcelItem.insert({ itemId: "b" });
  expect(() => debit(4)).toThrow();
  expect(items()).toEqual(before);
  expect(lifecycleEvents(db)).toEqual([]);
  expect(db.constructionFlightDirty.shipId.find(shipId)).toBeUndefined();
});

test("a partial debit removes empty stacks and sidecars, preserves surviving UUIDs and invalidates every ancestor once", () => {
  const { db, debit } = stores();
  db.weaponEnergy.insert({ itemId: "b" });
  db.inventoryItem.id.find("c").quantity = 6;
  // The smaller stack is used up first.
  debit(10);
  expect(db.inventoryItem.id.find("b")).toBeUndefined();
  expect(db.inventoryItemMembership.itemId.find("b")).toBeUndefined();
  expect(db.inventoryItemPin.itemId.find("b")).toBeUndefined();
  expect(db.weaponEnergy.itemId.find("b")).toBeUndefined();
  // The rounds in the locker are not on the cargo grid (#1241).
  expect(db.inventoryItem.id.find("a")).toMatchObject({ quantity: 3 });
  expect(db.inventoryItemPin.itemId.find("c")).toMatchObject({
    definitionId: ammo,
  });
  expect(db.inventoryItem.id.find("c")).toMatchObject({ quantity: 1 });
  expect(db.inventoryItemMembership.itemId.find("c").revision).toBe(5n);
  expect(db.inventoryContainerScope.containerId.find("pouch").revision).toBe(
    3n,
  );
  expect(db.inventoryContainerScope.containerId.find("locker").revision).toBe(
    2n,
  );
  expect(db.inventoryContainerScope.containerId.find("crate").revision).toBe(
    8n,
  );
  expect(db.shipCargoContainer.id.find("crate")).toMatchObject({
    revision: 8n,
    updatedMicros: 100n,
  });
  expect(db.constructionFlightDirty.shipId.find(shipId)).toBeDefined();
  expect(
    lifecycleEvents(db).map((e) => [e.objectId, e.kind, e.payload.consumed]),
  ).toEqual([["b", "object.destroyed", 5]]);
  expect(() => debit(2)).toThrow("Insufficient");
  debit(1);
  expect(db.inventoryItem.id.find("c")).toBeUndefined();
  for (const id of ["a", "bag", "tool"])
    expect(db.inventoryItem.id.find(id)).toBeDefined();
});

test("a bound cargo crate contributes its nested stack only once and preserves the highest revision", () => {
  const { db, storage, item, debit } = stores();
  db.instanceInventoryBinding.insert({
    placedObjectId: "cargo:crate",
    containerId: "crate",
    instanceId,
    deckId: "hold",
  });
  item("case", "pouch", 1, "backpack");
  storage("inner", "crate", "case");
  item("d", "inner", 6);
  expect(() => debit(14)).toThrow("Insufficient");
  debit(12);
  expect(db.inventoryItem.id.find("d")).toMatchObject({ quantity: 1 });
  expect(db.inventoryItemMembership.itemId.find("d").revision).toBe(5n);
  expect(db.inventoryContainerScope.containerId.find("inner").revision).toBe(
    3n,
  );
  expect(db.inventoryContainerScope.containerId.find("pouch").revision).toBe(
    3n,
  );
  expect(db.shipCargoContainer.id.find("crate").revision).toBe(8n);
});
