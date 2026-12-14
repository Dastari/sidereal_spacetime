import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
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
import {
  CREW_WARDROBE_DEFINITIONS,
  HANDHELD_DEFINITIONS,
} from "@sidereal/content/inventory";
import { SHIP_OPERATOR } from "./ship-operator";
import { clearConstructionCollisionCache } from "./construction-doors";
import {
  admitStationVisitor,
  configureStationContainerPolicy,
  configureStationRoomPolicy,
  grantStationCredits,
  hostStationInstance,
  leaveStationVisitor,
  ownCharacterWallet,
  ownStationAdmission,
  purchaseStationItem,
  reachableStationContainerPolicies,
  restockStationContainer,
  visibleStationInstances,
} from "./station-hosting";
import {
  equipScopedCargoItem,
  moveScopedCargo,
  reachableCargoContainers,
  reachableCargoItems,
} from "./scoped-inventory-authority";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  worldSystem: "id",
  ship: "id",
  shipWorldMotion: "shipId",
  worldAdmission: "characterId",
  gameShipAccess: "shipId",
  constructionInstance: "id",
  constructionDeck: "id",
  constructionLocation: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionPassengerVisit: "characterId",
  constructionPilotSeat: "characterId",
  constructionTraversal: "characterId",
  constructionStairWalk: "characterId",
  couchSeat: "characterId",
  evaBody: "characterId",
  characterVitals: "characterId",
  station: "id",
  input: "characterId",
  inventoryState: "characterId",
  inventoryContainer: "id",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItem: "id",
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
    name: "Helion Waypoint",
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

  function hostDefaultStation(starterRespawn = true, maxRootsPerQuery = 32) {
    as(operatorId);
    hostStationInstance(rawCtx as any, {
      operationId: "op-host-helion",
      stationId,
      constructionInstanceId: stationInstId,
      systemId,
      templateId: "helion-waypoint",
      templateRevision: "r1",
      name: "Helion Waypoint",
      factionId: "helion-traffic-authority",
      x: 1000,
      y: 1000,
      dockingRadiusM: 250,
      maxRootsPerQuery,
      starterRespawn,
    });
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
    hostDefaultStation,
  };
}

describe("station-hosting authority (#246)", () => {
  beforeEach(() => {
    clearConstructionCollisionCache();
  });

  it("hosts static non-flight stations and rejects flight-bound ships and non-operators", () => {
    const f = makeFixture();

    // Non-operator cannot host a station
    f.as(f.visitorId);
    expect(() =>
      hostStationInstance(f.ctx, {
        operationId: "op-unauth-host",
        stationId: f.stationId,
        constructionInstanceId: f.stationInstId,
        systemId: f.systemId,
        templateId: "helion-waypoint",
        templateRevision: "r1",
        name: "Helion Waypoint",
        factionId: "helion-traffic-authority",
        x: 1000,
        y: 1000,
        dockingRadiusM: 250,
        maxRootsPerQuery: 32,
        starterRespawn: true,
      }),
    ).toThrow(/operator/i);

    // Operator cannot host a flight-bound ship instance
    f.as(f.operatorId);
    f.db.constructionInstance.insert({
      id: "ship-visitor",
      owner: f.visitorId,
      workspaceId: "game-owned",
      blueprintId: "bp-wren",
      blueprintSha256: "c".repeat(64),
      name: "Wren",
      revision: 1n,
      documentJson: stationDocument("deck-wren"),
      idMapJson: "{}",
      spawnDeckId: "deck-wren",
      spawnX: 2,
      spawnY: 2,
      createdMicros: NOW_MICROS,
    });
    f.db.constructionDeck.insert({
      id: "deck-wren",
      instanceId: "ship-visitor",
      sourceDeckId: "main",
      name: "Main",
      elevation: 0,
      ceiling: 3,
    });
    f.db.constructionFlightBinding.insert({
      shipId: "ship-visitor",
      instanceId: "ship-visitor",
      owner: f.visitorId,
      lifecycle: "active",
    });

    expect(() =>
      hostStationInstance(f.ctx, {
        operationId: "op-host-ship-bad",
        stationId: "fake-ship-station",
        constructionInstanceId: "ship-visitor",
        systemId: f.systemId,
        templateId: "helion-waypoint",
        templateRevision: "r1",
        name: "Not A Station",
        factionId: "helion-traffic-authority",
        x: 1000,
        y: 1000,
        dockingRadiusM: 250,
        maxRootsPerQuery: 32,
        starterRespawn: false,
      }),
    ).toThrow(/flight-binding-forbidden/);

    // Hosting the static non-flight station succeeds and replays idempotently
    f.hostDefaultStation();
    f.hostDefaultStation();
    expect(f.db.stationInstance.rows).toHaveLength(1);
    expect(f.db.stationInstance.stationId.find(f.stationId).name).toBe(
      "Helion Waypoint",
    );

    // Visible in actor's current system via filtered view
    f.as(f.visitorId);
    const visible = visibleStationInstances(f.ctx);
    expect(visible).toHaveLength(1);
    expect(visible[0]!.stationId).toBe(f.stationId);
  });

  it("enforces physical proximity, EVA, respawn, alive checks, and departure on visitor admission", () => {
    const f = makeFixture();
    f.hostDefaultStation(true);

    // Move visitor ship outside docking radius -> denied
    const shipMotion = f.db.shipWorldMotion.shipId.find("ship-visitor");
    f.db.shipWorldMotion.shipId.update({ ...shipMotion, x: 2500, y: 1000 });

    f.as(f.visitorId);
    expect(() =>
      admitStationVisitor(f.ctx, {
        operationId: "op-admit-far",
        stationId: f.stationId,
        admittedVia: "dock",
      }),
    ).toThrow(/docking radius/i);

    // Move within docking radius, but character is dead -> denied
    f.db.shipWorldMotion.shipId.update({ ...shipMotion, x: 1100, y: 1000 });
    f.db.characterVitals.insert({
      characterId: "char-visitor",
      health: 0,
      maxHealth: 100,
      state: "dead",
    });
    expect(() =>
      admitStationVisitor(f.ctx, {
        operationId: "op-admit-dead",
        stationId: f.stationId,
        admittedVia: "dock",
      }),
    ).toThrow(/alive/i);

    // Alive and within proximity -> admitted as visitor (server-derived role)
    f.db.characterVitals.characterId.update({
      characterId: "char-visitor",
      health: 100,
      maxHealth: 100,
      state: "active",
    });
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-dock-1",
      stationId: f.stationId,
      admittedVia: "dock",
    });
    // Replay is idempotent
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-dock-1",
      stationId: f.stationId,
      admittedVia: "dock",
    });

    const ownAdm = ownStationAdmission(f.ctx);
    expect(ownAdm).toHaveLength(1);
    expect(ownAdm[0]!.role).toBe("visitor");
    expect(ownAdm[0]!.admittedVia).toBe("dock");
    expect(f.db.character.id.find("char-visitor").shipId).toBe(f.stationInstId);

    // Stale revision on leave -> rejected
    expect(() =>
      leaveStationVisitor(f.ctx, {
        operationId: "op-leave-stale",
        expectedRevision: 99n,
      }),
    ).toThrow(/revision/i);

    // Valid leave restores return ship and clears admission
    leaveStationVisitor(f.ctx, {
      operationId: "op-leave-1",
      expectedRevision: 1n,
    });
    expect(ownStationAdmission(f.ctx)).toHaveLength(0);
    expect(f.db.character.id.find("char-visitor").shipId).toBe("ship-visitor");

    // EVA admission: too far denied, within radius admitted and clears evaBody
    f.db.evaBody.insert({
      characterId: "char-visitor",
      owner: f.visitorId,
      systemId: f.systemId,
      x: 1600,
      y: 1000,
      exitShipId: "ship-visitor",
    });
    expect(() =>
      admitStationVisitor(f.ctx, {
        operationId: "op-admit-eva-far",
        stationId: f.stationId,
        admittedVia: "eva",
      }),
    ).toThrow(/proximity/i);

    f.db.evaBody.characterId.update({
      characterId: "char-visitor",
      owner: f.visitorId,
      systemId: f.systemId,
      x: 1050,
      y: 1000,
      exitShipId: "ship-visitor",
    });
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-eva-ok",
      stationId: f.stationId,
      admittedVia: "eva",
    });
    expect(f.db.evaBody.characterId.find("char-visitor")).toBeUndefined();
    expect(ownStationAdmission(f.ctx)[0]!.admittedVia).toBe("eva");
  });

  it("enforces room policies (public/staff/lessee/respawn) and container policies (free/read_only/purchase/lessee_only/staff_only)", () => {
    const f = makeFixture();
    f.hostDefaultStation(true);

    // Create 5 containers all right beside the spawn point (4, 4) within 1.8m reach
    f.addStationContainer("c-free", 4.5, 4);
    f.addStationContainer("c-display", 4.8, 4);
    f.addStationContainer("c-shop", 5.0, 4);
    f.addStationContainer("c-locker", 3.5, 4);
    f.addStationContainer("c-staff", 3.2, 4);
    f.addStationContainer("c-respawn", 4, 4.8);

    // Non-staff visitor cannot configure policies
    f.as(f.visitorId);
    expect(() =>
      configureStationRoomPolicy(f.ctx, {
        operationId: "op-bad-room",
        stationId: f.stationId,
        roomId: "market",
        accessPolicy: "public",
        lesseeCharacterId: "",
        expectedRevision: 0n,
      }),
    ).toThrow(/staff|operator/i);

    // Operator configures rooms
    f.as(f.operatorId);
    configureStationRoomPolicy(f.ctx, {
      operationId: "op-room-market",
      stationId: f.stationId,
      roomId: "market",
      accessPolicy: "public",
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    configureStationRoomPolicy(f.ctx, {
      operationId: "op-room-stockroom",
      stationId: f.stationId,
      roomId: "stockroom",
      accessPolicy: "staff",
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    configureStationRoomPolicy(f.ctx, {
      operationId: "op-room-locker",
      stationId: f.stationId,
      roomId: "locker-bay",
      accessPolicy: "lessee",
      lesseeCharacterId: "char-lessee",
      expectedRevision: 0n,
    });
    configureStationRoomPolicy(f.ctx, {
      operationId: "op-room-respawn",
      stationId: f.stationId,
      roomId: "respawn-ward",
      accessPolicy: "respawn",
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });

    // Operator configures container policies
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-cp-free",
      stationId: f.stationId,
      containerId: "c-free",
      roomId: "market",
      transferPolicy: "free",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-cp-display",
      stationId: f.stationId,
      containerId: "c-display",
      roomId: "market",
      transferPolicy: "read_only",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-cp-shop",
      stationId: f.stationId,
      containerId: "c-shop",
      roomId: "market",
      transferPolicy: "purchase",
      unitPriceCredits: 120n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-cp-locker",
      stationId: f.stationId,
      containerId: "c-locker",
      roomId: "locker-bay",
      transferPolicy: "lessee_only",
      unitPriceCredits: 0n,
      lesseeCharacterId: "char-lessee",
      expectedRevision: 0n,
    });
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-cp-staff",
      stationId: f.stationId,
      containerId: "c-staff",
      roomId: "stockroom",
      transferPolicy: "staff_only",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-cp-respawn",
      stationId: f.stationId,
      containerId: "c-respawn",
      roomId: "respawn-ward",
      transferPolicy: "free",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });

    // Restock one handheld item into each container via operator restock
    for (const cid of [
      "c-free",
      "c-display",
      "c-shop",
      "c-locker",
      "c-staff",
      "c-respawn",
    ]) {
      restockStationContainer(f.ctx, {
        operationId: `op-restock-${cid}`,
        stationId: f.stationId,
        containerId: cid,
        definitionIdsJson: JSON.stringify(["pistol"]),
        expectedContainerRevision: 1n,
      });
    }

    const itemIn = (cid: string) =>
      f.db.inventoryItem.rows.find((i: Row) => i.containerId === cid);

    // Admit visitor via dock
    f.as(f.visitorId);
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-v",
      stationId: f.stationId,
      admittedVia: "dock",
    });

    // Visitor sees only public containers (c-free, c-display, c-shop) — NOT locker, staff, or respawn
    const visContainers = reachableCargoContainers(f.ctx).map((c) => c.id);
    expect(visContainers.sort()).toEqual(["c-display", "c-free", "c-shop"]);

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
        expectedSourceRevision: 2n,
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
        expectedSourceRevision: 2n,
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
        expectedSourceRevision: 2n,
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
        expectedSourceRevision: 2n,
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
        expectedSourceRevision: 2n,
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
        expectedSourceRevision: 2n,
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
      expectedSourceRevision: 2n,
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

    // Admit lessee: server derives role "lessee", can access & take from their locker!
    f.as(f.lesseeId);
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-lessee",
      stationId: f.stationId,
      admittedVia: "dock",
    });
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
      expectedSourceRevision: 2n,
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

    // Admit staff character via respawn, then elevate to staff to verify staff-room access & staff restock
    f.as(f.staffId);
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-staff-respawn",
      stationId: f.stationId,
      admittedVia: "respawn",
    });
    // Respawn-admitted visitor sees c-respawn too!
    expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(
      "c-respawn",
    );
    // Elevate staff admission role (server-authored) and verify staff room + restock
    const staffAdm =
      f.db.stationVisitorAdmission.characterId.find("char-staff");
    f.db.stationVisitorAdmission.characterId.update({
      ...staffAdm,
      role: "staff",
    });
    expect(reachableCargoContainers(f.ctx).map((c) => c.id)).toContain(
      "c-staff",
    );
    restockStationContainer(f.ctx, {
      operationId: "op-staff-restock-shop",
      stationId: f.stationId,
      containerId: "c-shop",
      definitionIdsJson: JSON.stringify(["pistol"]),
      expectedContainerRevision: 2n,
    });
    expect(
      f.db.inventoryItem.rows.filter((i: Row) => i.containerId === "c-shop"),
    ).toHaveLength(2);
  });

  it("handles atomic purchase_station_item, wallet privacy, insufficient credits, stale revisions, and idempotent replay", () => {
    const f = makeFixture();
    f.hostDefaultStation(true);
    f.addStationContainer("c-shop", 4.6, 4);

    f.as(f.operatorId);
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-shop-pol",
      stationId: f.stationId,
      containerId: "c-shop",
      roomId: "market",
      transferPolicy: "purchase",
      unitPriceCredits: 250n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });
    restockStationContainer(f.ctx, {
      operationId: "op-shop-stock",
      stationId: f.stationId,
      containerId: "c-shop",
      definitionIdsJson: JSON.stringify(["pistol"]),
      expectedContainerRevision: 1n,
    });
    const shopItemId = f.db.inventoryItem.rows.find(
      (i: Row) => i.containerId === "c-shop",
    ).id;

    // Regular player CANNOT self-grant credits
    f.as(f.visitorId);
    expect(() =>
      grantStationCredits(f.ctx, {
        operationId: "op-self-grant",
        characterId: "char-visitor",
        amountCredits: 1000n,
        expectedRevision: 0n,
      }),
    ).toThrow(/operator/i);

    admitStationVisitor(f.ctx, {
      operationId: "op-admit-buyer",
      stationId: f.stationId,
      admittedVia: "dock",
    });

    // Wallet starts at 0 -> purchase denied with insufficient-credits
    expect(ownCharacterWallet(f.ctx)).toEqual([
      { characterId: "char-visitor", credits: 0n, revision: 0n },
    ]);
    expect(() =>
      purchaseStationItem(f.ctx, {
        operationId: "op-buy-broke",
        stationId: f.stationId,
        sourceContainerId: "c-shop",
        itemId: shopItemId,
        destinationContainerId: f.visitor.pocketsId,
        x: 0,
        y: 0,
        rotated: false,
        expectedItemRevision: 1n,
        expectedSourceRevision: 2n,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        expectedPolicyRevision: 1n,
        expectedWalletRevision: 0n,
      }),
    ).toThrow(/insufficient-credits/);

    // Operator grants 400 credits to visitor
    f.as(f.operatorId);
    grantStationCredits(f.ctx, {
      operationId: "op-grant-400",
      characterId: "char-visitor",
      amountCredits: 400n,
      expectedRevision: 0n,
    });

    // Lessee cannot see visitor's wallet
    f.as(f.lesseeId);
    expect(ownCharacterWallet(f.ctx)).toEqual([
      { characterId: "char-lessee", credits: 0n, revision: 0n },
    ]);

    // Stale policy revision rejected
    f.as(f.visitorId);
    expect(ownCharacterWallet(f.ctx)).toEqual([
      { characterId: "char-visitor", credits: 400n, revision: 1n },
    ]);
    expect(() =>
      purchaseStationItem(f.ctx, {
        operationId: "op-buy-stale-pol",
        stationId: f.stationId,
        sourceContainerId: "c-shop",
        itemId: shopItemId,
        destinationContainerId: f.visitor.pocketsId,
        x: 0,
        y: 0,
        rotated: false,
        expectedItemRevision: 1n,
        expectedSourceRevision: 2n,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        expectedPolicyRevision: 99n,
        expectedWalletRevision: 1n,
      }),
    ).toThrow(/policy revision/i);

    // Out-of-reach actor rejected and credits NOT debited
    const vChar = f.db.character.id.find("char-visitor");
    f.db.character.id.update({ ...vChar, localX: 15, localY: 4 });
    expect(() =>
      purchaseStationItem(f.ctx, {
        operationId: "op-buy-far",
        stationId: f.stationId,
        sourceContainerId: "c-shop",
        itemId: shopItemId,
        destinationContainerId: f.visitor.pocketsId,
        x: 0,
        y: 0,
        rotated: false,
        expectedItemRevision: 1n,
        expectedSourceRevision: 2n,
        expectedDestinationRevision: 1n,
        expectedCharacterRevision: 1n,
        expectedPolicyRevision: 1n,
        expectedWalletRevision: 1n,
      }),
    ).toThrow(/out-of-reach/);
    expect(ownCharacterWallet(f.ctx)[0]!.credits).toBe(400n);

    // Move back within reach and execute atomic purchase
    f.db.character.id.update({ ...vChar, localX: 4, localY: 4 });
    const buyArgs = {
      operationId: "op-buy-1",
      stationId: f.stationId,
      sourceContainerId: "c-shop",
      itemId: shopItemId,
      destinationContainerId: f.visitor.pocketsId,
      x: 0,
      y: 0,
      rotated: false,
      expectedItemRevision: 1n,
      expectedSourceRevision: 2n,
      expectedDestinationRevision: 1n,
      expectedCharacterRevision: 1n,
      expectedPolicyRevision: 1n,
      expectedWalletRevision: 1n,
    };
    purchaseStationItem(f.ctx, buyArgs);

    // Item moved, wallet debited atomically, container revision bumped, receipt logged
    expect(f.db.inventoryItem.id.find(shopItemId).containerId).toBe(
      f.visitor.pocketsId,
    );
    expect(ownCharacterWallet(f.ctx)).toEqual([
      { characterId: "char-visitor", credits: 150n, revision: 2n },
    ]);
    expect(
      f.db.inventoryContainerScope.containerId.find("c-shop").revision,
    ).toBe(3n);
    const purchaseReceipt = f.db.stationCommerceReceipt.rows.find(
      (r: Row) => r.operationId === "op-buy-1",
    );
    expect(purchaseReceipt).toBeDefined();
    expect(purchaseReceipt.creditsDelta).toBe(-250n);

    // Exact replay is a no-op (no double charge!)
    purchaseStationItem(f.ctx, buyArgs);
    expect(ownCharacterWallet(f.ctx)[0]!.credits).toBe(150n);

    // Reusing operationId with different payload fails
    expect(() => purchaseStationItem(f.ctx, { ...buyArgs, x: 2 })).toThrow(
      /reused/i,
    );
  });

  it("enforces #244 container slot policies during staff restock_station_container", () => {
    const f = makeFixture();
    f.hostDefaultStation(true);
    const displayPreset = buildHandheldDisplayPolicy(
      "display-case",
      HANDHELD_DEFINITIONS.map((d) => d.id),
    );
    f.addStationContainer("c-slotted-display", 4.5, 4, {
      slotPolicy: displayPreset,
    });

    f.as(f.operatorId);
    configureStationContainerPolicy(f.ctx, {
      operationId: "op-pol-slotted",
      stationId: f.stationId,
      containerId: "c-slotted-display",
      roomId: "market",
      transferPolicy: "purchase",
      unitPriceCredits: 500n,
      lesseeCharacterId: "",
      expectedRevision: 0n,
    });

    // Incompatible non-handheld wardrobe item rejected by handheld display-case slot policy
    expect(() =>
      restockStationContainer(f.ctx, {
        operationId: "op-restock-incompatible",
        stationId: f.stationId,
        containerId: "c-slotted-display",
        definitionIdsJson: JSON.stringify([CREW_WARDROBE_DEFINITIONS[0]!.id]),
        expectedContainerRevision: 1n,
      }),
    ).toThrow(/slot-incompatible/);

    // Compatible handheld item succeeds
    restockStationContainer(f.ctx, {
      operationId: "op-restock-handheld-1",
      stationId: f.stationId,
      containerId: "c-slotted-display",
      definitionIdsJson: JSON.stringify(["pistol", "pistol"]),
      expectedContainerRevision: 1n,
    });
    expect(
      f.db.inventoryItem.rows.filter(
        (i: Row) => i.containerId === "c-slotted-display",
      ),
    ).toHaveLength(2);

    // Exceeding display-case slot capacity fails cleanly
    const tooMany = Array.from(
      { length: displayPreset.policy.slots.length + 1 },
      () => "pistol",
    );
    expect(() =>
      restockStationContainer(f.ctx, {
        operationId: "op-restock-overflow",
        stationId: f.stationId,
        containerId: "c-slotted-display",
        definitionIdsJson: JSON.stringify(tooMany),
        expectedContainerRevision: 2n,
      }),
    ).toThrow(/slot-capacity/);
  });

  it("scales reachableCargo beyond 96 roots on multi-shop hosted stations via spatial bounding", () => {
    const f = makeFixture();
    f.hostDefaultStation(true, 16);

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
      configureStationContainerPolicy(f.ctx, {
        operationId: `op-pol-${cid}`,
        stationId: f.stationId,
        containerId: cid,
        roomId: "market",
        transferPolicy: "purchase",
        unitPriceCredits: 50n,
        lesseeCharacterId: "",
        expectedRevision: 0n,
      });
    }
    // Stock an item in the nearest container
    restockStationContainer(f.ctx, {
      operationId: "op-restock-near-0",
      stationId: f.stationId,
      containerId: "shop-c-000",
      definitionIdsJson: JSON.stringify(["pistol"]),
      expectedContainerRevision: 1n,
    });

    // Admit visitor at (4, 4): despite 120 total roots (>96!), spatial bounding returns the 10 nearby roots!
    f.as(f.visitorId);
    admitStationVisitor(f.ctx, {
      operationId: "op-admit-multishop",
      stationId: f.stationId,
      admittedVia: "dock",
    });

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
});
