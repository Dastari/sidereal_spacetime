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

import { emptyLayout, stampTile } from "@sidereal/content/ship-layout";
import {
  CONSTRUCTION_COMPILER,
  CONSTRUCTION_SCHEMA,
  type ConstructionDocument,
} from "@sidereal/content/construction";
import {
  CONVEYOR_MIN_SPACING_M,
  type ConveyorLaneState,
} from "@sidereal/sim/station-conveyor";
import {
  CONTAINER_SLOT_POLICY_SCHEMA,
  type ContainerSlotPolicy,
} from "@sidereal/sim/inventory-slot-policy";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { clearConstructionCollisionCache } from "./construction-doors";
import { WIPED_SHIP_TABLES, wipePlayerShips } from "./ship-wipe";
import { SHIP_OPERATOR } from "./ship-operator";
import {
  bindStationConveyorContainers,
  enqueueInventoryConveyorParcel,
  enqueueStationConveyorParcel,
  installStationConveyorLane,
  ownStationConveyorLanes,
  ownStationConveyorParcels,
  removeStationConveyorParcel,
  setStationConveyorControl,
  stationConveyorLaneKey,
  stationConveyorTransitContainerId,
  stepStationConveyorLanesTick,
  stepStationConveyorTick,
  unloadStationConveyorParcel,
} from "./station-conveyor";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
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
  worldAdmission: "characterId",
  constructionLocation: "characterId",
  constructionFlightBinding: "shipId",
  constructionPassengerVisit: "characterId",
  constructionPilotSeat: "characterId",
  constructionTraversal: "characterId",
  constructionStairWalk: "characterId",
  couchSeat: "characterId",
  evaBody: "characterId",
  station: "id",
  retiredIdentity: "source",
  authSession: "connectionId",
  shipFurnishingState: "shipId",
  shipLogicState: "id",
  shipOperatorOperation: "operationId",
  inventoryState: "characterId",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
  contentDefinition: "definitionRef",
  contentDefinitionHead: "definitionKey",
  weaponEnergy: "itemId",
  shipPowerInstallation: "shipId",
  shipPowerState: "shipId",
  shipGravityState: "shipId",
  shipSystemsState: "shipId",
  shipSystemsDirty: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  constructionFlightStation: "stationId",
  input: "characterId",
  shipZoneState: "shipId",
  pilotLayoutReceipt: "shipId",
  legacyBodyAlias: "legacyBodyId",
  constructionStairReservation: "stairId",
  constructionTraversalReservation: "linkId",
  constructionFlightReview: "characterId",
  constructionReviewOrigin: "characterId",
  constructionCargoAssembly: "containerId",
  constructionCargoPlacement: "containerId",
  instanceInventoryBinding: "placedObjectId",
  constructionInteractionBinding: "objectId",
  personalStarterReceipt: "owner",
  characterUniformIssue: "characterId",
  objectLifecycle: "objectId",
  lifecycleEvent: "eventId",
  lifecycleCursor: "consumerId",
  stationConveyorBinding: "laneKey",
  stationConveyorParcelItem: "id",
  stationInstance: "stationId",
  stationVisitorAdmission: "characterId",
  stationContainerPolicy: "containerId",
  stationRoomPolicy: "id",
};

const FIELD: Record<string, string | readonly string[]> = {
  by_owner: "owner",
  by_principal: "principal",
  by_grantee: "granteeOwner",
  by_ship: "shipId",
  by_character: "characterId",
  by_actor: "actorId",
  by_instance: "instanceId",
  by_deck: "deckId",
  by_root: "rootContainerId",
  by_container: "containerId",
  by_parent_item: "parentItemId",
  by_lane: "laneKey",
  by_source: "sourceContainerId",
  by_destination: "destinationContainerId",
  by_instance_deck: ["instanceId", "deckId"],
  by_station: "stationId",
  shipId: "shipId",
  laneKey: "laneKey",
  itemId: "itemId",
  constructionInstanceId: "constructionInstanceId",
};

const OWNER_HEX = "11".repeat(32);
const CREW_HEX = "22".repeat(32);
const STRANGER_HEX = "33".repeat(32);
const NOW_MICROS = 1_000_000_000n;
const FUTURE_MICROS = 9_000_000_000n;

/** Two-room freight bay with a 40 m x 12 m main hall (x: 0..40, y: 0..12) and a
 * partitioned side room (x: 0..40, y: 12..16) separated by a partition along y=12 m
 * (384 layout units) with a controllable door opening at x=2..4 m (64..128 units). */
function freightBayDocument(deckId: string): string {
  const layout = emptyLayout("freight-hub", deckId);
  layout.tiles = [];
  for (let gx = 0; gx < 20; gx++) {
    for (let gy = 0; gy < 8; gy++) {
      layout.tiles.push(
        stampTile(`t-${gx}-${gy}`, deckId, "rectangle", [gx * 64, gy * 64]),
      );
    }
  }
  layout.partitions = [
    {
      id: "wall-control",
      deckId,
      a: [0, 12 * 32],
      b: [40 * 32, 12 * 32],
      seal: "design-sealed",
    },
  ];
  layout.openings = [
    {
      id: "door-hall-control",
      deckId,
      partitionId: "wall-control",
      a: [2 * 32, 12 * 32],
      b: [4 * 32, 12 * 32],
      kind: "door",
      clearance: 16,
      sill: 0,
    },
  ];
  const doc: ConstructionDocument = {
    schema: CONSTRUCTION_SCHEMA,
    compiler: CONSTRUCTION_COMPILER,
    layout,
    floorKit: { id: "test-floor", revision: "r1", sha256: "0".repeat(64) },
    floors: [],
  };
  return JSON.stringify(doc);
}

function makeFixture(options?: {
  mode?: "game-owned" | "owner-review" | "hosted-station";
  withGeometry?: boolean;
}) {
  const mode = options?.mode ?? "game-owned";
  const withGeometry = options?.withGeometry ?? true;
  const tables = new Map<string, Row[]>();
  const key = (v: unknown): string =>
    v && typeof (v as { toHexString?: () => string }).toHexString === "function"
      ? (v as { toHexString: () => string }).toHexString()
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

  const ownerId = Identity.fromString(OWNER_HEX);
  const crewId = Identity.fromString(CREW_HEX);
  const strangerId = Identity.fromString(STRANGER_HEX);
  const instanceId = "station-1";
  const deckId = "deck-main";
  const workspaceId =
    mode === "game-owned" ? GAME_OWNED_TEMPLATE_NAMESPACE : "ws-review";

  db.authSession.insert({
    connectionId: "conn-owner",
    owner: ownerId,
    kind: "development",
    game: true,
    expiresMicros: FUTURE_MICROS,
  });
  db.authSession.insert({
    connectionId: "conn-crew",
    owner: crewId,
    kind: "development",
    game: true,
    expiresMicros: FUTURE_MICROS,
  });
  db.authSession.insert({
    connectionId: "conn-stranger",
    owner: strangerId,
    kind: "development",
    game: true,
    expiresMicros: FUTURE_MICROS,
  });

  if (mode !== "hosted-station") {
    db.ship.insert({
      id: instanceId,
      name: "Orbital Freight Hub",
      owner: ownerId,
    });
    db.shipWorldMotion.insert({
      shipId: instanceId,
      systemId: "sys-1",
      x: 0,
      y: 0,
    });
    db.constructionFlightBinding.insert({
      shipId: instanceId,
      owner: ownerId,
      instanceId,
      deckId,
      instanceRevision: 1n,
      revision: 1n,
      blueprintSha256: "sha-station-1",
      lifecycle: "active",
    });
  }

  db.constructionInstance.insert({
    id: instanceId,
    name: "Orbital Freight Hub",
    owner: ownerId,
    workspaceId,
    blueprintId:
      mode === "game-owned" ? "trusted-prefab:station-hub@1" : "bp-review",
    blueprintSha256: "sha-station-1",
    revision: 1n,
    documentJson: withGeometry ? freightBayDocument(deckId) : "",
    idMapJson: "{}",
    spawnDeckId: deckId,
    spawnX: 3,
    spawnY: 4,
  });
  db.constructionDeck.insert({
    id: deckId,
    instanceId,
    name: "Freight Deck",
    elevation: 0,
  });
  if (withGeometry) {
    db.constructionDoor.insert({
      id: "door-hall-control",
      instanceId,
      deckId,
      x: 3,
      y: 12,
      quarterTurns: 0,
      fraction: 0, // closed by default
      targetOpen: false,
      blocked: false,
      moving: false,
      revision: 1n,
    });
  }
  db.character.insert({
    id: "char-owner",
    owner: ownerId,
    name: "Owner",
    shipId: instanceId,
    localX: 3,
    localY: 4,
    connected: true,
    sprinting: false,
  });
  db.constructionLocation.insert({
    characterId: "char-owner",
    visitId: "visit-owner",
    instanceId,
    deckId,
    revision: 1n,
  });
  db.worldAdmission.insert({
    characterId: "char-owner",
    owner: ownerId,
    shipId: instanceId,
    systemId: "sys-1",
    revision: 1n,
  });

  if (mode === "game-owned") {
    db.gameShipAccess.insert({
      shipId: instanceId,
      owner: ownerId,
      characterId: "char-owner",
      instanceId,
      deckId,
      instanceRevision: 1n,
      templateSha256: "sha-station-1",
      lifecycle: "active",
    });
  } else if (mode === "owner-review") {
    db.constructionGrant.insert({
      id: "grant-owner-spawn",
      principal: ownerId,
      workspaceId,
      capability: "instance.spawn",
      revoked: false,
      expiresMicros: FUTURE_MICROS,
    });
  } else {
    db.stationInstance.insert({
      stationId: "st-freight-1",
      constructionInstanceId: instanceId,
      systemId: "sys-1",
      templateId: "first-station",
      templateRevision: "r1",
      name: "First Freight Station",
      factionId: "fed",
      x: 0,
      y: 0,
      dockingRadiusM: 80,
      maxRootsPerQuery: 32,
      starterRespawn: true,
      lifecycle: "active",
      revision: 1n,
      createdMicros: NOW_MICROS,
      updatedMicros: NOW_MICROS,
    });
    db.stationVisitorAdmission.insert({
      characterId: "char-owner",
      owner: ownerId,
      stationId: "st-freight-1",
      constructionInstanceId: instanceId,
      visitId: "visit-owner",
      role: "staff",
      admittedVia: "dock",
      admittedAtMicros: NOW_MICROS,
      revision: 1n,
    });
  }

  // Foreign principal on a completely different ship
  db.ship.insert({ id: "ship-other", name: "Other", owner: strangerId });
  db.character.insert({
    id: "char-stranger",
    owner: strangerId,
    name: "Stranger",
    shipId: "ship-other",
    localX: 3,
    localY: 4,
    connected: true,
    sprinting: false,
  });

  let now = NOW_MICROS;
  let opSeq = 0;

  const ctxFor = (hex: string): any => ({
    db,
    sender: Identity.fromString(hex),
    timestamp: { microsSinceUnixEpoch: now },
  });

  const nextOp = (prefix = "op") => `${prefix}-${++opSeq}`;

  const moveActor = (charId: string, x: number, y: number) => {
    const row = db.character.id.find(charId);
    db.character.id.update({ ...row, localX: x, localY: y });
  };

  const seedDeckContainer = (opts: {
    id: string;
    instanceId?: string;
    deckId?: string;
    width?: number;
    height?: number;
    maxMassKg?: number;
    accessX?: number;
    accessY?: number;
    accessZ?: number;
    revision?: bigint;
    slotPolicy?: ContainerSlotPolicy;
  }) => {
    const targetInstanceId = opts.instanceId ?? instanceId;
    const targetDeckId = opts.deckId ?? deckId;
    const revision = opts.revision ?? 1n;
    db.inventoryContainer.insert({
      id: opts.id,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: opts.id,
      width: opts.width ?? 6,
      height: opts.height ?? 6,
      maxMassKg: opts.maxMassKg ?? 100,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: targetInstanceId,
      localX: opts.accessX ?? 3,
      localY: opts.accessY ?? 4,
      carried: false,
    });
    db.inventoryContainerScope.insert({
      containerId: opts.id,
      rootContainerId: opts.id,
      revision,
      rootKind: "instance",
      rootCharacterId: "",
      instanceId: targetInstanceId,
      deckId: targetDeckId,
      placedObjectId: `placed:${opts.id}`,
      instanceRevision: 1n,
      definitionRevision: "test-container-v1",
      accessX: opts.accessX ?? 3,
      accessY: opts.accessY ?? 4,
      accessZ: opts.accessZ ?? 0.1875,
      lifecycle: "active",
    });
    if (opts.slotPolicy) {
      db.inventoryContainerSlotPolicy.insert({
        containerId: opts.id,
        instanceId: targetInstanceId,
        fixtureKind: opts.slotPolicy.fixtureKind,
        policyJson: JSON.stringify(opts.slotPolicy),
        revision: 1n,
      });
    }
    return opts.id;
  };

  const seedCharacterPockets = (
    charId: string,
    pocketsId = `pockets-${charId}`,
  ) => {
    if (!db.inventoryState.characterId.find(charId)) {
      db.inventoryState.insert({
        characterId: charId,
        revision: 1n,
        kitGranted: true,
      });
    }
    db.inventoryContainer.insert({
      id: pocketsId,
      characterId: charId,
      parentItemId: "",
      kind: "grid",
      name: "Pockets",
      width: 6,
      height: 6,
      maxMassKg: 40,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: instanceId,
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
    return pocketsId;
  };

  const seedItemInContainer = (opts: {
    id: string;
    containerId: string;
    definitionId: string;
    x?: number;
    y?: number;
    rotated?: boolean;
    quantity?: number;
    revision?: bigint;
  }) => {
    const scope = db.inventoryContainerScope.containerId.find(opts.containerId);
    const charId = scope?.rootKind === "character" ? scope.rootCharacterId : "";
    db.inventoryItem.insert({
      id: opts.id,
      characterId: charId,
      definitionId: opts.definitionId,
      containerId: opts.containerId,
      equipmentSlot: "",
      x: opts.x ?? 0,
      y: opts.y ?? 0,
      rotated: opts.rotated ?? false,
      quantity: opts.quantity ?? 1,
    });
    db.inventoryItemMembership.insert({
      itemId: opts.id,
      revision: opts.revision ?? 1n,
      containerId: opts.containerId,
      rootContainerId: scope?.rootContainerId ?? opts.containerId,
      rootCharacterId: charId,
    });
    return opts.id;
  };

  const boardCrewPassenger = (withInventoryTransferGrant: boolean) => {
    db.character.insert({
      id: "char-crew",
      owner: crewId,
      name: "Crew",
      shipId: instanceId,
      localX: 3,
      localY: 4,
      connected: true,
      sprinting: false,
    });
    db.constructionLocation.insert({
      characterId: "char-crew",
      visitId: "visit-crew",
      instanceId,
      deckId,
      revision: 1n,
    });
    db.worldAdmission.insert({
      characterId: "char-crew",
      owner: crewId,
      shipId: instanceId,
      systemId: "sys-1",
      revision: 1n,
    });
    db.constructionPassengerGrant.insert({
      id: "pgrant-crew",
      shipId: instanceId,
      deckId,
      owner: ownerId,
      granteeOwner: crewId,
      granteeId: "char-crew",
      instanceRevision: 1n,
      flightRevision: 1n,
      revoked: false,
      expiresMicros: FUTURE_MICROS,
      revision: 1n,
    });
    db.constructionPassengerVisit.insert({
      characterId: "char-crew",
      visitId: "visit-crew",
      grantId: "pgrant-crew",
      grantRevision: 1n,
      shipId: instanceId,
      deckId,
      owner: crewId,
      admissionRevision: 1n,
      recoveryReason: "",
      revision: 1n,
    });
    if (withInventoryTransferGrant) {
      db.shipInventoryGrant.insert({
        id: `${instanceId}:char-crew:inventory.transfer`,
        shipId: instanceId,
        grantorOwner: ownerId,
        granteeOwner: crewId,
        granteeId: "char-crew",
        capability: "inventory.transfer",
        revoked: false,
        expiresMicros: FUTURE_MICROS,
        revision: 1n,
      });
    }
  };

  const admitStationVisitor = (
    charId: string,
    hex: string,
    role: "visitor" | "lessee" | "staff",
  ) => {
    const idObj = Identity.fromString(hex);
    db.character.insert({
      id: charId,
      owner: idObj,
      name: charId,
      shipId: instanceId,
      localX: 3,
      localY: 4,
      connected: true,
      sprinting: false,
    });
    db.constructionLocation.insert({
      characterId: charId,
      visitId: `visit-${charId}`,
      instanceId,
      deckId,
      revision: 1n,
    });
    db.stationVisitorAdmission.insert({
      characterId: charId,
      owner: idObj,
      stationId: "st-freight-1",
      constructionInstanceId: instanceId,
      visitId: `visit-${charId}`,
      role,
      admittedVia: "dock",
      admittedAtMicros: NOW_MICROS,
      revision: 1n,
    });
  };

  return {
    db,
    instanceId,
    deckId,
    ctxFor,
    ownerCtx: () => ctxFor(OWNER_HEX),
    crewCtx: () => ctxFor(CREW_HEX),
    strangerCtx: () => ctxFor(STRANGER_HEX),
    operatorCtx: () => ctxFor(SHIP_OPERATOR),
    nextOp,
    moveActor,
    boardCrewPassenger,
    admitStationVisitor,
    seedDeckContainer,
    seedCharacterPockets,
    seedItemInContainer,
    nowMicros: () => now,
    advanceTime: (deltaMicros: bigint) => {
      now += deltaMicros;
    },
  };
}

describe("station-conveyor server authority (#247, #260)", () => {
  beforeEach(() => {
    clearConstructionCollisionCache();
  });

  it("installs 1 and 2 parallel lanes across 4..9 bays (12..32 m) and rejects 3rd lane or invalid configs", () => {
    const f = makeFixture();
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-north",
      freightBays: 4,
      speedMps: 1.2,
      maxQueue: 16,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-south",
      freightBays: 9,
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: false,
      accessX: 3,
      accessY: 8,
      accessZ: 0.1875,
    });

    const lanes = ownStationConveyorLanes(f.ownerCtx());
    expect(lanes).toHaveLength(2);
    expect(lanes.map((l) => [l.laneId, l.freightBays, l.lengthM])).toEqual([
      ["lane-north", 4, 12],
      ["lane-south", 9, 32],
    ]);

    // 3rd parallel lane rejected
    expect(() =>
      installStationConveyorLane(f.ownerCtx(), {
        operationId: f.nextOp("install"),
        instanceId: f.instanceId,
        deckId: f.deckId,
        laneId: "lane-third",
        freightBays: 5,
        speedMps: 1.2,
        maxQueue: 16,
        autoUnload: true,
        accessX: 3,
        accessY: 6,
        accessZ: 0.1875,
      }),
    ).toThrow(/maximum 2 parallel/i);

    // Duplicate laneId rejected on a fresh fixture
    const f2 = makeFixture();
    installStationConveyorLane(f2.ownerCtx(), {
      operationId: f2.nextOp("install"),
      instanceId: f2.instanceId,
      deckId: f2.deckId,
      laneId: "lane-a",
      freightBays: 6,
      speedMps: 1.0,
      maxQueue: 4,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    expect(() =>
      installStationConveyorLane(f2.ownerCtx(), {
        operationId: f2.nextOp("install"),
        instanceId: f2.instanceId,
        deckId: f2.deckId,
        laneId: "lane-a",
        freightBays: 6,
        speedMps: 1.0,
        maxQueue: 4,
        autoUnload: true,
        accessX: 3,
        accessY: 5,
        accessZ: 0.1875,
      }),
    ).toThrow(/already exists/i);

    // Invalid freightBays (3, 10, 5.5) and off-floor access point rejected
    for (const badBays of [3, 10, 5.5]) {
      expect(() =>
        installStationConveyorLane(f2.ownerCtx(), {
          operationId: f2.nextOp("badbays"),
          instanceId: f2.instanceId,
          deckId: f2.deckId,
          laneId: `lane-bad-${badBays}`,
          freightBays: badBays,
          speedMps: 1.0,
          maxQueue: 4,
          autoUnload: true,
          accessX: 3,
          accessY: 5,
          accessZ: 0.1875,
        }),
      ).toThrow(/freightBays/i);
    }

    // Off-floor access point (outside deck polygon) rejected
    expect(() =>
      installStationConveyorLane(f2.ownerCtx(), {
        operationId: f2.nextOp("offfloor"),
        instanceId: f2.instanceId,
        deckId: f2.deckId,
        laneId: "lane-offfloor",
        freightBays: 4,
        speedMps: 1.0,
        maxQueue: 4,
        autoUnload: true,
        accessX: 100,
        accessY: 100,
        accessZ: 0.1875,
      }),
    ).toThrow(/qualified free floor/i);

    // Bad elevation rejected
    expect(() =>
      installStationConveyorLane(f2.ownerCtx(), {
        operationId: f2.nextOp("badz"),
        instanceId: f2.instanceId,
        deckId: f2.deckId,
        laneId: "lane-badz",
        freightBays: 4,
        speedMps: 1.0,
        maxQueue: 4,
        autoUnload: true,
        accessX: 3,
        accessY: 5,
        accessZ: 5.0,
      }),
    ).toThrow(/elevation/i);
  });

  it("runs operator synthetic lifecycle with server-clock stepping, 0.5 m gaps, autoUnload, manual unload, and remove", () => {
    const f = makeFixture();
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-auto");
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-auto",
      freightBays: 4, // 12 m -> exit center 11.5 m
      speedMps: 1.0,
      maxQueue: 2,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });

    // Regular player cannot fabricate synthetic parcels or manually invoke stepStationConveyorTick
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("player-synth"),
        laneKey,
        parcelId: "p-fake",
        definitionId: "crate-alloy",
        expectedRevision: 1n,
      }),
    ).toThrow(/Deployment operator required/i);
    expect(() =>
      stepStationConveyorTick(f.ownerCtx(), {
        operationId: f.nextOp("player-tick"),
        laneKey,
        dtS: 0.5,
        expectedRevision: 1n,
      }),
    ).toThrow(/Deployment operator required/i);

    // Operator enqueues 2 synthetic parcels (fills maxQueue = 2)
    enqueueStationConveyorParcel(f.operatorCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      parcelId: "p-1",
      definitionId: "crate-alloy",
      expectedRevision: 1n,
    });
    // Duplicate parcel ID rejected
    expect(() =>
      enqueueStationConveyorParcel(f.operatorCtx(), {
        operationId: f.nextOp("dup"),
        laneKey,
        parcelId: "p-1",
        definitionId: "crate-alloy",
        expectedRevision: 2n,
      }),
    ).toThrow(/already queued/i);

    enqueueStationConveyorParcel(f.operatorCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      parcelId: "p-2",
      definitionId: "crate-med",
      expectedRevision: 2n,
    });
    // Queue full rejected
    expect(() =>
      enqueueStationConveyorParcel(f.operatorCtx(), {
        operationId: f.nextOp("full"),
        laneKey,
        parcelId: "p-3",
        definitionId: "crate-food",
        expectedRevision: 3n,
      }),
    ).toThrow(/full/i);

    // Check parcels view shows both queued in FIFO order with interpolation fields
    const queuedView = ownStationConveyorParcels(f.ownerCtx());
    expect(queuedView).toEqual([
      expect.objectContaining({
        id: `${laneKey}:p-1`,
        parcelId: "p-1",
        definitionId: "crate-alloy",
        queued: true,
        queueIndex: 0,
        centerM: -1,
        itemId: "",
        effectiveSpeedMps: 0,
        lastTickMicros: f.nowMicros(),
      }),
      expect.objectContaining({
        id: `${laneKey}:p-2`,
        parcelId: "p-2",
        definitionId: "crate-med",
        queued: true,
        queueIndex: 1,
        centerM: -1,
        itemId: "",
        effectiveSpeedMps: 0,
        lastTickMicros: f.nowMicros(),
      }),
    ]);

    // dtS bounds strictly (0, 1.0] -> rejects 0, -0.5, 1.5, NaN
    for (const badDt of [0, -0.25, 1.01, 5.0, Number.NaN]) {
      expect(() =>
        stepStationConveyorTick(f.operatorCtx(), {
          operationId: f.nextOp("baddt"),
          laneKey,
          dtS: badDt,
          expectedRevision: 3n,
        }),
      ).toThrow(/dtS/i);
    }

    // Advance server clock 0.5 s: p-1 enters at 0.5 m; duplicate p-1 on belt still rejected!
    f.advanceTime(500_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("tick"),
      laneKey,
      dtS: 0.5,
      expectedRevision: 3n,
    });
    expect(() =>
      enqueueStationConveyorParcel(f.operatorCtx(), {
        operationId: f.nextOp("dup-belt"),
        laneKey,
        parcelId: "p-1",
        definitionId: "crate-alloy",
        expectedRevision: 4n,
      }),
    ).toThrow(/already queued or on lane/i);

    // Step in 0.5 s server-clock increments until both auto-unload, verifying 1.5 m min spacing & no teleporting
    let rev = 4n;
    let sawBothOnBelt = false;
    for (let step = 0; step < 40; step++) {
      const before = ownStationConveyorParcels(f.ownerCtx()).filter(
        (p) => !p.queued,
      );
      const prevMap = new Map(before.map((p) => [p.parcelId, p.centerM]));
      f.advanceTime(500_000n);
      stepStationConveyorTick(f.operatorCtx(), {
        operationId: f.nextOp("tick"),
        laneKey,
        dtS: 0.5,
        expectedRevision: rev,
      });
      rev += 1n;
      const onBelt = ownStationConveyorParcels(f.ownerCtx()).filter(
        (p) => !p.queued,
      );
      for (const p of onBelt) {
        const prev = prevMap.get(p.parcelId);
        if (prev !== undefined) {
          expect(p.centerM).toBeGreaterThanOrEqual(prev - 1e-9);
          expect(p.centerM - prev).toBeLessThanOrEqual(0.5 + 1e-9);
        }
      }
      if (onBelt.length === 2) {
        sawBothOnBelt = true;
        expect(onBelt[0]!.centerM - onBelt[1]!.centerM).toBeGreaterThanOrEqual(
          CONVEYOR_MIN_SPACING_M - 1e-9,
        );
      }
      if (ownStationConveyorParcels(f.ownerCtx()).length === 0) break;
    }
    expect(sawBothOnBelt).toBe(true);
    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(0);
    const laneView = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(laneView.parcelCount).toBe(0);
    expect(laneView.queueCount).toBe(0);
    expect(laneView.beltPhaseM).toBeGreaterThan(10);

    // Second lane: autoUnload = false -> manual unload + remove parcel
    const manualKey = stationConveyorLaneKey(
      f.instanceId,
      f.deckId,
      "lane-manual",
    );
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install-m"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-manual",
      freightBays: 4, // 12 m -> exit center 11.5 m
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: false,
      accessX: 3,
      accessY: 6,
      accessZ: 0.1875,
    });
    f.moveActor("char-owner", 3, 5.5);
    enqueueStationConveyorParcel(f.operatorCtx(), {
      operationId: f.nextOp("enq-m1"),
      laneKey: manualKey,
      parcelId: "m-1",
      definitionId: "crate-1",
      expectedRevision: 1n,
    });
    enqueueStationConveyorParcel(f.operatorCtx(), {
      operationId: f.nextOp("enq-m2"),
      laneKey: manualKey,
      parcelId: "m-2",
      definitionId: "crate-2",
      expectedRevision: 2n,
    });

    // Unload before lead reaches exit is rejected
    expect(() =>
      unloadStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("early-unload"),
        laneKey: manualKey,
        expectedRevision: 3n,
      }),
    ).toThrow(/No parcel is ready/i);

    // Tick enough via server clock so m-1 reaches exit (11.5 m) and m-2 is behind it on the belt
    let mRev = 3n;
    for (let i = 0; i < 8; i++) {
      f.advanceTime(1_000_000n);
      stepStationConveyorTick(f.operatorCtx(), {
        operationId: f.nextOp("tick-m"),
        laneKey: manualKey,
        dtS: 1.0,
        expectedRevision: mRev,
      });
      mRev += 1n;
    }
    const manualParcels = ownStationConveyorParcels(f.ownerCtx()).filter(
      (p) => p.laneKey === manualKey,
    );
    expect(manualParcels.map((p) => p.parcelId)).toEqual(["m-1", "m-2"]);
    expect(manualParcels[0]!.centerM).toBeCloseTo(11.5, 6);

    // Walk to the exit end of the 12 m lane (x = 3 + 12 = 15, y = 6.5) -> lane-aligned reach works!
    f.moveActor("char-owner", 15, 6.5);
    unloadStationConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("unload-m1"),
      laneKey: manualKey,
      expectedRevision: mRev,
    });
    mRev += 1n;

    // Remove remaining parcel m-2 directly from the belt
    removeStationConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("remove-m2"),
      laneKey: manualKey,
      parcelId: "m-2",
      expectedRevision: mRev,
    });
    mRev += 1n;
    expect(
      ownStationConveyorParcels(f.ownerCtx()).filter(
        (p) => p.laneKey === manualKey,
      ),
    ).toHaveLength(0);

    // Removing a parcel not on the belt throws
    expect(() =>
      removeStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("remove-missing"),
        laneKey: manualKey,
        parcelId: "does-not-exist",
        expectedRevision: mRev,
      }),
    ).toThrow(/not on conveyor lane/i);
  });

  it("handles operator fault injection (power, segments, obstruction, downstreamFull) while blocking player spoofing", () => {
    const f = makeFixture();
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-ctrl");
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-ctrl",
      freightBays: 4, // 3 segments (0..4, 4..8, 8..12)
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });

    enqueueStationConveyorParcel(f.operatorCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      parcelId: "c-1",
      definitionId: "crate",
      expectedRevision: 1n,
    });
    // Enter belt at 0.5 m via server clock
    f.advanceTime(500_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("tick"),
      laneKey,
      dtS: 0.5,
      expectedRevision: 2n,
    });

    // Regular player CANNOT spoof powered/obstructed/downstreamFull/segmentsJson
    expect(() =>
      setStationConveyorControl(f.ownerCtx(), {
        operationId: f.nextOp("spoof-power"),
        laneKey,
        enabled: true,
        powered: false,
        obstructed: false,
        hasObstruction: false,
        obstructionM: -1,
        downstreamFull: false,
        segmentsJson: "",
        expectedRevision: 3n,
      }),
    ).toThrow(/Only deployment operator may override/i);
    expect(() =>
      setStationConveyorControl(f.ownerCtx(), {
        operationId: f.nextOp("spoof-ds"),
        laneKey,
        enabled: true,
        powered: true,
        obstructed: false,
        hasObstruction: false,
        obstructionM: -1,
        downstreamFull: true,
        segmentsJson: "",
        expectedRevision: 3n,
      }),
    ).toThrow(/Only deployment operator may override/i);

    // Regular player CAN toggle enabled (start/stop switch)
    setStationConveyorControl(f.ownerCtx(), {
      operationId: f.nextOp("toggle-off"),
      laneKey,
      enabled: false,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: 3n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.enabled).toBe(false);
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.status).toBe("idle");
    setStationConveyorControl(f.ownerCtx(), {
      operationId: f.nextOp("toggle-on"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: 4n,
    });

    // 1. Operator power loss -> immediate status/indicator update via step(..., 0)
    setStationConveyorControl(f.operatorCtx(), {
      operationId: f.nextOp("power-off"),
      laneKey,
      enabled: true,
      powered: false,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: 5n,
    });
    let view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("unpowered");
    expect(view.indicator).toBe("off");
    const phaseBeforePowerOffTick = view.beltPhaseM;
    f.advanceTime(1_000_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("tick-off"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 6n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.beltPhaseM).toBe(
      phaseBeforePowerOffTick,
    );
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      0.5,
      6,
    );

    // 2. Reject malformed segmentsJson payloads
    for (const badSegs of [
      "not-json",
      JSON.stringify([{ powered: true }]), // wrong length (1 != 3)
      JSON.stringify([
        { powered: "yes" },
        { powered: true },
        { powered: true },
      ]),
      JSON.stringify([
        { powered: true, extra: 1 },
        { powered: true },
        { powered: true },
      ]),
    ]) {
      expect(() =>
        setStationConveyorControl(f.operatorCtx(), {
          operationId: f.nextOp("bad-segs"),
          laneKey,
          enabled: true,
          powered: true,
          obstructed: false,
          hasObstruction: false,
          obstructionM: -1,
          downstreamFull: false,
          segmentsJson: badSegs,
          expectedRevision: 7n,
        }),
      ).toThrow();
    }

    // 3. Segment 1 unpowered -> amber partial outage, parcel stops at boundary 3.5 m
    setStationConveyorControl(f.operatorCtx(), {
      operationId: f.nextOp("seg-out"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: JSON.stringify([
        { powered: true },
        { powered: false },
        { powered: true },
      ]),
      expectedRevision: 7n,
    });
    view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("unpowered");
    expect(view.indicator).toBe("amber");
    expect(JSON.parse(view.segmentStatusesJson)).toEqual([
      "running",
      "unpowered",
      "running",
    ]);

    // Tick 2.0 s across two 1.0 s server-clock ticks: parcel advances from 0.5 to boundary 3.5 m and stops
    f.advanceTime(1_000_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("t1"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 8n,
    });
    f.advanceTime(1_000_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("t2"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 9n,
    });
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      3.5,
      6,
    );

    // 4. Segment 1 damaged -> status "damaged", indicator "red"
    setStationConveyorControl(f.operatorCtx(), {
      operationId: f.nextOp("seg-dmg"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: JSON.stringify([
        { powered: true },
        { powered: true, damaged: true },
        { powered: true },
      ]),
      expectedRevision: 10n,
    });
    view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("damaged");
    expect(view.indicator).toBe("red");
    expect(JSON.parse(view.segmentStatusesJson)).toEqual([
      "running",
      "damaged",
      "running",
    ]);

    // 5. Point obstruction at 6.0 m -> parcel stops at 5.5 m, status "obstructed" / "red"
    setStationConveyorControl(f.operatorCtx(), {
      operationId: f.nextOp("obs"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: true,
      obstructionM: 6.0,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: 11n,
    });
    view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("obstructed");
    expect(view.indicator).toBe("red");
    expect(view.hasObstruction).toBe(true);
    expect(view.obstructionM).toBe(6.0);
    f.advanceTime(1_000_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("t-obs-1"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 12n,
    });
    f.advanceTime(1_000_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("t-obs-2"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 13n,
    });
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      5.5,
      6,
    );

    // 6. Clear obstruction and set downstreamFull = true -> advances to 11.5 m and halts
    setStationConveyorControl(f.operatorCtx(), {
      operationId: f.nextOp("ds-full"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: true,
      segmentsJson: "",
      expectedRevision: 14n,
    });
    let rev = 15n;
    for (let i = 0; i < 4; i++) {
      f.advanceTime(1_000_000n);
      stepStationConveyorTick(f.operatorCtx(), {
        operationId: f.nextOp("t-ds"),
        laneKey,
        dtS: 1.0,
        expectedRevision: rev,
      });
      rev += 1n;
    }
    view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("blocked-downstream");
    expect(view.indicator).toBe("amber");
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      11.5,
      6,
    );

    // 7. Clear downstreamFull -> resumes immediately and auto-unloads on next server tick
    setStationConveyorControl(f.operatorCtx(), {
      operationId: f.nextOp("ds-clear"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: rev,
    });
    rev += 1n;
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.status).toBe("running");
    f.advanceTime(250_000n);
    stepStationConveyorTick(f.operatorCtx(), {
      operationId: f.nextOp("t-resume"),
      laneKey,
      dtS: 0.25,
      expectedRevision: rev,
    });
    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(0);
  });

  it("enforces strict privacy, admission, reach, LOS, CAS, and replay idempotency across all auth modes", () => {
    const f = makeFixture();
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-sec");
    const srcId = f.seedDeckContainer({
      id: "crate-in-sec",
      accessX: 3,
      accessY: 11.2,
    });
    const destId = f.seedDeckContainer({
      id: "crate-out-sec",
      accessX: 15,
      accessY: 11.2,
    });
    f.seedItemInContainer({
      id: "item-sec-1",
      containerId: srcId,
      definitionId: "medkit",
      x: 0,
      y: 0,
    });
    f.seedItemInContainer({
      id: "item-sec-2",
      containerId: srcId,
      definitionId: "power-cell",
      x: 2,
      y: 0,
    });

    // Foreign principal cannot install
    expect(() =>
      installStationConveyorLane(f.strangerCtx(), {
        operationId: f.nextOp("stranger-install"),
        instanceId: f.instanceId,
        deckId: f.deckId,
        laneId: "lane-sec",
        freightBays: 4,
        speedMps: 1.2,
        maxQueue: 8,
        autoUnload: true,
        accessX: 3,
        accessY: 4,
        accessZ: 0.1875,
      }),
    ).toThrow(/Admitted standing access/i);

    const installOp = "install-idempotent-1";
    installStationConveyorLane(f.ownerCtx(), {
      operationId: installOp,
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-sec",
      freightBays: 4,
      speedMps: 1.2,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 11.2, // right beside the wall at y = 12
      accessZ: 0.1875,
    });

    // Exact replay is a no-op (still 1 lane at revision 1n)
    installStationConveyorLane(f.ownerCtx(), {
      operationId: installOp,
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-sec",
      freightBays: 4,
      speedMps: 1.2,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 11.2,
      accessZ: 0.1875,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())).toHaveLength(1);
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.revision).toBe(1n);

    // Reusing same operationId with different payload is rejected
    expect(() =>
      installStationConveyorLane(f.ownerCtx(), {
        operationId: installOp,
        instanceId: f.instanceId,
        deckId: f.deckId,
        laneId: "lane-other",
        freightBays: 4,
        speedMps: 1.2,
        maxQueue: 8,
        autoUnload: true,
        accessX: 3,
        accessY: 11.2,
        accessZ: 0.1875,
      }),
    ).toThrow(/Operation ID reused/i);

    // Bind containers as operator (reaches rev 2n)
    bindStationConveyorContainers(f.operatorCtx(), {
      operationId: f.nextOp("bind"),
      laneKey,
      sourceContainerId: srcId,
      destinationContainerId: destId,
      expectedRevision: 1n,
    });

    // Foreign principal sees empty views and is denied on all reducers
    expect(ownStationConveyorLanes(f.strangerCtx())).toEqual([]);
    expect(ownStationConveyorParcels(f.strangerCtx())).toEqual([]);
    expect(() =>
      enqueueInventoryConveyorParcel(f.strangerCtx(), {
        operationId: f.nextOp("s-enq"),
        laneKey,
        sourceContainerId: srcId,
        itemId: "item-sec-1",
        expectedRevision: 2n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 1n,
      }),
    ).toThrow();
    expect(() =>
      stepStationConveyorTick(f.strangerCtx(), {
        operationId: f.nextOp("s-tick"),
        laneKey,
        dtS: 0.5,
        expectedRevision: 2n,
      }),
    ).toThrow();

    // Out of reach (> 2.5 m away in main hall) denied
    f.moveActor("char-owner", 3, 5);
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("too-far"),
        laneKey,
        sourceContainerId: srcId,
        itemId: "item-sec-1",
        expectedRevision: 2n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/2\.5 m/i);

    // Within 2.5 m distance BUT across closed door/wall (y = 12.8 vs accessY = 11.2 -> 1.6 m dist) -> LOS denied!
    f.moveActor("char-owner", 3, 12.8);
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("blocked-los"),
        laneKey,
        sourceContainerId: srcId,
        itemId: "item-sec-1",
        expectedRevision: 2n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/line of sight/i);

    // Open the door (fraction = 1) -> LOS through doorway now succeeds!
    const door = f.db.constructionDoor.id.find("door-hall-control");
    f.db.constructionDoor.id.update({ ...door, fraction: 1, targetOpen: true });

    // Stale CAS expectedRevision rejected
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("stale-cas"),
        laneKey,
        sourceContainerId: srcId,
        itemId: "item-sec-1",
        expectedRevision: 99n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/Stale conveyor lane revision/i);

    // Valid inventory enqueue with clear LOS through open door succeeds
    const enqOp = "enq-idempotent-1";
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: enqOp,
      laneKey,
      sourceContainerId: srcId,
      itemId: "item-sec-1",
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.revision).toBe(3n);

    // Replay enqueue is idempotent even though lane/container/item revisions moved on
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: enqOp,
      laneKey,
      sourceContainerId: srcId,
      itemId: "item-sec-1",
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.revision).toBe(3n);
    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(1);

    // Seated character denied on physical enqueue
    f.db.couchSeat.insert({ characterId: "char-owner", objectId: "seat-1" });
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("seated"),
        laneKey,
        sourceContainerId: srcId,
        itemId: "item-sec-2",
        expectedRevision: 3n,
        expectedContainerRevision: 2n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/Admitted standing access/i);
    f.db.couchSeat.characterId.delete("char-owner");

    // Accepted passenger WITHOUT inventory.transfer grant is denied
    f.boardCrewPassenger(false);
    f.moveActor("char-crew", 3, 10.5);
    expect(ownStationConveyorLanes(f.crewCtx())).toEqual([]);
    expect(() =>
      enqueueInventoryConveyorParcel(f.crewCtx(), {
        operationId: f.nextOp("crew-nogrant"),
        laneKey,
        sourceContainerId: srcId,
        itemId: "item-sec-2",
        expectedRevision: 3n,
        expectedContainerRevision: 2n,
        expectedItemRevision: 1n,
      }),
    ).toThrow();

    // Grant inventory.transfer -> accepted passenger can read views & enqueue real items,
    // but CANNOT rebind conveyor containers!
    f.db.shipInventoryGrant.insert({
      id: `${f.instanceId}:char-crew:inventory.transfer`,
      shipId: f.instanceId,
      grantorOwner: Identity.fromString(OWNER_HEX),
      granteeOwner: Identity.fromString(CREW_HEX),
      granteeId: "char-crew",
      capability: "inventory.transfer",
      revoked: false,
      expiresMicros: FUTURE_MICROS,
      revision: 1n,
    });
    expect(ownStationConveyorLanes(f.crewCtx())).toHaveLength(1);
    expect(ownStationConveyorParcels(f.crewCtx())).toHaveLength(1);
    expect(() =>
      bindStationConveyorContainers(f.crewCtx(), {
        operationId: f.nextOp("crew-bind"),
        laneKey,
        sourceContainerId: srcId,
        destinationContainerId: destId,
        expectedRevision: 3n,
      }),
    ).toThrow(/Ship owner, station staff, or deployment operator required/i);
    enqueueInventoryConveyorParcel(f.crewCtx(), {
      operationId: f.nextOp("crew-ok"),
      laneKey,
      sourceContainerId: srcId,
      itemId: "item-sec-2",
      expectedRevision: 3n,
      expectedContainerRevision: 2n,
      expectedItemRevision: 1n,
    });
    expect(ownStationConveyorParcels(f.crewCtx())).toHaveLength(2);

    // Owner construction review grant (!gameOwned && instance.spawn) also works
    const review = makeFixture({ mode: "owner-review", withGeometry: false });
    installStationConveyorLane(review.ownerCtx(), {
      operationId: review.nextOp("review-install"),
      instanceId: review.instanceId,
      deckId: review.deckId,
      laneId: "lane-review",
      freightBays: 5,
      speedMps: 1.5,
      maxQueue: 10,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    expect(ownStationConveyorLanes(review.ownerCtx())).toHaveLength(1);
    // Revoking owner review grant immediately removes view & reducer access
    const g = review.db.constructionGrant.id.find("grant-owner-spawn");
    review.db.constructionGrant.id.update({ ...g, revoked: true });
    expect(ownStationConveyorLanes(review.ownerCtx())).toEqual([]);
  });

  it("drives conveyor stepping strictly from server clock without teleporting on large gaps or advancing on zero delta (#260)", () => {
    const f = makeFixture({ withGeometry: false });
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-clk");
    const srcId = f.seedDeckContainer({ id: "crate-clk-in" });
    const destId = f.seedDeckContainer({ id: "crate-clk-out" });
    f.seedItemInContainer({
      id: "item-clk-1",
      containerId: srcId,
      definitionId: "medkit",
    });

    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-clk",
      freightBays: 4, // 12 m
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    bindStationConveyorContainers(f.ownerCtx(), {
      operationId: f.nextOp("bind"),
      laneKey,
      sourceContainerId: srcId,
      destinationContainerId: destId,
      expectedRevision: 1n,
    });
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      sourceContainerId: srcId,
      itemId: "item-clk-1",
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });

    // Zero elapsed time (same timestamp) -> zero step, parcel stays queued
    stepStationConveyorLanesTick(f.ownerCtx());
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.queued).toBe(true);
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.beltPhaseM).toBe(0);

    // 50 ms tick -> enters belt at 0.5 m
    f.advanceTime(50_000n);
    stepStationConveyorLanesTick(f.ownerCtx());
    let parcel = ownStationConveyorParcels(f.ownerCtx())[0]!;
    expect(parcel.queued).toBe(false);
    expect(parcel.centerM).toBeCloseTo(0.5, 6);
    expect(parcel.itemId).toBe("item-clk-1");
    expect(parcel.effectiveSpeedMps).toBe(2.0);
    expect(parcel.lastTickMicros).toBe(f.nowMicros());

    // Calling tick again at the exact same timestamp produces zero motion
    stepStationConveyorLanesTick(f.ownerCtx());
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      0.5,
      6,
    );

    // Huge 10-minute idle gap -> clamped strictly to CONVEYOR_MAX_TICK_DT_S (1.0 s * 2.0 m/s = +2.0 m -> 2.5 m, NO teleport!)
    f.advanceTime(600_000_000n);
    stepStationConveyorLanesTick(f.ownerCtx());
    parcel = ownStationConveyorParcels(f.ownerCtx())[0]!;
    expect(parcel.centerM).toBeCloseTo(2.5, 6);
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.lastTickMicros).toBe(
      f.nowMicros(),
    );
  });

  it("halts belt on authoritative ship power loss and resumes smoothly without jump on power restoration (#260)", () => {
    const f = makeFixture({ withGeometry: false });
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-pwr");
    const srcId = f.seedDeckContainer({ id: "crate-pwr-in" });
    const destId = f.seedDeckContainer({ id: "crate-pwr-out" });
    f.seedItemInContainer({
      id: "item-pwr-1",
      containerId: srcId,
      definitionId: "power-cell",
    });

    // Seed authoritative ship power installation + online core power
    f.db.shipPowerInstallation.insert({
      shipId: f.instanceId,
      initializedMicros: NOW_MICROS,
      policy: "issued",
      lastSolvedTick: 1n,
    });
    f.db.shipPowerState.insert({
      shipId: f.instanceId,
      instanceRevision: 1n,
      inputHash: "h1",
      tick: 1n,
      solvedMicros: NOW_MICROS,
      energyJ: 1000,
      generationW: 500,
      demandW: 200,
      brownout: false,
      corePowered: true,
      supplyJson: "{}",
      networksJson: "[]",
    });

    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-pwr",
      freightBays: 4,
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    bindStationConveyorContainers(f.ownerCtx(), {
      operationId: f.nextOp("bind"),
      laneKey,
      sourceContainerId: srcId,
      destinationContainerId: destId,
      expectedRevision: 1n,
    });
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      sourceContainerId: srcId,
      itemId: "item-pwr-1",
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });

    // Enter belt + advance 0.5 s -> centerM = 1.5 m
    f.advanceTime(50_000n);
    stepStationConveyorLanesTick(f.ownerCtx());
    f.advanceTime(500_000n);
    stepStationConveyorLanesTick(f.ownerCtx());
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      1.5,
      6,
    );
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.powered).toBe(true);
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.effectiveSpeedMps).toBe(
      2.0,
    );

    // Cut ship core power -> belt halts immediately across multiple ticks (even over 10 seconds)
    const pwrRow = f.db.shipPowerState.shipId.find(f.instanceId);
    f.db.shipPowerState.shipId.update({ ...pwrRow, corePowered: false });
    const phaseBeforeOutage = ownStationConveyorLanes(f.ownerCtx())[0]!
      .beltPhaseM;

    for (let i = 0; i < 10; i++) {
      f.advanceTime(1_000_000n);
      stepStationConveyorLanesTick(f.ownerCtx());
    }
    const haltedLane = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(haltedLane.powered).toBe(false);
    expect(haltedLane.status).toBe("unpowered");
    expect(haltedLane.indicator).toBe("off");
    expect(haltedLane.effectiveSpeedMps).toBe(0);
    expect(haltedLane.beltPhaseM).toBe(phaseBeforeOutage);
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      1.5,
      6,
    );

    // Regular player CANNOT spoof powered: true while reactor is offline
    expect(() =>
      setStationConveyorControl(f.ownerCtx(), {
        operationId: f.nextOp("spoof-on"),
        laneKey,
        enabled: true,
        powered: true,
        obstructed: false,
        hasObstruction: false,
        obstructionM: -1,
        downstreamFull: false,
        segmentsJson: "",
        expectedRevision: haltedLane.revision,
      }),
    ).toThrow(/Only deployment operator may override/i);

    // Restore ship core power -> advance single 50 ms tick -> resumes smoothly by exact +0.1 m (NO catch-up jump!)
    f.db.shipPowerState.shipId.update({ ...pwrRow, corePowered: true });
    f.advanceTime(50_000n);
    stepStationConveyorLanesTick(f.ownerCtx());
    const resumedLane = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(resumedLane.powered).toBe(true);
    expect(resumedLane.status).toBe("running");
    expect(resumedLane.indicator).toBe("green");
    expect(resumedLane.effectiveSpeedMps).toBe(2.0);
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      1.6,
      6,
    );
  });

  it("atomically moves real inventory item UUID into transit custody, prevents double-enqueue, and auto-unloads into destination (#260)", () => {
    const f = makeFixture({ withGeometry: false });
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-inv");
    const srcId = f.seedDeckContainer({ id: "crate-src", width: 4, height: 4 });
    const destId = f.seedDeckContainer({
      id: "crate-dest",
      width: 4,
      height: 4,
    });
    const itemUuid = "11111111-2222-4333-8444-555555555555";
    f.seedItemInContainer({
      id: itemUuid,
      containerId: srcId,
      definitionId: "medkit",
      x: 0,
      y: 0,
    });

    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-inv",
      freightBays: 4, // 12 m -> exit 11.5 m
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });

    // Reject self-loop binding and cross-instance container binding
    const foreignContainer = f.seedDeckContainer({
      id: "crate-other-ship",
      instanceId: "ship-other",
    });
    expect(() =>
      bindStationConveyorContainers(f.ownerCtx(), {
        operationId: f.nextOp("bind-same"),
        laneKey,
        sourceContainerId: srcId,
        destinationContainerId: srcId,
        expectedRevision: 1n,
      }),
    ).toThrow(/must be distinct/i);
    expect(() =>
      bindStationConveyorContainers(f.ownerCtx(), {
        operationId: f.nextOp("bind-foreign"),
        laneKey,
        sourceContainerId: srcId,
        destinationContainerId: foreignContainer,
        expectedRevision: 1n,
      }),
    ).toThrow(/same host instance/i);

    bindStationConveyorContainers(f.ownerCtx(), {
      operationId: f.nextOp("bind-ok"),
      laneKey,
      sourceContainerId: srcId,
      destinationContainerId: destId,
      expectedRevision: 1n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]).toEqual(
      expect.objectContaining({
        sourceContainerId: srcId,
        destinationContainerId: destId,
      }),
    );

    // Reject stale item / container revisions
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("stale-container"),
        laneKey,
        sourceContainerId: srcId,
        itemId: itemUuid,
        expectedRevision: 2n,
        expectedContainerRevision: 99n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/Stale source container revision/i);
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("stale-item"),
        laneKey,
        sourceContainerId: srcId,
        itemId: itemUuid,
        expectedRevision: 2n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 99n,
      }),
    ).toThrow(/Stale inventory item revision/i);

    // Atomic enqueue into transit holding custody
    const enqOp = f.nextOp("enq-real");
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: enqOp,
      laneKey,
      sourceContainerId: srcId,
      itemId: itemUuid,
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });

    const transitId = stationConveyorTransitContainerId(laneKey);
    const inTransitItem = f.db.inventoryItem.id.find(itemUuid);
    const inTransitMem = f.db.inventoryItemMembership.itemId.find(itemUuid);
    expect(inTransitItem.containerId).toBe(transitId);
    expect(inTransitMem.containerId).toBe(transitId);
    expect(inTransitMem.rootContainerId).toBe(transitId);
    expect(inTransitMem.revision).toBe(2n);
    expect(f.db.inventoryContainerScope.containerId.find(srcId).revision).toBe(
      2n,
    );
    expect(f.db.stationConveyorParcelItem.itemId.find(itemUuid)).toEqual(
      expect.objectContaining({
        itemId: itemUuid,
        parcelId: itemUuid,
        sourceContainerId: srcId,
        destinationContainerId: destId,
        ownerCharacterId: "char-owner",
      }),
    );

    // Double-enqueue with a new operationId is rejected (zero duplication!)
    expect(() =>
      enqueueInventoryConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("double-enq"),
        laneKey,
        sourceContainerId: srcId,
        itemId: itemUuid,
        expectedRevision: 3n,
        expectedContainerRevision: 2n,
        expectedItemRevision: 2n,
      }),
    ).toThrow(/not in the specified source container/i);

    // Exact replay is idempotent
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: enqOp,
      laneKey,
      sourceContainerId: srcId,
      itemId: itemUuid,
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });
    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(1);

    // Drive purely via server clock ticks until auto-unload completes into destId
    for (let i = 0; i < 15; i++) {
      f.advanceTime(1_000_000n);
      stepStationConveyorLanesTick(f.ownerCtx());
      if (ownStationConveyorParcels(f.ownerCtx()).length === 0) break;
    }

    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(0);
    expect(
      f.db.stationConveyorParcelItem.itemId.find(itemUuid),
    ).toBeUndefined();

    // Exact same UUID delivered cleanly into destId with bumped revisions
    const deliveredItems = [...f.db.inventoryItem.iter()].filter(
      (i: Row) => i.id === itemUuid,
    );
    expect(deliveredItems).toHaveLength(1);
    expect(deliveredItems[0]).toEqual(
      expect.objectContaining({
        id: itemUuid,
        definitionId: "medkit",
        containerId: destId,
        x: 0,
        y: 0,
      }),
    );
    const deliveredMem = f.db.inventoryItemMembership.itemId.find(itemUuid);
    expect(deliveredMem.containerId).toBe(destId);
    expect(deliveredMem.rootContainerId).toBe(destId);
    expect(deliveredMem.revision).toBe(3n);
    expect(f.db.inventoryContainerScope.containerId.find(destId).revision).toBe(
      2n,
    );
    expect([...f.db.lifecycleEvent.iter()].length).toBeGreaterThanOrEqual(2);
  });

  it("holds real parcel cleanly at belt end when destination container is full and delivers atomically once space frees up (#260)", () => {
    const f = makeFixture({ withGeometry: false });
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-full");
    const srcId = f.seedDeckContainer({
      id: "crate-full-src",
      width: 4,
      height: 4,
    });
    // Destination is 2x2: fits exactly ONE medkit (2x2)
    const destId = f.seedDeckContainer({
      id: "crate-full-dest",
      width: 2,
      height: 2,
    });
    // Occupy the entire 2x2 destination container with a blocker medkit
    f.seedItemInContainer({
      id: "item-blocker",
      containerId: destId,
      definitionId: "medkit",
      x: 0,
      y: 0,
    });
    const freightUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    f.seedItemInContainer({
      id: freightUuid,
      containerId: srcId,
      definitionId: "medkit",
      x: 0,
      y: 0,
    });

    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-full",
      freightBays: 4, // 12 m -> exit 11.5 m
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    bindStationConveyorContainers(f.ownerCtx(), {
      operationId: f.nextOp("bind"),
      laneKey,
      sourceContainerId: srcId,
      destinationContainerId: destId,
      expectedRevision: 1n,
    });
    enqueueInventoryConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      sourceContainerId: srcId,
      itemId: freightUuid,
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });

    // Advance 12 seconds of ticks -> parcel rides to 11.5 m and halts automatically because dest is full!
    for (let i = 0; i < 12; i++) {
      f.advanceTime(1_000_000n);
      stepStationConveyorLanesTick(f.ownerCtx());
    }
    const blockedLane = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(blockedLane.downstreamFull).toBe(true);
    expect(blockedLane.status).toBe("blocked-downstream");
    expect(blockedLane.indicator).toBe("amber");
    expect(blockedLane.effectiveSpeedMps).toBe(0);
    const heldParcels = ownStationConveyorParcels(f.ownerCtx());
    expect(heldParcels).toHaveLength(1);
    expect(heldParcels[0]!.parcelId).toBe(freightUuid);
    expect(heldParcels[0]!.centerM).toBeCloseTo(11.5, 6);
    expect(f.db.inventoryItem.id.find(freightUuid).containerId).toBe(
      stationConveyorTransitContainerId(laneKey),
    );

    // Free space in destination container by removing blocker
    f.db.inventoryItem.id.delete("item-blocker");
    f.db.inventoryItemMembership.itemId.delete("item-blocker");
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.downstreamFull).toBe(
      false,
    );

    // Next server tick immediately delivers freightUuid atomically into destId!
    f.advanceTime(50_000n);
    stepStationConveyorLanesTick(f.ownerCtx());

    const clearedLane = ownStationConveyorLanes(f.ownerCtx())[0]!;
    // The 2x2 destination is now filled again by the delivered 2x2 medkit,
    // while the belt itself is clear and running.
    expect(clearedLane.downstreamFull).toBe(true);
    expect(clearedLane.status).toBe("running");
    expect(clearedLane.indicator).toBe("green");
    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(0);
    expect(
      f.db.stationConveyorParcelItem.itemId.find(freightUuid),
    ).toBeUndefined();
    expect(f.db.inventoryItem.id.find(freightUuid)).toEqual(
      expect.objectContaining({
        id: freightUuid,
        containerId: destId,
        x: 0,
        y: 0,
      }),
    );
    expect(f.db.inventoryContainerScope.containerId.find(destId).revision).toBe(
      2n,
    );
  });

  it("enforces destination slot policy, station commerce policy, and safe unbound claim without losing items (#260)", () => {
    // 1. Hosted station with shop purchase container vs free container + slot-policy cubby destination
    const f = makeFixture({ mode: "hosted-station", withGeometry: false });
    f.admitStationVisitor("char-visitor", CREW_HEX, "visitor");
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-st");

    const shopCrateId = f.seedDeckContainer({
      id: "shop-crate",
      width: 6,
      height: 6,
    });
    const freeCrateId = f.seedDeckContainer({
      id: "free-crate",
      width: 6,
      height: 6,
    });
    const cubbyPolicy: ContainerSlotPolicy = {
      schema: CONTAINER_SLOT_POLICY_SCHEMA,
      fixtureKind: "equipment-cubby",
      maxItemsPerSlot: 1,
      maxQuantityPerSlot: 1,
      allowedDefinitionIds: ["compact-pistol"],
      slots: [
        {
          slotId: "slot-0",
          x: 0,
          y: 0,
          width: 2,
          height: 2,
          sizeClass: "compact",
        },
      ],
    };
    const cubbyDestId = f.seedDeckContainer({
      id: "cubby-dest",
      width: 2,
      height: 2,
      slotPolicy: cubbyPolicy,
    });

    f.db.stationContainerPolicy.insert({
      containerId: shopCrateId,
      stationId: "st-freight-1",
      roomId: "shop",
      transferPolicy: "purchase",
      unitPriceCredits: 500n,
      lesseeCharacterId: "",
      revision: 1n,
      updatedMicros: NOW_MICROS,
    });
    f.db.stationContainerPolicy.insert({
      containerId: freeCrateId,
      stationId: "st-freight-1",
      roomId: "dock",
      transferPolicy: "free",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      revision: 1n,
      updatedMicros: NOW_MICROS,
    });
    f.db.stationContainerPolicy.insert({
      containerId: cubbyDestId,
      stationId: "st-freight-1",
      roomId: "dock",
      transferPolicy: "free",
      unitPriceCredits: 0n,
      lesseeCharacterId: "",
      revision: 1n,
      updatedMicros: NOW_MICROS,
    });

    f.seedItemInContainer({
      id: "shop-pistol",
      containerId: shopCrateId,
      definitionId: "compact-pistol",
    });
    f.seedItemInContainer({
      id: "free-rifle",
      containerId: freeCrateId,
      definitionId: "long-rifle",
      x: 0,
      y: 0,
    });
    f.seedItemInContainer({
      id: "free-pistol",
      containerId: freeCrateId,
      definitionId: "compact-pistol",
      x: 2,
      y: 0,
    });

    // Visitor cannot install lane; station staff can!
    expect(() =>
      installStationConveyorLane(f.crewCtx(), {
        operationId: f.nextOp("v-install"),
        instanceId: f.instanceId,
        deckId: f.deckId,
        laneId: "lane-st",
        freightBays: 4,
        speedMps: 2.0,
        maxQueue: 8,
        autoUnload: true,
        accessX: 3,
        accessY: 4,
        accessZ: 0.1875,
      }),
    ).toThrow(/Ship owner, station staff, or deployment operator required/i);

    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("staff-install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-st",
      freightBays: 4,
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    bindStationConveyorContainers(f.ownerCtx(), {
      operationId: f.nextOp("staff-bind"),
      laneKey,
      sourceContainerId: "",
      destinationContainerId: cubbyDestId,
      expectedRevision: 1n,
    });

    // Visitor CANNOT steal from a `purchase` shop container onto the conveyor!
    expect(() =>
      enqueueInventoryConveyorParcel(f.crewCtx(), {
        operationId: f.nextOp("steal-shop"),
        laneKey,
        sourceContainerId: shopCrateId,
        itemId: "shop-pistol",
        expectedRevision: 2n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/purchase-required/i);

    // Incompatible item (`long-rifle`) rejected by destination cubby slot policy!
    expect(() =>
      enqueueInventoryConveyorParcel(f.crewCtx(), {
        operationId: f.nextOp("bad-slot-item"),
        laneKey,
        sourceContainerId: freeCrateId,
        itemId: "free-rifle",
        expectedRevision: 2n,
        expectedContainerRevision: 1n,
        expectedItemRevision: 1n,
      }),
    ).toThrow(/slot policy does not accept/i);

    // Compatible item (`compact-pistol`) from `free` container succeeds and delivers into slot-0!
    enqueueInventoryConveyorParcel(f.crewCtx(), {
      operationId: f.nextOp("ok-pistol"),
      laneKey,
      sourceContainerId: freeCrateId,
      itemId: "free-pistol",
      expectedRevision: 2n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });
    for (let i = 0; i < 12; i++) {
      f.advanceTime(1_000_000n);
      stepStationConveyorLanesTick(f.ownerCtx());
      if (ownStationConveyorParcels(f.crewCtx()).length === 0) break;
    }
    expect(f.db.inventoryItem.id.find("free-pistol")).toEqual(
      expect.objectContaining({
        id: "free-pistol",
        containerId: cubbyDestId,
        x: 0,
        y: 0,
      }),
    );

    // 2. Unbound lane with autoUnload=true holds real item safely at exit until explicitly claimed into pockets
    const f2 = makeFixture({ withGeometry: false });
    const unboundKey = stationConveyorLaneKey(
      f2.instanceId,
      f2.deckId,
      "lane-unbound",
    );
    const pocketsId = f2.seedCharacterPockets("char-owner");
    f2.seedItemInContainer({
      id: "item-personal-1",
      containerId: pocketsId,
      definitionId: "medkit",
    });
    installStationConveyorLane(f2.ownerCtx(), {
      operationId: f2.nextOp("install-u"),
      instanceId: f2.instanceId,
      deckId: f2.deckId,
      laneId: "lane-unbound",
      freightBays: 4,
      speedMps: 2.0,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    enqueueInventoryConveyorParcel(f2.ownerCtx(), {
      operationId: f2.nextOp("enq-u"),
      laneKey: unboundKey,
      sourceContainerId: pocketsId,
      itemId: "item-personal-1",
      expectedRevision: 1n,
      expectedContainerRevision: 1n,
      expectedItemRevision: 1n,
    });
    for (let i = 0; i < 12; i++) {
      f2.advanceTime(1_000_000n);
      stepStationConveyorLanesTick(f2.ownerCtx());
    }
    // Held at exit (NOT deleted!)
    expect(ownStationConveyorParcels(f2.ownerCtx())).toHaveLength(1);
    expect(ownStationConveyorParcels(f2.ownerCtx())[0]!.centerM).toBeCloseTo(
      11.5,
      6,
    );
    const revAtExit = ownStationConveyorLanes(f2.ownerCtx())[0]!.revision;

    // Explicit claim by owner places exact UUID back into owner's pockets!
    f2.moveActor("char-owner", 14.5, 4);
    unloadStationConveyorParcel(f2.ownerCtx(), {
      operationId: f2.nextOp("claim-u"),
      laneKey: unboundKey,
      expectedRevision: revAtExit,
    });
    expect(ownStationConveyorParcels(f2.ownerCtx())).toHaveLength(0);
    expect(f2.db.inventoryItem.id.find("item-personal-1")).toEqual(
      expect.objectContaining({
        id: "item-personal-1",
        containerId: pocketsId,
        characterId: "char-owner",
      }),
    );
  });

  it("integrates cleanly with ship-wipe (wipes lanes, preserves receipts)", () => {
    expect(WIPED_SHIP_TABLES).toContain("stationConveyorLane");
    expect(WIPED_SHIP_TABLES).not.toContain("stationConveyorReceipt");

    const f = makeFixture({ withGeometry: false });
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install-wipe"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-wipe",
      freightBays: 4,
      speedMps: 1.2,
      maxQueue: 8,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    expect([...f.db.stationConveyorLane.iter()]).toHaveLength(1);
    expect([...f.db.stationConveyorReceipt.iter()]).toHaveLength(1);

    const operatorCtx = {
      db: f.db,
      sender: Identity.fromString(SHIP_OPERATOR),
      timestamp: { microsSinceUnixEpoch: NOW_MICROS + 1000n },
    } as any;

    wipePlayerShips(operatorCtx, {
      operationId: "wipe-conveyor-247",
      dryRun: false,
      expectedShips: 2,
      expectedInstances: 1,
      expectedCharacters: 2,
    });

    expect([...f.db.stationConveyorLane.iter()]).toHaveLength(0);
    // Receipts are durable ledgers and remain intact across wipes
    expect([...f.db.stationConveyorReceipt.iter()]).toHaveLength(1);
    // Archived before-image exists for stationConveyorLane
    expect(
      [...f.db.shipWipeArchive.iter()].some(
        (row: Row) => row.tableName === "stationConveyorLane",
      ),
    ).toBe(true);
  });

  it("serializes canonical ConveyorLaneState without mutating @sidereal/sim invariants", () => {
    const f = makeFixture({ withGeometry: false });
    const laneKey = stationConveyorLaneKey(f.instanceId, f.deckId, "lane-json");
    installStationConveyorLane(f.ownerCtx(), {
      operationId: f.nextOp("install"),
      instanceId: f.instanceId,
      deckId: f.deckId,
      laneId: "lane-json",
      freightBays: 6,
      speedMps: 1.5,
      maxQueue: 12,
      autoUnload: true,
      accessX: 3,
      accessY: 4,
      accessZ: 0.1875,
    });
    const row = f.db.stationConveyorLane.id.find(laneKey);
    const parsed = JSON.parse(row.stateJson) as ConveyorLaneState;
    expect(parsed.freightBays).toBe(6);
    expect(parsed.segmentCount).toBe(5);
    expect(parsed.lengthM).toBe(20);
    expect(parsed.segmentStatuses).toEqual([
      "idle",
      "idle",
      "idle",
      "idle",
      "idle",
    ]);
  });
});
