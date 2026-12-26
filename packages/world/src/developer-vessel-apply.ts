/**
 * Applying a published `developer:vessel` design to a live ship (#876):
 *
 * - Reuses `installPrefabShip(..., { refit: true, reuseIds, flightIdentityBySource })`,
 *   `shipRows` / `takeRows` / `shipWipeArchive`, and the shared collision/storage/cargo rules.
 * - Never loses crew, items, crates, or fittings silently: any entry that has no automatic place
 *   in the new design is reported in `unplaced`, and applying is refused until the list is empty
 *   or every entry has an explicit disposition chosen by the developer.
 * - Enforces all live-ship safety refusals (moving/turning, gate transit, jump drive, docked or
 *   berthed, active airlock/hatch/stair traversal, crew standing where a wall/piece would stand,
 *   active ship build queue, factory lines, repair bay jobs, depot refuelling, or cargo transfers).
 */
import { insertPart } from "./ship-parts-kept";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { settleBuiltJumpDrive } from "./jump-drive-parts";
import type world from "./index";
import type { ConstructionDocument } from "@sidereal/content/construction";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
  inventoryDefinition,
  isInventoryItem,
} from "@sidereal/content/inventory";
import { prefabById } from "@sidereal/content/prefabs";
import {
  prefabOrigin,
  readShipPrefab,
  validateShipPrefabDraft,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { goodsInBay } from "@sidereal/sim/repair-drones";
import {
  CARGO_STANDING_OFFSET_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
} from "@sidereal/sim/cargo-containers";
import {
  canOccupyDeck,
  compileDeckCollision,
  resolveDeckCollision,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import type {
  DeveloperUnplacedItem,
  VesselPlacementChoice,
} from "@sidereal/sim/developer-change";
import {
  firstInventoryPlacement,
  type InventorySnapshot,
} from "@sidereal/sim/inventory";
import { isJumpDriveActivePhase } from "@sidereal/sim/jump-drive";
import {
  prefabCargoSockets,
  type PrefabCargoSocket,
} from "@sidereal/sim/prefab-cargo-sockets";
import {
  isPrefabConstruction,
  PREFAB_DECK_ID,
} from "@sidereal/sim/prefab-construction";
import { prefabConstructionObstacles } from "@sidereal/sim/prefab-deck-objects";
import { planPrefabConstructionFlight } from "@sidereal/sim/prefab-flight";
import {
  prefabExteriorAssetId,
  prefabExteriorAssetIdForDocument,
} from "@sidereal/sim/ship-exterior";
import { vesselPieces } from "@sidereal/sim/vessel-edit";
import { saveCharacter } from "./character-place";
import { currentComponentCatalog } from "./component-catalog";
import {
  commitFlightCharacter,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import {
  DEVELOPER_VESSEL_WORKSPACE,
  VESSEL_BLUEPRINT_PREFIX,
  prefabFromBlueprint,
} from "./developer-draft-vessel";
import {
  forgetMoments,
  putRows,
  shipRows,
  takeRows,
  type Row,
} from "./developer-rows";
import { shipsDockedTo } from "./eva-docking";
import { LINE_ABOARD } from "./factory-floor-space";
import { itemDefinitions } from "./item-definitions";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { ammoBoxes, restoreRounds, roundsIn } from "./ship-ammo-stores";
import { issueEmptySocketStorage } from "./ship-cargo-operator";
import {
  settleShipMotion,
  shipMotionOf,
  type ShipMotionRow,
} from "./ship-motion";
import { archiveRow } from "./ship-operator";
import {
  devicesOf,
  dropCompactShown,
  settleShip,
  tanksOf,
} from "./ship-running";
import { FREE_FUEL_SHARE } from "@sidereal/content/ship-fuel";
import { serviceStation } from "./ship-service-station";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { berthClaimOf } from "./station-berths";
import { clearControls } from "./station-plan-host";
import { isShipLockedInTransit } from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type Point = readonly [number, number];

const STANDING_M = 6 / 32;
const BODY_M = 0.3;
const FUEL_EPS_L = 1e-6;

const fail = (why: string): never => {
  throw new SenderError(why);
};

const counted = (n: number, one: string, more = one + "s") =>
  n === 1 ? `1 ${one}` : `${n} ${more}`;

const labelForItem = (definitionId: string): string =>
  isInventoryItem(definitionId)
    ? inventoryDefinition(definitionId).name
    : definitionId;

const planOf = (design: ShipPrefabDocumentV1, [x, y]: Point): Point => {
  const [ox, oy] = prefabOrigin(design);
  return [ox + y, oy - x];
};
const near = (a: Point, b: Point) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;

// ------------------------------------------------------------------ published catalog

export interface PublishedShipDesignEntry {
  readonly id: string;
  readonly bpId: string;
  readonly name: string;
  readonly detail: string;
  readonly designId: string;
  readonly revision: number;
  readonly sha256: string;
  readonly doc: ShipPrefabDocumentV1;
}

/** All immutable published `developer:vessel` blueprints, newest revision first per design. */
export function publishedShipDesigns(db: Db): PublishedShipDesignEntry[] {
  const rows = [
    ...(db.constructionBlueprint?.by_workspace.filter(
      DEVELOPER_VESSEL_WORKSPACE,
    ) ?? []),
  ].sort((a, b) =>
    a.draftId === b.draftId
      ? a.sourceRevision < b.sourceRevision
        ? 1
        : -1
      : a.draftId.localeCompare(b.draftId),
  );
  const out: PublishedShipDesignEntry[] = [];
  for (const bp of rows) {
    try {
      const doc = prefabFromBlueprint(bp.canonical);
      const rev = Number(bp.sourceRevision);
      out.push({
        id: `${VESSEL_BLUEPRINT_PREFIX}${bp.id}`,
        bpId: bp.id,
        name: `${doc.name} (rev ${rev})`,
        detail: `Published rev ${rev} · ${doc.role} · size ${doc.sizeClass}`,
        designId: bp.draftId,
        revision: rev,
        sha256: bp.sha256,
        doc,
      });
    } catch {
      // Skip malformed blueprints.
    }
  }
  return out;
}

export function findPublishedShipDesign(
  db: Db,
  design: string,
): PublishedShipDesignEntry | undefined {
  if (!design.startsWith(VESSEL_BLUEPRINT_PREFIX)) return undefined;
  const bpId = design.slice(VESSEL_BLUEPRINT_PREFIX.length);
  const bp = db.constructionBlueprint.id.find(bpId);
  if (!bp || bp.workspaceId !== DEVELOPER_VESSEL_WORKSPACE) return undefined;
  const doc = prefabFromBlueprint(bp.canonical);
  const rev = Number(bp.sourceRevision);
  return {
    id: design,
    bpId: bp.id,
    name: `${doc.name} (rev ${rev})`,
    detail: `Published rev ${rev} · ${doc.role} · size ${doc.sizeClass}`,
    designId: bp.draftId,
    revision: rev,
    sha256: bp.sha256,
    doc,
  };
}

// ------------------------------------------------------------------ safety refusals

/** Refuses if the ship is flying, jumping, docked/berthed, people are passing through, or
 * building, repair, fuel, or cargo jobs are running. */
export function requireNoActiveShipJobs(db: Db, shipId: string, name: string) {
  const motion = shipMotionOf<ShipMotionRow>(db, shipId);
  if (
    motion &&
    (Math.hypot(motion.vx, motion.vy) > 0.05 || Math.abs(motion.omega) > 0.01)
  )
    fail(`${name} is moving. Bring it to a stop first`);

  if (
    db.shipTransit.shipId.find(shipId)?.reason === "" ||
    isShipLockedInTransit(db, shipId)
  )
    fail(`${name} is travelling through a gate. Wait until it has stopped`);

  const jumpDrive = db.shipJumpDrive?.shipId.find(shipId);
  if (jumpDrive && isJumpDriveActivePhase(jumpDrive.phase))
    fail(`${name} is in a jump sequence. Wait until it finishes`);

  if (shipsDockedTo(db, shipId))
    fail(`${name} is docked to another ship. Undock it first`);

  if (berthClaimOf(db, shipId)) fail(`${name} is at a berth. Undock it first`);

  if (
    [...(db.constructionTraversal?.by_instance.filter(shipId) ?? [])].length >
      0 ||
    [...(db.constructionStairWalk?.by_instance.filter(shipId) ?? [])].length > 0
  )
    fail(`Someone is passing through a hatch or stair on ${name}`);

  if ([...(db.evaAirlockCycle?.by_ship.filter(shipId) ?? [])].length > 0)
    fail(`An airlock on ${name} is cycling. Wait until it finishes`);

  if (db.shipBuildQueue?.shipId.find(shipId))
    fail(`${name} has a ship build job running. Wait or cancel it first`);

  if ([...db.factoryLine.by_instance.filter(shipId)].length > 0)
    fail(LINE_ABOARD[0].toUpperCase() + LINE_ABOARD.slice(1));

  for (const bay of db.shipRepairBay?.by_ship.filter(shipId) ?? []) {
    let active = bay.enabled;
    if (!active && bay.stateJson) {
      try {
        const state = JSON.parse(bay.stateJson) as {
          bench?: { job?: unknown };
          bay?: { drones?: Array<{ state?: string }> };
        };
        if (state.bench?.job) active = true;
        if (state.bay?.drones?.some((d) => d.state && d.state !== "docked"))
          active = true;
      } catch {
        // Ignore unparseable state; enabled flag still guards active bays.
      }
    }
    if (active)
      fail(`${name} has a repair job running. Stop the repair bay first`);
  }

  if (motion && serviceStation(db, shipId, motion)) {
    const refuelling = tanksOf(db, shipId).some(
      (tank) => tank.remainingL + FUEL_EPS_L < tank.capacityL * FREE_FUEL_SHARE,
    );
    if (refuelling)
      fail(`${name} is taking on fuel. Wait until refuelling finishes`);
  }

  if (
    [...(db.stationBeamJob?.by_ship.filter(shipId) ?? [])].length > 0 ||
    [...(db.stationCargoRelease?.iter() ?? [])].some((r) => r.shipId === shipId)
  )
    fail(`${name} has a cargo transfer running. Wait until it finishes`);
}

// ------------------------------------------------------------------ target geometry & matching

interface SocketPiece {
  readonly socket: PrefabCargoSocket;
  readonly name: string;
  readonly id: string;
}

function socketPiecesOf(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): SocketPiece[] {
  const furniture = vesselPieces(doc, catalog).filter(
    (p) => p.kind === "furniture",
  );
  return prefabCargoSockets(doc, 0, catalog).map((socket) => {
    const middle = planOf(doc, socket.centreM);
    const piece = furniture.find(
      ({ what, rect: [x0, y0, x1, y1] }) =>
        what === socket.designId &&
        near(middle, [(x0 + x1) / 2, (y0 + y1) / 2]),
    );
    return {
      socket,
      name: piece?.name ?? "Storage",
      id: piece?.id ?? `${socket.designId}@${middle.join()}`,
    };
  });
}

function compileTargetDeck(
  shipId: string,
  afterDoc: ConstructionDocument,
  deckId: string,
) {
  const base = compileDeckCollision(afterDoc.layout, deckId, {
    shipId,
    perimeterHalfWidthM: 0,
    partitionHalfWidthM: 0,
    obstacles: prefabConstructionObstacles(afterDoc, {}, deckId) ?? [],
  });
  const frame: DeckCollisionFrame = resolveDeckCollision(base, []);
  const protectedOpenings = base.openings
    .filter((o) => o.kind === "door" || o.kind === "airlock")
    .map((o) => ({
      id: `opening:${o.id}`,
      a: [o.a[0], o.a[1]] as [number, number],
      b: [o.b[0], o.b[1]] as [number, number],
      halfWidthM: Math.max(0.25, o.halfWidthM),
    }));
  return { frame, protectedOpenings };
}

interface CrateSpot {
  readonly x: number;
  readonly y: number;
  readonly quarterTurns: number;
  readonly centreM: readonly [number, number];
  readonly accessPointM: readonly [number, number, number];
}

function testCrateOnTarget(
  shipId: string,
  deckId: string,
  deckElevation: number,
  after: ShipPrefabDocumentV1,
  frame: DeckCollisionFrame,
  protectedOpenings: readonly {
    id: string;
    a: [number, number];
    b: [number, number];
    halfWidthM: number;
  }[],
  crate: {
    id: string;
    sizeClass: string;
    x: number;
    y: number;
    baseZM: number;
    quarterTurns: number;
  },
  crewPositionsM: readonly (readonly [number, number])[],
  extraBounds?: readonly {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }[],
): CrateSpot | undefined {
  const spec = cargoContainerSpec(crate.sizeClass);
  const size = spec && cargoFootprintForRotation(spec, crate.quarterTurns);
  if (!spec || !size) return undefined;
  const originM = prefabOrigin(after);
  const projected = projectCargoFootprintToShipLocal({
    x: crate.x,
    y: crate.y,
    width: size.width,
    height: size.height,
    quarterTurns: crate.quarterTurns,
    prefabOriginM: originM,
  });
  if (extraBounds) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const [px, py] of projected.polygonM) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
    for (const box of extraBounds) {
      if (
        maxX > box.minX + 1e-4 &&
        minX < box.maxX - 1e-4 &&
        maxY > box.minY + 1e-4 &&
        minY < box.maxY - 1e-4
      )
        return undefined;
    }
  }
  const supportZ = deckElevation + CARGO_STANDING_OFFSET_M;
  const check = validateCargoDeckPlacement({
    containerId: crate.id,
    cellPolygonM: projected.cellPolygonM,
    polygonM: projected.polygonM,
    approachesM: projected.approachesM,
    supportHeightM: supportZ,
    frame,
    protectedSegments: protectedOpenings,
    crewPositionsM: crewPositionsM.map(([x, y]) => [x, y] as [number, number]),
  });
  if (!check.ok) return undefined;
  return {
    x: crate.x,
    y: crate.y,
    quarterTurns: crate.quarterTurns,
    centreM: projected.centreM,
    accessPointM: check.accessPointM,
  };
}

function findFreeCrateSpot(
  shipId: string,
  deckId: string,
  deckElevation: number,
  after: ShipPrefabDocumentV1,
  frame: DeckCollisionFrame,
  protectedOpenings: readonly {
    id: string;
    a: [number, number];
    b: [number, number];
    halfWidthM: number;
  }[],
  crate: {
    id: string;
    sizeClass: string;
    baseZM: number;
    quarterTurns: number;
  },
  crewPositionsM: readonly (readonly [number, number])[],
  placedBounds: readonly {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }[],
): CrateSpot | undefined {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const poly of frame.floors) {
    for (const [px, py] of poly) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  }
  if (!Number.isFinite(minX)) return undefined;
  const [ox, oy] = prefabOrigin(after);
  // Convert ship-local bounds back to plan grid coordinates (x = ox + ly, y = oy - lx).
  const gxMin = Math.floor(ox + minY) - 1;
  const gxMax = Math.ceil(ox + maxY) + 1;
  const gyMin = Math.floor(oy - maxX) - 1;
  const gyMax = Math.ceil(oy - minX) + 1;
  for (let gx = gxMin; gx <= gxMax; gx++) {
    for (let gy = gyMin; gy <= gyMax; gy++) {
      for (const turns of [crate.quarterTurns, (crate.quarterTurns + 1) % 4]) {
        const spot = testCrateOnTarget(
          shipId,
          deckId,
          deckElevation,
          after,
          frame,
          protectedOpenings,
          { ...crate, x: gx, y: gy, quarterTurns: turns },
          crewPositionsM,
          placedBounds,
        );
        if (spot) return spot;
      }
    }
  }
  return undefined;
}

// ------------------------------------------------------------------ live apply

export interface ApplyPublishedShipArgs {
  readonly shipId: string;
  readonly design: string;
  readonly trial: boolean;
  readonly operationId: string;
  readonly expectedRevision?: number;
  readonly placements?: Readonly<Record<string, VesselPlacementChoice>>;
  readonly captain?: CharacterRow;
  readonly crew: readonly CharacterRow[];
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
  readonly unplaced: DeveloperUnplacedItem[];
}

export interface ApplyPublishedShipResult {
  readonly afterRevision: string;
  readonly afterSha256: string;
}

/** Applies a published `developer:vessel` blueprint (`bp:<id>`) to a live ship, preserving
 * ship/deck/fitting/container/item/crate IDs and refusing silent loss. */
export function applyPublishedShipDesign(
  ctx: Context,
  args: ApplyPublishedShipArgs,
): ApplyPublishedShipResult {
  const { db } = ctx;
  const { shipId, design, trial, operationId, placements, captain, crew } =
    args;
  const entry =
    findPublishedShipDesign(db, design) ??
    fail("The game does not have this published ship design");
  const ship =
    db.ship.id.find(shipId) ?? fail("That ship is not there any more");
  const name = ship.name || "The ship without a name";
  const instance =
    db.constructionInstance.id.find(shipId) ??
    fail("That ship is not there any more");
  const motion =
    shipMotionOf<ShipMotionRow>(db, shipId) ??
    fail("That ship is not there any more");
  const deck =
    [...db.constructionDeck.by_instance.filter(shipId)][0] ??
    fail("That ship has no deck");

  if (
    args.expectedRevision !== undefined &&
    BigInt(args.expectedRevision) !== instance.revision
  ) {
    fail(
      `${name} changed since you looked (expected revision ${args.expectedRevision}, now ${instance.revision})`,
    );
  }

  const catalog = currentComponentCatalog(ctx);
  const errors = validateShipPrefabDraft(entry.doc, catalog).filter(
    (e) => e.severity === "error",
  );
  if (errors.length)
    fail(`This published design cannot be built: ${errors[0]!.message}`);

  const template = trustedPrefabTemplateFor(entry.doc, catalog);
  if (template.snapshot.sha256 === instance.blueprintSha256)
    fail(`${name} already has this design`);

  let rawBefore: unknown;
  try {
    rawBefore = JSON.parse(instance.documentJson);
  } catch {
    fail(`${name} does not carry a readable design`);
  }
  if (!isPrefabConstruction(rawBefore))
    return fail(`${name} does not carry an editable prefab design`);
  const before = readShipPrefab(rawBefore.prefab.document);

  const after = entry.doc;
  const afterDoc = JSON.parse(
    template.snapshot.canonical,
  ) as ConstructionDocument;
  const { frame: afterFrame, protectedOpenings } = compileTargetDeck(
    shipId,
    afterDoc,
    PREFAB_DECK_ID,
  );

  // Target flight devices (computer + actuators) to match existing fitting UUIDs.
  let previewSeq = 0;
  const targetFlight = planPrefabConstructionFlight(
    {
      id: shipId,
      revision: instance.revision + 1n,
      blueprintSha256: template.snapshot.sha256,
      documentJson: template.snapshot.canonical,
      spawnDeckId: deck.id,
      name: ship.name,
    },
    {
      systemId: motion.systemId,
      x: motion.x,
      y: motion.y,
      serverTick: ctx.timestamp.microsSinceUnixEpoch / 50_000n,
    },
    () => `00000000-0000-4000-8000-${String(++previewSeq).padStart(12, "0")}`,
  );
  const targetSourceDevices = new Set<string>([
    targetFlight.computer.sourceDeviceId,
    ...targetFlight.actuators.map((a) => a.sourceDeviceId),
  ]);

  // 1. Fittings: preserve matching UUIDs, list removed fittings.
  const liveFittings = [...db.constructionFlightFitting.by_ship.filter(shipId)];
  const preservedFittingIds = new Map<string, string>();
  const helm = db.station.shipId.find(shipId);
  if (helm) preservedFittingIds.set("station", helm.id);
  const removedFittings: typeof liveFittings = [];
  for (const fit of liveFittings) {
    if (targetSourceDevices.has(fit.sourceDeviceId)) {
      preservedFittingIds.set(fit.sourceDeviceId, fit.id);
    } else {
      removedFittings.push(fit);
    }
  }

  // 2. Storage sockets & items: match by furniture piece ID/position.
  const beforeSockets = socketPiecesOf(before, catalog);
  const afterSockets = socketPiecesOf(after, catalog);
  const beforeSocketIds = new Set(beforeSockets.map((s) => s.id));
  const prefix = `${shipId}:${deck.id}:`;
  const keptSockets: Array<{
    containerId: string;
    definitionRevision: string;
    to: PrefabCargoSocket;
    name: string;
  }> = [];
  const removedSockets: Array<{
    containerId: string;
    name: string;
    rootItems: Array<
      NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>
    >;
  }> = [];
  for (const was of beforeSockets) {
    const bound = db.instanceInventoryBinding.placedObjectId.find(
      prefix + was.socket.key,
    );
    if (!bound) continue;
    const match = afterSockets.find((s) => s.id === was.id);
    if (match) {
      keptSockets.push({
        containerId: bound.containerId,
        definitionRevision: bound.definitionRevision,
        to: match.socket,
        name: match.name,
      });
    } else {
      const rootItems = [
        ...db.inventoryItem.by_container.filter(bound.containerId),
      ];
      removedSockets.push({
        containerId: bound.containerId,
        name:
          db.inventoryContainer.id.find(bound.containerId)?.name ?? was.name,
        rootItems,
      });
    }
  }
  const freshSockets = afterSockets.filter((s) => !beforeSocketIds.has(s.id));
  const hasDestinationStorage =
    keptSockets.length > 0 || freshSockets.length > 0;

  // 3. Crew standing positions against new deck geometry.
  const crewUnplaced: CharacterRow[] = [];
  const crewStandingM: Array<readonly [number, number]> = [];
  for (const person of crew) {
    const ok = canOccupyDeck(
      afterFrame,
      {
        shipId,
        deckId: PREFAB_DECK_ID,
        position: [person.localX, person.localY],
      },
      BODY_M,
    );
    if (ok) {
      crewStandingM.push([person.localX, person.localY]);
    } else {
      crewUnplaced.push(person);
    }
  }

  // 4. Floor crates (`shipCargoContainer`).
  const liveCrates = [...db.shipCargoContainer.by_ship.filter(shipId)];
  const keptCrates: Array<{
    crate: (typeof liveCrates)[number];
    spot: CrateSpot;
  }> = [];
  const blockedCrates: Array<{
    crate: (typeof liveCrates)[number];
    relocateSpot?: CrateSpot;
  }> = [];
  const placedCrateBounds: Array<{
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }> = [];
  const pushCrateBounds = (crate: { sizeClass: string }, spot: CrateSpot) => {
    const spec = cargoContainerSpec(crate.sizeClass);
    const size = spec && cargoFootprintForRotation(spec, spot.quarterTurns);
    if (!size) return;
    const proj = projectCargoFootprintToShipLocal({
      x: spot.x,
      y: spot.y,
      width: size.width,
      height: size.height,
      quarterTurns: spot.quarterTurns,
      prefabOriginM: prefabOrigin(after),
    });
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const [px, py] of proj.polygonM) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
    placedCrateBounds.push({ minX, maxX, minY, maxY });
  };

  for (const crate of liveCrates) {
    const spot = testCrateOnTarget(
      shipId,
      PREFAB_DECK_ID,
      deck.elevation,
      after,
      afterFrame,
      protectedOpenings,
      crate,
      crewStandingM,
      placedCrateBounds,
    );
    if (spot) {
      keptCrates.push({ crate, spot });
      pushCrateBounds(crate, spot);
    } else {
      blockedCrates.push({ crate });
    }
  }
  for (const blocked of blockedCrates) {
    const relocateSpot = findFreeCrateSpot(
      shipId,
      PREFAB_DECK_ID,
      deck.elevation,
      after,
      afterFrame,
      protectedOpenings,
      blocked.crate,
      crewStandingM,
      placedCrateBounds,
    );
    if (relocateSpot) {
      blocked.relocateSpot = relocateSpot;
      pushCrateBounds(blocked.crate, relocateSpot);
    }
  }

  // 5. Dropped floor containers (not socket storage, not crates, not carried/nested).
  const trackedRootIds = new Set<string>([
    ...keptSockets.map((k) => k.containerId),
    ...removedSockets.map((r) => r.containerId),
    ...liveCrates.map((c) => c.id),
  ]);
  const trackedSubContainers = new Set<string>();
  for (const rootId of trackedRootIds) {
    for (const s of db.inventoryContainerScope.by_root.filter(rootId))
      trackedSubContainers.add(s.containerId);
  }
  // The rounds in weapons and magazines go their own way: `roundsIn`, `restoreRounds`.
  const ammo = new Set(ammoBoxes(db, shipId).values());
  const droppedContainers = [
    ...db.inventoryContainer.by_ship.filter(shipId),
  ].filter(
    (box) =>
      !trackedSubContainers.has(box.id) &&
      !ammo.has(box.id) &&
      !box.carried &&
      !box.parentItemId &&
      !box.characterId,
  );
  const keptFloorBoxes: typeof droppedContainers = [];
  const blockedFloorBoxes: typeof droppedContainers = [];
  for (const box of droppedContainers) {
    const ok = canOccupyDeck(
      afterFrame,
      {
        shipId,
        deckId: PREFAB_DECK_ID,
        position: [box.localX, box.localY],
      },
      BODY_M,
    );
    if (ok) keptFloorBoxes.push(box);
    else blockedFloorBoxes.push(box);
  }

  // 6. Build complete unplaced list (nothing lost silently).
  const unplaced: DeveloperUnplacedItem[] = [];
  for (const person of crewUnplaced) {
    unplaced.push({
      key: `crew:${person.id}`,
      kind: "crew",
      id: person.id,
      label: person.name,
      reason: "stands where a wall or piece would stand",
      options: [{ value: "move-to-spawn", label: "Move to ship entrance" }],
    });
  }
  for (const rem of removedSockets) {
    for (const item of rem.rootItems) {
      unplaced.push({
        key: `item:${item.id}`,
        kind: "item",
        id: item.id,
        label: `${labelForItem(item.definitionId)} ×${item.quantity} (in ${rem.name})`,
        reason: `${rem.name} is removed in the new design`,
        options: [
          ...(hasDestinationStorage
            ? [
                {
                  value: "move-to-storage" as const,
                  label: "Move to ship storage",
                },
              ]
            : []),
          { value: "remove", label: "Remove (Undo restores)" },
        ],
      });
    }
  }
  for (const { crate, relocateSpot } of blockedCrates) {
    unplaced.push({
      key: `crate:${crate.id}`,
      kind: "crate",
      id: crate.id,
      label: crate.label || `Crate (${crate.sizeClass})`,
      reason: "blocked by a wall or piece in the new design",
      options: [
        ...(relocateSpot
          ? [
              {
                value: "move-to-spawn" as const,
                label: "Relocate to open floor",
              },
            ]
          : []),
        { value: "remove", label: "Remove crate (Undo restores)" },
      ],
    });
  }
  for (const box of blockedFloorBoxes) {
    unplaced.push({
      key: `floor:${box.id}`,
      kind: "item",
      id: box.id,
      label: box.name || "Floor container",
      reason: "lies where a wall or piece would stand",
      options: [
        { value: "move-to-spawn", label: "Move to ship entrance" },
        { value: "remove", label: "Remove (Undo restores)" },
      ],
    });
  }
  for (const fit of removedFittings) {
    unplaced.push({
      key: `fitting:${fit.id}`,
      kind: "fitting",
      id: fit.id,
      label: `${fit.definitionId} (${fit.sourceDeviceId})`,
      reason: "mount removed in the new design",
      options: [
        { value: "remove", label: "Uninstall fitting (Undo restores)" },
      ],
    });
  }

  args.unplaced.push(...unplaced);

  // Refuse until every unplaced entry has a valid chosen disposition.
  const unresolved = unplaced.filter((u) => {
    const picked = placements?.[u.key];
    return !picked || !u.options.some((o) => o.value === picked);
  });
  if (unresolved.length > 0) {
    const blockedCrew = unresolved.find((u) => u.kind === "crew");
    if (blockedCrew) {
      fail(
        `${blockedCrew.label} stands where a wall or piece would stand. Move them or choose a place for every affected entry first`,
      );
    }
    fail(
      `${counted(unresolved.length, "entry", "entries")} (${unresolved
        .slice(0, 3)
        .map((u) => u.label)
        .join(
          ", ",
        )}${unresolved.length > 3 ? "…" : ""}) ${unresolved.length === 1 ? "has" : "have"} no place in the new design. Choose a place for each before applying`,
    );
  }

  // Build plain-word trial run summary & CAS basis.
  args.lines.push(
    `${name} rebuilds to ${entry.name}. It keeps its name, place, and matching IDs`,
  );
  if (preservedFittingIds.size > 0) {
    args.lines.push(
      `Keeps ${counted(liveFittings.length - removedFittings.length, "fitting")} with existing IDs`,
    );
  }
  if (keptSockets.length > 0 || keptCrates.length > 0) {
    const parts: string[] = [];
    if (keptSockets.length)
      parts.push(counted(keptSockets.length, "storage unit"));
    if (keptCrates.length) parts.push(counted(keptCrates.length, "crate"));
    args.lines.push(`Keeps ${parts.join(" and ")} with existing item IDs`);
  }
  for (const u of unplaced) {
    const picked = placements![u.key]!;
    if (picked === "move-to-spawn") {
      args.lines.push(
        u.kind === "crate"
          ? `Relocates ${u.label} to open floor`
          : `Moves ${u.label} to the ship entrance`,
      );
    } else if (picked === "move-to-storage") {
      args.lines.push(`Moves ${u.label} to ship storage (keeps item ID)`);
    } else {
      args.warnings.push(`Removes ${u.label} (Undo restores it)`);
    }
  }

  const partAt = (doc: ShipPrefabDocumentV1, mountId: string) =>
      doc.mounts.find((m) => `mount:${m.id}` === mountId)?.component,
    bays = [...db.shipRepairBay.by_ship.filter(shipId)],
    keptBays = bays.filter(
      ({ mountId }) => partAt(before, mountId) === partAt(after, mountId),
    );
  for (const bay of bays) {
    const goods = Object.entries(goodsInBay(JSON.parse(bay.stateJson)));
    if (goods.length && !keptBays.includes(bay))
      args.warnings.push(
        `Removes what is in a drone bay (Undo restores it): ${goods.map(([id, n]) => `${labelForItem(id)} ×${n}`).join(", ")}`,
      );
  }
  if ([...db.shipServiceRoute.by_ship.filter(shipId)].length)
    args.warnings.push(
      "Pipes and cables lie as the new design has them afterwards. What was laid aboard goes (Undo restores it)",
    );
  for (const { socketedItemId } of db.shipMountSlot.by_ship.filter(shipId)) {
    const part =
      socketedItemId && db.inventoryItem.id.find(socketedItemId)?.definitionId;
    if (part)
      args.warnings.push(
        `Removes ${labelForItem(part)} from its mount frame (Undo restores it)`,
      );
  }

  const placementKey = unplaced
    .map((u) => `${u.key}=${placements?.[u.key] ?? ""}`)
    .sort();
  args.basis.push(
    [shipId, String(instance.revision), instance.blueprintSha256],
    entry.bpId,
    entry.sha256,
    placementKey,
  );

  const nextRevision = instance.revision + 1n;
  if (trial) {
    return {
      afterRevision: String(nextRevision),
      afterSha256: template.snapshot.sha256,
    };
  }

  // ------------------------------------------------------------------ commit
  settleShip(db, shipId);
  settleShipMotion(db, shipId);
  dropCompactShown(db, shipId);

  const oldShipRevision = ship.revision;
  const oldLocations = new Map(
    crew.map((p) => [p.id, db.constructionLocation.characterId.find(p.id)]),
  );
  const oldAdmissions = new Map(
    crew.map((p) => [p.id, db.worldAdmission.characterId.find(p.id)]),
  );
  const oldInputs = new Map(
    crew.map((p) => [p.id, db.input.characterId.find(p.id)]),
  );

  // Capture surviving power/fuel rows and inventory rows BEFORE archiving & deleting all ship rows.
  const survivingMountIds = new Set(
    after.mounts.flatMap((m) => [m.id, `mount:${m.id}`]),
  );
  const oldPowerInstall = db.shipPowerInstallation.shipId.find(shipId);
  const survivingPowerDevices = devicesOf(db, shipId).filter((d) =>
    survivingMountIds.has(d.mountId),
  );
  const survivingDeviceIds = new Set(survivingPowerDevices.map((d) => d.id));
  const survivingSwitches = [
    ...db.shipDeviceSwitch.by_ship.filter(shipId),
  ].filter((s) => survivingDeviceIds.has(s.deviceId));
  const survivingPropellant = tanksOf(db, shipId).filter((p) =>
    survivingDeviceIds.has(p.id),
  );

  const covers = [...db.shipCover.by_ship.filter(shipId)],
    screens = db.shipScreen.shipId.find(shipId),
    jumpDriveRow = db.shipJumpDrive.shipId.find(shipId);

  const snap = shipRows(ctx, shipId, captain?.id);
  const rowsByTable = snap.rows;
  const allContainers = new Map(
    (rowsByTable.get("inventoryContainer") ?? []).map((r) => [String(r.id), r]),
  );
  const allContainerScopes = new Map(
    (rowsByTable.get("inventoryContainerScope") ?? []).map((r) => [
      String(r.containerId),
      r,
    ]),
  );
  const allSlotPolicies = new Map(
    (rowsByTable.get("inventoryContainerSlotPolicy") ?? []).map((r) => [
      String(r.containerId),
      r,
    ]),
  );
  const allStorageBindings = new Map(
    (rowsByTable.get("storageBinding") ?? []).map((r) => [
      String(r.containerId),
      r,
    ]),
  );
  const allItems = new Map(
    (rowsByTable.get("inventoryItem") ?? []).map((r) => [String(r.id), r]),
  );
  const allItemMemberships = new Map(
    (rowsByTable.get("inventoryItemMembership") ?? []).map((r) => [
      String(r.itemId),
      r,
    ]),
  );
  const allItemPins = new Map(
    (rowsByTable.get("inventoryItemPin") ?? []).map((r) => [
      String(r.itemId),
      r,
    ]),
  );
  const allWeaponEnergy = new Map(
    (rowsByTable.get("weaponEnergy") ?? []).map((r) => [String(r.itemId), r]),
  );
  const allHotbar = new Map(
    (rowsByTable.get("inventoryHotbar") ?? []).map((r) => [
      String(r.itemId),
      r,
    ]),
  );
  const allShipCrates = new Map(
    (rowsByTable.get("shipCargoContainer") ?? []).map((r) => [String(r.id), r]),
  );

  // Archive & delete ALL pre-rebuild ship rows so Undo restores exact prior state.
  const rounds = roundsIn(ctx, shipId);
  forgetMoments(ctx, shipId);
  takeRows(ctx, operationId, snap.rows);
  const charSeq = { next: 8_000_000 };
  for (const person of crew) {
    archiveRow(db, operationId, charSeq, "character", "updated", person);
  }

  // Re-insert surviving power/fuel state so `installPrefabShip(..., { refit: true })` preserves
  // matching power device IDs, switch states, and fuel levels.
  if (oldPowerInstall) db.shipPowerInstallation.insert(oldPowerInstall);
  for (const row of survivingPowerDevices)
    insertPart(db, "shipPowerDevice", row);
  for (const row of survivingSwitches) db.shipDeviceSwitch.insert(row);
  putRows(
    ctx,
    survivingPropellant.map((row) => ({
      table: "shipPropellant",
      row: row as Row,
    })),
  );

  for (const row of keptBays) db.shipRepairBay.insert(row);
  for (const row of covers) db.shipCover.insert(row);
  if (screens) db.shipScreen.insert(screens);
  if (jumpDriveRow) db.shipJumpDrive.insert(jumpDriveRow);

  // Rebuild ship via existing trusted installPrefabShip authority path.
  installPrefabShip(
    ctx,
    captain,
    {
      prefabId: after.id,
      name: ship.name,
      pose: {
        kind: "at",
        systemId: motion.systemId,
        x: motion.x,
        y: motion.y,
        heading: motion.heading,
      },
    },
    {
      template,
      reuseIds: [shipId, deck.id],
      instanceRevision: nextRevision,
      flightIdentityBySource: preservedFittingIds,
      boardActor: false,
      refit: true,
      unowned: !captain,
    },
  );

  settleBuiltJumpDrive(ctx, shipId, before, after);

  const rebuiltShip = db.ship.id.find(shipId)!;
  if (rebuiltShip.revision <= oldShipRevision) {
    db.ship.id.update({ ...rebuiltShip, revision: oldShipRevision + 1n });
  }
  const rebuiltInstance = db.constructionInstance.id.find(shipId)!;

  // Record exterior appearance override if exterior mounts/hull differ from base prefab.
  const basePrefab = prefabById(after.id, BigInt(after.revision));
  const baseAssetId = prefabExteriorAssetId(after.id);
  const exteriorAssetId = basePrefab
    ? prefabExteriorAssetIdForDocument(basePrefab, after)
    : baseAssetId;
  if (exteriorAssetId !== baseAssetId) {
    db.shipExterior.insert({
      shipId,
      publishedExteriorAssetId: exteriorAssetId,
      appearanceRevision: BigInt(after.revision),
    });
  }

  // Helper to restore a root container and its entire nested container + item subtree with exact IDs.
  const restoreSubtree = (
    rootContainerId: string,
    opts: {
      localX: number;
      localY: number;
      placedObjectId: string;
      accessPointM: readonly [number, number, number];
    },
  ) => {
    const subContainerIds: string[] = [];
    for (const [cid, scope] of allContainerScopes) {
      if (scope.rootContainerId === rootContainerId) subContainerIds.push(cid);
    }
    if (!subContainerIds.includes(rootContainerId))
      subContainerIds.unshift(rootContainerId);

    for (const cid of subContainerIds) {
      const box = allContainers.get(cid);
      if (box) {
        db.inventoryContainer.insert({
          ...(box as NonNullable<
            ReturnType<Db["inventoryContainer"]["id"]["find"]>
          >),
          ...(cid === rootContainerId
            ? { localX: opts.localX, localY: opts.localY }
            : {}),
        });
      }
      const scope = allContainerScopes.get(cid);
      if (scope) {
        const s = scope as NonNullable<
          ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
        >;
        db.inventoryContainerScope.insert({
          ...s,
          placedObjectId: opts.placedObjectId,
          instanceRevision: nextRevision,
          accessX: opts.accessPointM[0],
          accessY: opts.accessPointM[1],
          accessZ: opts.accessPointM[2],
          revision: s.revision + 1n,
        });
      }
      const policy = allSlotPolicies.get(cid);
      if (policy)
        db.inventoryContainerSlotPolicy.insert(
          policy as NonNullable<
            ReturnType<
              Db["inventoryContainerSlotPolicy"]["containerId"]["find"]
            >
          >,
        );
      const binding = allStorageBindings.get(cid);
      if (binding)
        db.storageBinding.insert(
          binding as NonNullable<
            ReturnType<Db["storageBinding"]["containerId"]["find"]>
          >,
        );
    }

    for (const [itemId, mem] of allItemMemberships) {
      if (mem.rootContainerId !== rootContainerId) continue;
      const item = allItems.get(itemId);
      if (item)
        db.inventoryItem.insert(
          item as NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>,
        );
      db.inventoryItemMembership.insert(
        mem as NonNullable<
          ReturnType<Db["inventoryItemMembership"]["itemId"]["find"]>
        >,
      );
      const pin = allItemPins.get(itemId);
      if (pin)
        db.inventoryItemPin.insert(
          pin as NonNullable<
            ReturnType<Db["inventoryItemPin"]["itemId"]["find"]>
          >,
        );
      const we = allWeaponEnergy.get(itemId);
      if (we)
        db.weaponEnergy.insert(
          we as NonNullable<ReturnType<Db["weaponEnergy"]["itemId"]["find"]>>,
        );
      const hb = allHotbar.get(itemId);
      if (hb)
        db.inventoryHotbar.insert(
          hb as NonNullable<ReturnType<Db["inventoryHotbar"]["id"]["find"]>>,
        );
    }
  };

  // Restore kept storage sockets with exact container & item UUIDs.
  const zStand = deck.elevation + STANDING_M;
  const availableStorageContainerIds: string[] = [];
  for (const kept of keptSockets) {
    const placedObjectId = `${shipId}:${deck.id}:${kept.to.key}`;
    const approach =
      kept.to.approachesM.find(([ax, ay]) =>
        qualifyCargoAccessPoint(
          {
            kind: "instance",
            instanceId: shipId,
            deckId: PREFAB_DECK_ID,
            placedObjectId,
            instanceRevision: nextRevision,
            accessPointM: [ax, ay, zStand],
          },
          {
            instanceRevision: nextRevision,
            frame: afterFrame,
            supportHeightAt: () => zStand,
          },
        ),
      ) ?? kept.to.approachesM[0];
    const accessPointM: readonly [number, number, number] = approach
      ? [approach[0], approach[1], zStand]
      : [kept.to.centreM[0], kept.to.centreM[1], zStand];
    db.instanceInventoryBinding.insert({
      placedObjectId,
      containerId: kept.containerId,
      instanceId: shipId,
      deckId: deck.id,
      definitionRevision: kept.definitionRevision,
    });
    restoreSubtree(kept.containerId, {
      localX: kept.to.centreM[0],
      localY: kept.to.centreM[1],
      placedObjectId,
      accessPointM,
    });
    availableStorageContainerIds.push(kept.containerId);
  }

  // Issue empty containers for newly added storage sockets.
  for (const fresh of freshSockets) {
    const cid = issueEmptySocketStorage(
      ctx,
      shipId,
      fresh.socket.key,
      fresh.name,
    );
    if (cid) availableStorageContainerIds.push(cid);
  }

  // Restore kept floor crates & relocated floor crates (exact crate & item UUIDs!).
  const commitCrate = (crateRow: Row, spot: CrateSpot) => {
    const raw = crateRow as NonNullable<
      ReturnType<Db["shipCargoContainer"]["id"]["find"]>
    >;
    db.shipCargoContainer.insert({
      ...raw,
      x: spot.x,
      y: spot.y,
      quarterTurns: spot.quarterTurns,
      revision: raw.revision + 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    restoreSubtree(raw.id, {
      localX: spot.centreM[0],
      localY: spot.centreM[1],
      placedObjectId: `cargo:${raw.id}`,
      accessPointM: spot.accessPointM,
    });
  };
  for (const { crate, spot } of keptCrates) {
    const row = allShipCrates.get(crate.id);
    if (row) commitCrate(row, spot);
  }
  for (const { crate, relocateSpot } of blockedCrates) {
    if (placements?.[`crate:${crate.id}`] === "move-to-spawn") {
      const targetSpot =
        relocateSpot ??
        fail(`No open floor spot available to relocate ${crate.label}`);
      const row = allShipCrates.get(crate.id);
      if (row) commitCrate(row, targetSpot);
    }
  }

  // Restore kept & relocated dropped floor containers.
  for (const box of keptFloorBoxes) {
    const scope = allContainerScopes.get(box.id) as
      | NonNullable<
          ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
        >
      | undefined;
    restoreSubtree(box.id, {
      localX: box.localX,
      localY: box.localY,
      placedObjectId: scope?.placedObjectId ?? `ground:${box.id}`,
      accessPointM: scope
        ? [scope.accessX, scope.accessY, scope.accessZ]
        : [box.localX, box.localY, zStand],
    });
  }
  for (const box of blockedFloorBoxes) {
    if (placements?.[`floor:${box.id}`] === "move-to-spawn") {
      const scope = allContainerScopes.get(box.id) as
        | NonNullable<
            ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
          >
        | undefined;
      restoreSubtree(box.id, {
        localX: rebuiltInstance.spawnX,
        localY: rebuiltInstance.spawnY,
        placedObjectId: scope?.placedObjectId ?? `ground:${box.id}`,
        accessPointM: [rebuiltInstance.spawnX, rebuiltInstance.spawnY, zStand],
      });
    }
  }

  // Move any explicitly chosen `"move-to-storage"` items from removed sockets into surviving storage,
  // preserving their EXACT item UUIDs and nested subtrees!
  const defs = itemDefinitions(ctx);
  for (const rem of removedSockets) {
    for (const rootItem of rem.rootItems) {
      if (placements?.[`item:${rootItem.id}`] !== "move-to-storage") continue;
      let placed = false;
      for (const destId of availableStorageContainerIds) {
        const destContainer = db.inventoryContainer.id.find(destId);
        const destScope = db.inventoryContainerScope.containerId.find(destId);
        if (!destContainer || !destScope) continue;
        if (db.inventoryContainerSlotPolicy?.containerId.find(destId)) continue;
        const existingItems = [...db.inventoryItem.by_container.filter(destId)];
        const snapshot: InventorySnapshot = {
          containers: [
            {
              id: destContainer.id,
              parentItemId: destContainer.parentItemId,
              kind: destContainer.kind,
              width: destContainer.width,
              height: destContainer.height,
              maxMassKg: destContainer.maxMassKg,
              capacityLitres: destContainer.capacityLitres,
              amountLitres: destContainer.amountLitres,
              liquidType: destContainer.liquidType,
            },
          ],
          items: [
            ...existingItems.map((i) => ({
              id: i.id,
              definitionId: i.definitionId,
              containerId: i.containerId,
              equipmentSlot: i.equipmentSlot,
              x: i.x,
              y: i.y,
              rotated: i.rotated,
              quantity: i.quantity,
            })),
            {
              id: rootItem.id,
              definitionId: rootItem.definitionId,
              containerId: destContainer.id,
              equipmentSlot: "",
              x: 0,
              y: 0,
              rotated: false,
              quantity: rootItem.quantity,
            },
          ],
        };
        const spot = firstInventoryPlacement(
          snapshot,
          defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          destContainer.id,
          Math.max(CHARACTER_CARRY_LIMIT_KG, destContainer.maxMassKg || 1e6),
          rootItem.id,
          destId,
        );
        if (!spot) continue;

        // Collect nested containers & items inside this item (if it is a bag).
        const nestedContainerIds: string[] = [];
        const nestedItemIds: string[] = [];
        const queue = [rootItem.id];
        while (queue.length) {
          const parentId = queue.shift()!;
          for (const [cid, box] of allContainers) {
            if (box.parentItemId === parentId) {
              nestedContainerIds.push(cid);
              for (const [iid, it] of allItems) {
                if (it.containerId === cid) {
                  nestedItemIds.push(iid);
                  queue.push(iid);
                }
              }
            }
          }
        }

        // Insert moved root item with its EXACT original UUID.
        db.inventoryItem.insert({
          ...rootItem,
          containerId: destId,
          equipmentSlot: "",
          x: spot.x,
          y: spot.y,
          rotated: spot.rotated,
        });
        const oldMem = allItemMemberships.get(rootItem.id) as
          | NonNullable<
              ReturnType<Db["inventoryItemMembership"]["itemId"]["find"]>
            >
          | undefined;
        if (oldMem) {
          db.inventoryItemMembership.insert({
            ...oldMem,
            containerId: destId,
            rootContainerId: destScope.rootContainerId,
            rootCharacterId: destScope.rootCharacterId,
            revision: oldMem.revision + 1n,
          });
        }
        const pin = allItemPins.get(rootItem.id);
        if (pin)
          db.inventoryItemPin.insert(
            pin as NonNullable<
              ReturnType<Db["inventoryItemPin"]["itemId"]["find"]>
            >,
          );
        const we = allWeaponEnergy.get(rootItem.id);
        if (we)
          db.weaponEnergy.insert(
            we as NonNullable<ReturnType<Db["weaponEnergy"]["itemId"]["find"]>>,
          );

        for (const ncid of nestedContainerIds) {
          const box = allContainers.get(ncid);
          if (box)
            db.inventoryContainer.insert(
              box as NonNullable<
                ReturnType<Db["inventoryContainer"]["id"]["find"]>
              >,
            );
          const oldNestedScope = allContainerScopes.get(ncid) as
            | NonNullable<
                ReturnType<Db["inventoryContainerScope"]["containerId"]["find"]>
              >
            | undefined;
          if (oldNestedScope) {
            db.inventoryContainerScope.insert({
              ...destScope,
              containerId: ncid,
              rootContainerId: destScope.rootContainerId,
              rootCharacterId: destScope.rootCharacterId,
              revision: oldNestedScope.revision + 1n,
            });
          }
        }
        for (const niid of nestedItemIds) {
          const it = allItems.get(niid);
          if (it)
            db.inventoryItem.insert(
              it as NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>,
            );
          const nmem = allItemMemberships.get(niid) as
            | NonNullable<
                ReturnType<Db["inventoryItemMembership"]["itemId"]["find"]>
              >
            | undefined;
          if (nmem) {
            db.inventoryItemMembership.insert({
              ...nmem,
              rootContainerId: destScope.rootContainerId,
              rootCharacterId: destScope.rootCharacterId,
              revision: nmem.revision + 1n,
            });
          }
          const npin = allItemPins.get(niid);
          if (npin)
            db.inventoryItemPin.insert(
              npin as NonNullable<
                ReturnType<Db["inventoryItemPin"]["itemId"]["find"]>
              >,
            );
          const nwe = allWeaponEnergy.get(niid);
          if (nwe)
            db.weaponEnergy.insert(
              nwe as NonNullable<
                ReturnType<Db["weaponEnergy"]["itemId"]["find"]>
              >,
            );
        }

        placed = true;
        break;
      }
      if (!placed) {
        fail(
          `Could not fit ${labelForItem(rootItem.definitionId)} into remaining ship storage`,
        );
      }
    }
  }

  // Re-seat aboard crew: keep exact standing coordinates if walkable, or spawn if chosen.
  for (const person of crew) {
    const needsSpawn = crewUnplaced.some((u) => u.id === person.id);
    const localX = needsSpawn ? rebuiltInstance.spawnX : person.localX;
    const localY = needsSpawn ? rebuiltInstance.spawnY : person.localY;
    const oldLoc = oldLocations.get(person.id);
    const locRow = {
      characterId: person.id,
      visitId: ctx.newUuidV4().toString(),
      instanceId: shipId,
      deckId: deck.id,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      revision: (oldLoc?.revision ?? 0n) + 1n,
    };
    if (db.constructionLocation.characterId.find(person.id))
      db.constructionLocation.characterId.update(locRow);
    else db.constructionLocation.insert(locRow);

    const oldAdm = oldAdmissions.get(person.id);
    const admRow = {
      characterId: person.id,
      owner: person.owner,
      shipId,
      systemId: motion.systemId,
      revision: (oldAdm?.revision ?? 0n) + 1n,
    };
    if (db.worldAdmission.characterId.find(person.id))
      db.worldAdmission.characterId.update(admRow);
    else db.worldAdmission.insert(admRow);

    const oldInp = oldInputs.get(person.id);
    const inpRow = {
      characterId: person.id,
      sequence: oldInp?.sequence ?? 0n,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      sprint: false,
      walkOwedMicros: 0n,
      walkDueMicros: 0n,
      walkFloorId: "",
    };
    if (db.input.characterId.find(person.id))
      db.input.characterId.update(inpRow);
    else db.input.insert(inpRow);

    commitFlightCharacter(
      ctx,
      {
        ...db.character.id.find(person.id)!,
        shipId,
        localX,
        localY,
        sprinting: false,
      },
      (row) => saveCharacter(ctx, row),
    );
    clearControls(ctx, person.id);
    const invState = db.inventoryState.characterId.find(person.id);
    if (invState) {
      db.inventoryState.characterId.update({
        ...invState,
        revision: invState.revision + 1n,
      });
    }
  }

  restoreRounds(ctx, shipId, rounds);
  markShipFlightDirty(ctx, shipId);
  markShipSystemsDirty(ctx, shipId, "refit");
  return {
    afterRevision: String(nextRevision),
    afterSha256: template.snapshot.sha256,
  };
}
