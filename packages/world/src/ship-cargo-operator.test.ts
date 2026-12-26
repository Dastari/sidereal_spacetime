import { inventoryDefinition } from "@sidereal/content/inventory";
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
import { SHIP_OPERATOR } from "./ship-operator";
import { readConstructionFlightInput } from "./construction-flight-input";
import { onboardNewCharacter } from "./ship-policy";
import { ensureCanonicalSystem } from "./shared-world";
import { assignPrefabShip, prefabShipSpawner } from "./ship-assign";
import {
  issueEmptySocketStorage,
  stockShipCargo,
  stockSlottedShipCargo,
  STOCKED_CARGO_GRID,
} from "./ship-cargo-operator";
import { FED_WREN_PIN, WREN_SUIT_LOCKER_SOCKET } from "./prefab-ship-pins";
import { setStarterPrefab } from "./ship-policy";
import {
  SHIP_ISSUE_KIT_IDS,
  protectedDefinitionUses,
} from "@sidereal/content/definition-references";
import {
  exchangeSuitLocker,
  reachableCargoSlotPolicies,
  moveScopedCargo,
  reachableCargoContainers,
  reachableCargoItems,
} from "./scoped-inventory-authority";
import { equipItem, inventoryItemsView } from "./inventory";
import {
  CREW_WARDROBE_KITS,
  CREW_WARDROBE_STARTER_DELIVERY,
  evaSuitCheck,
} from "@sidereal/content/crew-wardrobe";
import {
  INVENTORY_DEFINITIONS,
  OPERATOR_ITEM_KITS,
  characterEquipmentFromInventory,
} from "@sidereal/content/inventory";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { prefabById } from "@sidereal/content/prefabs";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { readFileSync } from "node:fs";

type Row = Record<string, any>;
let fixtureSequence = 0;
const PRIMARY: Record<string, string> = {
  lifecycleEvent: "eventId",
  objectLifecycle: "objectId",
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
  by_container: "containerId",
};

function fixture() {
  const tables = new Map<string, Row[]>();
  const key = (v: unknown) =>
    v && typeof (v as { toHexString?: unknown }).toHexString === "function"
      ? (v as { toHexString(): string }).toHexString()
      : String(v);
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
  const as = (hex: string) => {
    raw.sender = Identity.fromString(hex);
  };
  const snapshot = () =>
    JSON.stringify(
      [...tables].filter(([, rows]) => rows.length),
      (_, v) =>
        typeof v === "bigint"
          ? v.toString()
          : v && typeof v.toHexString === "function"
            ? v.toHexString()
            : v,
    );
  return { ctx: raw as any, db, as, snapshot };
}

const OWNER = "04".repeat(32);
const STRANGER = "07".repeat(32);

const wrenOwner = () => prefabOwner("fed.s.wren");

async function prefabOwner(prefabId: string) {
  await import("./prefab-ship-spawners");
  const f = fixture();
  f.as(OWNER);
  // The live database already has its canonical system; a prefab spawn never creates map rows.
  ensureCanonicalSystem(f.db as never);
  const characterId = onboardNewCharacter(f.ctx, "Dastari");
  f.as(SHIP_OPERATOR);
  const spawner = prefabShipSpawner(prefabId)!;
  assignPrefabShip(f.ctx, {
    operationId: "assign-prefab-01",
    characterId,
    prefabId,
    expectedCatalogRevision: spawner.catalogRevision,
    spawnPoseJson: "",
    expectedCharacterShipId: "",
    allowLegacy: false,
  });
  const shipId = f.db.character.id.find(characterId).shipId as string;
  return { f, characterId, shipId };
}

/** What stands in the rooms. Every ship also has a place for a canister at its tank. */
const storages = (f: any): any =>
  f.db.instanceInventoryBinding.rows.filter(
    (b: Row) => !b.placedObjectId.endsWith("fuel-tank.canister"),
  );
const crateBinding = (f: ReturnType<typeof fixture>) =>
  storages(f).find((b: Row) =>
    b.placedObjectId.endsWith(":hold/cargo.standard.medium"),
  );

const stockArgs = (
  characterId: string,
  shipId: string,
  ids: readonly string[],
  patch: Partial<Parameters<typeof stockShipCargo>[1]> = {},
) => ({
  operationId: "stock-wren-wardrobe-01",
  dryRun: false,
  characterId,
  shipId,
  socketKey: "hold/cargo.standard.medium",
  containerName: "Storage crate",
  definitionIdsJson: JSON.stringify(ids),
  ...patch,
});

test("Marauder cargo takes four spare missile crates with full unit mass, identity and replay checks", async () => {
  const { f, characterId, shipId } = await prefabOwner("rj.m.marauder");
  const socketKey = "cargo/cargo.standard.medium";
  const rounds = Array(4).fill(OPERATOR_ITEM_KITS["ship-missiles"]).flat();
  const stock = stockArgs(characterId, shipId, rounds, {
    operationId: "stock-marauder-missiles",
    socketKey,
    containerName: "Spare ship ammunition",
  });
  const dry = { ...stock, operationId: "plan-marauder-missiles", dryRun: true };
  stockShipCargo(f.ctx, dry);
  const plan = JSON.parse(
    f.db.shipOperatorOperation.operationId.find(dry.operationId).summaryJson,
  );
  expect(plan).toMatchObject({
    createdContainer: true,
    massKg: 384,
    maxMassKg: 1500,
  });
  expect(plan.items.map((i: Row) => i.quantity)).toEqual(Array(32).fill(1));
  // Its kitchen cupboard came with the ship.
  const crates = () =>
    storages(f).filter((s: Row) => !s.placedObjectId.includes("kitchen"));
  expect(crates()).toHaveLength(0);
  stockShipCargo(f.ctx, stock);
  const after = f.snapshot();
  stockShipCargo(f.ctx, stock);
  expect(f.snapshot()).toBe(after);
  const { containerId } = crates()[0];
  expect(readConstructionFlightInput(f.ctx, shipId).cargo).toContainEqual({
    containerId,
    massKg: 384,
    position: [3.65, -2.2],
  });
  const rows = f.db.inventoryItem.by_container.filter(containerId);
  expect(rows).toHaveLength(32);
  for (const row of rows) {
    expect(row).toMatchObject({
      definitionId: "ship-ammo-missile-std",
      quantity: 1,
    });
    expect(f.db.inventoryItemPin.itemId.find(row.id).itemRevision).toBe(1n);
    expect(
      f.db.inventoryItemMembership.itemId.find(row.id).rootContainerId,
    ).toBe(containerId);
  }
  expect(() =>
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, Array(2).fill("ship-ammo-torpedo-hvy"), {
        operationId: "stock-overweight",
        socketKey,
      }),
    ),
  ).toThrow("mass limit");
  expect(f.snapshot()).toBe(after);
  const mixed = [...rounds.slice(0, 9), "ship-ammo-torpedo-hvy"];
  stockShipCargo(
    f.ctx,
    stockArgs(characterId, shipId, mixed, {
      operationId: "stock-partial",
      socketKey: socketKey + "#1",
    }),
  );
  const second = crates()[1].containerId;
  expect(
    f.db.inventoryItem.by_container.filter(second).map((i: Row) => i.quantity),
  ).toEqual(Array(10).fill(1));
});

test("ammunition never enlarges an existing cargo binding", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  issueEmptySocketStorage(f.ctx, shipId, "hold/cargo.standard.medium", "Hold");
  const before = f.snapshot();
  expect(() =>
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, ["ship-ammo-torpedo-hvy"]),
    ),
  ).toThrow("mass limit");
  expect(f.snapshot()).toBe(before);
});

test("Wren exposes its hold crate, bunk locker and suit locker as storage sockets with approach points", () => {
  const sockets = prefabCargoSockets(prefabById("fed.s.wren")!, 0);
  expect(sockets.map((s) => s.key)).toEqual([
    "bunks/shipyard.equipment.wall-locker",
    "hold/cargo.standard.medium",
    WREN_SUIT_LOCKER_SOCKET,
  ]);
  const crate = sockets[1];
  // Wren r4 (12 x 7 m): the crate stands against the hold's aft wall, starboard corner.
  expect(crate.centreM).toEqual([2.65, -2.2]);
  // Front (fore) first: ship-local +y from the crate face.
  expect(crate.approachesM[0]).toEqual([2.65, -1.25]);
  // Wren r8: the suit locker backs onto the hall wall of the airlock chamber and opens to
  // starboard (ship-local +x), toward the inside airlock button.
  const suit = sockets[2];
  expect(suit).toMatchObject({
    designId: "shipyard.equipment.wall-locker",
    room: "hold",
    facing: "starboard",
    centreM: [2.05, 1.325],
  });
  expect(suit.approachesM[0]).toEqual([2.75, 1.325]);
});

test("live r3 Wren instances expose the same storage socket keys (in-place upgrade mapping)", () => {
  const r3 = readShipPrefab(
    JSON.parse(
      readFileSync(
        new URL("./fixtures/fed-s-wren-r3.prefab.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  const sockets = prefabCargoSockets(
    r3,
    0,
    prefabComponentCatalogFor("ship-components-v1@2"),
  );
  // Every live socket key exists in the registered revision; r8 only adds the suit locker.
  expect(
    prefabCargoSockets(prefabById("fed.s.wren")!, 0).map((s) => s.key),
  ).toEqual([
    ...sockets.filter((s) => !s.mountId).map((s) => s.key),
    WREN_SUIT_LOCKER_SOCKET,
  ]);
  expect(sockets[1].centreM).toEqual([2.15, -1.7]);
});

test("live r2 Wren instances (catalog revision 1) expose the same hold crate socket", () => {
  const r2 = readShipPrefab(
    JSON.parse(
      readFileSync(
        new URL("./fixtures/fed-s-wren-r2.prefab.json", import.meta.url),
        "utf8",
      ),
    ),
  );
  const sockets = prefabCargoSockets(
    r2,
    0,
    prefabComponentCatalogFor("ship-components-v1@1"),
  );
  expect(sockets.map((s) => s.key)).toContain("hold/cargo.standard.medium");
  expect(sockets.map((s) => s.key)).toContain(
    "bunks/shipyard.equipment.wall-locker",
  );
});

test("starter wardrobe delivery is uniforms, three role sets and the tier 1-2 pieces", () => {
  expect(
    CREW_WARDROBE_STARTER_DELIVERY.filter((id) =>
      id.startsWith("wardrobe-uniform-"),
    ),
  ).toHaveLength(4);
  expect(
    CREW_WARDROBE_STARTER_DELIVERY.filter((id) => /^wardrobe-t[12]-/.test(id)),
  ).toHaveLength(14);
  expect(
    CREW_WARDROBE_STARTER_DELIVERY.filter((id) => id.startsWith("crew-medic-")),
  ).toHaveLength(9);
  expect(new Set(CREW_WARDROBE_STARTER_DELIVERY).size).toBe(
    CREW_WARDROBE_STARTER_DELIVERY.length,
  );
});

test("only the deployment operator can stock ship cargo; game identities are refused", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  for (const hex of [OWNER, STRANGER]) {
    f.as(hex);
    expect(() =>
      stockShipCargo(
        f.ctx,
        stockArgs(characterId, shipId, ["wardrobe-uniform-command"]),
      ),
    ).toThrow("Deployment operator required");
  }
  // Only the suit locker the Wren was issued with is bound.
  expect(storages(f).map((b: Row) => b.placedObjectId)).toEqual([
    expect.stringMatching(/:hold\/shipyard\.equipment\.wall-locker$/),
  ]);
});

test("dry run plans the crate and placements and writes only its ledger row", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  f.as(SHIP_OPERATOR);
  const before = f.snapshot();
  stockShipCargo(
    f.ctx,
    stockArgs(
      characterId,
      shipId,
      ["wardrobe-uniform-command", "wardrobe-t1-chest"],
      {
        operationId: "stock-wren-dry-0001",
        dryRun: true,
      },
    ),
  );
  const ledger = f.db.shipOperatorOperation.operationId.find(
    "stock-wren-dry-0001",
  );
  const summary = JSON.parse(ledger.summaryJson);
  expect(ledger.kind).toBe("stock-ship-cargo-dry-run");
  expect(summary).toMatchObject({
    characterId,
    shipId,
    socketKey: "hold/cargo.standard.medium",
    createdContainer: true,
  });
  expect(summary.items.map((i: Row) => i.definitionId).sort()).toEqual([
    "wardrobe-t1-chest",
    "wardrobe-uniform-command",
  ]);
  const rows = f.db.shipOperatorOperation.rows as Row[];
  rows.splice(rows.indexOf(ledger), 1);
  expect(f.snapshot()).toBe(before);
});

test("rejects unknown sockets, unknown items, another character's ship and overfull crates", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  f.as(SHIP_OPERATOR);
  expect(() =>
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, ["wardrobe-t1-chest"], {
        socketKey: "bridge/none",
      }),
    ),
  ).toThrow("Unknown storage socket");
  expect(() =>
    stockShipCargo(f.ctx, stockArgs(characterId, shipId, ["no-such-item"])),
  ).toThrow("Unknown item definition");
  expect(() =>
    stockShipCargo(
      f.ctx,
      stockArgs("someone-else", shipId, ["wardrobe-t1-chest"]),
    ),
  ).toThrow("Character not found");
  expect(() =>
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, Array(60).fill("wardrobe-t2-chest")),
    ),
  ).toThrow("No room");
  // Nothing beyond the EVA suit the Wren was issued with and the clothes being worn.
  expect(
    f.db.inventoryItem.rows
      .filter(
        (i: Row) => i.definitionId.startsWith("wardrobe-") && !i.equipmentSlot,
      )
      .map((i: Row) => i.definitionId)
      .sort(),
  ).toEqual([...CREW_WARDROBE_KITS["eva-suit"]].sort());
});

test("stocks a loose crate aboard by its cargo id, and refuses one aboard another ship", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  const deck = f.db.constructionDeck.rows.find(
    (d: Row) => d.instanceId === shipId,
  );
  const scope = {
    rootKind: "instance",
    rootCharacterId: "",
    deckId: deck.id,
    instanceRevision: 1n,
    definitionRevision: "cargo-container:large",
    accessX: 1,
    accessY: 2,
    accessZ: 3,
    lifecycle: "active",
    revision: 1n,
  };
  for (const [id, instanceId] of [
    ["crate-here", shipId],
    ["crate-away", "another-ship"],
  ]) {
    f.db.inventoryContainer.insert({
      id,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: "Large crate",
      width: 16,
      height: 12,
      maxMassKg: 1200,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: instanceId,
      localX: 4,
      localY: 5,
      carried: false,
    });
    f.db.inventoryContainerScope.insert({
      ...scope,
      instanceId,
      containerId: id,
      rootContainerId: id,
      placedObjectId: `cargo:${id}`,
    });
  }
  const bindings = storages(f).length;
  f.as(SHIP_OPERATOR);
  stockShipCargo(
    f.ctx,
    stockArgs(characterId, shipId, ["wardrobe-t1-chest", "wardrobe-t1-back"], {
      socketKey: "cargo:crate-here",
    }),
  );
  const inside = f.db.inventoryItem.rows.filter(
    (i: Row) => i.containerId === "crate-here",
  );
  expect(inside.map((i: Row) => i.definitionId).sort()).toEqual([
    "wardrobe-t1-back",
    "wardrobe-t1-chest",
  ]);
  // The crate keeps its name, size, place and access point; only its revision moves.
  expect(f.db.inventoryContainer.id.find("crate-here")).toMatchObject({
    name: "Large crate",
    width: 16,
    height: 12,
    localX: 4,
  });
  expect(
    f.db.inventoryContainerScope.containerId.find("crate-here"),
  ).toMatchObject({
    ...scope,
    instanceId: shipId,
    placedObjectId: "cargo:crate-here",
    revision: 2n,
  });
  const backpack = f.db.inventoryContainer.rows.find((c: Row) =>
    inside.some((i: Row) => i.id === c.parentItemId),
  );
  expect(
    f.db.inventoryContainerScope.containerId.find(backpack.id),
  ).toMatchObject({
    placedObjectId: "cargo:crate-here",
    rootContainerId: "crate-here",
    definitionRevision: "cargo-container:large",
    accessX: 1,
  });
  expect(storages(f)).toHaveLength(bindings);
  for (const key of ["cargo:crate-away", "cargo:none", `cargo:${backpack.id}`])
    expect(() =>
      stockShipCargo(
        f.ctx,
        stockArgs(characterId, shipId, ["wardrobe-t1-chest"], {
          operationId: "stock-wren-loose-02",
          socketKey: key,
        }),
      ),
    ).toThrow("Unknown loose crate");
  // The gun kit goes into the same crate with ammunition to fire it.
  const guns = [
    ...OPERATOR_ITEM_KITS["military-guns"].slice(0, 15),
    ...OPERATOR_ITEM_KITS.ammunition,
  ];
  stockShipCargo(
    f.ctx,
    stockArgs(characterId, shipId, guns, {
      operationId: "stock-wren-loose-guns",
      socketKey: "cargo:crate-here",
    }),
  );
  const stocked = f.db.inventoryItem.rows
    .filter((i: Row) => i.containerId === "crate-here")
    .map((i: Row) => i.definitionId);
  for (const id of guns) expect(stocked).toContain(id);
  expect(() =>
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, ["carbine", "unique-aegis-tenon"], {
        operationId: "stock-wren-loose-unique",
        socketKey: "cargo:crate-here",
      }),
    ),
  ).toThrow("unique-aegis-tenon is a Unique");
});

test("stocks Wren's crate additively; the owner takes a uniform and equips it (visual follows)", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  const personalBefore = f.db.inventoryItem.rows
    .filter((i: Row) => i.characterId === characterId)
    .map((i: Row) => JSON.stringify(i));
  f.as(SHIP_OPERATOR);
  const first = CREW_WARDROBE_STARTER_DELIVERY.filter((id) =>
    id.startsWith("wardrobe-"),
  );
  stockShipCargo(f.ctx, stockArgs(characterId, shipId, first));
  // Replaying the same operation is a no-op; a second batch reuses the bound crate.
  stockShipCargo(f.ctx, stockArgs(characterId, shipId, first));
  stockShipCargo(
    f.ctx,
    stockArgs(characterId, shipId, ["crew-medic-chest"], {
      operationId: "stock-wren-wardrobe-02",
    }),
  );
  const binding = crateBinding(f);
  expect(storages(f)).toHaveLength(2);
  const crate = f.db.inventoryContainer.id.find(binding.containerId);
  expect(crate).toMatchObject({
    characterId: "",
    shipId,
    width: STOCKED_CARGO_GRID.width,
    height: STOCKED_CARGO_GRID.height,
    name: "Storage crate",
  });
  const stocked = f.db.inventoryItemMembership.rows.filter(
    (m: Row) => m.rootContainerId === crate.id,
  );
  expect(stocked).toHaveLength(first.length + 1);
  // Existing personal items are untouched.
  expect(
    f.db.inventoryItem.rows
      .filter((i: Row) => i.characterId === characterId)
      .map((i: Row) => JSON.stringify(i)),
  ).toEqual(personalBefore);
  // Backpacks carry their own nested storage under the same root.
  const packs = f.db.inventoryItem.rows.filter((i: Row) =>
    /^wardrobe-t[12]-back$/.test(i.definitionId),
  );
  for (const pack of packs)
    expect(
      f.db.inventoryContainer.rows.find((c: Row) => c.parentItemId === pack.id),
    ).toBeTruthy();

  // The owner walks to the approach point: the crate becomes reachable.
  f.as(OWNER);
  const scope = f.db.inventoryContainerScope.containerId.find(crate.id);
  const actor = f.db.character.id.find(characterId);
  f.db.character.id.update({ ...actor, localX: 4, localY: 4 });
  expect(reachableCargoContainers(f.ctx)).toEqual([]);
  f.db.character.id.update({
    ...actor,
    localX: scope.accessX,
    localY: scope.accessY,
  });
  // A current game session (the live client's authenticated connection).
  f.db.authSession.insert({
    id: "session-owner",
    owner: Identity.fromString(OWNER),
    game: true,
    expiresMicros: 10n ** 18n,
  });
  expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(crate.id);
  const uniform = reachableCargoItems(f.ctx).find(
    (i) => i.definitionId === "wardrobe-uniform-medical",
  )!;
  const pack = f.db.inventoryItem.rows.find(
    (i: Row) => i.characterId === characterId && i.equipmentSlot === "back",
  );
  const packStorage = f.db.inventoryContainer.rows.find(
    (c: Row) => c.parentItemId === pack.id,
  );
  const revision = (id: string) =>
    f.db.inventoryContainerScope.containerId.find(id).revision;
  // First free 2x3 cell block in the pack (the personal kit already uses part of it).
  const taken = f.db.inventoryItem.rows
    .filter((i: Row) => i.containerId === packStorage.id)
    .map((i: Row) => {
      const d = INVENTORY_DEFINITIONS.find((x) => x.id === i.definitionId)!;
      return i.rotated
        ? [i.x, i.y, d.height, d.width]
        : [i.x, i.y, d.width, d.height];
    });
  const free = (x: number, y: number) =>
    x + 2 <= packStorage.width &&
    y + 3 <= packStorage.height &&
    taken.every(
      ([tx, ty, w, h]: number[]) =>
        x >= tx + w || x + 2 <= tx || y >= ty + h || y + 3 <= ty,
    );
  let spot: [number, number] | undefined;
  for (let y = 0; y < packStorage.height && !spot; y++)
    for (let x = 0; x < packStorage.width && !spot; x++)
      if (free(x, y)) spot = [x, y];
  expect(spot).toBeTruthy();
  moveScopedCargo(f.ctx, {
    operationId: "take-uniform-01",
    itemId: uniform.id,
    expectedItemRevision: uniform.revision,
    sourceContainerId: crate.id,
    expectedSourceRevision: revision(crate.id),
    destinationContainerId: packStorage.id,
    expectedDestinationRevision: revision(packStorage.id),
    expectedCharacterRevision:
      f.db.inventoryState.characterId.find(characterId).revision,
    x: spot![0],
    y: spot![1],
    rotated: false,
  });
  expect(f.db.inventoryItem.id.find(uniform.id)).toMatchObject({
    characterId,
    containerId: packStorage.id,
  });
  equipItem(f.ctx, {
    itemId: uniform.id,
    expectedRevision:
      f.db.inventoryState.characterId.find(characterId).revision,
    operationId: "equip-uniform-01",
  });
  const items = inventoryItemsView(f.ctx);
  expect(items.find((i) => i.id === uniform.id)?.equipmentSlot).toBe("uniform");
  expect(characterEquipmentFromInventory(items)).toMatchObject({
    uniform: "wardrobe-uniform-medical",
  });
});

test("the two delivery kits fit Wren's hold crate and bunk locker", async () => {
  const { f, characterId, shipId } = await wrenOwner();
  f.as(SHIP_OPERATOR);
  stockShipCargo(
    f.ctx,
    stockArgs(characterId, shipId, CREW_WARDROBE_KITS["uniforms-and-tiers"], {
      operationId: "stock-wren-crate-01",
    }),
  );
  stockShipCargo(
    f.ctx,
    stockArgs(characterId, shipId, CREW_WARDROBE_KITS["role-sets"], {
      operationId: "stock-wren-locker-01",
      socketKey: "bunks/shipyard.equipment.wall-locker",
      containerName: "Wall locker",
    }),
  );
  expect(storages(f)).toHaveLength(3);
  expect(
    f.db.inventoryItemMembership.rows.filter((m: Row) =>
      storages(f).some(
        (b: Row) =>
          b.containerId === m.rootContainerId &&
          !b.placedObjectId.endsWith(WREN_SUIT_LOCKER_SOCKET),
      ),
    ),
  ).toHaveLength(CREW_WARDROBE_STARTER_DELIVERY.length);
  for (const b of storages(f)) {
    const scope = f.db.inventoryContainerScope.containerId.find(b.containerId);
    expect([scope.accessX, scope.accessY].every(Number.isFinite)).toBe(true);
    expect(scope.accessZ).toBeCloseTo(0.1875, 6);
  }
});

test("the weapons-and-tools kit fits an empty Wren locker, or splits beside both wardrobe deliveries", async () => {
  const locker = {
    socketKey: "bunks/shipyard.equipment.wall-locker",
    containerName: "Wall locker",
  };
  const held = (f: Awaited<ReturnType<typeof wrenOwner>>["f"]) =>
    [...f.db.inventoryItem.iter()].map((i: Row) => i.definitionId as string);
  {
    const { f, characterId, shipId } = await wrenOwner();
    f.as(SHIP_OPERATOR);
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, OPERATOR_ITEM_KITS["weapons-and-tools"], {
        operationId: "stock-wren-locker-01",
        ...locker,
      }),
    );
    for (const id of OPERATOR_ITEM_KITS["weapons-and-tools"])
      expect(held(f), id).toContain(id);
  }
  // Beside the uniforms (hold crate) and role sets (locker): weapons in the crate, the rest in the locker.
  const { f, characterId, shipId } = await wrenOwner();
  f.as(SHIP_OPERATOR);
  let n = 0;
  const stock = (kit: string, where = {}) =>
    stockShipCargo(
      f.ctx,
      stockArgs(characterId, shipId, OPERATOR_ITEM_KITS[kit], {
        operationId: "stock-wren-split-0" + ++n,
        ...where,
      }),
    );
  stock("uniforms-and-tiers");
  stock("role-sets", locker);
  expect(() => stock("weapons-and-tools", locker)).toThrow("No room");
  stock("weapons");
  stock("tools-and-utility", locker);
  for (const id of OPERATOR_ITEM_KITS["weapons-and-tools"])
    expect(held(f), id).toContain(id);
  expect(INVENTORY_DEFINITIONS.find((d) => d.id === "shotgun")?.equipSlot).toBe(
    "hand",
  );
});

test("a new Wren is issued with the EVA suit in its suit locker; the owner takes it and suits up", async () => {
  expect(FED_WREN_PIN.issueStock).toEqual([
    {
      socketKey: WREN_SUIT_LOCKER_SOCKET,
      containerName: "Suit locker",
      kit: "eva-suit",
    },
  ]);
  await import("./prefab-ship-spawners");
  const f = fixture();
  ensureCanonicalSystem(f.db as never);
  // Starter onboarding (the policy names the Wren): the ship and its suit come in one transaction.
  f.as(SHIP_OPERATOR);
  setStarterPrefab(f.ctx, {
    operationId: "starter-wren-01",
    prefabId: "fed.s.wren",
    expectedCatalogRevision: FED_WREN_PIN.catalogRevision,
    allowLegacy: true, // An earlier plan.
  });
  f.as(OWNER);
  const characterId = onboardNewCharacter(f.ctx, "Dastari");
  const shipId = f.db.character.id.find(characterId).shipId as string;
  expect(shipId).not.toBe("");
  const [binding] = storages(f);
  expect(storages(f)).toHaveLength(1);
  expect(binding.placedObjectId.endsWith(":" + WREN_SUIT_LOCKER_SOCKET)).toBe(
    true,
  );
  const locker = f.db.inventoryContainer.id.find(binding.containerId);
  expect(locker).toMatchObject({
    characterId: "",
    shipId,
    name: "Suit locker",
    width: STOCKED_CARGO_GRID.width,
    height: STOCKED_CARGO_GRID.height,
  });
  const inLocker = f.db.inventoryItem.rows.filter(
    (i: Row) => i.containerId === locker.id,
  );
  expect(inLocker.map((i: Row) => i.definitionId).sort()).toEqual(
    [...CREW_WARDROBE_KITS["eva-suit"]].sort(),
  );
  // Issued through the pinned creation path (X-2): every suit item pins its definition revision,
  // and the retire guard (X-3) protects every issued definition.
  for (const item of inLocker) {
    expect(f.db.inventoryItemPin.itemId.find(item.id)).toMatchObject({
      definitionId: item.definitionId,
      source: "created",
    });
    expect(protectedDefinitionUses("item", item.definitionId)).toContain(
      'the "eva-suit" kit issued with every new ship',
    );
  }
  for (const stock of FED_WREN_PIN.issueStock ?? [])
    expect(SHIP_ISSUE_KIT_IDS as readonly string[]).toContain(stock.kit);
  // Room to spare: the kit takes 26 of the 196 cells.
  const cells = inLocker
    .map((i: Row) =>
      INVENTORY_DEFINITIONS.find((d) => d.id === i.definitionId)!,
    )
    .reduce(
      (n: number, d: { width: number; height: number }) =>
        n + d.width * d.height,
      0,
    );
  expect(cells).toBeLessThan((locker.width * locker.height) / 4);
  // No operator ledger row: issue stock is part of the issuing transaction.
  expect(
    f.db.shipOperatorOperation.rows.filter((r: Row) =>
      r.kind.startsWith("stock-ship-cargo"),
    ),
  ).toHaveLength(0);

  // Standing at the locker's approach, the owner can reach it and take every suit part.
  const scope = f.db.inventoryContainerScope.containerId.find(locker.id);
  const actor = f.db.character.id.find(characterId);
  f.db.character.id.update({
    ...actor,
    localX: scope.accessX,
    localY: scope.accessY,
  });
  f.db.authSession.insert({
    id: "session-owner",
    owner: Identity.fromString(OWNER),
    game: true,
    expiresMicros: 10n ** 18n,
  });
  expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(locker.id);
  const revision = (id: string) =>
    f.db.inventoryContainerScope.containerId.find(id).revision;
  const definition = (id: string) =>
    INVENTORY_DEFINITIONS.find((d) => d.id === id)!;
  // The client's "Equip" on a cargo item: a scoped transfer to the first free carried cell
  // (pockets or the worn pack, either orientation), then the normal equip.
  const freeCell = (container: Row, w: number, h: number) => {
    const taken = f.db.inventoryItem.rows
      .filter((i: Row) => i.containerId === container.id)
      .map((i: Row) => {
        const q = definition(i.definitionId);
        return i.rotated
          ? [i.x, i.y, q.height, q.width]
          : [i.x, i.y, q.width, q.height];
      });
    for (const [cw, ch, rotated] of [
      [w, h, false],
      [h, w, true],
    ] as const)
      for (let y = 0; y + ch <= container.height; y++)
        for (let x = 0; x + cw <= container.width; x++)
          if (
            taken.every(
              ([tx, ty, tw, th]: number[]) =>
                x >= tx + tw || x + cw <= tx || y >= ty + th || y + ch <= ty,
            )
          )
            return { x, y, rotated };
    return undefined;
  };
  let op = 0;
  const move = (itemId: string, from: string, to: string, at: Row) =>
    moveScopedCargo(f.ctx, {
      operationId: `suit-move-${++op}`,
      itemId,
      expectedItemRevision:
        reachableCargoItems(f.ctx).find((i) => i.id === itemId)?.revision ??
        f.db.inventoryItemMembership.itemId.find(itemId)?.revision,
      sourceContainerId: from,
      expectedSourceRevision: revision(from),
      destinationContainerId: to,
      expectedDestinationRevision: revision(to),
      expectedCharacterRevision:
        f.db.inventoryState.characterId.find(characterId).revision,
      x: at.x,
      y: at.y,
      rotated: at.rotated,
    });
  const carried = () =>
    f.db.inventoryContainer.rows.filter(
      (c: Row) =>
        c.kind === "grid" &&
        (c.carried ||
          f.db.inventoryItem.rows.some(
            (i: Row) =>
              i.id === c.parentItemId &&
              i.characterId === characterId &&
              i.equipmentSlot,
          )),
    );
  const suit = reachableCargoItems(f.ctx).filter((i) =>
    i.definitionId.startsWith("wardrobe-suit-"),
  );
  expect(suit).toHaveLength(4);
  for (const part of suit) {
    const d = definition(part.definitionId);
    let spot: { container: Row; at: Row } | undefined;
    const find = () => {
      for (const container of carried()) {
        const at = freeCell(container, d.width, d.height);
        if (at) return { container, at };
      }
    };
    spot = find();
    if (!spot) {
      // The starter pack is full: stow its bulkiest item in the locker (room to spare) first.
      const pack = carried().find((c: Row) => c.parentItemId)!;
      const bulky = f.db.inventoryItem.rows
        .filter((i: Row) => i.containerId === pack.id)
        .sort(
          (x: Row, y: Row) =>
            definition(y.definitionId).width *
              definition(y.definitionId).height -
            definition(x.definitionId).width *
              definition(x.definitionId).height,
        )[0];
      const q = definition(bulky.definitionId);
      move(bulky.id, pack.id, locker.id, freeCell(locker, q.width, q.height)!);
      spot = find();
    }
    expect(spot, part.definitionId).toBeTruthy();
    move(part.id, locker.id, spot!.container.id, spot!.at);
    equipItem(f.ctx, {
      itemId: part.id,
      expectedRevision:
        f.db.inventoryState.characterId.find(characterId).revision,
      operationId: `equip-${part.definitionId}`,
    });
  }
  const worn = inventoryItemsView(f.ctx)
    .filter((i) => i.equipmentSlot)
    .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
  expect(evaSuitCheck(worn)).toEqual({ ready: true, missing: [] });
});

test.each([
  {
    fixtureKind: "suit-locker-glass",
    outfit: [...CREW_WARDROBE_KITS["eva-suit"]],
  },
  {
    fixtureKind: "suit-locker-open",
    outfit: [
      "wardrobe-uniform-command",
      "wardrobe-t1-chest",
      "wardrobe-t1-back",
      "wardrobe-t1-belt",
      "wardrobe-t1-boots",
      "wardrobe-t1-shoulders",
      "wardrobe-t1-gloves",
      "wardrobe-t1-legs",
      "crew-captain-helmet",
      "crew-engineer-visor",
    ],
  },
  { fixtureKind: "suit-mannequin", outfit: ["wardrobe-uniform-command"] },
])(
  "$fixtureKind exchanges every body slot and moves what is in the backpack into the new one",
  async ({ fixtureKind, outfit }) => {
    const { f, characterId, shipId } = await wrenOwner();
    const { db, ctx } = f;
    const stock = (ids: string[], operationId: string) => ({
      ...stockArgs(characterId, shipId, ids, { operationId }),
      fixtureKind,
    });
    f.as(OWNER);
    expect(() =>
      stockSlottedShipCargo(ctx, stock(outfit, "owner-stock-suit")),
    ).toThrow("Deployment operator");
    f.as(SHIP_OPERATOR);
    // No conversion of the issued stock. Empty existing sockets can opt in.
    expect(() =>
      stockSlottedShipCargo(ctx, {
        ...stock([], "reject-occupied-socket"),
        socketKey: WREN_SUIT_LOCKER_SOCKET,
      }),
    ).toThrow("empty storage socket");
    const bound =
      fixtureKind === "suit-mannequin"
        ? issueEmptySocketStorage(
            ctx,
            shipId,
            "hold/cargo.standard.medium",
            "Storage crate",
          )
        : undefined;
    expect(() =>
      stockSlottedShipCargo(ctx, stock(["medkit"], "reject-suit-stock")),
    ).toThrow("slot-incompatible");
    expect(() =>
      stockSlottedShipCargo(
        ctx,
        stock([...outfit, outfit[0]], "reject-suit-duplicates"),
      ),
    ).toThrow("slot-capacity");
    stockSlottedShipCargo(ctx, stock(outfit, "stock-suit-outfit"));
    const lockerId = crateBinding(f).containerId as string;
    if (bound) expect(lockerId).toBe(bound);
    const scope = db.inventoryContainerScope.containerId.find(lockerId);
    f.as(OWNER);
    db.authSession.insert({
      id: "owner-game",
      owner: Identity.fromString(OWNER),
      game: true,
      expiresMicros: 10n ** 18n,
    });
    const actor = db.character.id.find(characterId);
    const request = (operationId: string) => ({
      operationId,
      sourceContainerId: lockerId,
      expectedSourceRevision: db.inventoryContainerScope.containerId.find(
        lockerId,
      ).revision as bigint,
      expectedCharacterRevision: db.inventoryState.characterId.find(characterId)
        .revision as bigint,
    });
    const exchange = request("swap-suit-001");
    db.character.id.update({ ...actor, localX: 4, localY: 4 });
    expect(() => exchangeSuitLocker(ctx, exchange)).toThrow();
    expect(reachableCargoSlotPolicies(ctx)).toEqual([]);
    db.character.id.update({
      ...actor,
      localX: scope.accessX,
      localY: scope.accessY,
    });
    expect(reachableCargoSlotPolicies(ctx)).toMatchObject([
      { containerId: lockerId, fixtureKind },
    ]);
    const carried = () =>
      db.inventoryItem.rows.filter((i: Row) => i.characterId === characterId);
    const oldPack = carried().find((i: Row) => i.equipmentSlot === "back");
    const canister = carried().find(
      (i: Row) => i.definitionId === "resource-canister",
    );
    const reservoir = db.inventoryContainer.rows.find(
      (c: Row) => c.parentItemId === canister.id,
    );
    const hotbar = db.inventoryHotbar.rows[0];
    db.inventoryHotbar.id.update({ ...hotbar, itemId: canister.id });
    // Without a backpack to give in return, the worn one stays on.
    const givesPack = outfit.some(
      (id) => inventoryDefinition(id)!.equipSlot === "back",
    );
    const identity = () =>
      db.inventoryItem.rows.map((i: Row) => [i.id, i.definitionId, i.quantity]);
    const before = identity();
    exchangeSuitLocker(ctx, exchange);
    expect(
      carried()
        .filter((i: Row) => i.equipmentSlot)
        .map((i: Row) => i.definitionId)
        .sort(),
    ).toEqual([...outfit, ...(givesPack ? [] : ["field-pack"])].sort());
    const moves = db.lifecycleEvent.rows.filter(
      (e: Row) => e.causationId === characterId + ":swap-suit-001",
    );
    if (givesPack) {
      const deposited = moves.find((e: Row) => e.objectId === oldPack.id);
      expect(JSON.parse(deposited.payloadJson)).toMatchObject({
        from: { characterId },
        to: { characterId: "", containerId: lockerId },
      });
    }
    expect(
      moves.some(
        (e: Row) => JSON.parse(e.payloadJson).to.characterId === characterId,
      ),
    ).toBe(true);
    expect(db.inventoryItem.id.find(oldPack.id)).toMatchObject(
      givesPack
        ? { containerId: lockerId, characterId: "", equipmentSlot: "" }
        : oldPack,
    );
    // The new backpack holds what the old one did, so the hotbar keeps it.
    const newPack = carried().find((i: Row) => i.equipmentSlot === "back"),
      newBag = db.inventoryContainer.rows.find(
        (c: Row) => c.parentItemId === newPack.id,
      );
    expect(db.inventoryItem.id.find(canister.id)).toMatchObject({
      containerId: newBag.id,
      characterId,
    });
    expect(db.inventoryItemMembership.itemId.find(canister.id)).toMatchObject({
      rootCharacterId: characterId,
    });
    expect(db.inventoryContainer.id.find(reservoir.id)).toMatchObject({
      characterId,
      amountLitres: reservoir.amountLitres,
    });
    expect(db.inventoryHotbar.id.find(hotbar.id).itemId).toBe(canister.id);
    expect(request("next")).toMatchObject({
      expectedSourceRevision: exchange.expectedSourceRevision + 1n,
      expectedCharacterRevision: exchange.expectedCharacterRevision + 1n,
    });
    const after = f.snapshot();
    exchangeSuitLocker(ctx, exchange);
    expect(() =>
      exchangeSuitLocker(ctx, request(exchange.operationId)),
    ).toThrow("replay-conflict");
    for (const field of [
      "expectedSourceRevision",
      "expectedCharacterRevision",
    ] as const) {
      expect(() =>
        exchangeSuitLocker(ctx, {
          ...request("stale-suit-swap"),
          [field]: exchange[field],
        }),
      ).toThrow("revision-conflict");
    }
    expect(f.snapshot()).toEqual(after);
    const restore = request("swap-suit-002");
    exchangeSuitLocker(ctx, restore);
    expect(db.inventoryItem.id.find(oldPack.id)).toEqual(oldPack);
    expect(db.inventoryItem.id.find(canister.id)).toEqual(canister);
    expect(db.inventoryContainer.id.find(reservoir.id)).toEqual(reservoir);
    expect(identity()).toEqual(before);
    db.authSession.rows.splice(0);
    expect(() => exchangeSuitLocker(ctx, restore)).toThrow();
  },
);
