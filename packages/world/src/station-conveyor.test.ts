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
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { clearConstructionCollisionCache } from "./construction-doors";
import { WIPED_SHIP_TABLES, wipePlayerShips } from "./ship-wipe";
import { SHIP_OPERATOR } from "./ship-operator";
import {
  enqueueStationConveyorParcel,
  installStationConveyorLane,
  ownStationConveyorLanes,
  ownStationConveyorParcels,
  removeStationConveyorParcel,
  setStationConveyorControl,
  stationConveyorLaneKey,
  stepStationConveyorTick,
  unloadStationConveyorParcel,
} from "./station-conveyor";

type Row = Record<string, any>;

const PRIMARY: Record<string, string> = {
  gameShipAccess: "shipId",
  shipWorldMotion: "shipId",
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
  inventoryItemMembership: "itemId",
  inventoryItemPin: "itemId",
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
  by_instance_deck: ["instanceId", "deckId"],
  shipId: "shipId",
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
  mode?: "game-owned" | "owner-review";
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
  } else {
    db.constructionGrant.insert({
      id: "grant-owner-spawn",
      principal: ownerId,
      workspaceId,
      capability: "instance.spawn",
      revoked: false,
      expiresMicros: FUTURE_MICROS,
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

  return {
    db,
    instanceId,
    deckId,
    ctxFor,
    ownerCtx: () => ctxFor(OWNER_HEX),
    crewCtx: () => ctxFor(CREW_HEX),
    strangerCtx: () => ctxFor(STRANGER_HEX),
    nextOp,
    moveActor,
    boardCrewPassenger,
    advanceTime: (deltaMicros: bigint) => {
      now += deltaMicros;
    },
  };
}

describe("station-conveyor server authority (#247)", () => {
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

  it("runs full lifecycle: enqueue, duplicate/queue-full rejection, bounded ticks with 0.5 m gaps, autoUnload, manual unload, and remove", () => {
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

    // Enqueue 2 parcels (fills maxQueue = 2)
    enqueueStationConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      parcelId: "p-1",
      definitionId: "crate-alloy",
      expectedRevision: 1n,
    });
    // Duplicate parcel ID rejected
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("dup"),
        laneKey,
        parcelId: "p-1",
        definitionId: "crate-alloy",
        expectedRevision: 2n,
      }),
    ).toThrow(/already queued/i);

    enqueueStationConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      parcelId: "p-2",
      definitionId: "crate-med",
      expectedRevision: 2n,
    });
    // Queue full rejected
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("full"),
        laneKey,
        parcelId: "p-3",
        definitionId: "crate-food",
        expectedRevision: 3n,
      }),
    ).toThrow(/full/i);

    // Check parcels view shows both queued in FIFO order
    const queuedView = ownStationConveyorParcels(f.ownerCtx());
    expect(queuedView).toEqual([
      expect.objectContaining({
        id: `${laneKey}:p-1`,
        parcelId: "p-1",
        definitionId: "crate-alloy",
        queued: true,
        queueIndex: 0,
        centerM: -1,
      }),
      expect.objectContaining({
        id: `${laneKey}:p-2`,
        parcelId: "p-2",
        definitionId: "crate-med",
        queued: true,
        queueIndex: 1,
        centerM: -1,
      }),
    ]);

    // dtS bounds strictly (0, 1.0] -> rejects 0, -0.5, 1.5, NaN
    for (const badDt of [0, -0.25, 1.01, 5.0, Number.NaN]) {
      expect(() =>
        stepStationConveyorTick(f.ownerCtx(), {
          operationId: f.nextOp("baddt"),
          laneKey,
          dtS: badDt,
          expectedRevision: 3n,
        }),
      ).toThrow(/dtS/i);
    }

    // Tick 0.5 s: p-1 enters at 0.5 m; duplicate p-1 on belt still rejected!
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("tick"),
      laneKey,
      dtS: 0.5,
      expectedRevision: 3n,
    });
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("dup-belt"),
        laneKey,
        parcelId: "p-1",
        definitionId: "crate-alloy",
        expectedRevision: 4n,
      }),
    ).toThrow(/already queued or on lane/i);

    // Step in 0.5 s increments until both auto-unload, verifying 1.5 m min spacing & no teleporting
    let rev = 4n;
    let sawBothOnBelt = false;
    for (let step = 0; step < 40; step++) {
      const before = ownStationConveyorParcels(f.ownerCtx()).filter(
        (p) => !p.queued,
      );
      const prevMap = new Map(before.map((p) => [p.parcelId, p.centerM]));
      f.advanceTime(500_000n);
      stepStationConveyorTick(f.ownerCtx(), {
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
    // Move within 2.5 m of lane-manual access point (3, 6)
    f.moveActor("char-owner", 3, 5.5);
    enqueueStationConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq-m1"),
      laneKey: manualKey,
      parcelId: "m-1",
      definitionId: "crate-1",
      expectedRevision: 1n,
    });
    enqueueStationConveyorParcel(f.ownerCtx(), {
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

    // Tick enough so m-1 reaches exit (11.5 m) and m-2 is behind it on the belt
    let mRev = 3n;
    for (let i = 0; i < 8; i++) {
      stepStationConveyorTick(f.ownerCtx(), {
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

  it("handles power loss, segment outage & damage, obstruction, and downstreamFull halt & resume", () => {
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

    enqueueStationConveyorParcel(f.ownerCtx(), {
      operationId: f.nextOp("enq"),
      laneKey,
      parcelId: "c-1",
      definitionId: "crate",
      expectedRevision: 1n,
    });
    // Enter belt at 0.5 m
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("tick"),
      laneKey,
      dtS: 0.5,
      expectedRevision: 2n,
    });

    // 1. Power loss -> immediate status/indicator update via step(..., 0)
    setStationConveyorControl(f.ownerCtx(), {
      operationId: f.nextOp("power-off"),
      laneKey,
      enabled: true,
      powered: false,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: 3n,
    });
    let view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("unpowered");
    expect(view.indicator).toBe("off");
    const phaseBeforePowerOffTick = view.beltPhaseM;
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("tick-off"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 4n,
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
        setStationConveyorControl(f.ownerCtx(), {
          operationId: f.nextOp("bad-segs"),
          laneKey,
          enabled: true,
          powered: true,
          obstructed: false,
          hasObstruction: false,
          obstructionM: -1,
          downstreamFull: false,
          segmentsJson: badSegs,
          expectedRevision: 5n,
        }),
      ).toThrow();
    }

    // 3. Segment 1 unpowered -> amber partial outage, parcel stops at boundary 3.5 m
    setStationConveyorControl(f.ownerCtx(), {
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
      expectedRevision: 5n,
    });
    view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("unpowered");
    expect(view.indicator).toBe("amber");
    expect(JSON.parse(view.segmentStatusesJson)).toEqual([
      "running",
      "unpowered",
      "running",
    ]);

    // Tick 2.0 s across two 1.0 s ticks: parcel advances from 0.5 to boundary 3.5 m and stops
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("t1"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 6n,
    });
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("t2"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 7n,
    });
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      3.5,
      6,
    );

    // 4. Segment 1 damaged -> status "damaged", indicator "red"
    setStationConveyorControl(f.ownerCtx(), {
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
      expectedRevision: 8n,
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
    setStationConveyorControl(f.ownerCtx(), {
      operationId: f.nextOp("obs"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: true,
      obstructionM: 6.0,
      downstreamFull: false,
      segmentsJson: "",
      expectedRevision: 9n,
    });
    view = ownStationConveyorLanes(f.ownerCtx())[0]!;
    expect(view.status).toBe("obstructed");
    expect(view.indicator).toBe("red");
    expect(view.hasObstruction).toBe(true);
    expect(view.obstructionM).toBe(6.0);
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("t-obs-1"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 10n,
    });
    stepStationConveyorTick(f.ownerCtx(), {
      operationId: f.nextOp("t-obs-2"),
      laneKey,
      dtS: 1.0,
      expectedRevision: 11n,
    });
    expect(ownStationConveyorParcels(f.ownerCtx())[0]!.centerM).toBeCloseTo(
      5.5,
      6,
    );

    // 6. Clear obstruction and set downstreamFull = true -> advances to 11.5 m and halts
    setStationConveyorControl(f.ownerCtx(), {
      operationId: f.nextOp("ds-full"),
      laneKey,
      enabled: true,
      powered: true,
      obstructed: false,
      hasObstruction: false,
      obstructionM: -1,
      downstreamFull: true,
      segmentsJson: "",
      expectedRevision: 12n,
    });
    let rev = 13n;
    for (let i = 0; i < 4; i++) {
      stepStationConveyorTick(f.ownerCtx(), {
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

    // 7. Clear downstreamFull -> resumes immediately and auto-unloads on next tick
    setStationConveyorControl(f.ownerCtx(), {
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
    stepStationConveyorTick(f.ownerCtx(), {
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

    // Foreign principal sees empty views and is denied on all reducers
    expect(ownStationConveyorLanes(f.strangerCtx())).toEqual([]);
    expect(ownStationConveyorParcels(f.strangerCtx())).toEqual([]);
    expect(() =>
      enqueueStationConveyorParcel(f.strangerCtx(), {
        operationId: f.nextOp("s-enq"),
        laneKey,
        parcelId: "p-hack",
        definitionId: "crate",
        expectedRevision: 1n,
      }),
    ).toThrow();
    expect(() =>
      stepStationConveyorTick(f.strangerCtx(), {
        operationId: f.nextOp("s-tick"),
        laneKey,
        dtS: 0.5,
        expectedRevision: 1n,
      }),
    ).toThrow();

    // Out of reach (> 2.5 m away in main hall) denied
    f.moveActor("char-owner", 3, 5);
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("too-far"),
        laneKey,
        parcelId: "p-far",
        definitionId: "crate",
        expectedRevision: 1n,
      }),
    ).toThrow(/2\.5 m/i);

    // Within 2.5 m distance BUT across closed door/wall (y = 12.8 vs accessY = 11.2 -> 1.6 m dist) -> LOS denied!
    f.moveActor("char-owner", 3, 12.8);
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("blocked-los"),
        laneKey,
        parcelId: "p-los",
        definitionId: "crate",
        expectedRevision: 1n,
      }),
    ).toThrow(/line of sight/i);

    // Open the door (fraction = 1) -> LOS through doorway now succeeds!
    const door = f.db.constructionDoor.id.find("door-hall-control");
    f.db.constructionDoor.id.update({ ...door, fraction: 1, targetOpen: true });

    // Stale CAS expectedRevision rejected
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("stale-cas"),
        laneKey,
        parcelId: "p-ok",
        definitionId: "crate",
        expectedRevision: 99n,
      }),
    ).toThrow(/Stale conveyor lane revision/i);

    // Valid enqueue with clear LOS through open door succeeds
    const enqOp = "enq-idempotent-1";
    enqueueStationConveyorParcel(f.ownerCtx(), {
      operationId: enqOp,
      laneKey,
      parcelId: "p-ok",
      definitionId: "crate",
      expectedRevision: 1n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.revision).toBe(2n);

    // Replay enqueue is idempotent even though revision is now 2n
    enqueueStationConveyorParcel(f.ownerCtx(), {
      operationId: enqOp,
      laneKey,
      parcelId: "p-ok",
      definitionId: "crate",
      expectedRevision: 1n,
    });
    expect(ownStationConveyorLanes(f.ownerCtx())[0]!.revision).toBe(2n);
    expect(ownStationConveyorParcels(f.ownerCtx())).toHaveLength(1);

    // Seated character denied on physical enqueue
    f.db.couchSeat.insert({ characterId: "char-owner", objectId: "seat-1" });
    expect(() =>
      enqueueStationConveyorParcel(f.ownerCtx(), {
        operationId: f.nextOp("seated"),
        laneKey,
        parcelId: "p-seated",
        definitionId: "crate",
        expectedRevision: 2n,
      }),
    ).toThrow(/Admitted standing access/i);
    f.db.couchSeat.characterId.delete("char-owner");

    // Accepted passenger WITHOUT inventory.transfer grant is denied
    f.boardCrewPassenger(false);
    f.moveActor("char-crew", 3, 10.5);
    expect(ownStationConveyorLanes(f.crewCtx())).toEqual([]);
    expect(() =>
      enqueueStationConveyorParcel(f.crewCtx(), {
        operationId: f.nextOp("crew-nogrant"),
        laneKey,
        parcelId: "p-crew",
        definitionId: "crate",
        expectedRevision: 2n,
      }),
    ).toThrow();

    // Grant inventory.transfer -> accepted passenger can read views & operate belt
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
    enqueueStationConveyorParcel(f.crewCtx(), {
      operationId: f.nextOp("crew-ok"),
      laneKey,
      parcelId: "p-crew",
      definitionId: "crate-crew",
      expectedRevision: 2n,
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
