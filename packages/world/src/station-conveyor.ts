/**
 * Server-authoritative station freight conveyor lanes (#247, #260).
 *
 * Enforces sender-derived admission and authorization (owned game ship, owner
 * construction review grant, accepted passenger visit with `inventory.transfer`,
 * or hosted station visitor admission), qualified floor standing, 3D belt reach
 * + LOS, CAS revisions, server-clock bounded stepping in the scheduled world
 * tick, authoritative host power & downstream container availability, atomic
 * real inventory item custody & unload, and `operationId` idempotency receipts
 * while delegating belt physics purely to `@sidereal/sim/station-conveyor`.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import {
  CONVEYOR_MAX_FREIGHT_BAYS,
  CONVEYOR_MAX_LANES,
  CONVEYOR_MIN_FREIGHT_BAYS,
  createConveyorLane,
  enqueueConveyorParcel,
  removeConveyorParcel,
  stepConveyorLane,
  unloadLeadConveyorParcel,
  type ConveyorLaneState,
  type ConveyorSegmentInput,
  type ConveyorStepControl,
} from "@sidereal/sim/station-conveyor";
import {
  canOccupyDeck,
  deckLineOfSight,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { itemSize, type GridItem } from "@sidereal/sim/inventory";
import {
  checkDefinitionCompatibleWithSlot,
  fitDefinitionInSlot,
  parseContainerSlotPolicy,
  slotForPlacement,
  validateContainerAgainstSlotPolicy,
} from "@sidereal/sim/inventory-slot-policy";
import {
  evaluateStationContainerTransfer,
  isStationActorRole,
  isStationAdmissionSource,
  isStationContainerTransferPolicy,
  isStationRoomAccessPolicy,
  type StationActorRole,
  type StationContainerTransferPolicy,
  type StationRoomAccessPolicy,
} from "@sidereal/sim/station-hosting";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import {
  GAME_OWNED_TEMPLATE_NAMESPACE,
  ownedGameShipAccess,
} from "./game-ship-access-authority";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { constructionCollision } from "./construction-doors";
import { createConstructionStandingSupport } from "./construction-standing-support";
import {
  isRoomNameVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import {
  isShipOperator,
  requireShipOperator,
  type OperatorContext,
} from "./ship-operator";
import { currentShipPower, prefabPowerReady } from "./ship-power";
import { prefabBindingOf } from "./combat-damage";
import { itemDefinitions } from "./item-definitions";
import { requireUnbound } from "./item-binding";
import { recordItemMove } from "./lifecycle";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import { assertCargoStackMass } from "./construction-cargo-carriers";
export {
  stationConveyorLaneProjection,
  stationConveyorParcelProjection,
} from "./station-conveyor-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type PowerReadContext = {
  db: ReadContext["db"];
  timestamp?: Context["timestamp"];
};
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type InstanceRow = NonNullable<
  ReturnType<Db["constructionInstance"]["id"]["find"]>
>;
type DeckRow = NonNullable<ReturnType<Db["constructionDeck"]["id"]["find"]>>;
type LocationRow = NonNullable<
  ReturnType<Db["constructionLocation"]["characterId"]["find"]>
>;
type LaneRow = NonNullable<ReturnType<Db["stationConveyorLane"]["id"]["find"]>>;
type BindingRow = NonNullable<
  ReturnType<Db["stationConveyorBinding"]["laneKey"]["find"]>
>;
type ParcelItemRow = NonNullable<
  ReturnType<Db["stationConveyorParcelItem"]["id"]["find"]>
>;
type InventoryItemRow = NonNullable<
  ReturnType<Db["inventoryItem"]["id"]["find"]>
>;

const standingSupport = createConstructionStandingSupport();

export const CONVEYOR_REACH_M = 2.5;
const CONVEYOR_REACH_EPS = 1e-6;
export const CONVEYOR_MAX_TICK_DT_S = 1.0;
const MAX_RECEIPTS_PER_ACTOR = 128;
const MAX_GRANT_SCAN = 128;
const MAX_NESTING_DEPTH = 6;
const MAX_CONTAINER_ITEMS = 128;
const OPERATION_ID_PATTERN = /^[A-Za-z0-9:._-]{1,96}$/;
const LANE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const ALLOWED_SEGMENT_KEYS = new Set(["powered", "obstructed", "damaged"]);

interface ConveyorAccess {
  actor: CharacterRow;
  location: LocationRow;
  instance: InstanceRow;
  deck: DeckRow;
  canManageLane: boolean;
  stationRole?: StationActorRole;
}

function fail(message: string): never {
  throw new SenderError(message);
}

function isDeploymentOperator(ctx: OperatorContext): boolean {
  return isShipOperator(ctx);
}

function qualifySim<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof Error && error.constructor === Error)
      fail(error.message);
    throw error;
  }
}

export function stationConveyorLaneKey(
  instanceId: string,
  deckId: string,
  laneId: string,
): string {
  return `${instanceId}:${deckId}:${laneId}`;
}

export function stationConveyorTransitContainerId(laneKey: string): string {
  return `conveyor-transit:${laneKey}`;
}

function validOperationId(operationId: string) {
  if (!OPERATION_ID_PATTERN.test(operationId))
    fail("Invalid conveyor operation ID");
}

function isStandingActor(ctx: ReadContext, actor: CharacterRow): boolean {
  if (
    ctx.db.couchSeat?.characterId.find(actor.id) ||
    ctx.db.constructionPilotSeat?.characterId.find(actor.id) ||
    ctx.db.constructionTraversal?.characterId.find(actor.id) ||
    ctx.db.constructionStairWalk?.characterId.find(actor.id) ||
    ctx.db.evaBody?.characterId.find(actor.id) ||
    ctx.db.station?.shipId.find(actor.shipId)?.occupantId === actor.id
  )
    return false;
  return true;
}

function resolveConveyorAccess(
  ctx: ReadContext,
  options: {
    mode: "read" | "write";
    nowMicros?: bigint;
    targetInstanceId?: string;
    targetDeckId?: string;
    requireStanding?: boolean;
  },
): ConveyorAccess | undefined {
  if (ctx.db.retiredIdentity?.source.find(ctx.sender)) return undefined;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor || !actor.connected || !actor.owner.isEqual(ctx.sender))
    return undefined;

  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (
    !location ||
    location.characterId !== actor.id ||
    actor.shipId !== location.instanceId
  )
    return undefined;

  if (
    options.targetInstanceId !== undefined &&
    location.instanceId !== options.targetInstanceId
  )
    return undefined;
  if (
    options.targetDeckId !== undefined &&
    location.deckId !== options.targetDeckId
  )
    return undefined;

  const instance = ctx.db.constructionInstance.id.find(location.instanceId);
  const deck = ctx.db.constructionDeck.id.find(location.deckId);
  if (!instance || !deck || deck.instanceId !== instance.id) return undefined;

  if (options.requireStanding && !isStandingActor(ctx, actor)) return undefined;

  const gameOwned = instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE;
  const gameAccess = ownedGameShipAccess(
    ctx,
    location.instanceId,
    location.deckId,
    options.nowMicros,
  );
  const allowedGame =
    options.mode === "write" ? gameAccess.useObjects : gameAccess.readInterior;

  let allowedOwnerReview = false;
  if (!allowedGame && !gameOwned && instance.owner.isEqual(ctx.sender)) {
    let scanned = 0;
    for (const grant of ctx.db.constructionGrant.by_principal.filter(
      ctx.sender,
    )) {
      if (++scanned > MAX_GRANT_SCAN) break;
      if (
        grant.principal.isEqual(ctx.sender) &&
        grant.workspaceId === instance.workspaceId &&
        grant.capability === "instance.spawn" &&
        !grant.revoked &&
        (options.nowMicros === undefined ||
          grant.expiresMicros > options.nowMicros)
      ) {
        allowedOwnerReview = true;
        break;
      }
    }
  }

  let allowedPassenger = false;
  if (!allowedGame && !allowedOwnerReview) {
    const passengerVisit = ctx.db.constructionPassengerVisit?.characterId.find(
      actor.id,
    );
    if (
      passengerVisit &&
      passengerVisit.visitId === location.visitId &&
      passengerVisit.shipId === instance.id &&
      acceptedPassengerAccess(ctx, actor.id, options.nowMicros).walkDeck
    ) {
      let scanned = 0;
      for (const grant of ctx.db.shipInventoryGrant?.by_grantee.filter(
        ctx.sender,
      ) ?? []) {
        if (++scanned > MAX_GRANT_SCAN) break;
        if (
          grant.shipId === instance.id &&
          grant.granteeOwner.isEqual(ctx.sender) &&
          grant.granteeId === actor.id &&
          grant.capability === "inventory.transfer" &&
          !grant.revoked &&
          (options.nowMicros === undefined ||
            grant.expiresMicros > options.nowMicros)
        ) {
          allowedPassenger = true;
          break;
        }
      }
    }
  }

  let stationRole: StationActorRole | undefined;
  if (!allowedGame && !allowedOwnerReview && !allowedPassenger) {
    const station = ctx.db.stationInstance?.constructionInstanceId?.find(
      instance.id,
    );
    const admission = ctx.db.stationVisitorAdmission?.characterId?.find(
      actor.id,
    );
    if (
      station &&
      station.lifecycle === "active" &&
      !ctx.db.constructionFlightBinding?.shipId?.find(instance.id) &&
      admission &&
      admission.owner.isEqual(ctx.sender) &&
      admission.stationId === station.stationId &&
      admission.constructionInstanceId === instance.id &&
      admission.visitId === location.visitId &&
      isStationActorRole(admission.role) &&
      isStationAdmissionSource(admission.admittedVia)
    ) {
      stationRole = admission.role;
    }
  }

  if (!allowedGame && !allowedOwnerReview && !allowedPassenger && !stationRole)
    return undefined;

  return {
    actor,
    location,
    instance,
    deck,
    canManageLane: allowedGame || allowedOwnerReview || stationRole === "staff",
    ...(stationRole ? { stationRole } : {}),
  };
}

function requireConveyorAccess(
  ctx: Context,
  options: {
    targetInstanceId?: string;
    targetDeckId?: string;
    requireStanding: boolean;
  },
): ConveyorAccess {
  const access = resolveConveyorAccess(ctx, {
    mode: "write",
    nowMicros: ctx.timestamp.microsSinceUnixEpoch,
    targetInstanceId: options.targetInstanceId,
    targetDeckId: options.targetDeckId,
    requireStanding: options.requireStanding,
  });
  if (!access) fail("Admitted standing access on the target deck is required");
  return access;
}

function tryDeckCollision(
  ctx: Pick<ReadContext, "db">,
  instance: InstanceRow,
  deckId: string,
): DeckCollisionFrame | undefined {
  if (!instance.documentJson || instance.documentJson.trim() === "")
    return undefined;
  try {
    return constructionCollision(ctx, instance, deckId);
  } catch {
    return undefined;
  }
}

function requireActorStandingOnFloor(
  frame: DeckCollisionFrame | undefined,
  access: ConveyorAccess,
) {
  if (![access.actor.localX, access.actor.localY].every(Number.isFinite))
    fail("Actor position is invalid");
  if (!frame) return;
  if (
    !canOccupyDeck(
      frame,
      {
        shipId: access.instance.id,
        deckId: access.deck.id,
        position: [access.actor.localX, access.actor.localY],
      },
      0.3,
    )
  )
    fail("Actor must stand on qualified free floor");
}

function canActorReachPoint(
  frame: DeckCollisionFrame | undefined,
  access: ConveyorAccess,
  tx: number,
  ty: number,
  tz: number,
): boolean {
  const actorZ = standingSupport({
    actor: access.actor,
    location: access.location,
    instance: access.instance,
    deck: access.deck,
  });
  const dist = Math.hypot(
    access.actor.localX - tx,
    access.actor.localY - ty,
    actorZ - tz,
  );
  if (!Number.isFinite(dist) || dist > CONVEYOR_REACH_M + CONVEYOR_REACH_EPS)
    return false;
  if (!frame) return true;
  return deckLineOfSight(
    frame,
    {
      shipId: access.instance.id,
      deckId: access.deck.id,
      position: [access.actor.localX, access.actor.localY],
    },
    {
      shipId: access.instance.id,
      deckId: access.deck.id,
      position: [tx, ty],
    },
  );
}

function requireBeltReach(ctx: Context, access: ConveyorAccess, lane: LaneRow) {
  const frame = tryDeckCollision(ctx, access.instance, access.deck.id);
  requireActorStandingOnFloor(frame, access);
  const offsetM = Math.max(
    0,
    Math.min(lane.lengthM, access.actor.localX - lane.accessX),
  );
  if (
    !canActorReachPoint(
      frame,
      access,
      lane.accessX,
      lane.accessY,
      lane.accessZ,
    ) &&
    !canActorReachPoint(
      frame,
      access,
      lane.accessX + offsetM,
      lane.accessY,
      lane.accessZ,
    )
  ) {
    fail("Move within 2.5 m with clear line of sight to the conveyor lane");
  }
}

function checkConveyorReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  request: string,
): { id: string; replay: boolean } {
  validOperationId(operationId);
  const id = JSON.stringify([actorId, operationId]);
  const prior = ctx.db.stationConveyorReceipt.id.find(id);
  if (prior) {
    if (prior.request !== request)
      fail("Operation ID reused with a different conveyor request");
    return { id, replay: true };
  }
  return { id, replay: false };
}

function writeConveyorReceipt(
  ctx: Context,
  id: string,
  actorId: string,
  operationId: string,
  request: string,
  laneKey: string,
  resultingRevision: bigint,
) {
  const existing = [
    ...ctx.db.stationConveyorReceipt.by_actor.filter(actorId),
  ].sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1));
  while (existing.length >= MAX_RECEIPTS_PER_ACTOR)
    ctx.db.stationConveyorReceipt.id.delete(existing.shift()!.id);
  ctx.db.stationConveyorReceipt.insert({
    id,
    actorId,
    operationId,
    request,
    laneKey,
    resultingRevision,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

function parseSegmentsJson(
  raw: string,
  segmentCount: number,
): { normalized: string; segments?: readonly ConveyorSegmentInput[] } {
  if (raw === "") return { normalized: "" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail("Invalid conveyor segmentsJson payload");
  }
  if (!Array.isArray(parsed) || parsed.length !== segmentCount)
    fail(`segmentsJson must be an array of length ${segmentCount}`);
  const segments: ConveyorSegmentInput[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry))
      fail(`Invalid conveyor segment override at index ${i}`);
    const obj = entry as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (!ALLOWED_SEGMENT_KEYS.has(key))
        fail(`Unsupported conveyor segment key "${key}" at index ${i}`);
    }
    if (typeof obj.powered !== "boolean")
      fail(`Segment ${i} requires boolean "powered"`);
    if (obj.obstructed !== undefined && typeof obj.obstructed !== "boolean")
      fail(`Segment ${i} "obstructed" must be boolean`);
    if (obj.damaged !== undefined && typeof obj.damaged !== "boolean")
      fail(`Segment ${i} "damaged" must be boolean`);
    segments.push({
      powered: obj.powered,
      ...(obj.obstructed !== undefined ? { obstructed: obj.obstructed } : {}),
      ...(obj.damaged !== undefined ? { damaged: obj.damaged } : {}),
    });
  }
  return { normalized: JSON.stringify(segments), segments };
}

function parseLaneState(lane: LaneRow): ConveyorLaneState {
  try {
    const parsed = JSON.parse(lane.stateJson) as ConveyorLaneState;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.parcels) ||
      !Array.isArray(parsed.inputQueue) ||
      !Array.isArray(parsed.segmentStatuses)
    )
      fail("Corrupted conveyor lane state");
    return parsed;
  } catch (error) {
    if (error instanceof SenderError) throw error;
    fail("Corrupted conveyor lane state");
  }
}

function tryParseLaneState(lane: LaneRow): ConveyorLaneState | undefined {
  try {
    return parseLaneState(lane);
  } catch {
    return undefined;
  }
}

function requireAccessibleLane(
  ctx: Context,
  access: ConveyorAccess,
  laneKey: string,
): LaneRow {
  const lane = ctx.db.stationConveyorLane.id.find(laneKey);
  if (
    !lane ||
    lane.instanceId !== access.instance.id ||
    lane.deckId !== access.deck.id
  )
    fail("Conveyor lane not accessible on your admitted deck");
  return lane;
}

function effectiveContainerRevision(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
  scopeRevision: bigint,
): bigint {
  const cargoRev = ctx.db.shipCargoContainer?.id?.find(containerId)?.revision;
  return cargoRev !== undefined && cargoRev > scopeRevision
    ? cargoRev
    : scopeRevision;
}

/**
 * Authoritative host power resolution:
 * - Hosted stations require `lifecycle === "active"`.
 * - Pinned prefab ships delegate strictly to `prefabPowerReady`.
 * - Non-prefab ships with a `shipPowerInstallation` check `currentShipPower`
 *   (when full power runtime tables exist) or `shipPowerState.corePowered`.
 * - Unbound review/test instances without ship power runtime stay powered.
 */
function resolveAuthoritativeHostPower(
  ctx: PowerReadContext,
  instanceId: string,
): boolean {
  const station =
    ctx.db.stationInstance?.constructionInstanceId?.find(instanceId);
  if (station) return station.lifecycle === "active";

  const instance = ctx.db.constructionInstance?.id?.find(instanceId);
  if (instance && prefabBindingOf(instance)) {
    return prefabPowerReady(ctx, instanceId);
  }

  const installation = ctx.db.shipPowerInstallation?.shipId?.find(instanceId);
  if (installation) {
    const hasFullPowerRuntime =
      !!ctx.db.shipSystemsState?.shipId?.find(instanceId) &&
      !!ctx.db.shipPowerClock?.id?.find(0);
    if (hasFullPowerRuntime) {
      return !!currentShipPower(ctx, instanceId)?.corePowered;
    }
    const powerState = ctx.db.shipPowerState?.shipId?.find(instanceId);
    return !!powerState?.corePowered;
  }

  return true;
}

function resolveAuthoritativeLanePower(
  ctx: PowerReadContext,
  lane: LaneRow,
): boolean {
  return lane.powered && resolveAuthoritativeHostPower(ctx, lane.instanceId);
}

function collectItemSubtree(
  db: ReadContext["db"],
  rootItemId: string,
): { itemIds: string[]; containerIds: string[] } {
  const itemIds: string[] = [];
  const containerIds: string[] = [];
  const seenItems = new Set<string>();
  const seenContainers = new Set<string>();

  const walkItem = (itemId: string, depth: number) => {
    if (depth > MAX_NESTING_DEPTH || seenItems.has(itemId)) return;
    seenItems.add(itemId);
    itemIds.push(itemId);
    const childContainers = [
      ...(db.inventoryContainer?.by_parent_item?.filter(itemId) ?? []),
    ];
    for (const c of childContainers) {
      if (seenContainers.has(c.id)) continue;
      seenContainers.add(c.id);
      containerIds.push(c.id);
      if (c.kind === "grid") {
        for (const childItem of db.inventoryItem?.by_container?.filter(c.id) ??
          []) {
          walkItem(childItem.id, depth + 1);
        }
      }
    }
  };

  walkItem(rootItemId, 0);
  return { itemIds, containerIds };
}

function computeItemSubtreeMassKg(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  itemId: string,
  depth = 0,
  seen = new Set<string>(),
): number | undefined {
  if (depth > MAX_NESTING_DEPTH || seen.has(itemId)) return undefined;
  seen.add(itemId);
  const item = ctx.db.inventoryItem.id.find(itemId);
  if (!item) return undefined;
  const def = defs.find(item);
  if (!def) return undefined;
  const qty = item.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < 1) return undefined;
  let mass = def.massKg * qty;
  const childContainers = [
    ...(ctx.db.inventoryContainer?.by_parent_item?.filter(itemId) ?? []),
  ];
  for (const c of childContainers) {
    if (c.kind === "liquid") {
      mass +=
        c.amountLitres *
        (LIQUID_DENSITY_KG_PER_LITRE[
          c.liquidType as keyof typeof LIQUID_DENSITY_KG_PER_LITRE
        ] ?? 0);
    } else {
      for (const child of ctx.db.inventoryItem?.by_container?.filter(c.id) ??
        []) {
        const sub = computeItemSubtreeMassKg(
          ctx,
          defs,
          child.id,
          depth + 1,
          seen,
        );
        if (sub === undefined) return undefined;
        mass += sub;
      }
    }
  }
  return mass;
}

function computeContainerMassKg(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  containerId: string,
  excludeItemId?: string,
): number | undefined {
  let total = 0;
  for (const item of ctx.db.inventoryItem?.by_container?.filter(containerId) ??
    []) {
    if (item.id === excludeItemId) continue;
    const m = computeItemSubtreeMassKg(ctx, defs, item.id);
    if (m === undefined) return undefined;
    total += m;
  }
  return total;
}

function computeCharacterCarriedMassKg(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions>,
  characterId: string,
  excludeItemId?: string,
): number | undefined {
  const pockets = [
    ...(ctx.db.inventoryContainer?.by_character?.filter(characterId) ?? []),
  ].find((c) => c.carried && !c.parentItemId && c.kind === "grid");
  if (!pockets) return undefined;
  const pocketsMass = computeContainerMassKg(
    ctx,
    defs,
    pockets.id,
    excludeItemId,
  );
  if (pocketsMass === undefined) return undefined;
  let equippedMass = 0;
  for (const item of ctx.db.inventoryItem?.by_character?.filter(characterId) ??
    []) {
    if (!item.equipmentSlot || item.id === excludeItemId) continue;
    const m = computeItemSubtreeMassKg(ctx, defs, item.id);
    if (m === undefined) return undefined;
    equippedMass += m;
  }
  return pocketsMass + equippedMass;
}

type PlacementResult =
  | {
      readonly ok: true;
      readonly x: number;
      readonly y: number;
      readonly rotated: boolean;
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Pure server-side check & slot planner for placing a real `inventory_item`
 * into a grid container (respecting grid bounds, overlap, `maxMassKg`,
 * character carry limits, and optional `inventory_container_slot_policy`).
 */
function findContainerPlacementForItem(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
  item: InventoryItemRow,
): PlacementResult {
  const container = ctx.db.inventoryContainer?.id?.find(containerId);
  const scope = ctx.db.inventoryContainerScope?.containerId?.find(containerId);
  if (
    !container ||
    container.kind !== "grid" ||
    !scope ||
    scope.lifecycle !== "active" ||
    (scope.rootKind !== "instance" && scope.rootKind !== "character")
  ) {
    return {
      ok: false,
      reason: "Destination container is unavailable or inactive",
    };
  }

  const defs = itemDefinitions(ctx);
  const def = defs.find(item);
  if (!def) {
    return {
      ok: false,
      reason: `Unknown item definition ${item.definitionId}`,
    };
  }

  const qty = item.quantity ?? 1;
  const maxStack = def.maxStack ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > maxStack) {
    return { ok: false, reason: "Invalid item stack quantity" };
  }

  const existingItems = [
    ...(ctx.db.inventoryItem?.by_container?.filter(containerId) ?? []),
  ].filter((existing) => existing.id !== item.id);
  if (existingItems.length + 1 > MAX_CONTAINER_ITEMS) {
    return { ok: false, reason: "Destination container item budget exceeded" };
  }

  const incomingMass = computeItemSubtreeMassKg(ctx, defs, item.id);
  const currentMass = computeContainerMassKg(ctx, defs, containerId, item.id);
  if (incomingMass === undefined || currentMass === undefined) {
    return { ok: false, reason: "Unable to resolve inventory mass" };
  }
  if (currentMass + incomingMass > container.maxMassKg + 1e-8) {
    return {
      ok: false,
      reason: "Destination container payload limit exceeded",
    };
  }

  if (scope.rootKind === "character") {
    const carriedMass = computeCharacterCarriedMassKg(
      ctx,
      defs,
      scope.rootCharacterId,
      item.id,
    );
    if (
      carriedMass === undefined ||
      carriedMass + incomingMass > CHARACTER_CARRY_LIMIT_KG + 1e-8
    ) {
      return { ok: false, reason: "Character carry limit exceeded" };
    }
  }

  const hasNestedContainer =
    [...(ctx.db.inventoryContainer?.by_parent_item?.filter(item.id) ?? [])]
      .length > 0;
  if (qty > 1 && hasNestedContainer) {
    return { ok: false, reason: "Container items cannot stack" };
  }

  const policyRow =
    ctx.db.inventoryContainerSlotPolicy?.containerId?.find(containerId);
  if (policyRow) {
    let policy;
    try {
      policy = parseContainerSlotPolicy(policyRow.policyJson, container);
    } catch {
      return { ok: false, reason: "Invalid destination container slot policy" };
    }
    if (qty > policy.maxQuantityPerSlot) {
      return {
        ok: false,
        reason: `Slot policy allows quantity ${policy.maxQuantityPerSlot} per slot`,
      };
    }
    const existingGridItems: GridItem[] = existingItems.map((i) => ({
      id: i.id,
      definitionId: i.definitionId,
      containerId: i.containerId,
      equipmentSlot: i.equipmentSlot,
      x: i.x,
      y: i.y,
      rotated: i.rotated,
      quantity: i.quantity,
    }));
    const existingCheck = validateContainerAgainstSlotPolicy(
      container,
      policy,
      existingGridItems,
      defs.grid,
    );
    if (!existingCheck.ok) {
      return { ok: false, reason: existingCheck.message };
    }
    const occupiedSlotIds = new Set<string>();
    for (const ex of existingGridItems) {
      const exDef = defs.grid(ex);
      if (!exDef) continue;
      const sz = itemSize(ex, exDef);
      const slot = slotForPlacement(policy, ex.x, ex.y, sz.width, sz.height);
      if (slot) occupiedSlotIds.add(slot.slotId);
    }
    let firstReason: string | undefined;
    for (const slot of policy.slots) {
      const compat = checkDefinitionCompatibleWithSlot(
        policy,
        slot,
        def,
        hasNestedContainer,
      );
      if (!compat.ok) {
        firstReason ??= compat.message;
        continue;
      }
      const fit = fitDefinitionInSlot(slot, def);
      if (!fit) {
        firstReason ??= `Item ${def.id} does not fit slot ${slot.slotId}`;
        continue;
      }
      if (occupiedSlotIds.has(slot.slotId)) continue;
      return { ok: true, x: slot.x, y: slot.y, rotated: fit.rotated };
    }
    return {
      ok: false,
      reason:
        firstReason ??
        `No free compatible slot remaining in ${policy.fixtureKind} for ${def.id}`,
    };
  }

  const occupied: { x: number; y: number; width: number; height: number }[] =
    [];
  for (const ex of existingItems) {
    const exDef = defs.find(ex);
    if (!exDef) {
      return {
        ok: false,
        reason: `Unknown item definition ${ex.definitionId}`,
      };
    }
    const sz = itemSize(ex, exDef);
    occupied.push({ x: ex.x, y: ex.y, width: sz.width, height: sz.height });
  }

  for (const rotated of [item.rotated, !item.rotated]) {
    const width = rotated ? def.height : def.width;
    const height = rotated ? def.width : def.height;
    for (let y = 0; y < container.height; y++) {
      for (let x = 0; x < container.width; x++) {
        if (x + width > container.width || y + height > container.height)
          continue;
        const overlaps = occupied.some(
          (o) =>
            x < o.x + o.width &&
            x + width > o.x &&
            y < o.y + o.height &&
            y + height > o.y,
        );
        if (!overlaps) return { ok: true, x, y, rotated };
      }
    }
  }

  return { ok: false, reason: "Destination container grid has no free space" };
}

/**
 * Checks whether a bound destination container has any free slot/cell capacity
 * when no real lead parcel is currently on the belt.
 */
function containerHasAnyFreeCapacity(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
): boolean {
  const container = ctx.db.inventoryContainer?.id?.find(containerId);
  const scope = ctx.db.inventoryContainerScope?.containerId?.find(containerId);
  if (
    !container ||
    container.kind !== "grid" ||
    !scope ||
    scope.lifecycle !== "active"
  ) {
    return false;
  }
  const existingItems = [
    ...(ctx.db.inventoryItem?.by_container?.filter(containerId) ?? []),
  ];
  if (existingItems.length >= MAX_CONTAINER_ITEMS) return false;

  const defs = itemDefinitions(ctx);
  const policyRow =
    ctx.db.inventoryContainerSlotPolicy?.containerId?.find(containerId);
  if (policyRow) {
    let policy;
    try {
      policy = parseContainerSlotPolicy(policyRow.policyJson, container);
    } catch {
      return false;
    }
    const occupiedSlotIds = new Set<string>();
    for (const ex of existingItems) {
      const exDef = defs.find(ex);
      if (!exDef) continue;
      const sz = itemSize(ex, exDef);
      const slot = slotForPlacement(policy, ex.x, ex.y, sz.width, sz.height);
      if (slot) occupiedSlotIds.add(slot.slotId);
    }
    return policy.slots.some((s) => !occupiedSlotIds.has(s.slotId));
  }

  const occupied: { x: number; y: number; width: number; height: number }[] =
    [];
  for (const ex of existingItems) {
    const exDef = defs.find(ex);
    if (!exDef) return false;
    const sz = itemSize(ex, exDef);
    occupied.push({ x: ex.x, y: ex.y, width: sz.width, height: sz.height });
  }
  for (let y = 0; y < container.height; y++) {
    for (let x = 0; x < container.width; x++) {
      const taken = occupied.some(
        (o) => x >= o.x && x < o.x + o.width && y >= o.y && y < o.y + o.height,
      );
      if (!taken) return true;
    }
  }
  return false;
}

/**
 * Derives authoritative downstream fullness for a conveyor lane:
 * - Operator fault override `lane.downstreamFull` always applies.
 * - For a real inventory-backed lead parcel: verifies exact destination fit
 *   (or holds cleanly at belt end if unbound and `autoUnload === true` so no
 *   real inventory item is ever dropped).
 * - For a lane bound to a `destinationContainerId` without a real lead parcel:
 *   checks whether the destination container has any free slot/cell capacity.
 */
function resolveAuthoritativeDownstreamFull(
  ctx: Pick<ReadContext, "db">,
  lane: LaneRow,
  state: ConveyorLaneState,
  binding: BindingRow | null | undefined,
): boolean {
  if (lane.downstreamFull) return true;

  const lead = state.parcels[0];
  const leadParcelItem = lead
    ? ctx.db.stationConveyorParcelItem?.id?.find(`${lane.id}:${lead.id}`)
    : undefined;

  if (lead && leadParcelItem) {
    const destId = binding
      ? binding.destinationContainerId
      : leadParcelItem.destinationContainerId;
    if (!destId) {
      // Never auto-unload and discard a real inventory item on an unbound lane.
      return lane.autoUnload;
    }
    const item = ctx.db.inventoryItem?.id?.find(leadParcelItem.itemId);
    if (!item) return true;
    return !findContainerPlacementForItem(ctx, destId, item).ok;
  }

  if (binding && binding.destinationContainerId !== "") {
    return !containerHasAnyFreeCapacity(ctx, binding.destinationContainerId);
  }

  return false;
}

function laneControlFromAuthoritativeState(
  ctx: PowerReadContext,
  lane: LaneRow,
  state: ConveyorLaneState,
  binding: BindingRow | null | undefined,
): {
  control: ConveyorStepControl;
  effectivePowered: boolean;
  effectiveDownstreamFull: boolean;
} {
  const { segments } = parseSegmentsJson(lane.segmentsJson, lane.segmentCount);
  const effectivePowered = resolveAuthoritativeLanePower(ctx, lane);
  const effectiveDownstreamFull = resolveAuthoritativeDownstreamFull(
    ctx,
    lane,
    state,
    binding,
  );
  return {
    effectivePowered,
    effectiveDownstreamFull,
    control: {
      enabled: lane.enabled,
      powered: effectivePowered,
      obstructed: lane.obstructed,
      obstructionM: lane.hasObstruction ? lane.obstructionM : null,
      downstreamFull: effectiveDownstreamFull,
      ...(segments ? { segments } : {}),
    },
  };
}

function ensureLaneTransitContainer(ctx: Context, lane: LaneRow): string {
  const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
  const transitId =
    binding?.transitContainerId || stationConveyorTransitContainerId(lane.id);

  if (!ctx.db.inventoryContainer.id.find(transitId)) {
    ctx.db.inventoryContainer.insert({
      id: transitId,
      characterId: "",
      parentItemId: "",
      kind: "grid",
      name: `Conveyor Transit (${lane.laneId})`,
      width: 16,
      height: 16,
      maxMassKg: 1_000_000,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: lane.instanceId,
      localX: lane.accessX,
      localY: lane.accessY,
      carried: false,
    });
  }
  if (!ctx.db.inventoryContainerScope.containerId.find(transitId)) {
    ctx.db.inventoryContainerScope.insert({
      containerId: transitId,
      rootContainerId: transitId,
      revision: 1n,
      rootKind: "conveyor-transit",
      rootCharacterId: "",
      instanceId: lane.instanceId,
      deckId: lane.deckId,
      placedObjectId: "",
      instanceRevision: 0n,
      definitionRevision: "station-conveyor-transit-v1",
      accessX: lane.accessX,
      accessY: lane.accessY,
      accessZ: lane.accessZ,
      lifecycle: "transit",
    });
  }
  return transitId;
}

function bumpContainerRevision(ctx: Context, containerId: string): bigint {
  const scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
  if (!scope) fail("Inventory container scope missing");
  const nextRevision =
    effectiveContainerRevision(ctx, containerId, scope.revision) + 1n;
  ctx.db.inventoryContainerScope.containerId.update({
    ...scope,
    revision: nextRevision,
  });
  const cargoRow = ctx.db.shipCargoContainer?.id?.find(containerId);
  if (cargoRow) {
    ctx.db.shipCargoContainer.id.update({
      ...cargoRow,
      revision: nextRevision,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
  if (scope.rootKind === "character" && scope.rootCharacterId) {
    const invState = ctx.db.inventoryState?.characterId?.find(
      scope.rootCharacterId,
    );
    if (invState) {
      ctx.db.inventoryState.characterId.update({
        ...invState,
        revision: invState.revision + 1n,
      });
    }
    markCharacterFlightDirty(ctx, scope.rootCharacterId);
  } else if (scope.rootKind === "instance" && scope.instanceId) {
    markShipFlightDirty(ctx, scope.instanceId);
  }
  return nextRevision;
}

function checkStationContainerPolicy(
  ctx: Context,
  access: ConveyorAccess,
  containerId: string,
  intent: "take" | "place",
) {
  const station = ctx.db.stationInstance?.constructionInstanceId?.find(
    access.instance.id,
  );
  if (!station) return;
  if (station.lifecycle !== "active") fail("Station is offline");

  const admission = ctx.db.stationVisitorAdmission?.characterId?.find(
    access.actor.id,
  );
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    admission.stationId !== station.stationId ||
    admission.visitId !== access.location.visitId ||
    !isStationActorRole(admission.role) ||
    !isStationAdmissionSource(admission.admittedVia)
  ) {
    fail("Active station visitor admission required");
  }

  const scope = ctx.db.inventoryContainerScope.containerId.find(containerId);
  const policyTargetId = scope?.rootContainerId || containerId;
  const policy =
    ctx.db.stationContainerPolicy?.containerId?.find(policyTargetId);
  // Fail closed: an unconfigured container on a hosted station defaults to read_only.
  const transferPolicy: StationContainerTransferPolicy =
    policy &&
    policy.stationId === station.stationId &&
    isStationContainerTransferPolicy(policy.transferPolicy)
      ? policy.transferPolicy
      : "read_only";
  const roomId = policy?.roomId ?? "";
  const roomRow = roomId
    ? ctx.db.stationRoomPolicy?.id?.find(`${station.stationId}:${roomId}`)
    : undefined;
  const roomAccessPolicy: StationRoomAccessPolicy =
    roomRow && isStationRoomAccessPolicy(roomRow.accessPolicy)
      ? roomRow.accessPolicy
      : "public";
  const decision = evaluateStationContainerTransfer({
    transferPolicy,
    roomAccessPolicy,
    roomLesseeCharacterId: roomRow?.lesseeCharacterId || undefined,
    containerLesseeCharacterId: policy?.lesseeCharacterId || undefined,
    actorCharacterId: access.actor.id,
    actorRole: admission.role,
    admittedVia: admission.admittedVia,
    intent,
    unitPriceCredits: policy?.unitPriceCredits ?? 0n,
  });
  if (!decision.ok) fail(`${decision.code}: ${decision.message}`);
}

function deliverParcelItemToContainer(
  ctx: Context,
  lane: LaneRow,
  parcelItem: ParcelItemRow,
  targetContainerId: string,
  cause: { causationId: string; actorId?: string },
): { ok: true } | { ok: false; reason: string } {
  if (!targetContainerId) {
    return { ok: false, reason: "No destination container available" };
  }
  const item = ctx.db.inventoryItem.id.find(parcelItem.itemId);
  const membership = ctx.db.inventoryItemMembership.itemId.find(
    parcelItem.itemId,
  );
  const transitId = ensureLaneTransitContainer(ctx, lane);
  if (!item || !membership || item.containerId !== transitId) {
    return { ok: false, reason: "Parcel item is no longer in belt custody" };
  }

  const placement = findContainerPlacementForItem(ctx, targetContainerId, item);
  if (!placement.ok) return placement;

  const destScope =
    ctx.db.inventoryContainerScope.containerId.find(targetContainerId);
  if (!destScope || destScope.lifecycle !== "active") {
    return { ok: false, reason: "Destination container scope unavailable" };
  }

  // If the destination is a stacked cargo carrier, verify gross stack mass before committing.
  const destRootId = destScope.rootContainerId;
  const destCharacterId =
    destScope.rootKind === "character" ? destScope.rootCharacterId : "";
  const subtree = collectItemSubtree(ctx.db, item.id);

  const delivered = {
    ...item,
    characterId: destCharacterId,
    containerId: targetContainerId,
    equipmentSlot: "",
    x: placement.x,
    y: placement.y,
    rotated: placement.rotated,
  };
  ctx.db.inventoryItem.id.update(delivered);
  ctx.db.inventoryItemMembership.itemId.update({
    ...membership,
    containerId: targetContainerId,
    rootContainerId: destRootId,
    rootCharacterId: destCharacterId,
    revision: membership.revision + 1n,
  });

  for (const childItemId of subtree.itemIds) {
    if (childItemId === item.id) continue;
    const childItem = ctx.db.inventoryItem.id.find(childItemId);
    const childMem = ctx.db.inventoryItemMembership.itemId.find(childItemId);
    if (childItem) {
      ctx.db.inventoryItem.id.update({
        ...childItem,
        characterId: destCharacterId,
      });
    }
    if (childMem) {
      ctx.db.inventoryItemMembership.itemId.update({
        ...childMem,
        rootContainerId: destRootId,
        rootCharacterId: destCharacterId,
      });
    }
  }
  for (const childContainerId of subtree.containerIds) {
    const childContainer = ctx.db.inventoryContainer.id.find(childContainerId);
    const childScope =
      ctx.db.inventoryContainerScope.containerId.find(childContainerId);
    if (childContainer) {
      ctx.db.inventoryContainer.id.update({
        ...childContainer,
        characterId: destCharacterId,
      });
    }
    if (childScope) {
      ctx.db.inventoryContainerScope.containerId.update({
        ...childScope,
        rootContainerId: destRootId,
        rootKind: destScope.rootKind,
        rootCharacterId: destCharacterId,
        instanceId: destScope.instanceId,
        deckId: destScope.deckId,
        lifecycle: "active",
      });
    }
  }

  if (
    destScope.rootKind === "instance" &&
    ctx.db.constructionCargoPlacement?.containerId?.find(destRootId)
  ) {
    try {
      assertCargoStackMass(ctx, [destRootId]);
    } catch (error) {
      // Roll back the item placement cleanly so tick never loses or corrupts the item.
      ctx.db.inventoryItem.id.update(item);
      ctx.db.inventoryItemMembership.itemId.update(membership);
      for (const childItemId of subtree.itemIds) {
        if (childItemId === item.id) continue;
        const childItem = ctx.db.inventoryItem.id.find(childItemId);
        const childMem =
          ctx.db.inventoryItemMembership.itemId.find(childItemId);
        if (childItem) {
          ctx.db.inventoryItem.id.update({ ...childItem, characterId: "" });
        }
        if (childMem) {
          ctx.db.inventoryItemMembership.itemId.update({
            ...childMem,
            rootContainerId: transitId,
            rootCharacterId: "",
          });
        }
      }
      for (const childContainerId of subtree.containerIds) {
        const childContainer =
          ctx.db.inventoryContainer.id.find(childContainerId);
        const childScope =
          ctx.db.inventoryContainerScope.containerId.find(childContainerId);
        if (childContainer) {
          ctx.db.inventoryContainer.id.update({
            ...childContainer,
            characterId: "",
          });
        }
        if (childScope) {
          ctx.db.inventoryContainerScope.containerId.update({
            ...childScope,
            rootContainerId: transitId,
            rootKind: "conveyor-transit",
            rootCharacterId: "",
            lifecycle: "transit",
          });
        }
      }
      return {
        ok: false,
        reason:
          error instanceof Error
            ? error.message
            : "Cargo stack mass limit exceeded",
      };
    }
  }

  recordItemMove(ctx, item, delivered, cause);
  bumpContainerRevision(ctx, targetContainerId);
  ctx.db.stationConveyorParcelItem.id.delete(parcelItem.id);
  return { ok: true };
}

function findActorPocketsContainerId(
  ctx: Pick<ReadContext, "db">,
  characterId: string,
): string | undefined {
  const pockets = [
    ...(ctx.db.inventoryContainer?.by_character?.filter(characterId) ?? []),
  ].find((c) => c.carried && !c.parentItemId && c.kind === "grid");
  return pockets?.id;
}

function computeServerElapsedDtS(
  nowMicros: bigint,
  lastTickMicros: bigint,
): number {
  if (nowMicros <= lastTickMicros) return 0;
  const deltaMicros = nowMicros - lastTickMicros;
  const maxMicros = BigInt(Math.round(CONVEYOR_MAX_TICK_DT_S * 1_000_000));
  const clampedMicros = deltaMicros > maxMicros ? maxMicros : deltaMicros;
  return Number(clampedMicros) / 1_000_000;
}

function stepSingleLaneFromServerClock(
  ctx: Context,
  lane: LaneRow,
  options: {
    forceRevisionBump: boolean;
    causationPrefix: string;
    actorId?: string;
  },
): { updated: boolean; nextRevision: bigint } {
  const state = tryParseLaneState(lane);
  if (!state) return { updated: false, nextRevision: lane.revision };

  const nowMicros = ctx.timestamp.microsSinceUnixEpoch;
  const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
  const { control } = laneControlFromAuthoritativeState(
    ctx,
    lane,
    state,
    binding,
  );
  const hasWork = state.parcels.length > 0 || state.inputQueue.length > 0;
  const dtS = hasWork
    ? computeServerElapsedDtS(nowMicros, lane.lastTickMicros)
    : 0;

  let stepped = stepConveyorLane(state, control, dtS);

  if (stepped.unloaded.length > 0) {
    let deliveryBlocked = false;
    for (const unloadedParcel of stepped.unloaded) {
      const parcelItem = ctx.db.stationConveyorParcelItem?.id?.find(
        `${lane.id}:${unloadedParcel.id}`,
      );
      if (!parcelItem) continue;
      const destId = binding
        ? binding.destinationContainerId
        : parcelItem.destinationContainerId;
      const delivered = deliverParcelItemToContainer(
        ctx,
        lane,
        parcelItem,
        destId,
        {
          causationId: `${options.causationPrefix}:${lane.id}:${unloadedParcel.id}@${nowMicros}`,
          actorId: options.actorId,
        },
      );
      if (!delivered.ok) {
        deliveryBlocked = true;
        break;
      }
    }
    if (deliveryBlocked) {
      stepped = stepConveyorLane(
        state,
        { ...control, downstreamFull: true },
        dtS,
      );
    }
  }

  const nextStateJson = JSON.stringify(stepped.state);
  const stateChanged =
    nextStateJson !== lane.stateJson ||
    stepped.state.status !== lane.status ||
    stepped.state.indicator !== lane.indicator ||
    stepped.state.beltPhaseM !== lane.beltPhaseM;

  if (options.forceRevisionBump || stateChanged) {
    const nextRevision = lane.revision + 1n;
    ctx.db.stationConveyorLane.id.update({
      ...lane,
      stateJson: nextStateJson,
      status: stepped.state.status,
      indicator: stepped.state.indicator,
      beltPhaseM: stepped.state.beltPhaseM,
      revision: nextRevision,
      lastTickMicros: nowMicros,
    });
    return { updated: true, nextRevision };
  }

  if (hasWork && lane.lastTickMicros !== nowMicros) {
    // Keep server clock fresh while halted with parcels so power/space
    // restoration resumes smoothly without a multi-second jump or CAS churn.
    ctx.db.stationConveyorLane.id.update({
      ...lane,
      lastTickMicros: nowMicros,
    });
  }
  return { updated: false, nextRevision: lane.revision };
}

/**
 * Authoritative world-tick driver for all active station/ship conveyor lanes (#260).
 * Computes elapsed `dtS` strictly from `ctx.timestamp.microsSinceUnixEpoch`,
 * derives host power & downstream container availability server-side, and
 * atomically delivers auto-unloaded real inventory items without losing or
 * duplicating UUIDs. Never throws an uncaught error across the world tick.
 */
export function stepStationConveyorLanesTick(ctx: Context): void {
  const lanes = [...ctx.db.stationConveyorLane.iter()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  for (const lane of lanes) {
    stepSingleLaneFromServerClock(ctx, lane, {
      forceRevisionBump: false,
      causationPrefix: "conveyor-tick",
    });
  }
}

export function installStationConveyorLane(
  ctx: Context,
  args: {
    operationId: string;
    instanceId: string;
    deckId: string;
    laneId: string;
    freightBays: number;
    speedMps: number;
    maxQueue: number;
    autoUnload: boolean;
    accessX: number;
    accessY: number;
    accessZ: number;
  },
) {
  const operator = isDeploymentOperator(ctx);
  let access: ConveyorAccess | undefined;
  let instance: InstanceRow;
  let deck: DeckRow;
  let actorId: string;

  if (operator) {
    const foundInstance = ctx.db.constructionInstance.id.find(args.instanceId);
    const foundDeck = ctx.db.constructionDeck.id.find(args.deckId);
    if (
      !foundInstance ||
      !foundDeck ||
      foundDeck.instanceId !== foundInstance.id
    )
      fail("Target construction instance and deck not found");
    instance = foundInstance;
    deck = foundDeck;
    actorId = `operator:${ctx.sender.toHexString()}`;
  } else {
    access = requireConveyorAccess(ctx, {
      targetInstanceId: args.instanceId,
      targetDeckId: args.deckId,
      requireStanding: true,
    });
    if (!access.canManageLane)
      fail(
        "Ship owner, station staff, or deployment operator required to install conveyor lanes",
      );
    instance = access.instance;
    deck = access.deck;
    actorId = access.actor.id;
  }

  const request = JSON.stringify({
    op: "install",
    instanceId: args.instanceId,
    deckId: args.deckId,
    laneId: args.laneId,
    freightBays: args.freightBays,
    speedMps: args.speedMps,
    maxQueue: args.maxQueue,
    autoUnload: args.autoUnload,
    accessX: args.accessX,
    accessY: args.accessY,
    accessZ: args.accessZ,
  });
  const receipt = checkConveyorReceipt(ctx, actorId, args.operationId, request);
  if (receipt.replay) return;

  if (!LANE_ID_PATTERN.test(args.laneId))
    fail(
      "Conveyor laneId must be 1-64 characters of letters, digits, '.', '_' or '-'",
    );
  if (
    !Number.isInteger(args.freightBays) ||
    args.freightBays < CONVEYOR_MIN_FREIGHT_BAYS ||
    args.freightBays > CONVEYOR_MAX_FREIGHT_BAYS
  )
    fail(
      `freightBays must be an integer in [${CONVEYOR_MIN_FREIGHT_BAYS}, ${CONVEYOR_MAX_FREIGHT_BAYS}]`,
    );
  if (![args.accessX, args.accessY, args.accessZ].every(Number.isFinite))
    fail("Conveyor access coordinates must be finite");
  if (
    args.accessZ < deck.elevation - 0.25 ||
    args.accessZ > deck.elevation + 2.0
  )
    fail("Conveyor access elevation must lie on the target deck");

  const frame = tryDeckCollision(ctx, instance, deck.id);
  if (access) requireActorStandingOnFloor(frame, access);
  if (
    frame &&
    !canOccupyDeck(
      frame,
      {
        shipId: instance.id,
        deckId: deck.id,
        position: [args.accessX, args.accessY],
      },
      0.3,
    )
  )
    fail("Conveyor access point must lie on qualified free floor");

  const laneKey = stationConveyorLaneKey(instance.id, deck.id, args.laneId);
  const existingOnDeck = [
    ...ctx.db.stationConveyorLane.by_instance_deck.filter([
      instance.id,
      deck.id,
    ]),
  ];
  if (
    ctx.db.stationConveyorLane.id.find(laneKey) ||
    existingOnDeck.some((l) => l.laneId === args.laneId)
  )
    fail(`Conveyor lane ${args.laneId} already exists on this deck`);
  if (existingOnDeck.length >= CONVEYOR_MAX_LANES)
    fail(
      `Deck already has the maximum ${CONVEYOR_MAX_LANES} parallel conveyor lanes`,
    );

  const initial = qualifySim(() =>
    createConveyorLane({
      laneId: args.laneId,
      freightBays: args.freightBays,
      speedMps: args.speedMps,
      maxQueue: args.maxQueue,
      autoUnload: args.autoUnload,
    }),
  );

  const revision = 1n;
  ctx.db.stationConveyorLane.insert({
    id: laneKey,
    instanceId: instance.id,
    deckId: deck.id,
    laneId: initial.laneId,
    freightBays: initial.freightBays,
    segmentCount: initial.segmentCount,
    lengthM: initial.lengthM,
    speedMps: initial.speedMps,
    maxQueue: initial.maxQueue,
    autoUnload: initial.autoUnload,
    accessX: args.accessX,
    accessY: args.accessY,
    accessZ: args.accessZ,
    enabled: true,
    powered: true,
    obstructed: false,
    hasObstruction: false,
    obstructionM: -1,
    downstreamFull: false,
    segmentsJson: "",
    stateJson: JSON.stringify(initial),
    status: initial.status,
    indicator: initial.indicator,
    beltPhaseM: initial.beltPhaseM,
    revision,
    lastTickMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    actorId,
    args.operationId,
    request,
    laneKey,
    revision,
  );
}

/**
 * Authoritative reducer binding a conveyor lane to optional source and/or
 * destination `inventory_container` roots on the same host instance/station (#260).
 * Restricted to deployment operator, ship owner, or hosted station staff.
 */
export function bindStationConveyorContainers(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    sourceContainerId: string;
    destinationContainerId: string;
    expectedRevision: bigint;
  },
) {
  const operator = isDeploymentOperator(ctx);
  let lane: LaneRow;
  let actorId: string;
  let access: ConveyorAccess | undefined;

  if (operator) {
    const found = ctx.db.stationConveyorLane.id.find(args.laneKey);
    if (!found) fail(`Conveyor lane not found: ${args.laneKey}`);
    lane = found;
    actorId = `operator:${ctx.sender.toHexString()}`;
  } else {
    access = requireConveyorAccess(ctx, { requireStanding: true });
    if (!access.canManageLane)
      fail(
        "Ship owner, station staff, or deployment operator required to bind conveyor containers",
      );
    lane = requireAccessibleLane(ctx, access, args.laneKey);
    actorId = access.actor.id;
  }

  const request = JSON.stringify({
    op: "bind-containers",
    laneKey: args.laneKey,
    sourceContainerId: args.sourceContainerId,
    destinationContainerId: args.destinationContainerId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(ctx, actorId, args.operationId, request);
  if (receipt.replay) return;

  if (access) requireBeltReach(ctx, access, lane);
  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");

  if (
    args.sourceContainerId !== "" &&
    args.destinationContainerId !== "" &&
    args.sourceContainerId === args.destinationContainerId
  ) {
    fail("Source and destination containers must be distinct");
  }

  const validateHostContainer = (cid: string, label: string) => {
    if (cid === "") return;
    const container = ctx.db.inventoryContainer.id.find(cid);
    const scope = ctx.db.inventoryContainerScope.containerId.find(cid);
    if (
      !container ||
      container.kind !== "grid" ||
      container.parentItemId !== "" ||
      !scope ||
      scope.lifecycle !== "active" ||
      scope.rootKind !== "instance" ||
      scope.rootContainerId !== cid ||
      scope.instanceId !== lane.instanceId
    ) {
      fail(
        `${label} container must be an active root grid container on the same host instance`,
      );
    }
  };

  validateHostContainer(args.sourceContainerId, "Source");
  validateHostContainer(args.destinationContainerId, "Destination");

  const transitContainerId = ensureLaneTransitContainer(ctx, lane);
  const existing = ctx.db.stationConveyorBinding.laneKey.find(lane.id);
  const nowMicros = ctx.timestamp.microsSinceUnixEpoch;
  const nextBinding: BindingRow = {
    laneKey: lane.id,
    instanceId: lane.instanceId,
    deckId: lane.deckId,
    sourceContainerId: args.sourceContainerId,
    destinationContainerId: args.destinationContainerId,
    transitContainerId,
    revision: (existing?.revision ?? 0n) + 1n,
    updatedMicros: nowMicros,
  };
  if (existing) ctx.db.stationConveyorBinding.laneKey.update(nextBinding);
  else ctx.db.stationConveyorBinding.insert(nextBinding);

  // Keep in-flight parcel destination metadata synchronized with the lane binding.
  for (const parcelItem of [
    ...ctx.db.stationConveyorParcelItem.by_lane.filter(lane.id),
  ]) {
    if (parcelItem.destinationContainerId !== args.destinationContainerId) {
      ctx.db.stationConveyorParcelItem.id.update({
        ...parcelItem,
        destinationContainerId: args.destinationContainerId,
      });
    }
  }

  const state = parseLaneState(lane);
  const { control } = laneControlFromAuthoritativeState(
    ctx,
    lane,
    state,
    nextBinding,
  );
  const evaluated = stepConveyorLane(state, control, 0);
  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    stateJson: JSON.stringify(evaluated.state),
    status: evaluated.state.status,
    indicator: evaluated.state.indicator,
    beltPhaseM: evaluated.state.beltPhaseM,
    revision: nextRevision,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    actorId,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

/**
 * Authoritative reducer enqueuing a real `inventory_item` onto a conveyor lane (#260).
 * Validates actor access, reach + LOS, CAS revisions (lane, container, item),
 * station commerce policy, and slot compatibility, then atomically moves the real
 * item UUID into belt transit custody so it cannot be double-spent while in transit.
 */
export function enqueueInventoryConveyorParcel(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    sourceContainerId: string;
    itemId: string;
    expectedRevision: bigint;
    expectedContainerRevision: bigint;
    expectedItemRevision: bigint;
  },
) {
  const access = requireConveyorAccess(ctx, { requireStanding: true });
  const lane = requireAccessibleLane(ctx, access, args.laneKey);
  const request = JSON.stringify({
    op: "enqueue-inventory",
    laneKey: args.laneKey,
    sourceContainerId: args.sourceContainerId,
    itemId: args.itemId,
    expectedRevision: args.expectedRevision.toString(),
    expectedContainerRevision: args.expectedContainerRevision.toString(),
    expectedItemRevision: args.expectedItemRevision.toString(),
  });
  const receipt = checkConveyorReceipt(
    ctx,
    access.actor.id,
    args.operationId,
    request,
  );
  if (receipt.replay) return;

  requireBeltReach(ctx, access, lane);
  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");

  const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
  if (
    binding &&
    binding.sourceContainerId !== "" &&
    binding.sourceContainerId !== args.sourceContainerId
  ) {
    fail("Conveyor lane is bound to a different source container");
  }
  if (
    binding &&
    binding.destinationContainerId !== "" &&
    binding.destinationContainerId === args.sourceContainerId
  ) {
    fail("Source container cannot be the lane's destination container");
  }

  const sourceContainer = ctx.db.inventoryContainer.id.find(
    args.sourceContainerId,
  );
  const sourceScope = ctx.db.inventoryContainerScope.containerId.find(
    args.sourceContainerId,
  );
  if (
    !sourceContainer ||
    sourceContainer.kind !== "grid" ||
    !sourceScope ||
    sourceScope.lifecycle !== "active" ||
    (sourceScope.rootKind !== "character" &&
      sourceScope.rootKind !== "instance")
  ) {
    fail("Source container is unavailable or inactive");
  }

  if (sourceScope.rootKind === "character") {
    if (sourceScope.rootCharacterId !== access.actor.id)
      fail("Cannot enqueue items from another character's inventory");
  } else {
    if (sourceScope.instanceId !== access.instance.id)
      fail("Source container does not belong to this host instance");
    const isBoundSource = binding?.sourceContainerId === args.sourceContainerId;
    if (!isBoundSource) {
      if (sourceScope.deckId !== access.deck.id)
        fail("Source container is not on your current deck");
      const frame = tryDeckCollision(ctx, access.instance, access.deck.id);
      if (
        !canActorReachPoint(
          frame,
          access,
          sourceScope.accessX,
          sourceScope.accessY,
          sourceScope.accessZ,
        )
      ) {
        fail(
          "Move within 2.5 m with clear line of sight to the source container",
        );
      }
    }
    checkStationContainerPolicy(ctx, access, args.sourceContainerId, "take");
  }

  if (binding && binding.destinationContainerId !== "") {
    checkStationContainerPolicy(
      ctx,
      access,
      binding.destinationContainerId,
      "place",
    );
  }

  const currentSourceRev = effectiveContainerRevision(
    ctx,
    args.sourceContainerId,
    sourceScope.revision,
  );
  if (currentSourceRev !== args.expectedContainerRevision)
    fail("Stale source container revision");

  const item = ctx.db.inventoryItem.id.find(args.itemId);
  const membership = ctx.db.inventoryItemMembership.itemId.find(args.itemId);
  if (
    !item ||
    !membership ||
    item.containerId !== args.sourceContainerId ||
    membership.containerId !== args.sourceContainerId ||
    item.equipmentSlot !== ""
  ) {
    fail("Inventory item is not in the specified source container");
  }
  if (ctx.db.stationConveyorParcelItem.itemId.find(args.itemId)) {
    fail("Inventory item is already in conveyor transit");
  }
  if (membership.revision !== args.expectedItemRevision)
    fail("Stale inventory item revision");
  requireUnbound(ctx, item.id);

  const defs = itemDefinitions(ctx);
  const def = defs.find(item);
  if (!def) fail(`Unknown item definition ${item.definitionId}`);

  // If the lane is bound to a slot-policy destination container, reject items
  // that can never match any slot in that policy (temporary fullness is allowed).
  if (binding && binding.destinationContainerId !== "") {
    const destContainer = ctx.db.inventoryContainer.id.find(
      binding.destinationContainerId,
    );
    const destPolicyRow =
      ctx.db.inventoryContainerSlotPolicy?.containerId?.find(
        binding.destinationContainerId,
      );
    if (destContainer && destPolicyRow) {
      const policy = qualifySim(() =>
        parseContainerSlotPolicy(destPolicyRow.policyJson, destContainer),
      );
      if ((item.quantity ?? 1) > policy.maxQuantityPerSlot) {
        fail(
          `Destination container slot policy allows quantity ${policy.maxQuantityPerSlot} per slot`,
        );
      }
      const hasNested =
        [...ctx.db.inventoryContainer.by_parent_item.filter(item.id)].length >
        0;
      const anySlotCompatible = policy.slots.some(
        (slot) =>
          checkDefinitionCompatibleWithSlot(policy, slot, def, hasNested).ok &&
          fitDefinitionInSlot(slot, def) !== undefined,
      );
      if (!anySlotCompatible) {
        fail(
          `Destination container slot policy does not accept item ${item.definitionId}`,
        );
      }
    }
  }

  const state = parseLaneState(lane);
  const wasEmpty = state.parcels.length === 0 && state.inputQueue.length === 0;
  const result = enqueueConveyorParcel(state, {
    id: item.id,
    definitionId: item.definitionId,
  });
  if (!result.ok) fail(result.message);

  // Atomically transfer item (and any nested containers/items) into belt transit custody.
  const transitId = ensureLaneTransitContainer(ctx, lane);
  const subtree = collectItemSubtree(ctx.db, item.id);
  const nextItem = {
    ...item,
    characterId: "",
    containerId: transitId,
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
  };
  ctx.db.inventoryItem.id.update(nextItem);
  recordItemMove(ctx, item, nextItem, {
    causationId: `conveyor-enqueue:${access.actor.id}:${args.operationId}`,
    actorId: access.actor.id,
  });
  ctx.db.inventoryItemMembership.itemId.update({
    ...membership,
    containerId: transitId,
    rootContainerId: transitId,
    rootCharacterId: "",
    revision: membership.revision + 1n,
  });

  for (const childItemId of subtree.itemIds) {
    if (childItemId === item.id) continue;
    const childItem = ctx.db.inventoryItem.id.find(childItemId);
    const childMem = ctx.db.inventoryItemMembership.itemId.find(childItemId);
    if (childItem) {
      ctx.db.inventoryItem.id.update({ ...childItem, characterId: "" });
    }
    if (childMem) {
      ctx.db.inventoryItemMembership.itemId.update({
        ...childMem,
        rootContainerId: transitId,
        rootCharacterId: "",
      });
    }
  }
  for (const childContainerId of subtree.containerIds) {
    const childContainer = ctx.db.inventoryContainer.id.find(childContainerId);
    const childScope =
      ctx.db.inventoryContainerScope.containerId.find(childContainerId);
    if (childContainer) {
      ctx.db.inventoryContainer.id.update({
        ...childContainer,
        characterId: "",
      });
    }
    if (childScope) {
      ctx.db.inventoryContainerScope.containerId.update({
        ...childScope,
        rootContainerId: transitId,
        rootKind: "conveyor-transit",
        rootCharacterId: "",
        lifecycle: "transit",
      });
    }
  }

  if (sourceScope.rootKind === "character") {
    const movedIds = new Set(subtree.itemIds);
    for (const h of [
      ...(ctx.db.inventoryHotbar?.by_character?.filter(access.actor.id) ?? []),
    ]) {
      if (movedIds.has(h.itemId)) {
        ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
      }
    }
  }

  bumpContainerRevision(ctx, args.sourceContainerId);

  const nowMicros = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.stationConveyorParcelItem.insert({
    id: `${lane.id}:${item.id}`,
    laneKey: lane.id,
    instanceId: lane.instanceId,
    parcelId: item.id,
    itemId: item.id,
    sourceContainerId: args.sourceContainerId,
    destinationContainerId: binding?.destinationContainerId ?? "",
    ownerCharacterId: access.actor.id,
    enqueuedMicros: nowMicros,
  });

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    stateJson: JSON.stringify(result.state),
    status: result.state.status,
    indicator: result.state.indicator,
    beltPhaseM: result.state.beltPhaseM,
    revision: nextRevision,
    lastTickMicros: wasEmpty ? nowMicros : lane.lastTickMicros,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    access.actor.id,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

/**
 * Operator-only synthetic parcel enqueue for maintenance/preview lanes.
 * Live gameplay must use `enqueueInventoryConveyorParcel` bound to real item UUIDs.
 */
export function enqueueStationConveyorParcel(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    parcelId: string;
    definitionId: string;
    expectedRevision: bigint;
  },
) {
  requireShipOperator(ctx);
  const lane = ctx.db.stationConveyorLane.id.find(args.laneKey);
  if (!lane) fail(`Conveyor lane not found: ${args.laneKey}`);
  const actorId = `operator:${ctx.sender.toHexString()}`;
  const request = JSON.stringify({
    op: "enqueue",
    laneKey: args.laneKey,
    parcelId: args.parcelId,
    definitionId: args.definitionId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(ctx, actorId, args.operationId, request);
  if (receipt.replay) return;

  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");
  if (args.definitionId.length > 128)
    fail("Parcel definitionId must be <= 128 characters");

  const state = parseLaneState(lane);
  const wasEmpty = state.parcels.length === 0 && state.inputQueue.length === 0;
  const result = enqueueConveyorParcel(
    state,
    args.definitionId.length > 0
      ? { id: args.parcelId, definitionId: args.definitionId }
      : { id: args.parcelId },
  );
  if (!result.ok) fail(result.message);

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    stateJson: JSON.stringify(result.state),
    status: result.state.status,
    indicator: result.state.indicator,
    beltPhaseM: result.state.beltPhaseM,
    revision: nextRevision,
    lastTickMicros: wasEmpty
      ? ctx.timestamp.microsSinceUnixEpoch
      : lane.lastTickMicros,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    actorId,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

/**
 * Conveyor lane control reducer (#247, #260):
 * - Regular admitted players may toggle `enabled` (belt start/stop switch)
 *   within 2.5 m + LOS, but CANNOT spoof `powered`, `obstructed`,
 *   `hasObstruction`, `obstructionM`, `downstreamFull`, or `segmentsJson`.
 * - Deployment operator may inject/clear fault, power, and downstream overrides
 *   for maintenance and testing.
 */
export function setStationConveyorControl(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    enabled: boolean;
    powered: boolean;
    obstructed: boolean;
    hasObstruction: boolean;
    obstructionM: number;
    downstreamFull: boolean;
    segmentsJson: string;
    expectedRevision: bigint;
  },
) {
  const operator = isDeploymentOperator(ctx);
  let lane: LaneRow;
  let actorId: string;
  let access: ConveyorAccess | undefined;

  if (operator) {
    const found = ctx.db.stationConveyorLane.id.find(args.laneKey);
    if (!found) fail(`Conveyor lane not found: ${args.laneKey}`);
    lane = found;
    actorId = `operator:${ctx.sender.toHexString()}`;
  } else {
    access = requireConveyorAccess(ctx, { requireStanding: true });
    lane = requireAccessibleLane(ctx, access, args.laneKey);
    actorId = access.actor.id;
  }

  const request = JSON.stringify({
    op: "control",
    laneKey: args.laneKey,
    enabled: args.enabled,
    powered: args.powered,
    obstructed: args.obstructed,
    hasObstruction: args.hasObstruction,
    obstructionM: args.hasObstruction ? args.obstructionM : -1,
    downstreamFull: args.downstreamFull,
    segmentsJson: args.segmentsJson,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(ctx, actorId, args.operationId, request);
  if (receipt.replay) return;

  if (access) requireBeltReach(ctx, access, lane);
  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");

  if (args.hasObstruction) {
    if (
      !Number.isFinite(args.obstructionM) ||
      args.obstructionM < 0 ||
      args.obstructionM > lane.lengthM
    )
      fail(`obstructionM must be finite and in [0, ${lane.lengthM}]`);
  }
  const normalizedObstructionM = args.hasObstruction ? args.obstructionM : -1;
  const { normalized: normalizedSegmentsJson } = parseSegmentsJson(
    args.segmentsJson,
    lane.segmentCount,
  );

  const state = parseLaneState(lane);
  const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);

  let nextPowered = lane.powered;
  let nextObstructed = lane.obstructed;
  let nextHasObstruction = lane.hasObstruction;
  let nextObstructionM = lane.obstructionM;
  let nextDownstreamFull = lane.downstreamFull;
  let nextSegmentsJson = lane.segmentsJson;

  if (operator) {
    nextPowered = args.powered;
    nextObstructed = args.obstructed;
    nextHasObstruction = args.hasObstruction;
    nextObstructionM = normalizedObstructionM;
    nextDownstreamFull = args.downstreamFull;
    nextSegmentsJson = normalizedSegmentsJson;
  } else {
    const currentEffectivePowered = resolveAuthoritativeLanePower(ctx, lane);
    const currentEffectiveDownstreamFull = resolveAuthoritativeDownstreamFull(
      ctx,
      lane,
      state,
      binding,
    );
    if (
      args.powered !== currentEffectivePowered ||
      args.downstreamFull !== currentEffectiveDownstreamFull ||
      args.obstructed !== lane.obstructed ||
      args.hasObstruction !== lane.hasObstruction ||
      normalizedObstructionM !== lane.obstructionM ||
      normalizedSegmentsJson !== lane.segmentsJson
    ) {
      fail(
        "Only deployment operator may override conveyor power, fault, or downstream state",
      );
    }
  }

  const candidateLane: LaneRow = {
    ...lane,
    enabled: args.enabled,
    powered: nextPowered,
    obstructed: nextObstructed,
    hasObstruction: nextHasObstruction,
    obstructionM: nextObstructionM,
    downstreamFull: nextDownstreamFull,
    segmentsJson: nextSegmentsJson,
  };
  const { control } = laneControlFromAuthoritativeState(
    ctx,
    candidateLane,
    state,
    binding,
  );
  const evaluated = stepConveyorLane(state, control, 0);

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...candidateLane,
    stateJson: JSON.stringify(evaluated.state),
    status: evaluated.state.status,
    indicator: evaluated.state.indicator,
    beltPhaseM: evaluated.state.beltPhaseM,
    revision: nextRevision,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    actorId,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

/**
 * Operator-only manual tick trigger (#260).
 * Always computes elapsed `dtS` strictly from server clock
 * (`ctx.timestamp.microsSinceUnixEpoch - lane.lastTickMicros`, clamped to
 * `CONVEYOR_MAX_TICK_DT_S`); caller-supplied `dtS` can never exceed real
 * server elapsed time.
 */
export function stepStationConveyorTick(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    dtS: number;
    expectedRevision: bigint;
  },
) {
  requireShipOperator(ctx);
  const lane = ctx.db.stationConveyorLane.id.find(args.laneKey);
  if (!lane) fail(`Conveyor lane not found: ${args.laneKey}`);
  const actorId = `operator:${ctx.sender.toHexString()}`;
  const request = JSON.stringify({
    op: "tick",
    laneKey: args.laneKey,
    dtS: args.dtS,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(ctx, actorId, args.operationId, request);
  if (receipt.replay) return;

  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");
  if (
    !Number.isFinite(args.dtS) ||
    args.dtS <= 0 ||
    args.dtS > CONVEYOR_MAX_TICK_DT_S
  )
    fail(
      `Conveyor tick dtS must be finite and in (0, ${CONVEYOR_MAX_TICK_DT_S}]`,
    );

  const { nextRevision } = stepSingleLaneFromServerClock(ctx, lane, {
    forceRevisionBump: true,
    causationPrefix: `conveyor-op-tick:${args.operationId}`,
    actorId,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    actorId,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

export function unloadStationConveyorParcel(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    expectedRevision: bigint;
  },
) {
  const access = requireConveyorAccess(ctx, { requireStanding: true });
  const lane = requireAccessibleLane(ctx, access, args.laneKey);
  const request = JSON.stringify({
    op: "unload",
    laneKey: args.laneKey,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(
    ctx,
    access.actor.id,
    args.operationId,
    request,
  );
  if (receipt.replay) return;

  requireBeltReach(ctx, access, lane);
  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");

  const state = parseLaneState(lane);
  const unloaded = unloadLeadConveyorParcel(state);
  if (!unloaded.parcel) fail("No parcel is ready at the conveyor exit");

  const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
  const parcelItem = ctx.db.stationConveyorParcelItem?.id?.find(
    `${lane.id}:${unloaded.parcel.id}`,
  );
  if (parcelItem) {
    const boundDestId = binding
      ? binding.destinationContainerId
      : parcelItem.destinationContainerId;
    let targetContainerId = boundDestId;
    if (!targetContainerId) {
      if (
        parcelItem.ownerCharacterId !== access.actor.id &&
        !access.canManageLane
      ) {
        fail(
          "Only the parcel owner or lane manager may claim an unbound parcel",
        );
      }
      targetContainerId =
        findActorPocketsContainerId(ctx, access.actor.id) ?? "";
      if (!targetContainerId) {
        fail(
          "No destination container bound and actor has no pockets container",
        );
      }
    }
    const delivered = deliverParcelItemToContainer(
      ctx,
      lane,
      parcelItem,
      targetContainerId,
      {
        causationId: `conveyor-unload:${access.actor.id}:${args.operationId}`,
        actorId: access.actor.id,
      },
    );
    if (!delivered.ok) fail(delivered.reason);
  }

  const { control } = laneControlFromAuthoritativeState(
    ctx,
    lane,
    unloaded.state,
    binding,
  );
  const evaluated = stepConveyorLane(unloaded.state, control, 0);

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    stateJson: JSON.stringify(evaluated.state),
    status: evaluated.state.status,
    indicator: evaluated.state.indicator,
    beltPhaseM: evaluated.state.beltPhaseM,
    revision: nextRevision,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    access.actor.id,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

export function removeStationConveyorParcel(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    parcelId: string;
    expectedRevision: bigint;
  },
) {
  const access = requireConveyorAccess(ctx, { requireStanding: true });
  const lane = requireAccessibleLane(ctx, access, args.laneKey);
  const request = JSON.stringify({
    op: "remove",
    laneKey: args.laneKey,
    parcelId: args.parcelId,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(
    ctx,
    access.actor.id,
    args.operationId,
    request,
  );
  if (receipt.replay) return;

  requireBeltReach(ctx, access, lane);
  if (lane.revision !== args.expectedRevision)
    fail("Stale conveyor lane revision");

  const state = parseLaneState(lane);
  const removed = removeConveyorParcel(state, args.parcelId);
  if (!removed.parcel)
    fail(`Parcel ${args.parcelId} is not on conveyor lane ${lane.laneId}`);

  const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
  const parcelItem = ctx.db.stationConveyorParcelItem?.id?.find(
    `${lane.id}:${removed.parcel.id}`,
  );
  if (parcelItem) {
    if (
      parcelItem.ownerCharacterId !== access.actor.id &&
      !access.canManageLane
    ) {
      fail("Only the parcel owner or lane manager may remove this parcel");
    }
    const pocketsId = findActorPocketsContainerId(ctx, access.actor.id);
    let delivered: { ok: true } | { ok: false; reason: string } = {
      ok: false,
      reason: "No target container available for removed parcel item",
    };
    if (pocketsId) {
      delivered = deliverParcelItemToContainer(
        ctx,
        lane,
        parcelItem,
        pocketsId,
        {
          causationId: `conveyor-remove:${access.actor.id}:${args.operationId}`,
          actorId: access.actor.id,
        },
      );
    }
    if (!delivered.ok && parcelItem.sourceContainerId) {
      delivered = deliverParcelItemToContainer(
        ctx,
        lane,
        parcelItem,
        parcelItem.sourceContainerId,
        {
          causationId: `conveyor-remove:${access.actor.id}:${args.operationId}`,
          actorId: access.actor.id,
        },
      );
    }
    if (!delivered.ok) fail(delivered.reason);
  }

  const { control } = laneControlFromAuthoritativeState(
    ctx,
    lane,
    removed.state,
    binding,
  );
  const evaluated = stepConveyorLane(removed.state, control, 0);

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    stateJson: JSON.stringify(evaluated.state),
    status: evaluated.state.status,
    indicator: evaluated.state.indicator,
    beltPhaseM: evaluated.state.beltPhaseM,
    revision: nextRevision,
  });
  writeConveyorReceipt(
    ctx,
    receipt.id,
    access.actor.id,
    args.operationId,
    request,
    lane.id,
    nextRevision,
  );
}

function visibleConveyorLanesFor(
  ctx: ReadContext,
  access: ConveyorAccess,
): LaneRow[] {
  const lanes = [
    ...ctx.db.stationConveyorLane.by_instance_deck.filter([
      access.instance.id,
      access.deck.id,
    ]),
  ].sort((a, b) => a.laneId.localeCompare(b.laneId));

  // Owners and station staff keep full visibility across their deck.
  if (
    access.instance.owner.isEqual(ctx.sender) ||
    access.stationRole === "staff"
  ) {
    return lanes;
  }

  const visibility = resolveInteriorVisibility(
    ctx,
    access.actor,
    access.instance,
    access.deck,
  );
  return lanes.filter((lane) => {
    const startVisible = visibility.isPointVisible(lane.accessX, lane.accessY);
    const midVisible = visibility.isPointVisible(
      lane.accessX + lane.lengthM / 2,
      lane.accessY,
    );
    const endVisible = visibility.isPointVisible(
      lane.accessX + lane.lengthM,
      lane.accessY,
    );
    if (startVisible || midVisible || endVisible) return true;
    const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
    if (binding && ctx.db.stationContainerPolicy?.containerId) {
      for (const cid of [
        binding.sourceContainerId,
        binding.destinationContainerId,
      ]) {
        if (!cid) continue;
        const policy = ctx.db.stationContainerPolicy.containerId.find(cid);
        if (
          policy?.roomId &&
          isRoomNameVisible(
            visibility,
            access.instance,
            access.deck,
            policy.roomId,
          )
        ) {
          return true;
        }
      }
    }
    return false;
  });
}

/** Actor-scoped view of freight conveyor lanes on the caller's admitted deck. */
export function ownStationConveyorLanes(ctx: ReadContext) {
  const access = resolveConveyorAccess(ctx, {
    mode: "read",
    requireStanding: false,
  });
  if (!access) return [];
  const lanes = visibleConveyorLanesFor(ctx, access);

  return lanes.map((lane) => {
    const state = parseLaneState(lane);
    const binding = ctx.db.stationConveyorBinding?.laneKey?.find(lane.id);
    const effectivePowered = resolveAuthoritativeLanePower(ctx, lane);
    const effectiveDownstreamFull = resolveAuthoritativeDownstreamFull(
      ctx,
      lane,
      state,
      binding,
    );
    const effectiveSpeedMps =
      effectivePowered &&
      lane.enabled &&
      (lane.status === "running" || state.parcels.some((p) => p.moving))
        ? lane.speedMps
        : 0;
    return {
      id: lane.id,
      instanceId: lane.instanceId,
      deckId: lane.deckId,
      laneId: lane.laneId,
      freightBays: lane.freightBays,
      segmentCount: lane.segmentCount,
      lengthM: lane.lengthM,
      speedMps: lane.speedMps,
      autoUnload: lane.autoUnload,
      enabled: lane.enabled,
      powered: effectivePowered,
      obstructed: lane.obstructed,
      hasObstruction: lane.hasObstruction,
      obstructionM: lane.obstructionM,
      downstreamFull: effectiveDownstreamFull,
      status: lane.status,
      indicator: lane.indicator,
      beltPhaseM: lane.beltPhaseM,
      segmentStatusesJson: JSON.stringify(state.segmentStatuses),
      parcelCount: state.parcels.length,
      queueCount: state.inputQueue.length,
      revision: lane.revision,
      effectiveSpeedMps,
      lastTickMicros: lane.lastTickMicros,
      sourceContainerId: binding?.sourceContainerId ?? "",
      destinationContainerId: binding?.destinationContainerId ?? "",
    };
  });
}

/** Actor-scoped view of belt and queued parcels on admitted conveyor lanes. */
export function ownStationConveyorParcels(ctx: ReadContext) {
  const access = resolveConveyorAccess(ctx, {
    mode: "read",
    requireStanding: false,
  });
  if (!access) return [];
  const lanes = visibleConveyorLanesFor(ctx, access);

  const rows: {
    id: string;
    laneKey: string;
    laneId: string;
    parcelId: string;
    definitionId: string;
    centerM: number;
    moving: boolean;
    queued: boolean;
    queueIndex: number;
    revision: bigint;
    itemId: string;
    lastTickMicros: bigint;
    effectiveSpeedMps: number;
  }[] = [];

  for (const lane of lanes) {
    const state = parseLaneState(lane);
    const effectivePowered = resolveAuthoritativeLanePower(ctx, lane);
    for (const parcel of state.parcels) {
      const parcelKey = `${lane.id}:${parcel.id}`;
      const parcelItem = ctx.db.stationConveyorParcelItem?.id?.find(parcelKey);
      const isMoving = effectivePowered && lane.enabled && parcel.moving;
      rows.push({
        id: parcelKey,
        laneKey: lane.id,
        laneId: lane.laneId,
        parcelId: parcel.id,
        definitionId: parcel.definitionId ?? "",
        centerM: parcel.centerM,
        moving: isMoving,
        queued: false,
        queueIndex: -1,
        revision: lane.revision,
        itemId: parcelItem?.itemId ?? "",
        lastTickMicros: lane.lastTickMicros,
        effectiveSpeedMps: isMoving ? lane.speedMps : 0,
      });
    }
    for (let i = 0; i < state.inputQueue.length; i++) {
      const queued = state.inputQueue[i]!;
      const parcelKey = `${lane.id}:${queued.id}`;
      const parcelItem = ctx.db.stationConveyorParcelItem?.id?.find(parcelKey);
      rows.push({
        id: parcelKey,
        laneKey: lane.id,
        laneId: lane.laneId,
        parcelId: queued.id,
        definitionId: queued.definitionId ?? "",
        centerM: -1,
        moving: false,
        queued: true,
        queueIndex: i,
        revision: lane.revision,
        itemId: parcelItem?.itemId ?? "",
        lastTickMicros: lane.lastTickMicros,
        effectiveSpeedMps: 0,
      });
    }
  }
  return rows;
}
