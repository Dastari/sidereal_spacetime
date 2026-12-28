import { gridChanged } from "./factory-batch-events";
/**
 * Server-authoritative multi-size cargo containers & cross-container transfers (#186).
 *
 * Enforces ship owner / active `ship_inventory_grant` crew ACLs, deterministic deck
 * grid bounds & AABB non-overlap, slot/mass/stacking capacity, UUID preservation on
 * moves, CAS expected revisions, and `operationId` idempotency receipts.
 */
import { needRoomFor, onShipsOf } from "./player-shares";
import { footprint, walksOf } from "@sidereal/sim/factory-overhead";
import { layoutOf } from "./factory-floor-space";
import { holdLift, holdTrip, holdMotion } from "@sidereal/sim/crane";
import { CRANE_CLEAR_M } from "@sidereal/sim/crane-work";

import { shipToPlanMetres } from "@sidereal/sim/prefab-deck-objects";
import { prefabPowerReady } from "./ship-power";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { carryLimitOf } from "./ability-state";
import type world from "./index";
import { reservedPartBoxes } from "./boxed-part";
import { clean } from "./plain-text";
import { activeCharacterFor } from "./active-character";
import {
  CARGO_STANDING_OFFSET_M,
  effectiveDeckClearHeightM,
  cargoContainerSpec,
  cargoFootprintForRotation,
  crateNames,
  freeCrateName,
  hasClearCargoApproachToFootprint,
  hasClearDeckSightline,
  isPlayerCargoSizeClass,
  pointToPolygonDistance,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
  validateCargoTransfer,
  verticallyDisjointCargoObstacleIds,
  type CargoTransferContainerState,
  type CargoTransferItemState,
  type DeckCargoGridBounds,
} from "@sidereal/sim/cargo-containers";
import { isMachineBox } from "@sidereal/sim/machine-box";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import { placeAtStorage, showPassing } from "./crew-work";
import { qualifyCargoAccessPoint } from "./scoped-inventory";
import { entryStandingRoom } from "./crate-ways";
import { shipPrefabBinding } from "./ship-logic";
import { resolveInteriorVisibility } from "./interior-visibility";
import { itemDefinitions } from "./item-definitions";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import {
  forgetStackMarks,
  keepStackMarks,
  restrictedSource,
  stackMark,
} from "./stack-marks";
import { bindPickedUp, requireBoundMove } from "./item-binding";
import { isGuestShip, isSuitLocker, OWNER_ONLY } from "./owners-storage";
import {
  CRATE_IN_BEAM,
  CRATE_SEALED,
  crateInStationBeam,
  crateSealed,
  inSomeonesArms,
  placeKeptForBeam,
} from "./cargo-in-beam";
import { clearAim } from "./combat";
import { beforeCrateChange } from "./factory-lines";
import { recordItemMove } from "./lifecycle";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
export { shipCargoContainerProjection } from "./cargo-containers-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type CargoRow = NonNullable<ReturnType<Db["shipCargoContainer"]["id"]["find"]>>;
type ContainerRow = NonNullable<
  ReturnType<Db["inventoryContainer"]["id"]["find"]>
>;
type ItemRow = NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>;

export const MAX_CONTAINERS_PER_SHIP = 64;
const MAX_RECEIPTS_PER_ACTOR = 128;
const MAX_LABEL_LENGTH = 48;
const MAX_NESTING_DEPTH = 6;
const DEFAULT_DECK_BOUNDS: DeckCargoGridBounds = {
  minX: 0,
  minY: 0,
  maxX: 16,
  maxY: 16,
};

function fail(message: string): never {
  throw new SenderError(message);
}

export function connectedActor(
  ctx: Pick<Context, "db" | "sender">,
): CharacterRow {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) fail("Connected character required");
  return actor;
}

function validOperationId(operationId: string) {
  if (!/^[A-Za-z0-9:_-]{1,96}$/.test(operationId))
    fail("Invalid cargo operation ID");
}

function checkCargoReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  request: string,
): { id: string; replay: boolean } {
  validOperationId(operationId);
  const id = JSON.stringify([actorId, operationId]);
  const prior = ctx.db.shipCargoReceipt.id.find(id);
  if (prior) {
    if (prior.request !== request)
      fail("Operation ID reused with a different request");
    return { id, replay: true };
  }
  return { id, replay: false };
}

function writeCargoReceipt(
  ctx: Context,
  id: string,
  actorId: string,
  operationId: string,
  request: string,
  containerId: string,
  revision: bigint,
) {
  const receipts = [...ctx.db.shipCargoReceipt.by_actor.filter(actorId)].sort(
    (a, b) => (a.createdMicros < b.createdMicros ? -1 : 1),
  );
  while (receipts.length >= MAX_RECEIPTS_PER_ACTOR)
    ctx.db.shipCargoReceipt.id.delete(receipts.shift()!.id);
  ctx.db.shipCargoReceipt.insert({
    id,
    actorId,
    operationId,
    request,
    containerId,
    revision,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function hasActiveInventoryGrant(
  ctx: ReadContext,
  shipId: string,
  actor: Pick<CharacterRow, "id">,
  nowMicros: bigint,
  /** Whose it is: in a world step nobody sends anything. */
  owner = ctx.sender,
): boolean {
  if (!ctx.db.shipInventoryGrant?.by_grantee) return false;
  let count = 0;
  for (const grant of ctx.db.shipInventoryGrant.by_grantee.filter(owner)) {
    if (++count > 128) break;
    if (
      grant.shipId === shipId &&
      grant.granteeOwner.isEqual(owner) &&
      grant.granteeId === actor.id &&
      grant.capability === "inventory.transfer" &&
      !grant.revoked &&
      (nowMicros === 0n || grant.expiresMicros > nowMicros)
    )
      return true;
  }
  return false;
}

/** True if the sender owns `shipId` or holds an active `ship_inventory_grant` crew ACL for it. */
export function canAccessShipCargo(
  ctx: ReadContext,
  shipId: string,
  actor: Pick<CharacterRow, "id">,
  nowMicros = 0n,
): boolean {
  const ship = ctx.db.ship.id.find(shipId);
  if (!ship) return false;
  if (ship.owner.isEqual(ctx.sender)) return true;
  return hasActiveInventoryGrant(ctx, shipId, actor, nowMicros);
}

/** True if `actor` owns `shipId` or holds an active `ship_inventory_grant` crew ACL for it.
 * Safe to call inside scheduled world ticks where `ctx.sender` is the module identity. */
export function canCharacterAccessShipCargo(
  ctx: ReadContext,
  shipId: string,
  actor: Pick<CharacterRow, "id" | "owner">,
  nowMicros = 0n,
): boolean {
  const ship = ctx.db.ship.id.find(shipId);
  if (!ship) return false;
  if (ship.owner.isEqual(actor.owner)) return true;
  return hasActiveInventoryGrant(ctx, shipId, actor, nowMicros, actor.owner);
}

/** The crates of a ship that stand on something, not those that somebody carries. */
export const standingCrates = (ctx: Pick<ReadContext, "db">, shipId: string) =>
  [...ctx.db.shipCargoContainer.by_ship.filter(shipId)].filter(
    ({ id }) => !inSomeonesArms(ctx.db, id),
  );

/** Derive integer cell bounds for placing cargo containers on a ship deck. */
export function deckCargoGridBounds(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  deckId: string,
): DeckCargoGridBounds {
  const binding = ctx.db.constructionInstance
    ? shipPrefabBinding(ctx.db, shipId)
    : null;
  if (!binding) return DEFAULT_DECK_BOUNDS;
  const decks = ctx.db.constructionDeck?.by_instance
    ? [...ctx.db.constructionDeck.by_instance.filter(shipId)]
    : [];
  const deck = decks.find((d) => d.id === deckId);
  const deckIndex = deck ? Math.max(0, Math.round(deck.elevation / 3)) : 0;
  const rooms = binding.doc.rooms.filter((r) => r.deck === deckIndex);
  const pool = rooms.length > 0 ? rooms : binding.doc.rooms;
  if (pool.length === 0) return DEFAULT_DECK_BOUNDS;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const room of pool) {
    minX = Math.min(minX, Math.floor(room.rect[0]));
    minY = Math.min(minY, Math.floor(room.rect[1]));
    maxX = Math.max(maxX, Math.ceil(room.rect[2]));
    maxY = Math.max(maxY, Math.ceil(room.rect[3]));
  }
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    minX >= maxX ||
    minY >= maxY
  )
    return DEFAULT_DECK_BOUNDS;
  return { minX, minY, maxX, maxY };
}

export function validateDeckForShip(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  deckId: string,
) {
  if (!/^[A-Za-z0-9:_-]{1,64}$/.test(deckId)) fail("Invalid deck ID");
  if (!ctx.db.constructionDeck?.by_instance) return;
  const decks = [...ctx.db.constructionDeck.by_instance.filter(shipId)];
  if (decks.length > 0 && !decks.some((d) => d.id === deckId))
    fail("Deck does not belong to target ship");
}

export function deckClearHeightM(
  ctx: Pick<ReadContext, "db">,
  deckId: string,
): number {
  const deck = ctx.db.constructionDeck?.id.find(deckId);
  const isPrefab = Boolean(
    deck?.instanceId &&
    ctx.db.constructionInstance &&
    shipPrefabBinding(ctx.db, deck.instanceId),
  );
  return effectiveDeckClearHeightM(deck?.ceiling, isPrefab);
}

export function resolveShipLocalCargoPlacement(
  ctx: Pick<ReadContext, "db">,
  args: {
    containerId?: string;
    shipId: string;
    deckId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    baseZM: number;
    heightM: number;
    quarterTurns: number;
    existingOnDeck: readonly {
      id: string;
      sizeClass: string;
      baseZM?: number;
    }[];
  },
): {
  centreM: readonly [number, number];
  accessPointM: readonly [number, number, number];
  instanceRevision: bigint;
} {
  const binding = ctx.db.constructionInstance
    ? shipPrefabBinding(ctx.db, args.shipId)
    : null;
  const prefabOriginM = binding ? prefabOrigin(binding.doc) : undefined;
  const deck = ctx.db.constructionDeck?.id.find(args.deckId);
  const supportHeightM = (deck?.elevation ?? 0) + CARGO_STANDING_OFFSET_M;
  const projected = projectCargoFootprintToShipLocal({
    x: args.x,
    y: args.y,
    width: args.width,
    height: args.height,
    quarterTurns: args.quarterTurns,
    prefabOriginM,
  });

  const instance = ctx.db.constructionInstance?.id.find(args.shipId);
  if (instance && deck) {
    for (const line of ctx.db.factoryLine?.by_instance.filter(instance.id) ??
      []) {
      if (line.deckId !== args.deckId) continue;
      const xs = projected.polygonM.map(([x]) => x - line.x),
        ys = projected.polygonM.map(([, y]) => y - line.y);
      for (const g of walksOf(layoutOf(line.layoutJson).layout)) {
        const b = footprint(g);
        if (
          Math.min(...xs) < b.x1 &&
          Math.max(...xs) > b.x0 &&
          Math.min(...ys) < b.y1 &&
          Math.max(...ys) > b.y0
        )
          fail("Keep the stairs and their approach clear.");
      }
    }
    const frame = constructionCollision(ctx, instance, args.deckId);
    const protectedSegments = [
      ...constructionProtectedOpenings(instance, args.deckId),
      // The outer doors of a prefab are all on its lowest deck.
      ...(binding && !deck.elevation
        ? binding.eva.entries.map(entryStandingRoom)
        : []),
    ];
    const crewPositionsM: [number, number][] = [];
    if (ctx.db.character?.by_ship && ctx.db.constructionLocation?.characterId) {
      for (const c of ctx.db.character.by_ship.filter(args.shipId)) {
        const loc = ctx.db.constructionLocation.characterId.find(c.id);
        if (loc?.instanceId === args.shipId && loc.deckId === args.deckId) {
          crewPositionsM.push([c.localX, c.localY]);
          if (crewPositionsM.length >= 128) break;
        }
      }
    }
    const ignoreObstacleIds = verticallyDisjointCargoObstacleIds({
      containerId: args.containerId,
      deckId: args.deckId,
      baseZM: args.baseZM,
      heightM: args.heightM,
      existing: args.existingOnDeck,
    });
    const deckValidation = validateCargoDeckPlacement({
      containerId: args.containerId,
      ignoreObstacleIds,
      cellPolygonM: projected.cellPolygonM,
      polygonM: projected.polygonM,
      approachesM: projected.approachesM,
      frame,
      supportHeightM,
      crewPositionsM,
      protectedSegments,
    });
    if (!deckValidation.ok) fail(deckValidation.message);
    return {
      centreM: projected.centreM,
      accessPointM: deckValidation.accessPointM,
      instanceRevision: instance.revision,
    };
  }

  const fallback = projected.approachesM[0] ?? projected.centreM;
  return {
    centreM: projected.centreM,
    accessPointM: [fallback[0], fallback[1], supportHeightM],
    instanceRevision: instance?.revision ?? 0n,
  };
}

export function assertPhysicalContainerReachable(
  ctx: Pick<ReadContext, "db">,
  actor: CharacterRow,
  access: ResolvedContainerAccess,
) {
  if (access.kind === "personal") return;
  const instance = ctx.db.constructionInstance?.id.find(access.shipId);
  if (!instance) return;
  const scope = ctx.db.inventoryContainerScope?.containerId.find(
    access.container.id,
  );
  if (!scope || scope.lifecycle !== "active" || scope.rootKind !== "instance")
    fail("Active ship container scope required");
  if (scope.instanceId !== instance.id)
    fail("Container does not belong to current ship instance");
  const visit = ctx.db.constructionLocation?.characterId.find(actor.id);
  if (
    !visit ||
    visit.instanceId !== instance.id ||
    visit.deckId !== scope.deckId ||
    actor.shipId !== instance.id
  )
    fail("Board the ship deck to access this cargo container");
  if (
    ctx.db.couchSeat?.characterId.find(actor.id) ||
    ctx.db.evaBody?.characterId.find(actor.id) ||
    ctx.db.station?.shipId.find(actor.shipId)?.occupantId === actor.id
  )
    fail("Stand on supported deck before accessing cargo");
  const deck = ctx.db.constructionDeck?.id.find(scope.deckId);
  const supportHeightM = (deck?.elevation ?? 0) + CARGO_STANDING_OFFSET_M;
  const frame: DeckCollisionFrame = constructionCollision(
    ctx,
    instance,
    scope.deckId,
  );
  if (
    !canOccupyDeck(
      frame,
      {
        shipId: instance.id,
        deckId: scope.deckId,
        position: [actor.localX, actor.localY],
      },
      0.3,
    )
  )
    fail("Stand on clear supported deck before accessing cargo");

  const geometry = {
    instanceRevision: instance.revision,
    frame,
    supportHeightAt: () => supportHeightM,
  };

  // Evaluate all clear standing approaches for placed multi-size crates (or stored
  // access point for built-in storage sockets) so players can reach any open side
  // while enforcing direct footprint reachM and unobstructed deck/bulkhead sightlines.
  const candidates: (readonly [number, number, number])[] = [];
  let projectedForCargo:
    | {
        readonly centreM: readonly [number, number];
        readonly polygonM: readonly (readonly [number, number])[];
        readonly disjointIds: readonly string[];
      }
    | undefined;
  if (access.cargoRow) {
    const spec = cargoContainerSpec(access.cargoRow.sizeClass);
    const size =
      spec && cargoFootprintForRotation(spec, access.cargoRow.quarterTurns);
    if (spec && size) {
      const binding = shipPrefabBinding(ctx.db, access.shipId);
      const projected = projectCargoFootprintToShipLocal({
        x: access.cargoRow.x,
        y: access.cargoRow.y,
        width: size.width,
        height: size.height,
        quarterTurns: access.cargoRow.quarterTurns,
        prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
      });
      const existingOnDeck = [
        ...ctx.db.shipCargoContainer.by_ship.filter(access.shipId),
      ].filter((c) => c.deckId === access.cargoRow!.deckId);
      const disjointIds = verticallyDisjointCargoObstacleIds({
        containerId: access.cargoRow.id,
        deckId: access.cargoRow.deckId,
        baseZM: access.cargoRow.baseZM ?? 0,
        heightM: spec.heightM,
        existing: existingOnDeck,
      });
      projectedForCargo = {
        centreM: projected.centreM,
        polygonM: projected.polygonM,
        disjointIds,
      };
      for (const [ax, ay] of projected.approachesM)
        candidates.push([ax, ay, supportHeightM]);
    }
  }
  candidates.push([scope.accessX, scope.accessY, scope.accessZ]);

  const footprintDistanceM = projectedForCargo
    ? pointToPolygonDistance(
        [actor.localX, actor.localY],
        projectedForCargo.polygonM,
      )
    : 0;

  let hasQualified = false;
  let reachable = false;
  for (const point of candidates) {
    const okPoint = qualifyCargoAccessPoint(
      {
        kind: "instance",
        instanceId: scope.instanceId,
        deckId: scope.deckId,
        placedObjectId: scope.placedObjectId,
        instanceRevision: scope.instanceRevision,
        accessPointM: point,
      },
      geometry,
    );
    if (!okPoint) continue;
    if (
      projectedForCargo &&
      !hasClearCargoApproachToFootprint(
        frame,
        [point[0], point[1]],
        projectedForCargo.centreM,
        projectedForCargo.disjointIds,
      )
    )
      continue;
    hasQualified = true;
    if (footprintDistanceM > SCOPED_INVENTORY_LIMITS.reachM + 1e-6) continue;
    const dist = Math.hypot(
      actor.localX - point[0],
      actor.localY - point[1],
      supportHeightM - point[2],
    );
    if (dist > SCOPED_INVENTORY_LIMITS.reachM + 1e-6) continue;
    if (
      !hasClearDeckSightline(
        frame,
        [actor.localX, actor.localY],
        [point[0], point[1]],
      )
    )
      continue;
    reachable = true;
    break;
  }
  if (!hasQualified) fail("Cargo container has no clear standing access");
  if (!reachable) fail("Move within reach and clear line of sight of cargo");
}

function maybeMarkShipFlightDirty(ctx: Context, shipId: string) {
  if (shipId && ctx.db.constructionFlightBinding)
    markShipFlightDirty(ctx, shipId);
}

function maybeMarkCharacterFlightDirty(ctx: Context, characterId: string) {
  if (characterId && ctx.db.constructionFlightBinding)
    markCharacterFlightDirty(ctx, characterId);
}

export interface PlaceCargoContainerArgs {
  shipId: string;
  deckId: string;
  sizeClass: string;
  x: number;
  y: number;
  quarterTurns: number;
  label: string;
  expectedRevision: bigint;
  operationId: string;
}

/** Place a new multi-size cargo container onto a ship deck (ACL + bounds + non-overlap + CAS + idempotent). */
export function placeCargoContainer(
  ctx: Context,
  args: PlaceCargoContainerArgs,
) {
  const actor = connectedActor(ctx);
  const label = clean(args.label);
  if (label.length > MAX_LABEL_LENGTH)
    fail(
      `Cargo container label must be at most ${MAX_LABEL_LENGTH} characters`,
    );
  const request = JSON.stringify([
    "place-cargo-container-v1",
    args.shipId,
    args.deckId,
    args.sizeClass,
    args.x,
    args.y,
    args.quarterTurns,
    label,
    args.expectedRevision.toString(),
  ]);
  const receipt = checkCargoReceipt(ctx, actor.id, args.operationId, request);
  if (receipt.replay) return;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const ship = ctx.db.ship.id.find(args.shipId);
  if (!ship || !canAccessShipCargo(ctx, args.shipId, actor, now))
    fail("Ship cargo access denied");
  if (ship.revision !== args.expectedRevision)
    fail("Ship revision conflict: reload current ship state");
  validateDeckForShip(ctx, args.shipId, args.deckId);

  const existingOnShip = [
    ...ctx.db.shipCargoContainer.by_ship.filter(args.shipId),
  ];
  if (existingOnShip.length >= MAX_CONTAINERS_PER_SHIP)
    fail("Per-ship cargo container capacity reached");
  const totalCount =
    typeof ctx.db.shipCargoContainer.count === "function"
      ? ctx.db.shipCargoContainer.count()
      : BigInt([...ctx.db.shipCargoContainer.iter()].length);
  needRoomFor("crates", totalCount, () =>
    onShipsOf(ctx.db, ship.owner, (id) =>
      ctx.db.shipCargoContainer.by_ship.filter(id),
    ),
  );
  const standing = standingCrates(ctx, args.shipId);

  if (!isPlayerCargoSizeClass(args.sizeClass))
    fail(`Unknown cargo container size class: ${args.sizeClass}`);
  const bounds = deckCargoGridBounds(ctx, args.shipId, args.deckId);
  const validation = validateCargoGridPlacement({
    deckId: args.deckId,
    sizeClass: args.sizeClass,
    x: args.x,
    y: args.y,
    quarterTurns: args.quarterTurns,
    bounds,
    existing: standing,
    deckClearHeightM: deckClearHeightM(ctx, args.deckId),
  });
  if (!validation.ok) fail(validation.message);
  if (placeKeptForBeam(ctx.db, args.shipId, args.deckId, validation.footprint))
    fail(CRATE_IN_BEAM);

  const projected = resolveShipLocalCargoPlacement(ctx, {
    shipId: args.shipId,
    deckId: args.deckId,
    x: validation.footprint.x,
    y: validation.footprint.y,
    width: validation.footprint.width,
    height: validation.footprint.height,
    baseZM: validation.baseZM,
    heightM: validation.spec.heightM,
    quarterTurns: args.quarterTurns,
    existingOnDeck: standing.filter((c) => c.deckId === args.deckId),
  });

  const containerId = ctx.newUuidV4().toString();
  const displayLabel = freeCrateName(
    label || validation.spec.displayName,
    new Set(crateNames(existingOnShip).values()),
  );
  const nextShipRevision = ship.revision + 1n;

  ctx.db.shipCargoContainer.insert({
    id: containerId,
    shipId: args.shipId,
    deckId: args.deckId,
    sizeClass: validation.spec.sizeClass,
    x: validation.footprint.x,
    y: validation.footprint.y,
    baseZM: validation.baseZM,
    quarterTurns: args.quarterTurns,
    label: displayLabel,
    revision: 1n,
    updatedMicros: now,
  });
  ctx.db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: displayLabel,
    width: validation.spec.gridWidth,
    height: validation.spec.gridHeight,
    maxMassKg: validation.spec.maxMassKg,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: args.shipId,
    localX: projected.centreM[0],
    localY: projected.centreM[1],
    carried: false,
  });
  if (ctx.db.inventoryContainerScope) {
    ctx.db.inventoryContainerScope.insert({
      containerId,
      rootContainerId: containerId,
      revision: 1n,
      rootKind: "instance",
      rootCharacterId: "",
      instanceId: args.shipId,
      deckId: args.deckId,
      placedObjectId: `cargo:${containerId}`,
      instanceRevision: projected.instanceRevision,
      definitionRevision: `cargo-container:${validation.spec.sizeClass}`,
      accessX: projected.accessPointM[0],
      accessY: projected.accessPointM[1],
      accessZ: projected.accessPointM[2],
      lifecycle: "active",
    });
  }
  ctx.db.ship.id.update({ ...ship, revision: nextShipRevision });
  gridChanged(ctx, args.shipId);
  maybeMarkShipFlightDirty(ctx, args.shipId);
  writeCargoReceipt(
    ctx,
    receipt.id,
    actor.id,
    args.operationId,
    request,
    containerId,
    1n,
  );
}

export interface MoveCargoContainerArgs {
  containerId: string;
  deckId: string;
  x: number;
  y: number;
  quarterTurns: number;
  expectedRevision: bigint;
  operationId: string;
}

export function effectiveCargoRevision(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
  cargoRevision: bigint,
): bigint {
  const scopeRev =
    ctx.db.inventoryContainerScope?.containerId.find(containerId)?.revision;
  return scopeRev !== undefined && scopeRev > cargoRevision
    ? scopeRev
    : cargoRevision;
}

/** Relocate or rotate an existing cargo container, preserving its UUID and contents. */
/** Where a crate stands now, in its own row and in those of its storage. */
function writeCargoPlace(
  ctx: Context,
  row: CargoRow,
  projected: ReturnType<typeof resolveShipLocalCargoPlacement>,
) {
  ctx.db.shipCargoContainer.id.update(row);
  const backing = ctx.db.inventoryContainer.id.find(row.id);
  if (backing)
    ctx.db.inventoryContainer.id.update({
      ...backing,
      localX: projected.centreM[0],
      localY: projected.centreM[1],
    });
  const scope = ctx.db.inventoryContainerScope?.containerId.find(row.id);
  if (scope)
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      deckId: row.deckId,
      instanceRevision: projected.instanceRevision,
      accessX: projected.accessPointM[0],
      accessY: projected.accessPointM[1],
      accessZ: projected.accessPointM[2],
      revision: row.revision,
    });
}

/** The server moves these crates of one deck together by whole half metres of the
 * plan, stacks as they are, under the rules of a crate that a person moves. */
export function shiftCargoContainers(
  ctx: Context,
  crates: readonly CargoRow[],
  [dx, dy]: readonly [number, number],
) {
  // First all of them, so that none stands in the way of the next.
  const moved = crates.map((row) => ({
    ...row,
    x: row.x + dx,
    y: row.y + dy,
    revision: effectiveCargoRevision(ctx, row.id, row.revision) + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  }));
  for (const row of moved) ctx.db.shipCargoContainer.id.update(row);
  // The lower ones first: they carry the others.
  moved.sort((a, b) => (a.baseZM ?? 0) - (b.baseZM ?? 0));
  const waiting = new Set(moved.map(({ id }) => id));
  for (const row of moved) {
    waiting.delete(row.id);
    const onDeck = standingCrates(ctx, row.shipId).filter(
      ({ deckId }) => deckId === row.deckId,
    );
    const check = validateCargoGridPlacement({
      ...row,
      containerId: row.id,
      bounds: deckCargoGridBounds(ctx, row.shipId, row.deckId),
      existing: onDeck.filter(({ id }) => !waiting.has(id)),
      deckClearHeightM: deckClearHeightM(ctx, row.deckId),
    });
    if (!check.ok) return fail(check.message);
    if (check.baseZM !== (row.baseZM ?? 0))
      fail("Something stands where a crate should go");
    writeCargoPlace(
      ctx,
      row,
      resolveShipLocalCargoPlacement(ctx, {
        ...check.footprint,
        containerId: row.id,
        shipId: row.shipId,
        deckId: row.deckId,
        baseZM: check.baseZM,
        heightM: check.spec.heightM,
        quarterTurns: row.quarterTurns,
        existingOnDeck: onDeck,
      }),
    );
    gridChanged(ctx, row.shipId);
    maybeMarkShipFlightDirty(ctx, row.shipId);
  }
}

export function moveCargoContainer(ctx: Context, args: MoveCargoContainerArgs) {
  const actor = connectedActor(ctx);
  const request = JSON.stringify([
    "move-cargo-container-v1",
    args.containerId,
    args.deckId,
    args.x,
    args.y,
    args.quarterTurns,
    args.expectedRevision.toString(),
  ]);
  const receipt = checkCargoReceipt(ctx, actor.id, args.operationId, request);
  if (receipt.replay) return;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const existing = ctx.db.shipCargoContainer.id.find(args.containerId);
  if (!existing) fail("Cargo container not found");
  if (crateInStationBeam(ctx.db, existing.id)) fail(CRATE_IN_BEAM);
  if (!canAccessShipCargo(ctx, existing.shipId, actor, now))
    fail("Ship cargo access denied");
  if (existing.sizeClass === "ship-part-box") {
    if (reservedPartBoxes(ctx.db, existing.shipId).has(existing.id))
      fail("This boxed part is reserved for a station build");
  }
  const currentRevision = effectiveCargoRevision(
    ctx,
    existing.id,
    existing.revision,
  );
  if (currentRevision !== args.expectedRevision)
    fail("Cargo container revision conflict");
  validateDeckForShip(ctx, existing.shipId, args.deckId);

  const existingOnShip = standingCrates(ctx, existing.shipId);
  const bounds = deckCargoGridBounds(ctx, existing.shipId, args.deckId);
  const validation = validateCargoGridPlacement({
    containerId: existing.id,
    deckId: args.deckId,
    sizeClass: existing.sizeClass,
    x: args.x,
    y: args.y,
    quarterTurns: args.quarterTurns,
    bounds,
    existing: existingOnShip,
    deckClearHeightM: deckClearHeightM(ctx, args.deckId),
  });
  if (!validation.ok) fail(validation.message);
  if (
    placeKeptForBeam(ctx.db, existing.shipId, args.deckId, validation.footprint)
  )
    fail(CRATE_IN_BEAM);

  const projected = resolveShipLocalCargoPlacement(ctx, {
    containerId: existing.id,
    shipId: existing.shipId,
    deckId: args.deckId,
    x: validation.footprint.x,
    y: validation.footprint.y,
    width: validation.footprint.width,
    height: validation.footprint.height,
    baseZM: validation.baseZM,
    heightM: validation.spec.heightM,
    quarterTurns: args.quarterTurns,
    existingOnDeck: existingOnShip.filter((c) => c.deckId === args.deckId),
  });

  const nextRevision = currentRevision + 1n;
  // A lift keeps the original placement locked until the load is down. The
  // server, not the UI, selects the crane and reserves both ends of the trip.
  const lift = holdLift(existing.sizeClass, existing, {
    ...args,
    baseZM: validation.baseZM,
  });
  if (
    lift &&
    ctx.db.constructionInstance &&
    shipPrefabBinding(ctx.db, existing.shipId)?.doc.rooms.some(
      (r) => r.tallHold,
    )
  ) {
    if (!prefabPowerReady(ctx, existing.shipId))
      fail("The bridge crane needs ship power");
    if (ctx.db.shipHoldCrane.shipId.find(existing.shipId))
      fail("The bridge crane is busy");
    const { x, y, width, height } = validation.footprint;
    ctx.db.shipHoldCrane.insert({
      shipId: existing.shipId,
      containerId: existing.id,
      deckId: args.deckId,
      x,
      y,
      width,
      height,
      baseZM: validation.baseZM,
      startMicros: now,
      pausedMicros: 0n,
    });
    ctx.db.shipCargoContainer.id.update({
      ...existing,
      revision: nextRevision,
      updatedMicros: now,
    });
  } else {
    writeCargoPlace(
      ctx,
      {
        ...existing,
        deckId: args.deckId,
        x: validation.footprint.x,
        y: validation.footprint.y,
        baseZM: validation.baseZM,
        quarterTurns: args.quarterTurns,
        revision: nextRevision,
        updatedMicros: now,
      },
      projected,
    );
    gridChanged(ctx, existing.shipId);
    maybeMarkShipFlightDirty(ctx, existing.shipId);
  }
  writeCargoReceipt(
    ctx,
    receipt.id,
    actor.id,
    args.operationId,
    request,
    existing.id,
    nextRevision,
  );
}

type ResolvedContainerKind = "personal" | "ship" | "cargo";

interface ResolvedContainerAccess {
  kind: ResolvedContainerKind;
  container: ContainerRow;
  shipId: string;
  ownerCharacterId: string;
  carried: boolean;
  revision: bigint;
  cargoRow?: CargoRow;
  slotCount?: number;
}

function isPersonalContainerCarried(
  ctx: Pick<ReadContext, "db">,
  container: ContainerRow,
  depth = 0,
): boolean {
  if (depth > MAX_NESTING_DEPTH) return false;
  if (!container.parentItemId) return container.carried;
  const parentItem = ctx.db.inventoryItem.id.find(container.parentItemId);
  if (!parentItem) return false;
  if (parentItem.equipmentSlot) return true;
  const parentContainer = ctx.db.inventoryContainer.id.find(
    parentItem.containerId,
  );
  return parentContainer
    ? isPersonalContainerCarried(ctx, parentContainer, depth + 1)
    : false;
}

export function resolveContainerAccess(
  ctx: ReadContext,
  actor: CharacterRow,
  containerId: string,
  nowMicros: bigint,
): ResolvedContainerAccess {
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container) fail("Container not found");

  const cargoRow = ctx.db.shipCargoContainer?.id.find(containerId);
  if (cargoRow) {
    if (!canAccessShipCargo(ctx, cargoRow.shipId, actor, nowMicros))
      fail("Cargo container access denied");
    if (crateInStationBeam(ctx.db, cargoRow.id)) fail(CRATE_IN_BEAM);
    if (cargoRow.sizeClass === "ship-part-box")
      fail("Fit this boxed part with Build on this station");
    if (crateSealed(ctx.db, cargoRow.id)) fail(CRATE_SEALED);
    const spec = cargoContainerSpec(cargoRow.sizeClass);
    return {
      kind: "cargo",
      container,
      shipId: cargoRow.shipId,
      ownerCharacterId: "",
      carried: false,
      revision: effectiveCargoRevision(ctx, cargoRow.id, cargoRow.revision),
      cargoRow,
      slotCount:
        spec?.freightKind === "dry"
          ? container.width * container.height
          : spec?.slotCount,
    };
  }

  const scope = ctx.db.inventoryContainerScope?.containerId.find(containerId);
  const isShipScoped =
    scope?.rootKind === "instance" ||
    (!container.characterId && !!container.shipId);
  if (isShipScoped) {
    const shipId = scope?.instanceId || container.shipId;
    if (!shipId || !canAccessShipCargo(ctx, shipId, actor, nowMicros))
      fail("Ship container access denied");
    if (
      isGuestShip(ctx, shipId) &&
      isSuitLocker(ctx, scope?.rootContainerId ?? containerId)
    )
      fail(OWNER_ONLY);
    return {
      kind: "ship",
      container,
      shipId,
      ownerCharacterId: "",
      carried: false,
      revision: scope?.revision ?? 1n,
    };
  }

  // Personal container: must belong exclusively to the acting character.
  if (container.characterId !== actor.id)
    fail("Personal container access denied");
  const state = ctx.db.inventoryState?.characterId.find(actor.id);
  const revision = scope?.revision ?? state?.revision ?? 1n;
  return {
    kind: "personal",
    container,
    shipId: "",
    ownerCharacterId: actor.id,
    carried: isPersonalContainerCarried(ctx, container),
    revision,
  };
}

function containerItems(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
): ItemRow[] {
  return [...ctx.db.inventoryItem.by_container.filter(containerId)].filter(
    (item) => !item.equipmentSlot,
  );
}

function childContainersOf(
  ctx: Pick<ReadContext, "db">,
  parentItemId: string,
): ContainerRow[] {
  return [...ctx.db.inventoryContainer.by_parent_item.filter(parentItemId)];
}

function nestedMassOfItem(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  itemId: string,
  depth = 0,
): number {
  if (depth > MAX_NESTING_DEPTH) fail("Container nesting limit exceeded");
  let mass = 0;
  for (const child of childContainersOf(ctx, itemId)) {
    if (child.kind === "liquid") {
      mass +=
        child.amountLitres *
        (LIQUID_DENSITY_KG_PER_LITRE[child.liquidType] ?? 0);
      continue;
    }
    for (const item of containerItems(ctx, child.id)) {
      const def = defs.item(item);
      const qty = item.quantity ?? 1;
      mass +=
        def.massKg * qty + nestedMassOfItem(ctx, defs, item.id, depth + 1);
    }
  }
  return mass;
}

export function buildContainerState(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  access: ResolvedContainerAccess,
): CargoTransferContainerState {
  const items: CargoTransferItemState[] = containerItems(
    ctx,
    access.container.id,
  ).map((item) => {
    const def = defs.item(item);
    return {
      id: item.id,
      definitionId: item.definitionId,
      grade: item.grade ?? 1,
      x: item.x,
      y: item.y,
      rotated: item.rotated,
      quantity: item.quantity ?? 1,
      width: def.width,
      height: def.height,
      unitMassKg: def.massKg,
      nestedMassKg: nestedMassOfItem(ctx, defs, item.id),
      maxStack: def.maxStack ?? 1,
      mark: stackMark(ctx, item.id),
    };
  });
  return {
    id: access.container.id,
    kind: access.container.kind,
    width: access.container.width,
    height: access.container.height,
    maxMassKg: access.container.maxMassKg,
    slotCount: access.slotCount,
    items,
  };
}

function currentCarriedMassKg(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  characterId: string,
): number {
  let total = 0;
  const containers = [
    ...ctx.db.inventoryContainer.by_character.filter(characterId),
  ];
  const pockets = containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  if (pockets) {
    for (const item of containerItems(ctx, pockets.id)) {
      const def = defs.item(item);
      total +=
        def.massKg * (item.quantity ?? 1) +
        nestedMassOfItem(ctx, defs, item.id);
    }
  }
  for (const item of ctx.db.inventoryItem.by_character.filter(characterId)) {
    if (!item.equipmentSlot) continue;
    const def = defs.item(item);
    total +=
      def.massKg * (item.quantity ?? 1) + nestedMassOfItem(ctx, defs, item.id);
  }
  return total;
}

function collectNestedSubtree(
  ctx: Pick<ReadContext, "db">,
  itemId: string,
  depth = 0,
): { itemIds: string[]; containerIds: string[] } {
  if (depth > MAX_NESTING_DEPTH) fail("Container nesting limit exceeded");
  const itemIds: string[] = [];
  const containerIds: string[] = [];
  for (const child of childContainersOf(ctx, itemId)) {
    containerIds.push(child.id);
    for (const item of containerItems(ctx, child.id)) {
      itemIds.push(item.id);
      const nested = collectNestedSubtree(ctx, item.id, depth + 1);
      itemIds.push(...nested.itemIds);
      containerIds.push(...nested.containerIds);
    }
  }
  return { itemIds, containerIds };
}

export function bumpContainerRevision(
  ctx: Context,
  access: ResolvedContainerAccess,
  nowMicros: bigint,
  bumpedCharacterStates: Set<string>,
): bigint {
  if (access.kind === "cargo" && access.cargoRow) {
    const scope = ctx.db.inventoryContainerScope?.containerId.find(
      access.container.id,
    );
    const nextRev =
      effectiveCargoRevision(
        ctx,
        access.container.id,
        access.cargoRow.revision,
      ) + 1n;
    ctx.db.shipCargoContainer.id.update({
      ...access.cargoRow,
      revision: nextRev,
      updatedMicros: nowMicros,
    });
    if (scope)
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        revision: nextRev,
      });
    gridChanged(ctx, access.cargoRow.shipId);
    return nextRev;
  }
  if (access.kind === "ship") {
    const scope = ctx.db.inventoryContainerScope?.containerId.find(
      access.container.id,
    );
    if (scope) {
      const nextRev = scope.revision + 1n;
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        revision: nextRev,
      });
      return nextRev;
    }
    return access.revision + 1n;
  }
  // Personal container
  const scope = ctx.db.inventoryContainerScope?.containerId.find(
    access.container.id,
  );
  let nextRev = access.revision + 1n;
  if (scope) {
    nextRev = scope.revision + 1n;
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: nextRev,
    });
  }
  if (
    access.ownerCharacterId &&
    !bumpedCharacterStates.has(access.ownerCharacterId)
  ) {
    const state = ctx.db.inventoryState?.characterId.find(
      access.ownerCharacterId,
    );
    if (state) {
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
      if (!scope) nextRev = state.revision + 1n;
    }
    bumpedCharacterStates.add(access.ownerCharacterId);
  }
  return nextRev;
}

export interface TransferBetweenContainersArgs {
  itemId: string;
  sourceContainerId: string;
  destinationContainerId: string;
  quantity: number;
  /** Pass -1 for auto-placement / auto-stacking; >= 0 for explicit grid cell. */
  x: number;
  y: number;
  rotated: boolean;
  expectedSourceRevision: bigint;
  expectedDestinationRevision: bigint;
  operationId: string;
}

/**
 * Atomic move of a full or partial item stack between any two containers (personal,
 * ship-bound, or multi-size cargo), enforcing ACL on both ends, capacity/mass limits,
 * UUID preservation on full moves, CAS revisions and `operationId` idempotency.
 */
export function transferBetweenContainers(
  ctx: Context,
  args: TransferBetweenContainersArgs,
) {
  const actor = connectedActor(ctx);
  const request = JSON.stringify([
    "transfer-between-containers-v1",
    args.itemId,
    args.sourceContainerId,
    args.destinationContainerId,
    args.quantity,
    args.x,
    args.y,
    args.rotated,
    args.expectedSourceRevision.toString(),
    args.expectedDestinationRevision.toString(),
  ]);
  const receipt = checkCargoReceipt(ctx, actor.id, args.operationId, request);
  if (receipt.replay) return;

  if (isMachineBox(args.sourceContainerId))
    fail("Open the machine and take it out there");
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const sourceAccess = resolveContainerAccess(
    ctx,
    actor,
    args.sourceContainerId,
    now,
  );
  const destAccess = resolveContainerAccess(
    ctx,
    actor,
    args.destinationContainerId,
    now,
  );

  if (sourceAccess.revision !== args.expectedSourceRevision)
    fail("Source container revision conflict");
  if (destAccess.revision !== args.expectedDestinationRevision)
    fail("Destination container revision conflict");

  assertPhysicalContainerReachable(ctx, actor, sourceAccess);
  assertPhysicalContainerReachable(ctx, actor, destAccess);
  // This path knows nothing about display slots. `transfer_scoped_cargo_item` and the suit
  // exchange do, so a slotted container only accepts items through them.
  if (
    ctx.db.inventoryContainerSlotPolicy?.containerId.find(
      destAccess.container.id,
    )
  )
    fail("Place items in this container through its equipment slots");
  // A line that fills or empties these crates counts up to now first, and goes on after.
  beforeCrateChange(ctx, [args.sourceContainerId, args.destinationContainerId]);

  const sourceItem = ctx.db.inventoryItem.id.find(args.itemId);
  if (
    !sourceItem ||
    sourceItem.containerId !== sourceAccess.container.id ||
    sourceItem.equipmentSlot
  )
    fail("Item not found in source container");

  requireBoundMove(ctx, actor.id, args.itemId, destAccess.shipId);

  const defs = itemDefinitions(ctx);
  const sourceState = buildContainerState(ctx, defs, sourceAccess);
  const destState = buildContainerState(ctx, defs, destAccess);

  const useExplicitCoords = args.x >= 0 && args.y >= 0;
  const carryCheck =
    sourceAccess.carried !== destAccess.carried
      ? {
          currentCarriedMassKg: currentCarriedMassKg(ctx, defs, actor.id),
          carryLimitKg: carryLimitOf(ctx.db, actor.id),
          sourceCarried: sourceAccess.carried,
          destinationCarried: destAccess.carried,
        }
      : undefined;

  const plan = validateCargoTransfer({
    itemId: args.itemId,
    quantity: args.quantity,
    source: sourceState,
    destination: destState,
    targetX: useExplicitCoords ? args.x : undefined,
    targetY: useExplicitCoords ? args.y : undefined,
    targetRotated: useExplicitCoords ? args.rotated : undefined,
    carryCheck,
  });
  if (!plan.ok) fail(plan.message);

  const destOwnerId = destAccess.ownerCharacterId;
  const destScope = ctx.db.inventoryContainerScope?.containerId.find(
    destAccess.container.id,
  );
  const destRootId = destScope?.rootContainerId ?? destAccess.container.id;
  if (!sourceAccess.carried || !destAccess.carried) {
    const into = !destAccess.carried;
    showPassing(
      ctx,
      actor,
      into ? "give" : "take",
      sourceItem.definitionId,
      placeAtStorage(
        ctx,
        actor,
        into
          ? destRootId
          : (ctx.db.inventoryContainerScope?.containerId.find(
              sourceAccess.container.id,
            )?.rootContainerId ?? sourceAccess.container.id),
      ),
    );
  }

  const clearPersonalReferences = (removedIds: readonly string[]) => {
    if (sourceAccess.kind !== "personal" || destAccess.kind === "personal")
      return;
    if (ctx.db.inventoryHotbar?.by_character) {
      for (const h of ctx.db.inventoryHotbar.by_character.filter(
        sourceAccess.ownerCharacterId,
      ))
        if (removedIds.includes(h.itemId))
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
    }
    if (ctx.db.combatAim) clearAim(ctx, sourceAccess.ownerCharacterId);
  };

  if (plan.mode === "move") {
    // Full stack move: preserve exact item UUID.
    const moved: ItemRow = {
      ...sourceItem,
      characterId: destOwnerId,
      containerId: destAccess.container.id,
      equipmentSlot: "",
      x: plan.placement!.x,
      y: plan.placement!.y,
      rotated: plan.placement!.rotated,
    };
    ctx.db.inventoryItem.id.update(moved);
    if (ctx.db.objectLifecycle)
      recordItemMove(ctx, sourceItem, moved, {
        causationId: `cargo-transfer:${args.operationId}`,
        actorId: actor.id,
      });
    const mem = ctx.db.inventoryItemMembership?.itemId.find(sourceItem.id);
    if (mem)
      ctx.db.inventoryItemMembership.itemId.update({
        ...mem,
        containerId: destAccess.container.id,
        rootContainerId: destRootId,
        rootCharacterId: destOwnerId,
        revision: mem.revision + 1n,
      });

    const nested = collectNestedSubtree(ctx, sourceItem.id);
    for (const nestedItemId of nested.itemIds) {
      const nestedItem = ctx.db.inventoryItem.id.find(nestedItemId);
      if (nestedItem)
        ctx.db.inventoryItem.id.update({
          ...nestedItem,
          characterId: destOwnerId,
        });
      const nestedMem =
        ctx.db.inventoryItemMembership?.itemId.find(nestedItemId);
      if (nestedMem)
        ctx.db.inventoryItemMembership.itemId.update({
          ...nestedMem,
          rootContainerId: destRootId,
          rootCharacterId: destOwnerId,
          revision: nestedMem.revision + 1n,
        });
    }
    for (const nestedContainerId of nested.containerIds) {
      const nestedContainer =
        ctx.db.inventoryContainer.id.find(nestedContainerId);
      if (nestedContainer)
        ctx.db.inventoryContainer.id.update({
          ...nestedContainer,
          characterId: destOwnerId,
          shipId: destAccess.shipId || nestedContainer.shipId,
        });
      const nestedScope =
        ctx.db.inventoryContainerScope?.containerId.find(nestedContainerId);
      if (nestedScope && destScope)
        ctx.db.inventoryContainerScope.containerId.update({
          ...destScope,
          containerId: nestedContainerId,
          rootContainerId: destRootId,
          rootCharacterId: destOwnerId,
          revision: nestedScope.revision + 1n,
        });
    }
    clearPersonalReferences([sourceItem.id, ...nested.itemIds]);
  } else if (plan.mode === "split") {
    // Partial split: decrement source stack (preserving source UUID), mint new split stack UUID.
    ctx.db.inventoryItem.id.update({
      ...sourceItem,
      quantity: plan.remainingSourceQuantity,
    });
    const sourceMem = ctx.db.inventoryItemMembership?.itemId.find(
      sourceItem.id,
    );
    if (sourceMem)
      ctx.db.inventoryItemMembership.itemId.update({
        ...sourceMem,
        revision: sourceMem.revision + 1n,
      });
    const newItemId = ctx.newUuidV4().toString();
    if (ctx.db.inventoryItemPin) {
      const sourcePin = defs.pin(sourceItem);
      const sourceOrigin = ctx.db.inventoryItemPin.itemId.find(
        sourceItem.id,
      )?.source;
      ctx.db.inventoryItemPin.insert({
        itemId: newItemId,
        definitionId: sourceItem.definitionId,
        itemRevision: sourcePin.itemRevision,
        weaponRevision: sourcePin.weaponRevision,
        source:
          sourceOrigin === CRAFTED_ITEM_SOURCE
            ? sourceOrigin
            : (restrictedSource(ctx, sourceItem.id) ?? "split"),
        pinnedMicros: now,
      });
    }
    keepStackMarks(ctx, sourceItem.id, newItemId);
    ctx.db.inventoryItem.insert({
      id: newItemId,
      characterId: destOwnerId,
      definitionId: sourceItem.definitionId,
      grade: sourceItem.grade ?? 1,
      containerId: destAccess.container.id,
      equipmentSlot: "",
      x: plan.placement!.x,
      y: plan.placement!.y,
      rotated: plan.placement!.rotated,
      quantity: plan.destinationQuantity,
    });
    if (ctx.db.inventoryItemMembership)
      ctx.db.inventoryItemMembership.insert({
        itemId: newItemId,
        revision: 1n,
        containerId: destAccess.container.id,
        rootContainerId: destRootId,
        rootCharacterId: destOwnerId,
      });
  } else if (plan.mode === "merge-all") {
    // Full stack merged into destination stack (preserving destination UUID).
    const target = ctx.db.inventoryItem.id.find(plan.mergeTargetItemId!);
    if (!target) fail("Merge target unavailable");
    if (
      ctx.db.inventoryItemPin?.itemId.find(sourceItem.id)?.source ===
      CRAFTED_ITEM_SOURCE
    ) {
      const targetPin = ctx.db.inventoryItemPin.itemId.find(target.id);
      if (targetPin && targetPin.source !== CRAFTED_ITEM_SOURCE)
        ctx.db.inventoryItemPin.itemId.update({
          ...targetPin,
          source: CRAFTED_ITEM_SOURCE,
        });
    }
    ctx.db.inventoryItem.id.update({
      ...target,
      quantity: plan.destinationQuantity,
    });
    ctx.db.inventoryItem.id.delete(sourceItem.id);
    if (ctx.db.inventoryItemMembership?.itemId.find(sourceItem.id))
      ctx.db.inventoryItemMembership.itemId.delete(sourceItem.id);
    if (ctx.db.inventoryItemPin?.itemId.find(sourceItem.id))
      ctx.db.inventoryItemPin.itemId.delete(sourceItem.id);
    forgetStackMarks(ctx, sourceItem.id);
    const targetMem = ctx.db.inventoryItemMembership?.itemId.find(target.id);
    if (targetMem)
      ctx.db.inventoryItemMembership.itemId.update({
        ...targetMem,
        revision: targetMem.revision + 1n,
      });
    clearPersonalReferences([sourceItem.id]);
  } else {
    // Partial stack merged into destination stack (preserving both UUIDs).
    const target = ctx.db.inventoryItem.id.find(plan.mergeTargetItemId!);
    if (!target) fail("Merge target unavailable");
    if (
      ctx.db.inventoryItemPin?.itemId.find(sourceItem.id)?.source ===
      CRAFTED_ITEM_SOURCE
    ) {
      const targetPin = ctx.db.inventoryItemPin.itemId.find(target.id);
      if (targetPin && targetPin.source !== CRAFTED_ITEM_SOURCE)
        ctx.db.inventoryItemPin.itemId.update({
          ...targetPin,
          source: CRAFTED_ITEM_SOURCE,
        });
    }
    ctx.db.inventoryItem.id.update({
      ...sourceItem,
      quantity: plan.remainingSourceQuantity,
    });
    const sourceMem = ctx.db.inventoryItemMembership?.itemId.find(
      sourceItem.id,
    );
    if (sourceMem)
      ctx.db.inventoryItemMembership.itemId.update({
        ...sourceMem,
        revision: sourceMem.revision + 1n,
      });
    ctx.db.inventoryItem.id.update({
      ...target,
      quantity: plan.destinationQuantity,
    });
    const targetMem = ctx.db.inventoryItemMembership?.itemId.find(target.id);
    if (targetMem)
      ctx.db.inventoryItemMembership.itemId.update({
        ...targetMem,
        revision: targetMem.revision + 1n,
      });
  }

  if (!sourceAccess.carried && destAccess.carried && plan.mode === "move")
    bindPickedUp(ctx, actor.id, args.itemId);

  const bumpedStates = new Set<string>();
  const sourceNextRev = bumpContainerRevision(
    ctx,
    sourceAccess,
    now,
    bumpedStates,
  );
  const destNextRev =
    destAccess.container.id === sourceAccess.container.id
      ? sourceNextRev
      : bumpContainerRevision(ctx, destAccess, now, bumpedStates);

  if (sourceAccess.shipId) maybeMarkShipFlightDirty(ctx, sourceAccess.shipId);
  if (destAccess.shipId && destAccess.shipId !== sourceAccess.shipId)
    maybeMarkShipFlightDirty(ctx, destAccess.shipId);
  if (sourceAccess.ownerCharacterId)
    maybeMarkCharacterFlightDirty(ctx, sourceAccess.ownerCharacterId);
  if (
    destAccess.ownerCharacterId &&
    destAccess.ownerCharacterId !== sourceAccess.ownerCharacterId
  )
    maybeMarkCharacterFlightDirty(ctx, destAccess.ownerCharacterId);

  writeCargoReceipt(
    ctx,
    receipt.id,
    actor.id,
    args.operationId,
    request,
    destAccess.container.id,
    destNextRev,
  );
}

/** Filtered public view: only cargo containers on ships the actor owns or holds an active crew ACL for. */
export function ownShipCargoContainers(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];

  const ownedShipIds = new Set<string>();
  const shipIds = new Set<string>();
  let count = 0;
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    if (++count > 64) break;
    ownedShipIds.add(ship.id);
    shipIds.add(ship.id);
  }
  if (ctx.db.shipInventoryGrant?.by_grantee) {
    count = 0;
    for (const grant of ctx.db.shipInventoryGrant.by_grantee.filter(
      ctx.sender,
    )) {
      if (++count > 128) break;
      if (
        grant.granteeOwner.isEqual(ctx.sender) &&
        grant.granteeId === actor.id &&
        grant.capability === "inventory.transfer" &&
        !grant.revoked
      )
        shipIds.add(grant.shipId);
    }
  }

  const eva = ctx.db.evaBody?.characterId?.find(actor.id);
  const actorLoc = ctx.db.constructionLocation?.characterId?.find(actor.id);
  const rows: {
    id: string;
    shipId: string;
    deckId: string;
    sizeClass: string;
    x: number;
    y: number;
    baseZM: number;
    quarterTurns: number;
    label: string;
    gridWidth: number;
    gridHeight: number;
    slotCount: number;
    maxMassKg: number;
    revision: bigint;
    updatedMicros: bigint;
    sealed: boolean;
    lift:
      | {
          x: number;
          y: number;
          baseM: number;
          startMicros: bigint;
          pausedMicros: bigint;
        }
      | undefined;
  }[] = [];
  let emitted = 0;
  for (const shipId of [...shipIds].sort()) {
    const isOwner = ownedShipIds.has(shipId);
    const lift = ctx.db.shipHoldCrane?.shipId.find(shipId);
    let visitorVisibility:
      ReturnType<typeof resolveInteriorVisibility> | undefined;
    let visitorDeckId: string | undefined;
    let prefabOriginM: readonly [number, number] | undefined;
    if (!isOwner) {
      if (eva || actor.shipId !== shipId) continue;
      const instance = ctx.db.constructionInstance?.id?.find(shipId);
      if (instance) {
        if (!actorLoc || actorLoc.instanceId !== shipId) continue;
        const deck = ctx.db.constructionDeck?.id?.find(actorLoc.deckId);
        if (!deck || deck.instanceId !== shipId) continue;
        visitorDeckId = deck.id;
        visitorVisibility = resolveInteriorVisibility(
          ctx,
          actor,
          instance,
          deck,
        );
        const binding = shipPrefabBinding(ctx.db, shipId);
        prefabOriginM = binding ? prefabOrigin(binding.doc) : undefined;
      }
    }
    for (const c of ctx.db.shipCargoContainer.by_ship.filter(shipId)) {
      if (++emitted > 1024) break;
      if (inSomeonesArms(ctx.db, c.id)) continue;
      const spec = cargoContainerSpec(c.sizeClass);
      if (!spec) continue;
      const backing = ctx.db.inventoryContainer?.id?.find(c.id);
      if (visitorVisibility) {
        if (visitorDeckId && c.deckId && c.deckId !== visitorDeckId) continue;
        let cx = backing?.localX;
        let cy = backing?.localY;
        if (
          cx === undefined ||
          cy === undefined ||
          !Number.isFinite(cx) ||
          !Number.isFinite(cy)
        ) {
          const rotated = cargoFootprintForRotation(spec, c.quarterTurns);
          const projected = projectCargoFootprintToShipLocal({
            x: c.x,
            y: c.y,
            width: rotated?.width ?? spec.footprintCellsX,
            height: rotated?.height ?? spec.footprintCellsY,
            quarterTurns: c.quarterTurns,
            prefabOriginM,
          });
          cx = projected.centreM[0];
          cy = projected.centreM[1];
        }
        if (!visitorVisibility.isPointVisible(cx, cy)) continue;
      }
      rows.push({
        id: c.id,
        shipId: c.shipId,
        deckId: c.deckId,
        sizeClass: c.sizeClass,
        x: c.x,
        y: c.y,
        baseZM: c.baseZM ?? 0,
        quarterTurns: c.quarterTurns,
        // Older freight labels included a destination, even for other crew.
        label:
          c.label.startsWith("Sealed crate for ") && crateSealed(ctx.db, c.id)
            ? "Sealed freight crate"
            : c.label,
        gridWidth: backing?.width ?? spec.gridWidth,
        gridHeight: backing?.height ?? spec.gridHeight,
        slotCount:
          backing && spec.freightKind === "dry"
            ? backing.width * backing.height
            : spec.slotCount,
        maxMassKg: backing?.maxMassKg ?? spec.maxMassKg,
        revision: effectiveCargoRevision(ctx, c.id, c.revision),
        updatedMicros: c.updatedMicros,
        sealed: c.sizeClass === "ship-part-box" || crateSealed(ctx.db, c.id),
        lift:
          lift?.containerId === c.id
            ? {
                x: lift.x,
                y: lift.y,
                baseM: lift.baseZM,
                startMicros: lift.startMicros,
                pausedMicros: lift.pausedMicros,
              }
            : undefined,
      });
    }
    if (emitted > 1024) break;
  }
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** One indexed job per busy ship. No moving inventory or writes between
 * stops. An interrupted trip can resume with the very same crate after restart. */
export function stepHoldCranes(ctx: Context, previous?: bigint) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (
    !ctx.db.shipHoldCrane ||
    (previous && previous / 200000n === now / 200000n)
  )
    return;
  for (const job of [...ctx.db.shipHoldCrane.iter()]) {
    const {
      shipId,
      deckId,
      containerId,
      startMicros,
      pausedMicros,
      x,
      y,
      baseZM,
    } = job;
    const crate = ctx.db.shipCargoContainer.id.find(containerId);
    const doc = shipPrefabBinding(ctx.db, shipId)?.doc;
    const trip =
      crate && holdTrip(crate.sizeClass, crate, { x, y, baseM: baseZM });
    if (
      !crate ||
      crate.shipId !== shipId ||
      crate.deckId !== deckId ||
      !trip ||
      !doc?.rooms.some((r) => r.tallHold)
    ) {
      ctx.db.shipHoldCrane.shipId.delete(shipId);
      continue;
    }
    const seconds = Number((pausedMicros || now) - startMicros) / 1e6;
    const probe = [0, 0.4, 0.8]
      .map((a) => holdMotion(trip, seconds + a).pose)
      .filter((p) => p.holds || p.hookM < 2.6);
    const local = shipToPlanMetres(doc);
    const blocked =
      !prefabPowerReady(ctx, shipId) ||
      (probe.length &&
        [...ctx.db.character.by_ship.filter(shipId)].some((body) => {
          const loc = ctx.db.constructionLocation.characterId.find(body.id);
          if (loc?.instanceId !== shipId || loc.deckId !== deckId) return false;
          const [px, py] = local([body.localX, body.localY]);
          return probe.some(
            (p) =>
              Math.hypot(p.at[0] + p.swing[0] - px, p.at[1] + p.swing[1] - py) <
              CRANE_CLEAR_M,
          );
        }));
    if (blocked) {
      if (!pausedMicros)
        ctx.db.shipHoldCrane.shipId.update({ ...job, pausedMicros: now });
      continue;
    }
    if (pausedMicros) {
      ctx.db.shipHoldCrane.shipId.update({
        ...job,
        startMicros: startMicros + now - pausedMicros,
        pausedMicros: 0n,
      });
      continue;
    }
    if (!holdMotion(trip, seconds).done) continue;
    const existing = [
      ...ctx.db.shipCargoContainer.by_ship.filter(shipId),
    ].filter((c) => c.deckId === deckId);
    const check = validateCargoGridPlacement({
      ...crate,
      containerId,
      x,
      y,
      existing,
      bounds: deckCargoGridBounds(ctx, shipId, deckId),
      deckClearHeightM: deckClearHeightM(ctx, deckId),
    });
    // Lost support or a changed layout leaves the load safely at its source.
    if (check.ok && check.baseZM === baseZM) {
      let place;
      try {
        place = resolveShipLocalCargoPlacement(ctx, {
          ...job,
          quarterTurns: crate.quarterTurns,
          heightM: check.spec.heightM,
          existingOnDeck: existing,
        });
      } catch (error) {
        if (!(error instanceof SenderError)) throw error;
      }
      if (place) {
        writeCargoPlace(
          ctx,
          {
            ...crate,
            x,
            y,
            baseZM,
            updatedMicros: now,
            revision:
              effectiveCargoRevision(ctx, crate.id, crate.revision) + 1n,
          },
          place,
        );
        maybeMarkShipFlightDirty(ctx, shipId);
      }
    }
    ctx.db.shipHoldCrane.shipId.delete(shipId);
  }
}
