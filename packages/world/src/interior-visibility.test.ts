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
  canConsume: (ctx: { live?: boolean }) => ctx.live !== false,
}));
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  LAYOUT_COMPILER,
  LAYOUT_SCHEMA,
  SHAPE_REVISION,
  type LayoutDocument,
} from "@sidereal/content/ship-layout";
import {
  PREFAB_DECK_ID,
  prefabConstructionDocument,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { bindConstructionLayout } from "@sidereal/sim/construction-layout";
import { writeGroundPlacement } from "@sidereal/sim/ground-placement";
import { GAME_OWNED_TEMPLATE_NAMESPACE } from "./game-ship-access-authority";
import { noteShipParts } from "./ship-parts-kept";
import {
  clearInteriorVisibilityCache,
  ownInteriorVisibility,
} from "./interior-visibility";
import {
  currentInteriorCrew,
  visibleInteriorBodies,
} from "./construction-passenger-views";
import { visibleCrewPresentation } from "./crew-presentation";
import { syncSight } from "./character-sight";
import { ownInstances } from "./construction-instances";
import { ownInteriorRooms } from "./visitor-ship";
import { ownShipPowerDevices } from "./ship-power";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { visibleCombatActions } from "./combat-told";
import { visibleGroundItemsView } from "./inventory-operations";
import { ownItemDefinitionPins } from "./item-definition-views";
import { visibleTractorBeamLinks } from "./tractor-beam";
import { visibleSalvageContainers, visibleSalvageItems } from "./salvage";
import {
  clearConstructionCollisionCache,
  ownDoors,
} from "./construction-doors";
import { visibleShipLogic } from "./ship-logic";
import {
  compartmentAtmosphereId,
  ownShipAtmosphere,
} from "./compartment-pressure";
import { ownShipCargoContainers } from "./cargo-containers";

type Row = Record<string, any>;

const OWNER = "1".repeat(64);
const PASSENGER = "2".repeat(64);
const CREW_ENGINE = "3".repeat(64);
const CREW_HALL = "4".repeat(64);
const CREW_HOLD = "5".repeat(64);
const CREW_BRIDGE = "6".repeat(64);
const STAFF = "7".repeat(64);

const U = 32;

const TABLE_PK: Record<string, string> = {
  character: "id",
  ship: "id",
  authSession: "connectionId",
  retiredIdentity: "source",
  worldAdmission: "characterId",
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
  constructionInstance: "id",
  constructionDeck: "id",
  constructionLocation: "characterId",
  constructionDoor: "id",
  constructionAirlock: "id",
  constructionNativePressure: "id",
  constructionPilotSeat: "characterId",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  constructionFlightDirty: "shipId",
  gameShipAccess: "shipId",
  constructionPassengerGrant: "id",
  constructionPassengerVisit: "characterId",
  constructionGrant: "id",
  shipInventoryGrant: "id",
  shipCargoContainer: "id",
  shipFurnishing: "id",
  shipFurnishingState: "shipId",
  shipLogicState: "key",
  prefabCompartmentAtmosphere: "id",
  station: "shipId",
  couchSeat: "characterId",
  evaBody: "characterId",
  characterVitals: "characterId",
  characterAppearance: "characterId",
  combatAction: "characterId",
  inventoryContainer: "id",
  inventoryContainerScope: "containerId",
  inventoryContainerSlotPolicy: "containerId",
  inventoryItem: "id",
  inventoryItemPin: "itemId",
  storageBinding: "containerId",
  contentDefinition: "id",
  tractorBeamLink: "characterId",
  salvageContainer: "id",
  stationInstance: "stationId",
  stationVisitorAdmission: "characterId",
  stationRoomPolicy: "id",
  stationContainerPolicy: "containerId",
  shipPower: "shipId",
  shipPowerDevice: "id",
  systemBody: "id",
  bodyWorldMotion: "bodyId",
  shipCargoCarrier: "id",
  cargoCarrier: "id",
  constructionCargoCarrier: "id",
};

const INDEX_COL: Record<string, string | readonly string[]> = {
  by_owner: "owner",
  by_instance: "instanceId",
  by_deck: "deckId",
  by_ship: "shipId",
  by_character: "characterId",
  by_container: "containerId",
  by_grantee: "granteeOwner",
  by_principal: "principal",
  by_system: "systemId",
  by_lane: "laneKey",
  by_instance_deck: ["instanceId", "deckId"],
  by_cell: ["systemId", "cellX", "cellY"],
  constructionInstanceId: "constructionInstanceId",
};

function keyOf(v: unknown): string {
  if (v && typeof v === "object" && "toHexString" in v) {
    return (v as { toHexString(): string }).toHexString();
  }
  if (Array.isArray(v)) return JSON.stringify(v.map(keyOf));
  return String(v);
}

function makeMockDb() {
  const store: Record<string, Row[]> = {};
  const proxy = new Proxy(
    {},
    {
      get(target: Record<string, any>, name: string) {
        if (name in target) return target[name];
        const pk = TABLE_PK[name] ?? "id";
        const rows: Row[] = [];
        store[name] = rows;
        const tbl = new Proxy(
          {
            rows,
            iter: () => rows[Symbol.iterator](),
            insert: (row: Row) => {
              if (rows.some((r) => keyOf(r[pk]) === keyOf(row[pk]))) {
                throw new Error(`Duplicate ${name} row: ${keyOf(row[pk])}`);
              }
              rows.push({ ...row });
              return row;
            },
          },
          {
            get(t, prop: string) {
              if (prop in t) return (t as any)[prop];
              const col = INDEX_COL[prop] ?? prop;
              const match = (row: Row, val: unknown) => {
                if (Array.isArray(col)) {
                  const vals = val as unknown[];
                  return col.every((c, i) => keyOf(row[c]) === keyOf(vals[i]));
                }
                return keyOf(row[col as string]) === keyOf(val);
              };
              return {
                find: (val: unknown) => rows.find((r) => match(r, val)),
                filter: (val: unknown) => rows.filter((r) => match(r, val)),
                update: (row: Row) => {
                  const idx = rows.findIndex(
                    (r) => keyOf(r[pk]) === keyOf(row[pk]),
                  );
                  if (idx < 0) throw new Error(`Missing ${name} row`);
                  rows[idx] = { ...row };
                },
                delete: (val: unknown) => {
                  const idx = rows.findIndex((r) => match(r, val));
                  if (idx >= 0) rows.splice(idx, 1);
                },
              };
            },
          },
        );
        target[name] = tbl;
        return tbl;
      },
    },
  );
  return { db: proxy as any, store };
}

function ctxFor(db: any, hex: string) {
  return {
    db,
    sender: Identity.fromString(hex),
    timestamp: { microsSinceUnixEpoch: 1_000_000n },
  } as any;
}

function seedWrenFixture() {
  const { db } = makeMockDb();
  const wren = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog();
  const doc = prefabConstructionDocument(wren, catalog);
  const toShip = prefabToShipMetres(wren);
  const roomPos = (roomId: string): [number, number] => {
    const r = wren.rooms.find((room) => room.id === roomId)!;
    // Choose a clean walkable point inside each room clear of obstacles
    const px = (r.rect[0] + r.rect[2]) / 2;
    const py = (r.rect[1] + r.rect[3]) / 2;
    return toShip([px, py]);
  };

  const shipId = "wren-1";
  const deckId = PREFAB_DECK_ID;
  const ownerId = Identity.fromString(OWNER);
  const passengerId = Identity.fromString(PASSENGER);

  db.ship.insert({
    id: shipId,
    owner: ownerId,
    name: "USS Wren",
    revision: 1n,
  });
  db.constructionInstance.insert({
    id: shipId,
    owner: ownerId,
    workspaceId: GAME_OWNED_TEMPLATE_NAMESPACE,
    blueprintId: "trusted-prefab:fed.s.wren@10",
    blueprintSha256: "sha-wren",
    name: "USS Wren",
    revision: 1n,
    documentJson: JSON.stringify(doc),
    idMapJson: "{}",
    spawnDeckId: deckId,
    spawnX: 0,
    spawnY: 0,
    createdMicros: 1n,
  });
  db.constructionDeck.insert({
    id: deckId,
    instanceId: shipId,
    sourceDeckId: deckId,
    name: "Main deck",
    elevation: 0,
  });
  db.shipWorldMotion.insert({
    shipId,
    systemId: "sol",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
  });
  db.constructionFlightCompiled.insert({
    shipId,
    status: "qualified",
    reason: "",
    instanceRevision: 1n,
  });
  db.gameShipAccess.insert({
    shipId,
    owner: ownerId,
    characterId: "char-owner",
    instanceId: shipId,
    deckId,
    instanceRevision: 1n,
    templateSha256: "sha-wren",
    lifecycle: "active",
    revision: 1n,
  });
  db.constructionFlightBinding.insert({
    shipId,
    owner: ownerId,
    instanceId: shipId,
    deckId,
    instanceRevision: 1n,
    blueprintSha256: "sha-wren",
    lifecycle: "active",
    revision: 1n,
  });

  // Insert all 4 interior Wren doors closed (fraction: 0)
  for (const edge of wren.edges) {
    if (!edge.type.startsWith("door.")) continue;
    const a = toShip(edge.a);
    const b = toShip(edge.b);
    db.constructionDoor.insert({
      id: `opening-${edge.id}`,
      instanceId: shipId,
      deckId,
      x: (a[0] + b[0]) / 2,
      y: (a[1] + b[1]) / 2,
      quarterTurns: 0,
      fraction: 0,
      targetOpen: false,
      blocked: false,
      moving: false,
      revision: 1n,
    });
  }

  const seedPerson = (
    charId: string,
    hex: string,
    name: string,
    room: string,
    dx = 0,
    dy = 0,
  ) => {
    const [rx, ry] = roomPos(room);
    const id = Identity.fromString(hex);
    db.authSession.insert({
      connectionId: `conn-${charId}`,
      owner: id,
      game: true,
      expiresMicros: 10_000_000_000n,
    });
    db.character.insert({
      id: charId,
      owner: id,
      name,
      shipId,
      localX: rx + dx,
      localY: ry + dy,
      connected: true,
      sprinting: false,
    });
    db.worldAdmission.insert({
      characterId: charId,
      owner: id,
      systemId: "sol",
      shipId,
      revision: 1n,
    });
    db.constructionLocation.insert({
      characterId: charId,
      instanceId: shipId,
      deckId,
      visitId: `visit-${charId}`,
      revision: 1n,
    });
    db.characterVitals.insert({
      characterId: charId,
      state: "active",
    });
    db.characterAppearance.insert({
      characterId: charId,
      archetype: "human",
      skinTone: "warm",
      hairStyle: "short",
      hairColor: "black",
      suitColor: "navy",
      accentColor: "gold",
      revision: 1n,
    });
    db.combatAction.insert({
      characterId: charId,
      shipId,
      weaponId: "compact-pistol",
      shotSequence: 1n,
      pointsJson: "[]",
      detonateMicros: 0n,
      reloadItemId: "",
      reloadEndsMicros: 0n,
      stunEndsMicros: 0n,
    });
  };

  // Place owner in bunks, passenger in engine initially, plus crew in hall, hold, bridge, engine
  seedPerson("char-owner", OWNER, "Captain", "bunks", 0, 0);
  seedPerson("char-pass", PASSENGER, "Visitor", "engine", -0.3, 0);
  seedPerson("char-eng", CREW_ENGINE, "Engineer", "engine", 0.3, 0);
  seedPerson("char-hall", CREW_HALL, "Steward", "hall", 0, 0);
  seedPerson("char-hold", CREW_HOLD, "Loader", "hold", 0, 0);
  seedPerson("char-bridge", CREW_BRIDGE, "Helmsman", "bridge", 0, 0);

  // Admitted passenger grant + visit + cargo inventory grant for char-pass
  db.constructionPassengerGrant.insert({
    id: "grant-pass",
    owner: ownerId,
    granteeOwner: passengerId,
    granteeId: "char-pass",
    shipId,
    deckId,
    instanceRevision: 1n,
    revision: 1n,
    expiresMicros: 10_000_000_000n,
  });
  db.constructionPassengerVisit.insert({
    characterId: "char-pass",
    owner: passengerId,
    shipId,
    deckId,
    grantId: "grant-pass",
    grantRevision: 1n,
    visitId: "visit-char-pass",
    admissionRevision: 1n,
    recoveryReason: "",
  });
  db.shipInventoryGrant.insert({
    id: `${shipId}:char-pass:inventory.transfer`,
    shipId,
    owner: ownerId,
    granteeId: "char-pass",
    granteeOwner: passengerId,
    capability: "inventory.transfer",
    expiresMicros: 10_000_000_000n,
    revoked: false,
    revision: 1n,
  });

  // Seed ground item + definition pin, salvage + salvage item, tractor link, cargo crate, atmosphere in EVERY room
  const rooms = ["engine", "hall", "bunks", "hold", "bridge"] as const;
  const crewByRoom: Record<string, string> = {
    engine: "char-eng",
    hall: "char-hall",
    bunks: "char-owner",
    hold: "char-hold",
    bridge: "char-bridge",
  };
  const ownerHexByRoom: Record<string, string> = {
    engine: CREW_ENGINE,
    hall: CREW_HALL,
    bunks: OWNER,
    hold: CREW_HOLD,
    bridge: CREW_BRIDGE,
  };

  for (const room of rooms) {
    const [rx, ry] = roomPos(room);

    // 1. Ground item + definition pin
    const gContId = `ground-cont-${room}`;
    const gItemId = `ground-item-${room}`;
    db.inventoryContainer.insert({
      id: gContId,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: `Ground ${room}`,
      width: 2,
      height: 2,
      maxMassKg: 10,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId,
      localX: rx,
      localY: ry,
      carried: false,
    });
    db.inventoryContainerScope.insert({
      containerId: gContId,
      revision: 1n,
    });
    db.storageBinding.insert({
      containerId: gContId,
      placementId: writeGroundPlacement({
        version: 2,
        instanceId: shipId,
        deckId,
        elevationM: 6 / 32,
        itemId: gItemId,
      }),
    });
    db.inventoryItem.insert({
      id: gItemId,
      characterId: "char-owner",
      containerId: gContId,
      definitionId: "ration-pack",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
      equipmentSlot: "",
    });
    db.inventoryItemPin.insert({
      itemId: gItemId,
      definitionId: "ration-pack",
      definitionRevision: 1n,
      contentHash: "hash-ration",
    });

    // 2. Salvage container + salvage item
    const sId = `salvage-${room}`;
    const sContId = `salvage-cont-${room}`;
    db.salvageContainer.insert({
      id: sId,
      kind: "corpse",
      sourceId: crewByRoom[room],
      sourceName: `Salvage ${room}`,
      systemId: "sol",
      shipId,
      deckId,
      x: rx,
      y: ry,
      cellX: 0n,
      cellY: 0n,
      containerId: sContId,
      expiresMicros: 10_000_000_000n,
      revision: 1n,
    });
    db.inventoryItem.insert({
      id: `salvage-item-${room}`,
      characterId: "",
      containerId: sContId,
      definitionId: "medkit",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
      equipmentSlot: "",
    });

    // 3. Tractor beam link held by the room's crew member
    db.tractorBeamLink.insert({
      characterId: crewByRoom[room],
      owner: Identity.fromString(ownerHexByRoom[room]),
      active: true,
      targetKind: "ground_item",
      targetId: gItemId,
      systemId: "sol",
      shipId,
      deckId,
      holdX: rx,
      holdY: ry,
      holdZ: 0,
      holdDistanceM: 1,
      revision: 1n,
      updatedMicros: 1_000_000n,
    });

    // 4. Cargo container backed by ship-local inventoryContainer coordinates
    const crateId = `crate-${room}`;
    db.shipCargoContainer.insert({
      id: crateId,
      shipId,
      deckId,
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      baseZM: 0,
      quarterTurns: 0,
      label: `Crate ${room}`,
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
    db.inventoryContainer.insert({
      id: crateId,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: `Crate ${room}`,
      width: 4,
      height: 4,
      maxMassKg: 100,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId,
      localX: rx,
      localY: ry,
      carried: false,
    });

    // 5. Compartment atmosphere
    db.prefabCompartmentAtmosphere.insert({
      id: compartmentAtmosphereId(shipId, room),
      shipId,
      compartmentId: room,
      pressureKpa: 101.3,
      vented: false,
      powered: true,
      revision: 1n,
      updatedMicros: 1_000_000n,
    });
  }

  return { db, shipId, deckId, roomPos };
}

function makeStationDoc() {
  const deckId = "station-deck-0";
  const tile = (
    id: string,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ) => ({
    id,
    deckId,
    shape: "rectangle" as const,
    revision: SHAPE_REVISION,
    vertices: [
      [x0 * U, y0 * U],
      [x1 * U, y0 * U],
      [x1 * U, y1 * U],
      [x0 * U, y1 * U],
    ] as [number, number][],
    material: "deck.standard",
  });
  const layout: LayoutDocument = {
    schema: LAYOUT_SCHEMA,
    compiler: LAYOUT_COMPILER,
    id: "station.vis.test",
    name: "Orbital Hub",
    kind: "station-module",
    dependencies: [{ id: "floor-shapes", revision: SHAPE_REVISION }],
    source: null,
    playableDeckId: deckId,
    decks: [
      {
        id: deckId,
        name: "Concourse",
        order: 0,
        elevation: 0,
        ceiling: 96,
        roof: true,
        holes: [],
      },
    ],
    tiles: [
      tile("t-concourse", 0, 0, 8, 4),
      tile("t-backroom", 8, 0, 16, 4),
      tile("t-vault", 16, 0, 22, 4),
    ],
    partitions: [
      {
        id: "p-cb",
        deckId,
        a: [8 * U, 0],
        b: [8 * U, 4 * U],
        seal: "design-sealed",
      },
      {
        id: "p-bv",
        deckId,
        a: [16 * U, 0],
        b: [16 * U, 4 * U],
        seal: "design-sealed",
      },
    ],
    openings: [
      {
        id: "door-backroom",
        deckId,
        partitionId: "p-cb",
        a: [8 * U, 1 * U],
        b: [8 * U, 3 * U],
        kind: "door",
        clearance: 16,
        sill: 0,
      },
      {
        id: "door-vault",
        deckId,
        partitionId: "p-bv",
        a: [16 * U, 1 * U],
        b: [16 * U, 3 * U],
        kind: "door",
        clearance: 16,
        sill: 0,
      },
    ],
    rooms: [
      {
        id: "concourse",
        deckId,
        name: "Concourse",
        type: "corridor",
        seed: [4 * U, 2 * U],
        boundaryIds: [],
        tileIds: ["t-concourse"],
        access: "visitors",
        floorTheme: "corridor",
        wallTheme: "federation",
      },
      {
        id: "backroom",
        deckId,
        name: "Backroom",
        type: "cargo",
        seed: [12 * U, 2 * U],
        boundaryIds: [],
        tileIds: ["t-backroom"],
        access: "crew",
        floorTheme: "cargo",
        wallTheme: "federation",
      },
      {
        id: "vault",
        deckId,
        name: "Vault",
        type: "cargo",
        seed: [19 * U, 2 * U],
        boundaryIds: [],
        tileIds: ["t-vault"],
        access: "crew",
        floorTheme: "cargo",
        wallTheme: "federation",
      },
    ],
    fittings: [],
    routes: [],
    nodes: [],
    appearance: {
      primary: "#9e9c99",
      accent: "#6b0c12",
      kit: "ship-kit/federation",
    },
    legacy: null,
  };
  return { doc: bindConstructionLayout(layout).document, deckId };
}

beforeEach(() => {
  clearInteriorVisibilityCache();
  clearConstructionCollisionCache();
});

describe("server-authoritative interior visibility scoping (#291)", () => {
  it("preserves 100% whole-ship owner_full visibility across all direct views on Wren with all doors closed", () => {
    const { db } = seedWrenFixture();
    const ownerCtx = ctxFor(db, OWNER);

    const visRows = ownInteriorVisibility(ownerCtx);
    expect(visRows).toHaveLength(1);
    expect(visRows[0]!.mode).toBe("owner_full");
    expect(JSON.parse(visRows[0]!.visibleRoomIdsJson)).toEqual([
      "room-bridge",
      "room-bunks",
      "room-engine",
      "room-hall",
      "room-hold",
    ]);

    // Owner standing in bunks with all 4 doors closed STILL receives ALL 5 rooms' state
    expect(
      currentInteriorCrew(ownerCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual([
      "char-bridge",
      "char-eng",
      "char-hall",
      "char-hold",
      "char-owner",
      "char-pass",
    ]);
    expect(
      visibleCrewPresentation(ownerCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual([
      "char-bridge",
      "char-eng",
      "char-hall",
      "char-hold",
      "char-pass",
    ]);
    expect(
      visibleCombatActions(ownerCtx, visibleInteriorBodies(ownerCtx))
        .map((c) => c.characterId)
        .sort(),
    ).toEqual([
      "char-bridge",
      "char-eng",
      "char-hall",
      "char-hold",
      "char-owner",
      "char-pass",
    ]);
    expect(
      visibleGroundItemsView(ownerCtx)
        .map((g) => g.id)
        .sort(),
    ).toEqual([
      "ground-item-bridge",
      "ground-item-bunks",
      "ground-item-engine",
      "ground-item-hall",
      "ground-item-hold",
    ]);
    expect(
      ownItemDefinitionPins(ownerCtx)
        .map((p) => p.itemId)
        .sort(),
    ).toEqual([
      "ground-item-bridge",
      "ground-item-bunks",
      "ground-item-engine",
      "ground-item-hall",
      "ground-item-hold",
    ]);
    expect(
      ownDoors(ownerCtx)
        .map((d) => d.id)
        .sort(),
    ).toEqual([
      "opening-d-bridge",
      "opening-d-bunks",
      "opening-d-engine",
      "opening-d-hold",
    ]);
    expect(
      ownShipAtmosphere(ownerCtx)
        .map((a) => a.compartmentId)
        .sort(),
    ).toEqual(["bridge", "bunks", "engine", "hall", "hold"]);
    expect(
      ownShipCargoContainers(ownerCtx)
        .map((c) => c.id)
        .sort(),
    ).toEqual([
      "crate-bridge",
      "crate-bunks",
      "crate-engine",
      "crate-hall",
      "crate-hold",
    ]);
    expect(
      visibleSalvageContainers(ownerCtx)
        .map((s) => s.id)
        .sort(),
    ).toEqual([
      "salvage-bridge",
      "salvage-bunks",
      "salvage-engine",
      "salvage-hall",
      "salvage-hold",
    ]);
    // Owning the deck reveals every pile. Loot details require pickup reach.
    expect(
      visibleSalvageItems(ownerCtx)
        .map((s) => s.id)
        .sort(),
    ).toEqual(["salvage-item-bunks", "salvage-item-hall"]);
    expect(
      visibleTractorBeamLinks(ownerCtx)
        .map((l) => l.characterId)
        .sort(),
    ).toEqual([
      "char-bridge",
      "char-eng",
      "char-hall",
      "char-hold",
      "char-owner",
    ]);
    expect(visibleShipLogic(ownerCtx)).toHaveLength(6);
  });

  it("strictly withholds hidden rooms from an accepted Wren passenger across every direct view until doors open", () => {
    const { db, roomPos } = seedWrenFixture();
    const passCtx = ctxFor(db, PASSENGER);

    // 1. Passenger in engine with d-engine closed: ZERO leaks from hall, bunks, hold, bridge!
    const visEngine = ownInteriorVisibility(passCtx);
    expect(visEngine).toHaveLength(1);
    expect(visEngine[0]!.mode).toBe("visitor_scoped");
    expect(JSON.parse(visEngine[0]!.observerRoomIdsJson)).toEqual([
      "room-engine",
    ]);
    expect(JSON.parse(visEngine[0]!.visibleRoomIdsJson)).toEqual([
      "room-engine",
    ]);

    expect(
      currentInteriorCrew(passCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-eng", "char-pass"]);
    expect(
      visibleCrewPresentation(passCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-eng"]);
    expect(
      visibleCombatActions(passCtx, visibleInteriorBodies(passCtx))
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-eng", "char-pass"]);
    expect(visibleGroundItemsView(passCtx).map((g) => g.id)).toEqual([
      "ground-item-engine",
    ]);
    expect(ownItemDefinitionPins(passCtx).map((p) => p.itemId)).toEqual([
      "ground-item-engine",
    ]);
    expect(visibleTractorBeamLinks(passCtx).map((l) => l.characterId)).toEqual([
      "char-eng",
    ]);
    expect(visibleSalvageContainers(passCtx).map((s) => s.id)).toEqual([
      "salvage-engine",
    ]);
    expect(visibleSalvageItems(passCtx).map((s) => s.id)).toEqual([
      "salvage-item-engine",
    ]);
    // Only d-engine touches room-engine; d-bunks, d-hold, d-bridge NEVER leak!
    expect(ownDoors(passCtx).map((d) => d.id)).toEqual(["opening-d-engine"]);
    expect(ownShipAtmosphere(passCtx).map((a) => a.compartmentId)).toEqual([
      "engine",
    ]);
    expect(ownShipCargoContainers(passCtx).map((c) => c.id)).toEqual([
      "crate-engine",
    ]);
    // Only exterior hull logic devices are visible while locked inside engine
    expect(
      visibleShipLogic(passCtx)
        .map((d) => d.deviceId)
        .sort(),
    ).toEqual(["btn-lock-out", "door-outer"]);

    // 2. Move passenger into bunks with d-bunks closed: sees bunks + glazed bridge, ZERO from engine/hall/hold!
    const [bx, by] = roomPos("bunks");
    const passRow = db.character.id.find("char-pass");
    db.character.id.update({ ...passRow, localX: bx - 0.3, localY: by });

    const visBunks = ownInteriorVisibility(passCtx);
    expect(JSON.parse(visBunks[0]!.visibleRoomIdsJson)).toEqual([
      "room-bridge",
      "room-bunks",
    ]);
    expect(
      currentInteriorCrew(passCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-bridge", "char-owner", "char-pass"]);
    expect(
      visibleGroundItemsView(passCtx)
        .map((g) => g.id)
        .sort(),
    ).toEqual(["ground-item-bridge", "ground-item-bunks"]);
    expect(
      ownDoors(passCtx)
        .map((d) => d.id)
        .sort(),
    ).toEqual(["opening-d-bridge", "opening-d-bunks"]);
    expect(
      ownShipAtmosphere(passCtx)
        .map((a) => a.compartmentId)
        .sort(),
    ).toEqual(["bridge", "bunks"]);
    expect(
      ownShipCargoContainers(passCtx)
        .map((c) => c.id)
        .sort(),
    ).toEqual(["crate-bridge", "crate-bunks"]);
    expect(
      visibleSalvageContainers(passCtx)
        .map((s) => s.id)
        .sort(),
    ).toEqual(["salvage-bridge", "salvage-bunks"]);
    expect(
      visibleTractorBeamLinks(passCtx)
        .map((l) => l.characterId)
        .sort(),
    ).toEqual(["char-bridge", "char-owner"]);

    // 3. Open d-bunks (fraction = 1): immediately reveals hall while engine & hold stay strictly hidden!
    const dBunks = db.constructionDoor.id.find("opening-d-bunks");
    db.constructionDoor.id.update({
      ...dBunks,
      fraction: 1,
      targetOpen: true,
      revision: 2n,
    });

    expect(
      currentInteriorCrew(passCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["char-bridge", "char-hall", "char-owner", "char-pass"]);
    expect(
      visibleGroundItemsView(passCtx)
        .map((g) => g.id)
        .sort(),
    ).toEqual(["ground-item-bridge", "ground-item-bunks", "ground-item-hall"]);
    expect(
      ownShipAtmosphere(passCtx)
        .map((a) => a.compartmentId)
        .sort(),
    ).toEqual(["bridge", "bunks", "hall"]);
    expect(
      ownShipCargoContainers(passCtx)
        .map((c) => c.id)
        .sort(),
    ).toEqual(["crate-bridge", "crate-bunks", "crate-hall"]);
    expect(
      visibleSalvageContainers(passCtx)
        .map((s) => s.id)
        .sort(),
    ).toEqual(["salvage-bridge", "salvage-bunks", "salvage-hall"]);
    expect(
      visibleTractorBeamLinks(passCtx)
        .map((l) => l.characterId)
        .sort(),
    ).toEqual(["char-bridge", "char-hall", "char-owner"]);
    // Hall's airlock button + inner door perimeter become visible while hold's inner devices stay hidden!
    expect(
      visibleShipLogic(passCtx)
        .map((d) => d.deviceId)
        .sort(),
    ).toEqual(["btn-hall", "btn-lock-out", "door-inner", "door-outer"]);

    // 4. Leaving to EVA strips interior visibility & prevents cargo container leaks
    db.evaBody.insert({
      characterId: "char-pass",
      systemId: "sol",
      x: 10,
      y: 0,
    });
    expect(ownInteriorVisibility(passCtx)).toEqual([]);
    expect(ownShipCargoContainers(passCtx)).toEqual([]);
  });

  it("never substitutes an owner's one-piece document for a missing guest shell (#493)", () => {
    const { db, shipId } = seedWrenFixture();
    const ship = db.constructionInstance.id.find(shipId);
    const documentJson = JSON.stringify(
      prefabConstructionDocument(
        prefabById("fed.m.wayfarer")!,
        defaultPrefabComponentCatalog(),
      ),
    );
    db.constructionInstance.id.update({ ...ship, documentJson });
    expect(ownInstances(ctxFor(db, OWNER))[0]!.documentJson).toBe(documentJson);
    expect(ownInstances(ctxFor(db, PASSENGER))).toEqual([]);
  });

  it("keeps the owner's ship plan available in EVA for preparation, never a non-owner's (#3118)", () => {
    const { db, shipId } = seedWrenFixture();
    db.constructionLocation.characterId.delete("char-owner");
    db.constructionLocation.characterId.delete("char-pass");
    db.evaBody.insert({
      characterId: "char-owner",
      systemId: "sol",
      x: 10,
      y: 0,
      exitShipId: shipId,
    });
    db.evaBody.insert({
      characterId: "char-pass",
      systemId: "sol",
      x: 10,
      y: 0,
      exitShipId: shipId,
    });
    expect(ownInstances(ctxFor(db, OWNER)).map((r) => r.id)).toEqual([shipId]);
    expect(ownInstances(ctxFor(db, PASSENGER))).toEqual([]);
  });

  it("tells a passenger what stands in a changed ship room by room, and the owner everything (#493)", () => {
    const { db, shipId, roomPos } = seedWrenFixture(),
      passenger = ctxFor(db, PASSENGER),
      owner = ctxFor(db, OWNER);
    const go = (room: string) => {
      const [localX, localY] = roomPos(room);
      db.character.id.update({
        ...db.character.id.find("char-pass"),
        localX,
        localY,
      });
    };
    const told = () =>
      ownInteriorRooms(passenger)
        .map((row) => row.roomId)
        .sort();
    const stock = db.constructionInstance.id.find(shipId);
    // The guest gets the same shell before and after moving between rooms.
    const shell = ownInstances(passenger)[0]!.documentJson;
    expect(shell).not.toBe(stock.documentJson);
    expect(told()).toEqual(["room-engine"]);

    // Its owner moves a crate in the hold; the guest is in the engine room.
    const moved = {
        dx: 0.25,
        dy: 0,
        yaw: 0,
        snap: true,
        deleted: false,
      },
      crate = prefabShipObjects(
        prefabById("fed.s.wren")!,
        defaultPrefabComponentCatalog(),
      ).find((o) => o.designId === "cargo.standard.medium")!;
    db.shipFurnishingState.insert({
      shipId,
      revision: 4n,
      overridesJson: JSON.stringify({ [crate.sourceId]: moved }),
    });
    expect(ownInstances(owner)[0]).toMatchObject({
      furnishingRevision: 4n,
      documentJson: stock.documentJson,
    });
    expect(ownInstances(owner)[0]!.furnishingsJson).toContain(crate.sourceId);
    expect(ownInstances(passenger)[0]!.furnishingsJson).toBe("{}");
    expect(told()).toEqual(["room-engine"]);
    go("hold");
    expect(ownInstances(passenger)[0]!.documentJson).toBe(shell);
    expect(told()).toEqual(["room-bridge", "room-hold"]);
    expect(
      JSON.parse(
        ownInteriorRooms(passenger).find((row) => row.roomId === "room-hold")!
          .contentJson,
      ).furnishings,
    ).toEqual({ [crate.sourceId]: moved });

    // Now the plan itself is another: only the shell and the rooms in sight are told.
    const doc = JSON.parse(stock.documentJson);
    const secret = "SMUGGLER'S NOOK";
    doc.prefab.document.rooms.find((r: Row) => r.id === "bunks").label = secret;
    doc.layout.rooms.find((r: Row) => r.id === "room-bunks").name = secret;
    const changed = {
      ...stock,
      revision: 2n,
      documentJson: JSON.stringify(doc),
    };
    noteShipParts(db, shipId);
    db.constructionInstance.id.update(changed);
    for (const table of [db.constructionPassengerGrant, db.gameShipAccess])
      for (const row of [...table.iter()])
        table[table === db.gameShipAccess ? "shipId" : "id"].update({
          ...row,
          instanceRevision: 2n,
        });
    for (const table of [
      db.constructionFlightBinding,
      db.constructionFlightCompiled,
    ])
      for (const row of [...table.iter()])
        table.shipId.update({ ...row, instanceRevision: 2n });
    const all = () =>
      JSON.stringify(
        [ownInstances(passenger), ownInteriorRooms(passenger)],
        (_, v) => (typeof v === "bigint" ? String(v) : v),
      );
    go("engine");
    expect(ownInstances(passenger)).toHaveLength(1);
    expect(told()).toEqual(["room-engine"]);
    expect(all()).not.toContain(secret);
    go("bunks");
    expect(told()).toEqual(["room-bridge", "room-bunks"]);
    expect(all()).toContain(secret);
    expect(ownInstances(owner)[0]!.documentJson).toBe(changed.documentJson);
    expect(ownInteriorRooms(owner)).toEqual([]);

    // The power of a part says what is built in, so it follows the same rule.
    const parts = doc.prefab.document.mounts;
    for (const { id } of parts)
      db.shipPowerDevice.insert({
        ...{ id: `device-${id}`, shipId, mountId: `mount:${id}` },
        ...{ definition: `c/${id}@1`, energyJ: 0, running: true },
      });
    const read = (ctx: Row) =>
      ownShipPowerDevices(ctx as never).map((row) => row.mountId);
    expect(read(owner)).toHaveLength(parts.length);
    go("bunks");
    expect(read(passenger)).not.toContain("mount:reactor");
    for (const { id, attach } of parts)
      if (attach !== "interior")
        expect(read(passenger)).toContain(`mount:${id}`);
    go("engine");
    expect(read(passenger)).toContain("mount:reactor");
  });

  it.each([
    ["the exact positions", false],
    ["remembered rows", true],
  ])(
    "opens the view with a door that slides for anybody near, and with no other door, from %s",
    (_, remembered) => {
      const { db, roomPos } = seedWrenFixture();
      const passCtx = ctxFor(db, PASSENGER);
      const rooms = () =>
        JSON.parse(ownInteriorVisibility(passCtx)[0]!.visibleRoomIdsJson);
      const move = (id: string, x: number, y: number) => {
        const row = { ...db.character.id.find(id), localX: x, localY: y };
        db.character.id.update(row);
        if (remembered) syncSight(db, row);
      };
      // A live prefab ship has no door rows: its cabin leaves have no server state.
      const door = db.constructionDoor.id.find("opening-d-engine");
      for (const id of ["d-engine", "d-bunks", "d-hold", "d-bridge"])
        db.constructionDoor.id.delete(`opening-${id}`);
      const engine = roomPos("engine"),
        hall = roomPos("hall");
      const away = (from: [number, number], metres: number) => {
        const d = Math.hypot(from[0] - door.x, from[1] - door.y);
        return [
          door.x + ((from[0] - door.x) / d) * metres,
          door.y + ((from[1] - door.y) / d) * metres,
        ] as [number, number];
      };
      // Everybody else far from that door.
      for (const id of ["char-eng", "char-hall", "char-owner", "char-bridge"])
        move(id, ...roomPos("bridge"));
      move("char-hold", ...roomPos("bridge"));

      move("char-pass", ...away(engine, 1.75));
      expect(rooms()).toEqual(["room-engine"]);
      move("char-pass", ...away(engine, 1.6));
      expect(rooms()).toContain("room-hall");

      // Somebody else at the door opens it just as well, on this deck only.
      move("char-pass", ...away(engine, 1.75));
      move("char-hall", ...away(hall, 1));
      expect(rooms()).toContain("room-hall");
      if (remembered) {
        // Automatic door union is stored per deck; character_sight does not churn on near-door state.
        const deckId = db.constructionLocation.characterId.find("char-pass")
          .deckId as string;
        expect(
          JSON.parse(db.deckAutoDoors.id.find(deckId).openDoorsJson),
        ).toEqual(["opening-d-engine"]);
        expect(db.characterSight.id.find("char-pass").nearDoorsJson).toBe("");
        expect(db.characterSight.id.find("char-hall").nearDoorsJson).toBe("");
      }
      const at = db.constructionLocation.characterId.find("char-hall");
      db.constructionLocation.characterId.update({ ...at, deckId: "deck-2" });
      expect(rooms()).toEqual(["room-engine"]);

      // A door the server owns stays shut however near the observer stands.
      db.constructionDoor.insert(door);
      move("char-pass", ...away(engine, 0.6));
      expect(rooms()).toEqual(["room-engine"]);
    },
  );

  it("shows one room past a window or a shut force field, and nothing past the next door", () => {
    for (const [edge, type] of [
      ["d-engine", "door.forcefield"],
      ["window", "window"],
    ]) {
      const { db, roomPos } = seedWrenFixture();
      const ship = db.constructionInstance.id.find("wren-1"),
        doc = JSON.parse(ship.documentJson),
        edges = doc.prefab.document.edges;
      if (edge === "window") {
        // Glaze the whole wall line between the engine room and the hall, beside its door.
        const door = edges.find((e: any) => e.id === "d-engine");
        edges.push({ ...door, id: "window", type });
      } else edges.find((e: any) => e.id === edge).type = type;
      db.constructionInstance.id.update({
        ...ship,
        documentJson: JSON.stringify(doc),
      });
      // Every door stays shut: the fixture's doors are the server's own.
      for (const id of ["char-pass", "char-eng"])
        db.character.id.update({
          ...db.character.id.find(id),
          localX: roomPos("engine")[0],
          localY: roomPos("engine")[1],
        });
      const [row] = ownInteriorVisibility(ctxFor(db, PASSENGER));
      expect(JSON.parse(row!.visibleRoomIdsJson).sort()).toEqual([
        "room-engine",
        "room-hall",
      ]);
      clearInteriorVisibilityCache();
    }
  });

  it("scopes hosted station visitors across concourse/backroom crew, items, salvage, doors, and conveyors", () => {
    const { db } = makeMockDb();
    const { doc, deckId } = makeStationDoc();
    const stationInstanceId = "station-inst-1";
    const stationId = "station-hub-1";
    const ownerId = Identity.fromString(OWNER);
    const visitorId = Identity.fromString(PASSENGER);
    const staffId = Identity.fromString(STAFF);

    db.constructionInstance.insert({
      id: stationInstanceId,
      owner: ownerId,
      workspaceId: "stations",
      blueprintId: "bp-station",
      blueprintSha256: "sha-station",
      name: "Orbital Hub",
      revision: 1n,
      documentJson: JSON.stringify(doc),
      idMapJson: "{}",
      spawnDeckId: deckId,
      spawnX: 4,
      spawnY: 2,
      createdMicros: 1n,
    });
    db.constructionDeck.insert({
      id: deckId,
      instanceId: stationInstanceId,
      sourceDeckId: deckId,
      name: "Concourse",
      elevation: 0,
    });
    db.stationInstance.insert({
      stationId,
      constructionInstanceId: stationInstanceId,
      lifecycle: "active",
      systemId: "sol",
      x: 0,
      y: 0,
    });

    // Closed doors: door-backroom (x=8) and door-vault (x=16)
    db.constructionDoor.insert({
      id: "door-backroom",
      instanceId: stationInstanceId,
      deckId,
      x: 8,
      y: 2,
      quarterTurns: 0,
      fraction: 0,
      targetOpen: false,
      blocked: false,
      moving: false,
      revision: 1n,
    });
    db.constructionDoor.insert({
      id: "door-vault",
      instanceId: stationInstanceId,
      deckId,
      x: 16,
      y: 2,
      quarterTurns: 0,
      fraction: 0,
      targetOpen: false,
      blocked: false,
      moving: false,
      revision: 1n,
    });

    const addStationActor = (
      charId: string,
      hex: string,
      name: string,
      x: number,
      y: number,
      role?: "visitor" | "staff",
    ) => {
      const id = Identity.fromString(hex);
      db.authSession.insert({
        connectionId: `sconn-${charId}`,
        owner: id,
        game: true,
        expiresMicros: 10_000_000_000n,
      });
      db.character.insert({
        id: charId,
        owner: id,
        name,
        shipId: stationInstanceId,
        localX: x,
        localY: y,
        connected: true,
        sprinting: false,
      });
      db.constructionLocation.insert({
        characterId: charId,
        instanceId: stationInstanceId,
        deckId,
        visitId: `svisit-${charId}`,
        revision: 1n,
      });
      db.characterVitals.insert({ characterId: charId, state: "active" });
      if (role) {
        db.stationVisitorAdmission.insert({
          characterId: charId,
          owner: id,
          stationId,
          constructionInstanceId: stationInstanceId,
          visitId: `svisit-${charId}`,
          role,
          admittedVia: "dock",
        });
      }
    };

    // Visitor in concourse (4, 2); staff in concourse (3, 2); clerk in concourse (5, 2); worker in backroom (12, 2); guard in vault (19, 2)
    addStationActor("st-visitor", PASSENGER, "Guest", 4, 2, "visitor");
    addStationActor("st-staff", STAFF, "Supervisor", 3, 2, "staff");
    addStationActor("st-clerk", CREW_HALL, "Clerk", 5, 2, "visitor");
    addStationActor("st-worker", CREW_HOLD, "Worker", 12, 2, "visitor");
    addStationActor("st-guard", CREW_BRIDGE, "Guard", 19, 2, "visitor");

    // Ground items & salvage in concourse (5, 2) and backroom (12, 2)
    for (const [label, x, y] of [
      ["concourse", 5, 2],
      ["backroom", 12, 2],
    ] as const) {
      const gContId = `st-gcont-${label}`;
      const gItemId = `st-gitem-${label}`;
      db.inventoryContainer.insert({
        id: gContId,
        characterId: "",
        parentItemId: "",
        kind: "grid",
        name: label,
        width: 2,
        height: 2,
        maxMassKg: 10,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        shipId: stationInstanceId,
        localX: x,
        localY: y,
        carried: false,
      });
      db.inventoryContainerScope.insert({ containerId: gContId, revision: 1n });
      db.storageBinding.insert({
        containerId: gContId,
        placementId: writeGroundPlacement({
          version: 2,
          instanceId: stationInstanceId,
          deckId,
          elevationM: 6 / 32,
          itemId: gItemId,
        }),
      });
      db.inventoryItem.insert({
        id: gItemId,
        characterId: "st-clerk",
        containerId: gContId,
        definitionId: "ration-pack",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
        equipmentSlot: "",
      });
      // An empty container is not shown.
      db.inventoryItem.insert({
        id: `st-loot-${label}`,
        characterId: "",
        containerId: `st-scont-${label}`,
        definitionId: "ration-pack",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
        equipmentSlot: "",
      });
      db.salvageContainer.insert({
        id: `st-salvage-${label}`,
        kind: "corpse",
        sourceId: `src-${label}`,
        sourceName: `Salvage ${label}`,
        systemId: "sol",
        shipId: stationInstanceId,
        deckId,
        x,
        y,
        cellX: 0n,
        cellY: 0n,
        containerId: `st-scont-${label}`,
        expiresMicros: 10_000_000_000n,
        revision: 1n,
      });
    }

    const visitorCtx = ctxFor(db, PASSENGER);
    const staffCtx = ctxFor(db, STAFF);

    // Closed door-backroom: visitor sees ONLY concourse (and door-backroom), ZERO backroom/vault leaks!
    const visClosed = ownInteriorVisibility(visitorCtx);
    expect(visClosed).toHaveLength(1);
    expect(visClosed[0]!.mode).toBe("visitor_scoped");
    expect(JSON.parse(visClosed[0]!.visibleRoomIdsJson)).toEqual(["concourse"]);

    expect(
      currentInteriorCrew(visitorCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["st-clerk", "st-staff", "st-visitor"]);
    expect(visibleGroundItemsView(visitorCtx).map((g) => g.id)).toEqual([
      "st-gitem-concourse",
    ]);
    expect(visibleSalvageContainers(visitorCtx).map((s) => s.id)).toEqual([
      "st-salvage-concourse",
    ]);
    expect(ownDoors(visitorCtx).map((d) => d.id)).toEqual(["door-backroom"]);

    // Open door-backroom -> visitor immediately sees backroom crew/items/salvage/door-vault,
    // while vault remains strictly hidden!
    const dBack = db.constructionDoor.id.find("door-backroom");
    db.constructionDoor.id.update({
      ...dBack,
      fraction: 1,
      targetOpen: true,
      revision: 2n,
    });

    expect(
      currentInteriorCrew(visitorCtx)
        .map((c) => c.characterId)
        .sort(),
    ).toEqual(["st-clerk", "st-staff", "st-visitor", "st-worker"]);
    expect(
      visibleGroundItemsView(visitorCtx)
        .map((g) => g.id)
        .sort(),
    ).toEqual(["st-gitem-backroom", "st-gitem-concourse"]);
    expect(
      visibleSalvageContainers(visitorCtx)
        .map((s) => s.id)
        .sort(),
    ).toEqual(["st-salvage-backroom", "st-salvage-concourse"]);
    expect(
      ownDoors(visitorCtx)
        .map((d) => d.id)
        .sort(),
    ).toEqual(["door-backroom", "door-vault"]);
    // Guard in vault is STILL strictly hidden
    expect(
      currentInteriorCrew(visitorCtx).some((c) => c.characterId === "st-guard"),
    ).toBe(false);
    void visitorId;
    void staffId;
  });
});
