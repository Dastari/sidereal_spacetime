/**
 * Server-authoritative station freight conveyor lanes (#247).
 *
 * Enforces sender-derived admission and authorization (owned game ship, owner
 * construction review grant, or accepted passenger visit with `inventory.transfer`),
 * qualified floor standing, 3D belt reach + LOS, CAS revisions, bounded tick steps,
 * and `operationId` idempotency receipts while delegating belt physics purely to
 * `@sidereal/sim/station-conveyor`.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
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
import {
  GAME_OWNED_TEMPLATE_NAMESPACE,
  ownedGameShipAccess,
} from "./game-ship-access-authority";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { constructionCollision } from "./construction-doors";
import { createConstructionStandingSupport } from "./construction-standing-support";
export {
  stationConveyorLaneProjection,
  stationConveyorParcelProjection,
} from "./station-conveyor-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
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

const standingSupport = createConstructionStandingSupport();

export const CONVEYOR_REACH_M = 2.5;
const CONVEYOR_REACH_EPS = 1e-6;
export const CONVEYOR_MAX_TICK_DT_S = 1.0;
const MAX_RECEIPTS_PER_ACTOR = 128;
const MAX_GRANT_SCAN = 128;
const OPERATION_ID_PATTERN = /^[A-Za-z0-9:._-]{1,96}$/;
const LANE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const ALLOWED_SEGMENT_KEYS = new Set(["powered", "obstructed", "damaged"]);

interface ConveyorAccess {
  actor: CharacterRow;
  location: LocationRow;
  instance: InstanceRow;
  deck: DeckRow;
}

function fail(message: string): never {
  throw new SenderError(message);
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
  const actors = [...ctx.db.character.by_owner.filter(ctx.sender)];
  if (actors.length !== 1) return undefined;
  const actor = actors[0]!;
  if (!actor.connected || !actor.owner.isEqual(ctx.sender)) return undefined;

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

  if (!allowedGame && !allowedOwnerReview && !allowedPassenger)
    return undefined;
  return { actor, location, instance, deck };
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

function requireBeltReach(ctx: Context, access: ConveyorAccess, lane: LaneRow) {
  const frame = tryDeckCollision(ctx, access.instance, access.deck.id);
  requireActorStandingOnFloor(frame, access);
  const actorZ = standingSupport({
    actor: access.actor,
    location: access.location,
    instance: access.instance,
    deck: access.deck,
  });
  const actorLoc = {
    shipId: access.instance.id,
    deckId: access.deck.id,
    position: [access.actor.localX, access.actor.localY] as [number, number],
  };

  const canReachPoint = (tx: number, ty: number, tz: number): boolean => {
    const dist = Math.hypot(
      access.actor.localX - tx,
      access.actor.localY - ty,
      actorZ - tz,
    );
    if (!Number.isFinite(dist) || dist > CONVEYOR_REACH_M + CONVEYOR_REACH_EPS)
      return false;
    if (!frame) return true;
    return deckLineOfSight(frame, actorLoc, {
      shipId: access.instance.id,
      deckId: access.deck.id,
      position: [tx, ty],
    });
  };

  const offsetM = Math.max(
    0,
    Math.min(lane.lengthM, access.actor.localX - lane.accessX),
  );
  if (
    !canReachPoint(lane.accessX, lane.accessY, lane.accessZ) &&
    !canReachPoint(lane.accessX + offsetM, lane.accessY, lane.accessZ)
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

function laneControlFromRow(lane: LaneRow): ConveyorStepControl {
  const { segments } = parseSegmentsJson(lane.segmentsJson, lane.segmentCount);
  return {
    enabled: lane.enabled,
    powered: lane.powered,
    obstructed: lane.obstructed,
    obstructionM: lane.hasObstruction ? lane.obstructionM : null,
    downstreamFull: lane.downstreamFull,
    ...(segments ? { segments } : {}),
  };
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
  const access = requireConveyorAccess(ctx, {
    targetInstanceId: args.instanceId,
    targetDeckId: args.deckId,
    requireStanding: true,
  });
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
  const receipt = checkConveyorReceipt(
    ctx,
    access.actor.id,
    args.operationId,
    request,
  );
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
    args.accessZ < access.deck.elevation - 0.25 ||
    args.accessZ > access.deck.elevation + 2.0
  )
    fail("Conveyor access elevation must lie on the target deck");

  const frame = tryDeckCollision(ctx, access.instance, access.deck.id);
  requireActorStandingOnFloor(frame, access);
  if (
    frame &&
    !canOccupyDeck(
      frame,
      {
        shipId: access.instance.id,
        deckId: access.deck.id,
        position: [args.accessX, args.accessY],
      },
      0.3,
    )
  )
    fail("Conveyor access point must lie on qualified free floor");

  const laneKey = stationConveyorLaneKey(
    access.instance.id,
    access.deck.id,
    args.laneId,
  );
  const existingOnDeck = [
    ...ctx.db.stationConveyorLane.by_instance_deck.filter([
      access.instance.id,
      access.deck.id,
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
    instanceId: access.instance.id,
    deckId: access.deck.id,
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
    access.actor.id,
    args.operationId,
    request,
    laneKey,
    revision,
  );
}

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
  const access = requireConveyorAccess(ctx, { requireStanding: true });
  const lane = requireAccessibleLane(ctx, access, args.laneKey);
  const request = JSON.stringify({
    op: "enqueue",
    laneKey: args.laneKey,
    parcelId: args.parcelId,
    definitionId: args.definitionId,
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
  if (args.definitionId.length > 128)
    fail("Parcel definitionId must be <= 128 characters");

  const state = parseLaneState(lane);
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
  const access = requireConveyorAccess(ctx, { requireStanding: true });
  const lane = requireAccessibleLane(ctx, access, args.laneKey);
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

  if (args.hasObstruction) {
    if (
      !Number.isFinite(args.obstructionM) ||
      args.obstructionM < 0 ||
      args.obstructionM > lane.lengthM
    )
      fail(`obstructionM must be finite and in [0, ${lane.lengthM}]`);
  }
  const normalizedObstructionM = args.hasObstruction ? args.obstructionM : -1;
  const { normalized: normalizedSegmentsJson, segments } = parseSegmentsJson(
    args.segmentsJson,
    lane.segmentCount,
  );

  const state = parseLaneState(lane);
  const control: ConveyorStepControl = {
    enabled: args.enabled,
    powered: args.powered,
    obstructed: args.obstructed,
    obstructionM: args.hasObstruction ? normalizedObstructionM : null,
    downstreamFull: args.downstreamFull,
    ...(segments ? { segments } : {}),
  };
  const evaluated = stepConveyorLane(state, control, 0);

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    enabled: args.enabled,
    powered: args.powered,
    obstructed: args.obstructed,
    hasObstruction: args.hasObstruction,
    obstructionM: normalizedObstructionM,
    downstreamFull: args.downstreamFull,
    segmentsJson: normalizedSegmentsJson,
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

export function stepStationConveyorTick(
  ctx: Context,
  args: {
    operationId: string;
    laneKey: string;
    dtS: number;
    expectedRevision: bigint;
  },
) {
  const access = requireConveyorAccess(ctx, { requireStanding: false });
  const lane = requireAccessibleLane(ctx, access, args.laneKey);
  const request = JSON.stringify({
    op: "tick",
    laneKey: args.laneKey,
    dtS: args.dtS,
    expectedRevision: args.expectedRevision.toString(),
  });
  const receipt = checkConveyorReceipt(
    ctx,
    access.actor.id,
    args.operationId,
    request,
  );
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

  const state = parseLaneState(lane);
  const control = laneControlFromRow(lane);
  const stepped = stepConveyorLane(state, control, args.dtS);

  const nextRevision = lane.revision + 1n;
  ctx.db.stationConveyorLane.id.update({
    ...lane,
    stateJson: JSON.stringify(stepped.state),
    status: stepped.state.status,
    indicator: stepped.state.indicator,
    beltPhaseM: stepped.state.beltPhaseM,
    revision: nextRevision,
    lastTickMicros: ctx.timestamp.microsSinceUnixEpoch,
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

  const control = laneControlFromRow(lane);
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

  const control = laneControlFromRow(lane);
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

/** Actor-scoped view of freight conveyor lanes on the caller's admitted deck. */
export function ownStationConveyorLanes(ctx: ReadContext) {
  const access = resolveConveyorAccess(ctx, {
    mode: "read",
    requireStanding: false,
  });
  if (!access) return [];
  const lanes = [
    ...ctx.db.stationConveyorLane.by_instance_deck.filter([
      access.instance.id,
      access.deck.id,
    ]),
  ].sort((a, b) => a.laneId.localeCompare(b.laneId));

  return lanes.map((lane) => {
    const state = parseLaneState(lane);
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
      powered: lane.powered,
      obstructed: lane.obstructed,
      hasObstruction: lane.hasObstruction,
      obstructionM: lane.obstructionM,
      downstreamFull: lane.downstreamFull,
      status: lane.status,
      indicator: lane.indicator,
      beltPhaseM: lane.beltPhaseM,
      segmentStatusesJson: JSON.stringify(state.segmentStatuses),
      parcelCount: state.parcels.length,
      queueCount: state.inputQueue.length,
      revision: lane.revision,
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
  const lanes = [
    ...ctx.db.stationConveyorLane.by_instance_deck.filter([
      access.instance.id,
      access.deck.id,
    ]),
  ].sort((a, b) => a.laneId.localeCompare(b.laneId));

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
  }[] = [];

  for (const lane of lanes) {
    const state = parseLaneState(lane);
    for (const parcel of state.parcels) {
      rows.push({
        id: `${lane.id}:${parcel.id}`,
        laneKey: lane.id,
        laneId: lane.laneId,
        parcelId: parcel.id,
        definitionId: parcel.definitionId ?? "",
        centerM: parcel.centerM,
        moving: parcel.moving,
        queued: false,
        queueIndex: -1,
        revision: lane.revision,
      });
    }
    for (let i = 0; i < state.inputQueue.length; i++) {
      const queued = state.inputQueue[i]!;
      rows.push({
        id: `${lane.id}:${queued.id}`,
        laneKey: lane.id,
        laneId: lane.laneId,
        parcelId: queued.id,
        definitionId: queued.definitionId ?? "",
        centerM: -1,
        moving: false,
        queued: true,
        queueIndex: i,
        revision: lane.revision,
      });
    }
  }
  return rows;
}
