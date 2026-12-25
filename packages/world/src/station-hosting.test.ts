import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({
  requireGame: (ctx: { live?: boolean }) => {
    if (ctx.live === false) throw Error("Active game authentication required");
  },
  canReadGame: (ctx: { live?: boolean }) => ctx.live !== false,
}));
vi.mock("./combat", () => ({ clearAim: vi.fn() }));

import { emptyLayout, stampTile } from "@sidereal/content/ship-layout";
import {
  CONSTRUCTION_COMPILER,
  CONSTRUCTION_SCHEMA,
  type ConstructionDocument,
} from "@sidereal/content/construction";
import { buildHandheldDisplayPolicy } from "@sidereal/sim/inventory-slot-policy";
import { SHIP_OPERATOR } from "./ship-operator";
import { clearConstructionCollisionCache } from "./construction-doors";
import { forgetShipParts } from "./ship-parts-kept";
import {
  acceptedStationVisitorAccess,
  clearStationRoomCache,
  ownCharacterWallet,
  ownStationAdmission,
  reachableStationContainerPolicies,
  stationVisitorPositionAllowed,
  visibleStationInstances,
} from "./station-hosting";
import {
  leaveReview,
  ownDecks,
  ownInstances,
  ownLocation,
  readableInstances,
  stepActor,
} from "./construction-instances";
import {
  currentInteriorCrew,
  visibleInteriorBodies,
} from "./construction-passenger-views";
import {
  equipScopedCargoItem,
  moveScopedCargo,
  reachableCargoContainers,
  reachableCargoItems,
} from "./scoped-inventory-authority";
import { commitPin, itemDefinitions } from "./item-definitions";
import { ownItemDefinitionPins } from "./item-definition-views";
import { ownItemEffects, ownItemRolls } from "./item-rolls";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  worldSystem: "id",
  ship: "id",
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
  worldAdmission: "characterId",
  gameShipAccess: "shipId",
  constructionInstance: "id",
  constructionDeck: "id",
  constructionLocation: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionFlightReview: "characterId",
  constructionReviewOrigin: "characterId",
  constructionPassengerVisit: "characterId",
  constructionPilotSeat: "characterId",
  constructionTraversal: "characterId",
  constructionStairWalk: "characterId",
  couchSeat: "characterId",
  evaBody: "characterId",
  evaSuit: "characterId",
  shipGravityState: "shipId",
  shipPowerInstallation: "shipId",
  authSession: "connectionId",
  retiredIdentity: "source",
  characterVitals: "characterId",
  station: "id",
  input: "characterId",
  inventoryState: "characterId",
  inventoryContainer: "id",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItem: "id",
  itemRoll: "itemId",
  itemEffect: "itemId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  inventoryHotbar: "id",
  scopedInventoryReceipt: "id",
  shipCargoContainer: "id",
  shipFurnishingState: "shipId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  stationInstance: "stationId",
  stationRoomPolicy: "id",
  stationVisitorAdmission: "characterId",
  stationContainerPolicy: "containerId",
  stationCommerceReceipt: "id",
  characterWallet: "characterId",
  characterCurrency: "id",
  currencyChange: "id",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleCursor: "consumerId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
};

const FIELD: Record<string, string | readonly string[]> = {
  by_owner: "owner",
  by_system: "systemId",
  by_station: "stationId",
  by_station_room: ["stationId", "roomId"],
  by_actor: "actorId",
  by_character: "characterId",
  by_root: "rootContainerId",
  by_instance: "instanceId",
  by_instance_deck: ["instanceId", "deckId"],
  by_ship: "shipId",
  by_principal: "principal",
  by_grantee: "granteeOwner",
  shipId: "shipId",
  constructionInstanceId: "constructionInstanceId",
};

const VISITOR_HEX = "11".repeat(32);
const LESSEE_HEX = "22".repeat(32);
const STAFF_HEX = "33".repeat(32);
const NOW_MICROS = 2_000_000_000n;

/** Wide 40 m x 20 m open station concourse deck (x: 0..40, y: 0..20). */
function stationDocument(deckId: string): string {
  const layout = emptyLayout("helion-waypoint", deckId);
  layout.tiles = [];
  for (let gx = 0; gx < 20; gx++) {
    for (let gy = 0; gy < 10; gy++) {
      layout.tiles.push(
        stampTile(`t-${gx}-${gy}`, deckId, "rectangle", [gx * 64, gy * 64]),
      );
    }
  }
  const doc: ConstructionDocument = {
    schema: CONSTRUCTION_SCHEMA,
    compiler: CONSTRUCTION_COMPILER,
    layout,
    floorKit: { id: "station-floor", revision: "r1", sha256: "0".repeat(64) },
    floors: [],
  };
  return JSON.stringify(doc);
}

/**
 * Multi-room station concourse deck (x: 0..24, y: 0..10):
 * - `market`: x in [0, 8], y in [0, 10] plus south corridor x in [8, 24], y in [0, 2]
 * - `stockroom`: x in [8, 16], y in [2, 10]
 * - `locker-bay`: x in [16, 24], y in [2, 10]
 */
function multiRoomStationDocument(deckId: string): string {
  const layout = emptyLayout("helion-waypoint-rooms", deckId, "station-module");
  layout.tiles = [];
  const marketTiles: string[] = [];
  const stockroomTiles: string[] = [];
  const lockerTiles: string[] = [];
  for (let gx = 0; gx < 12; gx++) {
    for (let gy = 0; gy < 5; gy++) {
      const id = `t-${gx}-${gy}`;
      layout.tiles.push(stampTile(id, deckId, "rectangle", [gx * 64, gy * 64]));
      if (gx < 4 || gy === 0) marketTiles.push(id);
      else if (gx < 8) stockroomTiles.push(id);
      else lockerTiles.push(id);
    }
  }
  layout.rooms = [
    {
      id: "market",
      deckId,
      name: "Market Concourse",
      type: "market",
      seed: [32, 32],
      boundaryIds: [],
      tileIds: marketTiles,
      access: "visitors",
      floorTheme: "station",
      wallTheme: "station",
    },
    {
      id: "stockroom",
      deckId,
      name: "Staff Stockroom",
      type: "storage",
      seed: [288, 96],
      boundaryIds: [],
      tileIds: stockroomTiles,
      access: "restricted",
      floorTheme: "station",
      wallTheme: "station",
    },
    {
      id: "locker-bay",
      deckId,
      name: "Leased Locker Bay",
      type: "locker",
      seed: [544, 96],
      boundaryIds: [],
      tileIds: lockerTiles,
      access: "restricted",
      floorTheme: "station",
      wallTheme: "station",
    },
  ];
  const doc: ConstructionDocument = {
    schema: CONSTRUCTION_SCHEMA,
    compiler: CONSTRUCTION_COMPILER,
    layout,
    floorKit: { id: "station-floor", revision: "r1", sha256: "0".repeat(64) },
    floors: [],
  };
  return JSON.stringify(doc);
}

const denyWalkStairHooks = {
  physicalChanged: () => {},
  mayConsumeMovement: () => false,
  mayEnter: () => false,
  incompatibleActivity: () => false,
  clearControls: () => {},
  suspendCombat: () => {},
  completeSafeEgress: () => {},
  otherAcceptedPosition: () => undefined,
};

function makeFixture() {
  const key = (v: unknown): string =>
    v && typeof (v as { toHexString?: () => string }).toHexString === "function"
      ? (v as { toHexString: () => string }).toHexString()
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
              throw Error(`Duplicate row in ${name}`);
            rows.push({ ...row });
            return row;
          },
        },
        {
          get(t, index: string) {
            if (index in t) return (t as any)[index];
            const column = FIELD[index] ?? index;
            return {
              find: (value: unknown) => {
                if (Array.isArray(column)) {
                  const vals = value as unknown[];
                  return rows.find((r) =>
                    column.every((c, i) => key(r[c]) === key(vals[i])),
                  );
                }
                return rows.find(
                  (r) => key(r[column as string]) === key(value),
                );
              },
              filter: (value: unknown) => {
                if (Array.isArray(column)) {
                  const vals = value as unknown[];
                  return rows.filter((r) =>
                    column.every((c, i) => key(r[c]) === key(vals[i])),
                  );
                }
                return rows.filter(
                  (r) => key(r[column as string]) === key(value),
                );
              },
              update: (row: Row) => {
                const at = rows.findIndex((r) => key(r[pk]) === key(row[pk]));
                if (at < 0) throw Error(`Missing row in ${name}`);
                rows[at] = { ...row };
              },
              delete: (value: unknown) => {
                const at = rows.findIndex(
                  (r) => key(r[column as string]) === key(value),
                );
                if (at >= 0) rows.splice(at, 1);
              },
            };
          },
        },
      );
      return target[name];
    },
  });

  const operatorId = Identity.fromString(SHIP_OPERATOR);
  const visitorId = Identity.fromString(VISITOR_HEX);
  const lesseeId = Identity.fromString(LESSEE_HEX);
  const staffId = Identity.fromString(STAFF_HEX);

  const systemId = "helion";
  const stationId = "helion-waypoint";
  const stationInstId = "inst-station-helion";
  // Every test builds the same station by hand; nothing of the last one may be left.
  forgetShipParts(db, stationInstId);
  const deckId = "deck-concourse";

  db.worldSystem.insert({
    id: systemId,
    seedRevision: 1n,
    seedSha256: "a".repeat(64),
    migrationRevision: 1n,
    lastSimulationTick: 0n,
  });

  // Static non-flight station construction instance
  db.constructionInstance.insert({
    id: stationInstId,
    owner: operatorId,
    workspaceId: "stations-baseline",
    blueprintId: "bp-helion-waypoint-r1",
    blueprintSha256: "b".repeat(64),
    name: "Tumbe",
    revision: 1n,
    documentJson: stationDocument(deckId),
    idMapJson: "{}",
    spawnDeckId: deckId,
    spawnX: 4,
    spawnY: 4,
    createdMicros: NOW_MICROS,
  });
  db.constructionDeck.insert({
    id: deckId,
    instanceId: stationInstId,
    sourceDeckId: "main",
    name: "Concourse",
    elevation: 0,
    ceiling: 4,
  });

  function addCharacter(
    charId: string,
    owner: Identity,
    shipId: string,
    shipX: number,
    shipY: number,
  ) {
    db.ship.insert({
      id: shipId,
      owner,
      name: `${charId} Ship`,
      revision: 1n,
      x: shipX,
      y: shipY,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
      massKg: 10000,
      thrustN: 50000,
      turnAcceleration: 1,
      tick: 0n,
    });
    db.shipWorldMotion.insert({
      shipId,
      systemId,
      x: shipX,
      y: shipY,
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
      serverTick: 1n,
      cellX: 0n,
      cellY: 0n,
    });
    db.worldAdmission.insert({
      characterId: charId,
      owner,
      shipId,
      systemId,
      revision: 1n,
    });
    db.character.insert({
      id: charId,
      owner,
      name: charId,
      shipId,
      localX: 1,
      localY: 1,
      connected: true,
      sprinting: false,
    });
    db.authSession.insert({
      connectionId: `conn-${charId}`,
      owner,
      kind: "development",
      game: true,
      expiresMicros: NOW_MICROS + 3_600_000_000n,
    });
    db.inventoryState.insert({
      characterId: charId,
      revision: 1n,
    });
    const pocketsId = `${charId}-pockets`;
    db.inventoryContainer.insert({
      id: pocketsId,
      characterId: charId,
      parentItemId: "",
      kind: "grid",
      name: "Pockets",
      width: 10,
      height: 10,
      maxMassKg: 100,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId,
      localX: 0,
      localY: 0,
      carried: true,
    });
    db.inventoryContainerScope.insert({
      containerId: pocketsId,
      rootContainerId: pocketsId,
      revision: 1n,
      rootKind: "character",
      rootCharacterId: charId,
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
    return { pocketsId };
  }

  const visitor = addCharacter(
    "char-visitor",
    visitorId,
    "ship-visitor",
    1000,
    1000,
  );
  const lessee = addCharacter(
    "char-lessee",
    lesseeId,
    "ship-lessee",
    1050,
    1000,
  );
  const staff = addCharacter("char-staff", staffId, "ship-staff", 1020, 1000);

  function addStationContainer(
    containerId: string,
    accessX: number,
    accessY: number,
    options?: {
      width?: number;
      height?: number;
      maxMassKg?: number;
      name?: string;
      slotPolicy?: ReturnType<typeof buildHandheldDisplayPolicy>;
    },
  ) {
    const width = options?.slotPolicy?.width ?? options?.width ?? 10;
    const height = options?.slotPolicy?.height ?? options?.height ?? 10;
    const maxMassKg =
      options?.slotPolicy?.maxMassKg ?? options?.maxMassKg ?? 250;
    db.inventoryContainer.insert({
      id: containerId,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: options?.name ?? containerId,
      width,
      height,
      maxMassKg,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: stationInstId,
      localX: accessX,
      localY: accessY,
      carried: false,
    });
    db.inventoryContainerScope.insert({
      containerId,
      rootContainerId: containerId,
      revision: 1n,
      rootKind: "instance",
      rootCharacterId: "",
      instanceId: stationInstId,
      deckId,
      placedObjectId: `${stationInstId}:${deckId}:${containerId}`,
      instanceRevision: 1n,
      definitionRevision: "station-fixture-v1",
      accessX,
      accessY,
      accessZ: 6 / 32,
      lifecycle: "active",
    });
    if (options?.slotPolicy) {
      db.inventoryContainerSlotPolicy.insert({
        containerId,
        instanceId: stationInstId,
        fixtureKind: options.slotPolicy.policy.fixtureKind,
        policyJson: JSON.stringify(options.slotPolicy.policy),
        revision: 1n,
      });
    }
  }

  let uuidSeq = 1;
  const rawCtx = {
    db,
    sender: operatorId,
    live: true,
    timestamp: { microsSinceUnixEpoch: NOW_MICROS },
    newUuidV4: () => ({
      toString: () =>
        `99999999-9999-4999-8999-${(uuidSeq++).toString(16).padStart(12, "0")}`,
    }),
  };

  const as = (id: Identity) => {
    rawCtx.sender = id;
  };

  // Nothing writes these rows any more. They stand for a saved station and its visitors.
  function hostStation(maxRootsPerQuery = 32) {
    db.stationInstance.insert({
      stationId,
      constructionInstanceId: stationInstId,
      systemId,
      templateId: "helion-waypoint",
      templateRevision: "r1",
      name: "Tumbe",
      factionId: "helion-traffic-authority",
      x: 1000,
      y: 1000,
      dockingRadiusM: 250,
      maxRootsPerQuery,
      starterRespawn: true,
      lifecycle: "active",
      revision: 1n,
      createdMicros: NOW_MICROS,
      updatedMicros: NOW_MICROS,
    });
  }
  function roomPolicy(
    roomId: string,
    accessPolicy: string,
    lesseeCharacterId = "",
  ) {
    db.stationRoomPolicy.insert({
      id: `${stationId}:${roomId}`,
      stationId,
      roomId,
      accessPolicy,
      lesseeCharacterId,
      revision: 1n,
      updatedMicros: NOW_MICROS,
    });
  }
  function containerPolicy(
    containerId: string,
    roomId: string,
    transferPolicy: string,
    unitPriceCredits = 0n,
    lesseeCharacterId = "",
  ) {
    db.stationContainerPolicy.insert({
      containerId,
      stationId,
      roomId,
      transferPolicy,
      unitPriceCredits,
      lesseeCharacterId,
      revision: 1n,
      updatedMicros: NOW_MICROS,
    });
  }
  function stockPistol(containerId: string) {
    const id = `pistol-in-${containerId}`;
    const defs = itemDefinitions(rawCtx as any);
    defs.stage(id, "pistol");
    db.inventoryItem.insert({
      id,
      characterId: "",
      definitionId: "pistol",
      containerId,
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
    db.inventoryItemMembership.insert({
      itemId: id,
      revision: 1n,
      containerId,
      rootContainerId: containerId,
      rootCharacterId: "",
    });
    commitPin(rawCtx as any, defs, id);
  }
  /** Puts a character inside the station and signs in as them. */
  function admit(charId: string, role = "visitor", admittedVia = "dock") {
    const actor = db.character.id.find(charId);
    const instance = db.constructionInstance.id.find(stationInstId);
    const visitId = `visit-${charId}`;
    db.constructionLocation.insert({
      characterId: charId,
      visitId,
      instanceId: stationInstId,
      deckId,
      returnShipId: actor.shipId,
      returnX: actor.localX,
      returnY: actor.localY,
      revision: 1n,
    });
    db.character.id.update({
      ...actor,
      shipId: stationInstId,
      localX: instance.spawnX,
      localY: instance.spawnY,
    });
    db.stationVisitorAdmission.insert({
      characterId: charId,
      owner: actor.owner,
      stationId,
      constructionInstanceId: stationInstId,
      visitId,
      role,
      admittedVia,
      admittedAtMicros: NOW_MICROS,
      revision: 1n,
    });
    as(actor.owner);
  }

  return {
    db,
    ctx: rawCtx as any,
    as,
    operatorId,
    visitorId,
    lesseeId,
    staffId,
    systemId,
    stationId,
    stationInstId,
    deckId,
    visitor,
    lessee,
    staff,
    addStationContainer,
    hostStation,
    roomPolicy,
    containerPolicy,
    stockPistol,
    admit,
  };
}

describe("station-hosting authority (#246)", () => {
  beforeEach(() => {
    clearConstructionCollisionCache();
    clearStationRoomCache();
  });

  it("enforces room policies (public/staff/lessee/respawn) and container policies (free/read_only/purchase/lessee_only/staff_only)", () => {
    const f = makeFixture();
    f.hostStation();

    // Create 5 containers all right beside the spawn point (4, 4) within 1.8m reach
    f.addStationContainer("c-free", 4.5, 4);
    f.addStationContainer("c-display", 4.8, 4);
    f.addStationContainer("c-shop", 5.0, 4);
    f.addStationContainer("c-locker", 3.5, 4);
    f.addStationContainer("c-staff", 3.2, 4);
    f.addStationContainer("c-respawn", 4, 4.8);

    f.roomPolicy("market", "public");
    f.roomPolicy("stockroom", "staff");
    f.roomPolicy("locker-bay", "lessee", "char-lessee");
    f.roomPolicy("respawn-ward", "respawn");
    f.containerPolicy("c-free", "market", "free");
    f.containerPolicy("c-display", "market", "read_only");
    f.containerPolicy("c-shop", "market", "purchase", 120n);
    f.containerPolicy(
      "c-locker",
      "locker-bay",
      "lessee_only",
      0n,
      "char-lessee",
    );
    f.containerPolicy("c-staff", "stockroom", "staff_only");
    f.containerPolicy("c-respawn", "respawn-ward", "free");
    for (const policy of f.db.stationContainerPolicy.rows)
      f.stockPistol(policy.containerId);

    const itemIn = (cid: string) =>
      f.db.inventoryItem.rows.find((i: Row) => i.containerId === cid);

    // Admit visitor via dock
    f.admit("char-visitor");

    // Visitor sees only public containers (c-free, c-display, c-shop) — NOT locker, staff, or respawn
    const visContainers = reachableCargoContainers(f.ctx).map((c) => c.id);
    expect(visContainers.sort()).toEqual(["c-display", "c-free", "c-shop"]);
    // Nor what is in those, by its definition, roll or effects.
    for (const item of f.db.inventoryItem.rows.filter(
      (i: Row) => i.containerId,
    )) {
      f.db.itemRoll.insert({
        itemId: item.id,
        definitionId: item.definitionId,
        quality: "rare",
      });
      f.db.itemEffect.insert({ itemId: item.id, effectsJson: "[]" });
    }
    const toldOf = (rows: { itemId: string }[]) => {
      const ids = new Set(rows.map((row) => row.itemId));
      return visAll.filter((cid) => ids.has(itemIn(cid).id));
    };
    const visAll = [
      "c-display",
      "c-free",
      "c-locker",
      "c-respawn",
      "c-shop",
      "c-staff",
    ];
    for (const view of [ownItemDefinitionPins, ownItemRolls, ownItemEffects])
      expect(toldOf(view(f.ctx))).toEqual(["c-display", "c-free", "c-shop"]);

    const visPolicies = reachableStationContainerPolicies(f.ctx);
    expect(visPolicies.map((p) => p.containerId).sort()).toEqual([
      "c-display",
      "c-free",
      "c-shop",
    ]);

    // Free take from read_only display is BLOCKED (both transfer and direct equip!)
    expect(() =>
      moveScopedCargo(f.ctx, {
        operationId: "op-steal-display",
        itemId: itemIn("c-display").id,
        expectedItemRevision: 1n,
        sourceContainerId: "c-display",
        expectedSourceRevision: 1n,
        destinationContainerId: f.visitor.pocketsId,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        x: 0,
        y: 0,
        rotated: false,
      }),
    ).toThrow(/read-only/);

    expect(() =>
      equipScopedCargoItem(f.ctx, {
        operationId: "op-equip-steal-display",
        itemId: itemIn("c-display").id,
        expectedItemRevision: 1n,
        sourceContainerId: "c-display",
        expectedSourceRevision: 1n,
        expectedCharacterRevision: 1n,
      }),
    ).toThrow(/read-only/);

    // Free take from purchase shop is BLOCKED (both transfer and direct equip!)
    expect(() =>
      moveScopedCargo(f.ctx, {
        operationId: "op-steal-shop",
        itemId: itemIn("c-shop").id,
        expectedItemRevision: 1n,
        sourceContainerId: "c-shop",
        expectedSourceRevision: 1n,
        destinationContainerId: f.visitor.pocketsId,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        x: 0,
        y: 0,
        rotated: false,
      }),
    ).toThrow(/purchase-required/);

    expect(() =>
      equipScopedCargoItem(f.ctx, {
        operationId: "op-equip-steal-shop",
        itemId: itemIn("c-shop").id,
        expectedItemRevision: 1n,
        sourceContainerId: "c-shop",
        expectedSourceRevision: 1n,
        expectedCharacterRevision: 1n,
      }),
    ).toThrow(/purchase-required/);

    // Free take from lessee_only locker or staff_only container is BLOCKED for visitor
    expect(() =>
      moveScopedCargo(f.ctx, {
        operationId: "op-steal-locker",
        itemId: itemIn("c-locker").id,
        expectedItemRevision: 1n,
        sourceContainerId: "c-locker",
        expectedSourceRevision: 1n,
        destinationContainerId: f.visitor.pocketsId,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        x: 0,
        y: 0,
        rotated: false,
      }),
    ).toThrow(/room-access-denied|lessee-only/);

    expect(() =>
      moveScopedCargo(f.ctx, {
        operationId: "op-steal-staff",
        itemId: itemIn("c-staff").id,
        expectedItemRevision: 1n,
        sourceContainerId: "c-staff",
        expectedSourceRevision: 1n,
        destinationContainerId: f.visitor.pocketsId,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        x: 0,
        y: 0,
        rotated: false,
      }),
    ).toThrow(/room-access-denied|staff-only/);

    // Free take from `free` container in public room SUCCEEDS for admitted visitor (no ship ownership!)
    const freeItemId = itemIn("c-free").id;
    moveScopedCargo(f.ctx, {
      operationId: "op-take-free",
      itemId: freeItemId,
      expectedItemRevision: 1n,
      sourceContainerId: "c-free",
      expectedSourceRevision: 1n,
      destinationContainerId: f.visitor.pocketsId,
      expectedDestinationRevision: 1n,
      expectedCharacterRevision: 1n,
      x: 0,
      y: 0,
      rotated: false,
    });
    expect(f.db.inventoryItem.id.find(freeItemId).containerId).toBe(
      f.visitor.pocketsId,
    );

    // The lessee can open their own locker and take from it.
    f.admit("char-lessee", "lessee");
    expect(ownStationAdmission(f.ctx)[0]!.role).toBe("lessee");
    const lesseePolicies = reachableStationContainerPolicies(f.ctx);
    const lockerPolicyView = lesseePolicies.find(
      (p) => p.containerId === "c-locker",
    );
    expect(lockerPolicyView).toBeDefined();
    expect(lockerPolicyView!.isLessee).toBe(true);

    const lockerItemId = itemIn("c-locker").id;
    moveScopedCargo(f.ctx, {
      operationId: "op-lessee-take",
      itemId: lockerItemId,
      expectedItemRevision: 1n,
      sourceContainerId: "c-locker",
      expectedSourceRevision: 1n,
      destinationContainerId: f.lessee.pocketsId,
      expectedDestinationRevision: 1n,
      expectedCharacterRevision: 1n,
      x: 0,
      y: 0,
      rotated: false,
    });
    expect(f.db.inventoryItem.id.find(lockerItemId).containerId).toBe(
      f.lessee.pocketsId,
    );

    // Somebody who woke up here opens the respawn ward; as staff also the stockroom.
    f.admit("char-staff", "visitor", "respawn");
    // Respawn-admitted visitor sees c-respawn too!
    expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(
      "c-respawn",
    );
    const staffAdm =
      f.db.stationVisitorAdmission.characterId.find("char-staff");
    f.db.stationVisitorAdmission.characterId.update({
      ...staffAdm,
      role: "staff",
    });
    expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(
      "c-staff",
    );
  });

  it("keeps staff and rented containers closed to visitors in a public room too", () => {
    const f = makeFixture();
    f.hostStation();
    f.roomPolicy("market", "public");
    f.addStationContainer("c-free", 4.5, 4);
    f.addStationContainer("c-staff", 4.8, 4);
    f.addStationContainer("c-rented", 5, 4);
    f.addStationContainer("c-elsewhere", 3.5, 4);
    f.containerPolicy("c-free", "market", "free");
    f.containerPolicy("c-staff", "market", "staff_only");
    f.containerPolicy("c-rented", "market", "lessee_only", 0n, "char-lessee");
    // A rule written for another station gives nothing here.
    f.containerPolicy("c-elsewhere", "market", "free");
    const foreign = f.db.stationContainerPolicy.containerId.find("c-elsewhere");
    f.db.stationContainerPolicy.containerId.update({
      ...foreign,
      stationId: "another-station",
    });
    for (const policy of f.db.stationContainerPolicy.rows)
      f.stockPistol(policy.containerId);

    const listed = () =>
      reachableStationContainerPolicies(f.ctx)
        .map((policy) => policy.containerId)
        .sort();
    // What is inside may be looked at, by the containers a character is sent.
    const opened = () =>
      reachableCargoContainers(f.ctx)
        .map((container) => container.id)
        .filter((id) => id === "c-staff" || id === "c-rented")
        .sort();
    const take = (containerId: string) =>
      moveScopedCargo(f.ctx, {
        operationId: `op-take-${containerId}`,
        itemId: `pistol-in-${containerId}`,
        expectedItemRevision: 1n,
        sourceContainerId: containerId,
        expectedSourceRevision: 1n,
        destinationContainerId: f.visitor.pocketsId,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        x: 0,
        y: 0,
        rotated: false,
      });

    f.admit("char-visitor");
    expect(listed()).toEqual(["c-free"]);
    expect(opened()).toEqual([]);
    expect(() => take("c-staff")).toThrow(/staff-only/);
    expect(() => take("c-rented")).toThrow(/lessee-only/);
    expect(() => take("c-elsewhere")).toThrow();
    f.admit("char-lessee", "lessee");
    expect(listed()).toEqual(["c-free", "c-rented"]);
    expect(opened()).toEqual(["c-rented"]);
    f.admit("char-staff", "staff");
    expect(listed()).toEqual(["c-free", "c-rented", "c-staff"]);
    expect(opened()).toEqual(["c-rented", "c-staff"]);
  });

  it("shows a player the stations of their own system and their own money only", () => {
    const f = makeFixture();
    f.hostStation();
    f.db.characterWallet.insert({
      characterId: "char-lessee",
      owner: f.lesseeId,
      credits: 500n,
      revision: 1n,
    });
    f.as(f.visitorId);
    expect(visibleStationInstances(f.ctx).map((s) => s.stationId)).toEqual([
      f.stationId,
    ]);
    expect(ownCharacterWallet(f.ctx)).toEqual([
      { characterId: "char-visitor", credits: 0n, revision: 0n },
    ]);
    f.as(f.lesseeId);
    expect(ownCharacterWallet(f.ctx)).toEqual([
      { characterId: "char-lessee", credits: 500n, revision: 1n },
    ]);
    const place = f.db.worldAdmission.characterId.find("char-lessee");
    f.db.worldAdmission.characterId.update({ ...place, systemId: "elsewhere" });
    expect(visibleStationInstances(f.ctx)).toEqual([]);
  });

  it("scales reachableCargo beyond 96 roots on multi-shop hosted stations via spatial bounding", () => {
    const f = makeFixture();
    f.hostStation(16);

    // Create 120 container roots on the single concourse deck:
    // - 10 containers right next to spawn (4, 4) within 1.8m reach
    // - 110 containers in distant shops at x=24..36
    f.as(f.operatorId);
    for (let i = 0; i < 120; i++) {
      const cid = `shop-c-${String(i).padStart(3, "0")}`;
      const near = i < 10;
      const ax = near ? 4.2 + (i % 5) * 0.25 : 24 + (i % 12) * 0.8;
      const ay = near
        ? 4.0 + Math.floor(i / 5) * 0.4
        : 4 + Math.floor(i / 12) * 0.8;
      f.addStationContainer(cid, ax, ay);
      f.containerPolicy(cid, "market", "purchase", 50n);
    }
    // Stock an item in the nearest container
    f.stockPistol("shop-c-000");

    // Admit visitor at (4, 4): despite 120 total roots (>96!), spatial bounding returns the 10 nearby roots!
    f.admit("char-visitor");

    const containers = reachableCargoContainers(f.ctx);
    const items = reachableCargoItems(f.ctx);
    const policies = reachableStationContainerPolicies(f.ctx);

    expect(containers.length).toBe(10);
    expect(containers.every((c) => c.id.startsWith("shop-c-00"))).toBe(true);
    expect(items.length).toBe(1);
    expect(items[0]!.containerId).toBe("shop-c-000");
    expect(policies.length).toBe(10);
    expect(policies.length).toBeLessThanOrEqual(16);
  });

  it("grants admitted station visitors interior reads, decks, and multi-visitor crew visibility while staying fail-closed", () => {
    const f = makeFixture();
    f.hostStation();

    // Fail-closed on partial mock DBs that omit station tables
    expect(
      acceptedStationVisitorAccess(
        { sender: f.visitorId, db: {} as any },
        "char-visitor",
      ),
    ).toEqual({ readInterior: false, walkDeck: false });

    // Before admission: stranger sees no station location, instances, decks, or interior crew
    f.as(f.visitorId);
    expect(ownLocation(f.ctx)).toEqual([]);
    expect(readableInstances(f.ctx)).toEqual([]);
    expect(ownInstances(f.ctx)).toEqual([]);
    expect(ownDecks(f.ctx)).toEqual([]);
    expect(visibleInteriorBodies(f.ctx)).toBeUndefined();
    expect(currentInteriorCrew(f.ctx)).toEqual([]);

    // Admit visitor 1 (char-visitor) and visitor 2 (char-lessee) onto the same station deck
    f.admit("char-visitor");

    const access1 = acceptedStationVisitorAccess(
      f.ctx,
      "char-visitor",
      NOW_MICROS,
    );
    expect(access1.readInterior).toBe(true);
    expect(access1.walkDeck).toBe(true);
    expect(access1.station?.stationId).toBe(f.stationId);
    expect(access1.admission?.characterId).toBe("char-visitor");

    expect(ownLocation(f.ctx)).toHaveLength(1);
    expect(ownLocation(f.ctx)[0]!.instanceId).toBe(f.stationInstId);
    expect(ownLocation(f.ctx)[0]!.deckId).toBe(f.deckId);
    expect(readableInstances(f.ctx).map((i) => i.id)).toEqual([
      f.stationInstId,
    ]);
    expect(ownInstances(f.ctx).map((i) => i.id)).toEqual([f.stationInstId]);
    expect(ownDecks(f.ctx).map((d) => d.id)).toEqual([f.deckId]);
    expect(currentInteriorCrew(f.ctx).map((c) => c.characterId)).toEqual([
      "char-visitor",
    ]);

    // Admit second visitor onto the same station deck -> both see each other
    f.admit("char-lessee");

    expect(
      currentInteriorCrew(f.ctx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-lessee", "char-visitor"]);

    f.as(f.visitorId);
    expect(
      currentInteriorCrew(f.ctx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-lessee", "char-visitor"]);

    // Third player aboard a ship outside sees neither station visitor
    f.as(f.staffId);
    expect(ownLocation(f.ctx)).toEqual([]);
    expect(readableInstances(f.ctx)).toEqual([]);
    expect(currentInteriorCrew(f.ctx)).toEqual([]);

    // Deactivating the station revokes interior reads and crew visibility immediately
    const stationRow = f.db.stationInstance.stationId.find(f.stationId);
    f.db.stationInstance.stationId.update({
      ...stationRow,
      lifecycle: "offline",
    });
    f.as(f.visitorId);
    expect(ownLocation(f.ctx)).toEqual([]);
    expect(readableInstances(f.ctx)).toEqual([]);
    expect(ownDecks(f.ctx)).toEqual([]);
    expect(currentInteriorCrew(f.ctx)).toEqual([]);

    // Reactivate station, then test disconnected, expired session, retired identity, and departure
    f.db.stationInstance.stationId.update({
      ...stationRow,
      lifecycle: "active",
    });
    expect(ownLocation(f.ctx)).toHaveLength(1);

    // Disconnected visitor fails closed
    const vChar = f.db.character.id.find("char-visitor");
    f.db.character.id.update({ ...vChar, connected: false });
    expect(ownLocation(f.ctx)).toEqual([]);
    expect(readableInstances(f.ctx)).toEqual([]);
    expect(currentInteriorCrew(f.ctx)).toEqual([]);
    f.db.character.id.update({ ...vChar, connected: true });

    // Expired session fails closed when checked with nowMicros (tick/walk)
    const vSession = f.db.authSession.connectionId.find("conn-char-visitor");
    f.db.authSession.connectionId.update({
      ...vSession,
      expiresMicros: NOW_MICROS - 1n,
    });
    expect(
      acceptedStationVisitorAccess(f.ctx, "char-visitor", NOW_MICROS),
    ).toEqual({ readInterior: false, walkDeck: false });
    f.db.authSession.connectionId.update(vSession);

    // Retired identity fails closed
    f.db.retiredIdentity.insert({
      source: f.visitorId,
      target: f.lesseeId,
      characterId: "char-visitor",
      linkedMicros: NOW_MICROS,
    });
    expect(ownLocation(f.ctx)).toEqual([]);
    expect(readableInstances(f.ctx)).toEqual([]);
    expect(currentInteriorCrew(f.ctx)).toEqual([]);
    f.db.retiredIdentity.source.delete(f.visitorId);

    // Without the visit the interior is closed again
    f.db.stationVisitorAdmission.characterId.delete("char-visitor");
    f.db.constructionLocation.characterId.delete("char-visitor");
    f.db.character.id.update({ ...vChar, shipId: "ship-visitor" });
    expect(ownLocation(f.ctx)).toEqual([]);
    expect(readableInstances(f.ctx)).toEqual([]);
    expect(ownDecks(f.ctx)).toEqual([]);
    expect(currentInteriorCrew(f.ctx)).toEqual([]);

    // Remaining visitor on station still sees themselves and no longer sees departed visitor
    f.as(f.lesseeId);
    expect(currentInteriorCrew(f.ctx).map((c) => c.characterId)).toEqual([
      "char-lessee",
    ]);
  });

  it("enforces deck walking under station gravity, per-room stationRoomPolicy boundaries, escape hatch, and review leave guard", () => {
    const f = makeFixture();
    // Replace station document with multi-room concourse:
    // market [0..8], stockroom [8..16], locker-bay [16..24]
    const inst = f.db.constructionInstance.id.find(f.stationInstId);
    f.db.constructionInstance.id.update({
      ...inst,
      documentJson: multiRoomStationDocument(f.deckId),
      spawnX: 4,
      spawnY: 5,
    });
    f.hostStation();

    f.roomPolicy("market", "public");
    f.roomPolicy("stockroom", "staff");
    f.roomPolicy("locker-bay", "lessee", "char-lessee");

    // Admit visitor at (4, 5) inside public `market`
    f.admit("char-visitor");

    // leaveReview refuses to orphan active stationVisitorAdmission
    const vLoc = ownLocation(f.ctx)[0]!;
    expect(() =>
      leaveReview(f.ctx, {
        expectedVisitId: vLoc.visitId,
        expectedRevision: vLoc.revision,
        operationId: "op-orphan-leave-review",
      }),
    ).toThrow(/End the visit/);
    expect(
      f.db.stationVisitorAdmission.characterId.find("char-visitor"),
    ).toBeDefined();
    expect(f.db.character.id.find("char-visitor").shipId).toBe(f.stationInstId);

    // Visitor walks freely inside public `market` under station gravity
    const beforeX = f.db.character.id.find("char-visitor").localX;
    for (let i = 0; i < 10; i++) {
      const handled = stepActor(
        f.ctx,
        f.db.character.id.find("char-visitor"),
        { dx: 1, dy: 0, sprint: true },
        denyWalkStairHooks,
      );
      expect(handled).toBe(true);
    }
    const afterWalk = f.db.character.id.find("char-visitor");
    expect(afterWalk.localX).toBeGreaterThan(beforeX + 1.5);
    expect(afterWalk.sprinting).toBe(true);

    // Dead visitor cannot walk (walkDeck=false) even though readInterior stays true
    f.db.characterVitals.insert({
      characterId: "char-visitor",
      health: 0,
      maxHealth: 100,
      state: "dead",
    });
    expect(
      acceptedStationVisitorAccess(f.ctx, "char-visitor", NOW_MICROS),
    ).toMatchObject({ readInterior: true, walkDeck: false });
    const deadPosX = f.db.character.id.find("char-visitor").localX;
    stepActor(
      f.ctx,
      f.db.character.id.find("char-visitor"),
      { dx: 1, dy: 0, sprint: false },
      denyWalkStairHooks,
    );
    expect(f.db.character.id.find("char-visitor").localX).toBe(deadPosX);
    f.db.characterVitals.characterId.update({
      characterId: "char-visitor",
      health: 100,
      maxHealth: 100,
      state: "active",
    });

    // Visitor walking east hits the `stockroom` (staff-only) boundary at x = 8 and is BLOCKED
    for (let i = 0; i < 40; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-visitor"),
        { dx: 1, dy: 0, sprint: true },
        denyWalkStairHooks,
      );
    }
    const stoppedAtStaff = f.db.character.id.find("char-visitor");
    expect(stoppedAtStaff.localX).toBeLessThan(8);
    expect(stoppedAtStaff.localX).toBeGreaterThan(7.5);

    // Diagonal input against the staff-only boundary slides along Y without crossing x = 8
    const preSlideY = stoppedAtStaff.localY;
    for (let i = 0; i < 5; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-visitor"),
        { dx: 1, dy: 1, sprint: false },
        denyWalkStairHooks,
      );
    }
    const postSlide = f.db.character.id.find("char-visitor");
    expect(postSlide.localX).toBeLessThan(8);
    expect(postSlide.localY).toBeGreaterThan(preSlideY + 0.2);

    // Visitor is also BLOCKED from walking north out of south corridor into `locker-bay` (y >= 2)
    f.db.character.id.update({
      ...f.db.character.id.find("char-visitor"),
      localX: 18,
      localY: 1.5,
    });
    for (let i = 0; i < 15; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-visitor"),
        { dx: 0, dy: 1, sprint: false },
        denyWalkStairHooks,
      );
    }
    expect(f.db.character.id.find("char-visitor").localY).toBeLessThan(2);

    // Staff visitor CAN walk straight into `stockroom` (x >= 8)
    f.admit("char-staff", "staff");
    for (let i = 0; i < 35; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-staff"),
        { dx: 1, dy: 0, sprint: true },
        denyWalkStairHooks,
      );
    }
    expect(f.db.character.id.find("char-staff").localX).toBeGreaterThan(9.5);

    // Lessee (`char-lessee`) CAN walk from south corridor into their own `locker-bay` (y >= 2),
    // while still BLOCKED from `stockroom`
    f.admit("char-lessee", "lessee");
    expect(ownStationAdmission(f.ctx)[0]!.role).toBe("lessee");
    expect(
      stationVisitorPositionAllowed(
        f.ctx,
        "char-lessee",
        f.db.constructionInstance.id.find(f.stationInstId),
        f.deckId,
        10,
        5,
        7.5,
        5,
      ),
    ).toBe(false);
    f.db.character.id.update({
      ...f.db.character.id.find("char-lessee"),
      localX: 18,
      localY: 1.5,
    });
    for (let i = 0; i < 15; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-lessee"),
        { dx: 0, dy: 1, sprint: false },
        denyWalkStairHooks,
      );
    }
    expect(f.db.character.id.find("char-lessee").localY).toBeGreaterThan(3);

    // Escape hatch: if visitor is ALREADY standing inside `stockroom` when role is revoked/tightened,
    // they can walk OUT back into `market` (x < 8), and once outside CANNOT re-enter!
    f.as(f.visitorId);
    f.db.character.id.update({
      ...f.db.character.id.find("char-visitor"),
      localX: 8.6,
      localY: 5,
    });
    for (let i = 0; i < 15; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-visitor"),
        { dx: -1, dy: 0, sprint: false },
        denyWalkStairHooks,
      );
    }
    const escaped = f.db.character.id.find("char-visitor");
    expect(escaped.localX).toBeLessThan(7.5);

    // Once back in `market`, trying to re-enter `stockroom` is blocked!
    for (let i = 0; i < 20; i++) {
      stepActor(
        f.ctx,
        f.db.character.id.find("char-visitor"),
        { dx: 1, dy: 0, sprint: true },
        denyWalkStairHooks,
      );
    }
    expect(f.db.character.id.find("char-visitor").localX).toBeLessThan(8);
  });
});
