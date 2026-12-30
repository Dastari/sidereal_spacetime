import { mayAboard } from "./ship-crew-access";
import { headMarkOf, headMatches } from "./construction-instance-head";
import { saveCharacter } from "./character-place";
import { activeCharacterFor } from "./active-character";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { commitFlightCharacter } from "./construction-flight-dirty";
import {
  ownedGameShipAccess,
  GAME_OWNED_TEMPLATE_NAMESPACE,
} from "./game-ship-access-authority";
import {
  SenderError,
  table,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import { requireGame } from "./auth";
import { requireGrant } from "./construction";
import { clearAim } from "./combat";
import { consumeInputControl } from "./input-control";
import { LAB_INTERACTIONS } from "@sidereal/content/interactions";
import {
  DEFAULT_INTERACTION_REACH_M,
  validateInteraction,
} from "@sidereal/sim/interactions";
import {
  interactionRules,
  pinNewInteractionObject,
} from "./interaction-definitions";
import {
  prefabBedTransitionFrame,
  qualifyPrefabBed,
  walksToSeat,
  type PrefabSeatDefinition,
} from "@sidereal/sim/prefab-seats";
import {
  canOccupyDeck,
  canReachOnDeck,
  sweepDeckCircle,
  withoutPenetratedObstacles,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { constructionCollision } from "./construction-doors";
import { bodyPose, reachNow, shipSeatsOf } from "./seat-reach";
import { placeOf } from "./standing";
import { poseReachM } from "@sidereal/sim/object-actions";
import { ownStationSeat } from "./station-seats";
import { guestSight } from "./visitor-ship";
import { stableStringify } from "@sidereal/sim/layout-geometry";

/** Private binding only. Canonical interaction state and unique seat occupancy
 * continue to use interactionObject/couchSeat, never a second occupancy store. */
export const constructionInteractionBinding = table(
  {
    name: "construction_interaction_binding",
    indexes: [
      { accessor: "by_instance", algorithm: "btree", columns: ["instanceId"] },
      {
        accessor: "by_recovery",
        algorithm: "btree",
        columns: ["recoveryRequested"],
      },
    ],
  },
  {
    objectId: t.string().primaryKey(),
    placedObjectId: t.string().unique(),
    instanceId: t.string(),
    deckId: t.string(),
    sourceId: t.string(),
    instanceRevision: t.u64(),
    recoveryRequested: t.bool(),
    recoveryReason: t.string(),
  },
);
export interface ConstructionInteractionBinding {
  objectId: string;
  placedObjectId: string;
  instanceId: string;
  deckId: string;
  sourceId: string;
  instanceRevision: bigint;
  recoveryRequested: boolean;
  recoveryReason: string;
}
export type ConstructionInteractionContext = ReducerCtx<
  InferSchema<typeof world>
>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const actorFor = (ctx: ReadContext) => activeCharacterFor(ctx.db, ctx.sender);
const loc = (b: ConstructionInteractionBinding, x: number, y: number) => ({
  shipId: b.instanceId,
  deckId: b.deckId,
  position: [x, y] as [number, number],
});
const approach = (
  sourceId: string,
  definition: (typeof LAB_INTERACTIONS)[number] | PrefabSeatDefinition,
) => [definition.approachX, definition.approachY] as const;
/** Who is on this place, or on one that needs a cushion of it. */
function seatedOn(
  ctx: ReadContext,
  instanceId: string,
  objectId: string,
  definition: object,
) {
  const direct = ctx.db.couchSeat.objectId.find(objectId);
  if (direct) return direct;
  const { shares } = definition as Partial<PrefabSeatDefinition>;
  if (!shares?.length) return undefined;
  for (const place of shares) {
    const seat = ctx.db.couchSeat.objectId.find(`${instanceId}:seat:${place}`);
    if (seat) return seat;
  }
}
type InstanceRow = NonNullable<
  ReturnType<ReadContext["db"]["constructionInstance"]["id"]["find"]>
>;
const ID_MAP_OBJECTS = new Map<
  string,
  {
    idMapJson: string;
    blueprintId?: string;
    blueprintSha256?: string;
    partsMark?: bigint;
    objects: readonly { sourceId: string; instanceId: string }[];
  }
>();
function idMapObjectsOf(instance: InstanceRow) {
  const key = `${instance.id}:${instance.revision}`;
  const cached = ID_MAP_OBJECTS.get(key);
  if (cached) {
    if (headMatches(cached, instance)) return cached.objects;
    if (cached.idMapJson === instance.idMapJson) {
      cached.partsMark = headMarkOf(instance);
      return cached.objects;
    }
  }
  const idMapJson = instance.idMapJson;
  const objects = (
    JSON.parse(idMapJson) as {
      objects: { sourceId: string; instanceId: string }[];
    }
  ).objects;
  if (ID_MAP_OBJECTS.size >= 256) ID_MAP_OBJECTS.clear();
  ID_MAP_OBJECTS.set(key, {
    idMapJson,
    blueprintId: instance.blueprintId,
    blueprintSha256: instance.blueprintSha256,
    partsMark: headMarkOf(instance),
    objects,
  });
  return objects;
}
const QUALIFIED_BEDS = new WeakMap<
  DeckCollisionFrame,
  WeakMap<PrefabSeatDefinition, boolean>
>();
function bedQualified(
  frame: DeckCollisionFrame,
  definition: PrefabSeatDefinition,
): boolean {
  let byDef = QUALIFIED_BEDS.get(frame);
  if (!byDef) {
    byDef = new WeakMap();
    QUALIFIED_BEDS.set(frame, byDef);
  }
  let ok = byDef.get(definition);
  if (ok === undefined) {
    ok = qualifyPrefabBed(frame, definition);
    byDef.set(definition, ok);
  }
  return ok;
}
/** `known` is what a view that asks for every place of one deck has read already:
 * the ship with its whole plan, and what is solid on the deck (#616). */
function qualified(
  ctx: ReadContext,
  binding: ConstructionInteractionBinding,
  known?: {
    instance: InstanceRow;
    frame: () => DeckCollisionFrame;
    seatsById?: () => ReadonlyMap<string, PrefabSeatDefinition>;
    idMapObjects?: () => readonly { sourceId: string; instanceId: string }[];
  },
) {
  const instance =
      known?.instance ??
      ctx.db.constructionInstance.id.find(binding.instanceId),
    object = ctx.db.interactionObject.id.find(binding.objectId),
    definition = binding.sourceId.startsWith("prefab:")
      ? known?.seatsById
        ? known.seatsById().get(binding.sourceId)
        : instance &&
          shipSeatsOf(ctx, instance).find(
            (d) => d.placementId === binding.sourceId,
          )
      : LAB_INTERACTIONS.find((d) => d.placementId === binding.sourceId),
    deck = ctx.db.constructionDeck.id.find(binding.deckId);
  if (
    !instance ||
    !object ||
    !definition ||
    !deck ||
    deck.instanceId !== instance.id ||
    deck.elevation !== 0 ||
    instance.revision !== binding.instanceRevision ||
    object.shipId !== instance.id ||
    object.placementId !== binding.placedObjectId
  )
    throw new SenderError("Qualified instance interaction binding required");
  const prefabBed = "obstacleId" in definition;
  if (
    !prefabBed &&
    !(
      known?.idMapObjects ? known.idMapObjects() : idMapObjectsOf(instance)
    ).some(
      (m) =>
        m.sourceId === binding.sourceId &&
        m.instanceId === binding.placedObjectId,
    )
  )
    throw new SenderError("Interaction placed identity changed");
  const frame =
      known?.frame() ?? constructionCollision(ctx, instance, binding.deckId),
    point = approach(binding.sourceId, definition);
  if (
    prefabBed &&
    (binding.deckId !== instance.spawnDeckId ||
      binding.placedObjectId !==
        `${instance.id}:${binding.deckId}:${definition.placementId}` ||
      !bedQualified(frame, definition as PrefabSeatDefinition))
  )
    throw new SenderError("Current supported prefab bed required");
  if (!canOccupyDeck(frame, loc(binding, ...point), 0.3))
    throw new SenderError("Interaction approach has no standing support");
  return { instance, object, definition, frame, approach: point };
}
const clearInput = (
  ctx: ConstructionInteractionContext,
  characterId: string,
) => {
  const input = ctx.db.input.characterId.find(characterId);
  if (
    input &&
    (input.dx ||
      input.dy ||
      input.throttle ||
      input.turn ||
      input.sprint ||
      input.brake)
  )
    ctx.db.input.characterId.update({
      ...input,
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
      brake: false,
    });
  clearAim(ctx, characterId);
};
function scope(
  ctx: ReadContext,
  actor: NonNullable<ReturnType<typeof actorFor>>,
  binding: ConstructionInteractionBinding,
) {
  const visit = ctx.db.constructionLocation.characterId.find(actor.id);
  return (
    !!visit &&
    visit.characterId === actor.id &&
    visit.instanceId === binding.instanceId &&
    visit.deckId === binding.deckId &&
    actor.shipId === binding.instanceId
  );
}
function unobstructed(
  frame: DeckCollisionFrame,
  binding: ConstructionInteractionBinding,
  from: readonly [number, number],
  to: readonly [number, number],
) {
  const swept = sweepDeckCircle(
    frame,
    loc(binding, ...from),
    [to[0] - from[0], to[1] - from[1]],
    0.3,
  );
  return (
    Math.hypot(swept.position[0] - to[0], swept.position[1] - to[1]) < 1e-5
  );
}
/** The clear way to an object: straight, and to a seat also round a corner. */
const comesTo = (
  actor: { localX: number; localY: number },
  binding: ConstructionInteractionBinding,
  q: ReturnType<typeof qualified>,
) =>
  "obstacleId" in q.definition
    ? walksToSeat(
        q.frame,
        [actor.localX, actor.localY],
        q.approach,
        (q.definition as PrefabSeatDefinition).obstacleId,
      )
    : unobstructed(q.frame, binding, [actor.localX, actor.localY], q.approach);
/** From a seat only an arm goes to the switch, not the whole body. */
function armReaches(
  actor: { localX: number; localY: number },
  reachM: number,
  binding: ConstructionInteractionBinding,
  q: Pick<ReturnType<typeof qualified>, "frame" | "definition" | "approach">,
) {
  const from: [number, number] = [actor.localX, actor.localY];
  return (
    Math.hypot(from[0] - q.definition.x, from[1] - q.definition.y) <= reachM &&
    canReachOnDeck(
      withoutPenetratedObstacles(q.frame, from, 0.3),
      loc(binding, ...from),
      loc(binding, ...q.approach),
      DEFAULT_INTERACTION_REACH_M,
    )
  );
}
function seatTransitionFrame(
  frame: DeckCollisionFrame,
  binding: ConstructionInteractionBinding,
  definition: (typeof LAB_INTERACTIONS)[number] | PrefabSeatDefinition,
): DeckCollisionFrame {
  if ("obstacleId" in definition)
    return prefabBedTransitionFrame(frame, definition.obstacleId);
  const own = frame.obstacles.filter((o) =>
    o.id.startsWith(binding.placedObjectId + ":"),
  );
  if (own.length !== 1)
    throw new SenderError("Exact native sofa collider required");
  const ownSegments = new Set(
    own.flatMap((o) =>
      o.vertices.map((_, i) => `obstacle:${JSON.stringify([o.id, i])}`),
    ),
  );
  return {
    ...frame,
    obstacles: frame.obstacles.filter((o) => !own.includes(o)),
    segments: frame.segments.filter((s) => !ownSegments.has(s.id)),
  };
}
function freeExit(
  ctx: ReadContext,
  actorId: string,
  binding: ConstructionInteractionBinding,
  frame: DeckCollisionFrame,
  point: readonly [number, number],
) {
  if (!canOccupyDeck(frame, loc(binding, ...point), 0.3)) return false;
  for (const v of ctx.db.constructionLocation.by_instance.filter(
    binding.instanceId,
  )) {
    if (v.characterId === actorId || v.deckId !== binding.deckId) continue;
    const other = ctx.db.character.id.find(v.characterId);
    if (
      other?.shipId === binding.instanceId &&
      Math.hypot(other.localX - point[0], other.localY - point[1]) < 0.60001
    )
      return false;
  }
  return true;
}

/** Controlled seat-to-floor transition. Only the occupied sofa's own obstacle is
 * excluded from this exit sweep; walls, other equipment and accepted actors stay solid.
 * A blocked exit retains supported occupancy and a pending retry, never teleports. */
export function releaseConstructionSeat(
  ctx: ConstructionInteractionContext,
  characterId: string,
  reason: "stand" | "disconnect" | "grant-loss" | "auth-loss",
) {
  const seat = ctx.db.couchSeat.characterId.find(characterId),
    binding =
      seat &&
      ctx.db.constructionInteractionBinding.objectId.find(seat.objectId);
  if (!seat || !binding) return { handled: false, released: false };
  if (!binding.recoveryRequested || binding.recoveryReason !== reason)
    ctx.db.constructionInteractionBinding.objectId.update({
      ...binding,
      recoveryRequested: true,
      recoveryReason: reason,
    });
  const actor = ctx.db.character.id.find(characterId);
  if (!actor || !scope(ctx, actor, binding))
    return { handled: true, released: false };
  let q: ReturnType<typeof qualified>;
  try {
    q = qualified(ctx, binding);
  } catch {
    // Without support a leaver waits in the seat. Who asks to stand, or sits on
    // something that has changed, stands where they are: a body inside furniture
    // can always walk out.
    if (
      reason !== "stand" &&
      ctx.db.constructionInstance.id.find(binding.instanceId)?.revision ===
        binding.instanceRevision
    )
      return { handled: true, released: false };
    ctx.db.couchSeat.characterId.delete(characterId);
    ctx.db.constructionInteractionBinding.objectId.update({
      ...binding,
      recoveryRequested: false,
      recoveryReason: "",
    });
    clearInput(ctx, characterId);
    return { handled: true, released: true };
  }
  const exitFrame = seatTransitionFrame(q.frame, binding, q.definition);
  const candidates: [number, number][] = [];
  for (const [dx, dy] of [
    [0, 0],
    [-0.25, 0],
    [0, 0.25],
    [0, -0.25],
    [-0.25, 0.25],
    [-0.25, -0.25],
    [-0.5, 0],
  ])
    candidates.push([q.approach[0] + dx, q.approach[1] + dy]);
  const exit = candidates.find(
    (p) =>
      freeExit(ctx, characterId, binding, q.frame, p) &&
      unobstructed(exitFrame, binding, [actor.localX, actor.localY], p),
  );
  if (!exit) {
    clearInput(ctx, characterId);
    return { handled: true, released: false };
  }
  ctx.db.couchSeat.characterId.delete(characterId);
  commitFlightCharacter(
    ctx,
    {
      ...actor,
      localX: exit[0],
      localY: exit[1],
      sprinting: false,
    },
    (row) => saveCharacter(ctx, row),
  );
  ctx.db.interactionObject.id.update({
    ...q.object,
    revision: q.object.revision + 1n,
  });
  ctx.db.constructionInteractionBinding.objectId.update({
    ...binding,
    recoveryRequested: false,
    recoveryReason: "",
  });
  clearInput(ctx, characterId);
  return { handled: true, released: true };
}
export function recoverConstructionSeats(ctx: ConstructionInteractionContext) {
  let released = 0;
  for (const b of ctx.db.constructionInteractionBinding.by_recovery.filter(
    true,
  )) {
    const seat = ctx.db.couchSeat.objectId.find(b.objectId);
    if (
      seat &&
      releaseConstructionSeat(
        ctx,
        seat.characterId,
        b.recoveryReason as "stand" | "disconnect" | "grant-loss" | "auth-loss",
      ).released
    )
      released++;
  }
  return released;
}
export function requireNoOccupiedConstructionInteractions(
  ctx: ConstructionInteractionContext,
  instanceId: string,
) {
  for (const b of ctx.db.constructionInteractionBinding.by_instance.filter(
    instanceId,
  ))
    if (b.recoveryRequested || ctx.db.couchSeat.objectId.find(b.objectId))
      throw new SenderError(
        "Occupied or recovering construction seat prevents structural mutation",
      );
}

export function interactWithConstructionObject(
  ctx: ConstructionInteractionContext,
  args: {
    objectId: string;
    action: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  let binding = ctx.db.constructionInteractionBinding.objectId.find(
    args.objectId,
  );
  if (!binding) {
    const actor = actorFor(ctx);
    const visit =
      actor && ctx.db.constructionLocation.characterId.find(actor.id);
    const instance =
      visit && ctx.db.constructionInstance.id.find(visit.instanceId);
    if (
      actor?.connected &&
      visit &&
      instance &&
      actor.shipId === instance.id &&
      visit.deckId === instance.spawnDeckId
    ) {
      const definition = shipSeatsOf(ctx, instance).find(
        (d) => `${instance.id}:seat:${d.placementId}` === args.objectId,
      );
      if (definition) {
        // These writes share the reducer transaction with all access/CAS/collision checks below.
        // Refused first use rolls back registration; a read-only view never mutates the world.
        binding = {
          objectId: args.objectId,
          placedObjectId: `${instance.id}:${visit.deckId}:${definition.placementId}`,
          instanceId: instance.id,
          deckId: visit.deckId,
          sourceId: definition.placementId,
          instanceRevision: instance.revision,
          recoveryRequested: false,
          recoveryReason: "",
        };
        ctx.db.interactionObject.insert({
          id: args.objectId,
          shipId: instance.id,
          placementId: binding.placedObjectId,
          revision: 1n,
          enabled: true,
        });
        ctx.db.constructionInteractionBinding.insert(binding);
        pinNewInteractionObject(ctx, args.objectId, "seat");
      }
    }
  }
  if (!binding) return false;
  requireGame(ctx);
  const actor = actorFor(ctx);
  if (!actor?.connected || !scope(ctx, actor, binding))
    throw new SenderError(
      "Accepted instance/deck interaction location required",
    );
  const ownSeat = ctx.db.couchSeat.characterId.find(actor.id);
  if (args.action === "stand" && ownSeat?.objectId === args.objectId) {
    releaseConstructionSeat(ctx, actor.id, "stand");
    return true;
  }
  const q = qualified(ctx, binding),
    occupied = seatedOn(ctx, q.instance.id, args.objectId, q.definition);
  if (!/^[A-Za-z0-9_-]{1,96}$/.test(args.operationId))
    throw new SenderError("Invalid operation ID");
  const request = JSON.stringify({
    ...args,
    expectedRevision: String(args.expectedRevision),
  });
  const receipts = [...ctx.db.interactionReceipt.by_character.filter(actor.id)],
    previous = receipts.find((r) => r.operationId === args.operationId);
  if (previous) {
    if (previous.request !== request)
      throw new SenderError("Operation ID already used");
    return true;
  }
  if (
    args.action !== "stand" &&
    !(
      args.action === "sit" &&
      acceptedPassengerAccess(ctx, actor.id, ctx.timestamp.microsSinceUnixEpoch)
        .walkDeck
    ) &&
    !(
      q.definition.kind === "light" &&
      !q.instance.owner.isEqual(ctx.sender) &&
      mayAboard(
        ctx,
        actor.id,
        q.instance.id,
        "machines",
        ctx.timestamp.microsSinceUnixEpoch,
      )
    ) &&
    !ownedGameShipAccess(
      ctx,
      q.instance.id,
      binding.deckId,
      ctx.timestamp.microsSinceUnixEpoch,
    ).useObjects
  ) {
    if (q.instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE)
      throw new SenderError("Current game-owned ship access required");
    requireGrant(ctx, q.instance.workspaceId, "draft.read");
    requireGrant(ctx, q.instance.workspaceId, "instance.spawn");
  }
  if (!consumeInputControl(ctx, actor.id))
    throw new SenderError("Current actor input control required");
  if (q.object.revision !== args.expectedRevision)
    throw new SenderError("Object changed; try again");
  const distance = Math.hypot(
    actor.localX - q.definition.x,
    actor.localY - q.definition.y,
  );
  try {
    validateInteraction(
      q.definition.kind,
      args.action,
      distance,
      !!occupied,
      occupied?.characterId === actor.id,
      interactionRules(ctx.db, q.object.id, q.definition.kind),
    );
  } catch (error) {
    throw new SenderError(
      error instanceof Error ? error.message : "Invalid interaction",
    );
  }
  if (args.action === "stand")
    throw new SenderError("Own occupied seat required");
  else {
    const sits =
      !!ownSeat ||
      ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id;
    if (sits && q.definition.kind !== "light")
      throw new SenderError("Stand up before interacting");
    const armM = reachNow(ctx, actor.id, "switch", DEFAULT_INTERACTION_REACH_M);
    if (
      sits
        ? !armReaches(actor, armM ?? -1, binding, q)
        : !comesTo(actor, binding, q)
    )
      throw new SenderError("Move to the object's clear approach");
    if (args.action === "sit") {
      if (!freeExit(ctx, actor.id, binding, q.frame, q.approach))
        throw new SenderError("Seat approach is occupied");
      const seatFrame = seatTransitionFrame(q.frame, binding, q.definition);
      if (
        !canOccupyDeck(
          seatFrame,
          loc(binding, q.definition.seatX, q.definition.seatY),
          0.3,
        ) ||
        !unobstructed(seatFrame, binding, q.approach, [
          q.definition.seatX,
          q.definition.seatY,
        ])
      )
        throw new SenderError("Seat transition is obstructed");
      ctx.db.couchSeat.insert({
        characterId: actor.id,
        objectId: args.objectId,
      });
      commitFlightCharacter(
        ctx,
        {
          ...actor,
          localX: q.definition.seatX,
          localY: q.definition.seatY,
          sprinting: false,
        },
        (row) => saveCharacter(ctx, row),
      );
      ctx.db.interactionObject.id.update({
        ...q.object,
        revision: q.object.revision + 1n,
      });
      clearInput(ctx, actor.id);
    } else {
      const enabled = args.action === "set-light-on";
      if (q.object.enabled !== enabled)
        ctx.db.interactionObject.id.update({
          ...q.object,
          enabled,
          revision: q.object.revision + 1n,
        });
    }
  }
  ctx.db.interactionReceipt.insert({
    id: ctx.newUuidV4().toString(),
    characterId: actor.id,
    operationId: args.operationId,
    request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  if (receipts.length >= 128)
    for (const r of receipts
      .sort((a, b) => (a.createdMicros < b.createdMicros ? -1 : 1))
      .slice(0, receipts.length - 127))
      ctx.db.interactionReceipt.id.delete(r.id);
  return true;
}

/** Register behind auth.gameView. Workspace grant loss removes every general
 * interaction row; the separate minimum own-seat pose below preserves support only. */
function reachesObject(
  ctx: ReadContext,
  reaches: ReturnType<typeof placeOf>,
  actor: { id: string },
  binding: ConstructionInteractionBinding,
  q: ReturnType<typeof qualified>,
) {
  const { definition, frame } = q,
    reachM =
      interactionRules(ctx.db, q.object.id, definition.kind)?.reachM ??
      DEFAULT_INTERACTION_REACH_M,
    pose = definition.kind === "light" ? bodyPose(ctx, actor.id) : "standing",
    armM =
      pose === "standing"
        ? undefined
        : (poseReachM(pose, "switch", DEFAULT_INTERACTION_REACH_M) ?? -1);
  return !!reaches(
    binding.objectId,
    [frame, definition, binding.instanceId, binding.deckId, reachM, armM],
    (localX, localY) =>
      Math.hypot(localX - definition.x, localY - definition.y) <= reachM &&
      (armM === undefined
        ? comesTo({ localX, localY }, binding, q)
        : armReaches({ localX, localY }, armM, binding, q)),
  );
}
export function constructionInteractionView(ctx: ReadContext) {
  const actor = actorFor(ctx),
    visit = actor && ctx.db.constructionLocation.characterId.find(actor.id);
  if (!actor?.connected || !visit || actor.shipId !== visit.instanceId)
    return [];
  const instance = ctx.db.constructionInstance.id.find(visit.instanceId);
  if (!instance) return [];
  const gameAccess = ownedGameShipAccess(ctx, instance.id, visit.deckId);
  const passenger =
    !instance.owner.isEqual(ctx.sender) &&
    acceptedPassengerAccess(ctx, actor.id).readInterior;
  const isGameShip = instance.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE;
  if (isGameShip && !gameAccess.readInterior && !passenger) return [];
  const grants =
    !isGameShip &&
    (!gameAccess.readInterior || (!passenger && !gameAccess.useObjects))
      ? [...ctx.db.constructionGrant.by_principal.filter(ctx.sender)].filter(
          (g) => !g.revoked && g.workspaceId === instance.workspaceId,
        )
      : [];
  if (
    !gameAccess.readInterior &&
    !passenger &&
    !grants.some((g) => g.capability === "draft.read")
  )
    return [];
  const canSwitch =
    passenger && mayAboard(ctx, actor.id, instance.id, "machines");
  const canInteract =
    !passenger &&
    (gameAccess.useObjects ||
      grants.some((g) => g.capability === "instance.spawn"));
  // A guest reads of the rooms in sight (#1786), and always of the seat they are in.
  const guest = passenger ? guestSight(ctx, instance.id) : undefined;
  const hidden = ({ x, y }: { x: number; y: number }) =>
    guest?.room(x, y) === false;
  let solid: DeckCollisionFrame | undefined;
  const frame = () =>
    (solid ??= constructionCollision(ctx, instance, visit.deckId));
  let cachedSeats: PrefabSeatDefinition[] | undefined;
  let cachedSeatsById: Map<string, PrefabSeatDefinition> | undefined;
  const getSeats = () => (cachedSeats ??= shipSeatsOf(ctx, instance));
  const seatsById = () =>
    (cachedSeatsById ??= new Map(getSeats().map((d) => [d.placementId, d])));
  let cachedIdMap:
    readonly { sourceId: string; instanceId: string }[] | undefined;
  const idMapObjects = () => (cachedIdMap ??= idMapObjectsOf(instance));
  const reaches = placeOf(ctx.db, actor, "interactions");
  const allBindings = [
    ...ctx.db.constructionInteractionBinding.by_instance.filter(instance.id),
  ];
  const allBindingIds = new Set(allBindings.map((b) => b.objectId));
  const registered = allBindings.flatMap((binding) => {
    if (binding.deckId !== visit.deckId) return [];
    try {
      const q = qualified(ctx, binding, {
          instance,
          frame,
          seatsById,
          idMapObjects,
        }),
        seat = seatedOn(ctx, instance.id, binding.objectId, q.definition),
        seatedByYou =
          seat?.characterId === actor.id && seat.objectId === binding.objectId;
      if (!seatedByYou && hidden(q.definition)) return [];
      return [
        {
          id: binding.objectId,
          placementId:
            "obstacleId" in q.definition
              ? q.definition.placementId
              : binding.placedObjectId,
          assetId: q.definition.assetId,
          name: q.definition.name,
          kind: q.definition.kind,
          localX: q.definition.x,
          localY: q.definition.y,
          revision: q.object.revision,
          enabled: q.object.enabled,
          occupied: !!seat,
          seatedByYou,
          reachable:
            seatedByYou ||
            ((canInteract ||
              (passenger && q.definition.kind === "seat") ||
              (canSwitch && q.definition.kind === "light")) &&
              reachesObject(ctx, reaches, actor, binding, q)),
        },
      ];
    } catch {
      return [];
    }
  });
  if (visit.deckId !== instance.spawnDeckId) return registered;
  const definitions = getSeats();
  if (!definitions.length) return registered;
  const deck = frame();
  const beds = definitions.flatMap((definition) => {
    const id = `${instance.id}:seat:${definition.placementId}`;
    if (
      allBindingIds.has(id) ||
      hidden(definition) ||
      !bedQualified(deck, definition)
    )
      return [];
    const binding = {
      instanceId: instance.id,
      deckId: visit.deckId,
    } as ConstructionInteractionBinding;
    return [
      {
        id,
        placementId: definition.placementId,
        assetId: definition.assetId,
        name: definition.name,
        kind: "seat",
        localX: definition.x,
        localY: definition.y,
        revision: 1n,
        enabled: true,
        occupied: !!seatedOn(ctx, instance.id, id, definition),
        seatedByYou: false,
        reachable:
          (canInteract || passenger) &&
          !!reaches(
            id,
            [deck, definition],
            (x, y) =>
              Math.hypot(x - definition.x, y - definition.y) <=
                DEFAULT_INTERACTION_REACH_M &&
              // Whoever sits or lies has no floor to start from.
              walksToSeat(
                deck,
                [x, y],
                [definition.approachX, definition.approachY],
                definition.obstacleId,
              ),
          ),
      },
    ];
  });
  return [...registered, ...beds];
}
export const constructionSeatProjection = t.row("OwnConstructionSeatStatus", {
  characterId: t.string().primaryKey(),
  instanceId: t.string(),
  deckId: t.string(),
  objectId: t.string(),
  localX: t.f64(),
  localY: t.f64(),
  standingElevationM: t.f64(),
  releasePending: t.bool(),
});
/** Accepted own pose only. No full instance document, equipment list, inventory,
 * material, model URL, names or capability is retained by this egress projection. */
export function ownConstructionSeat(ctx: ReadContext) {
  const station = ownStationSeat(ctx);
  if (station.length) return station;
  const actor = actorFor(ctx),
    seat = actor && ctx.db.couchSeat.characterId.find(actor.id),
    binding =
      seat &&
      ctx.db.constructionInteractionBinding.objectId.find(seat.objectId);
  if (!actor?.connected || !binding || !scope(ctx, actor, binding)) return [];
  return [
    {
      characterId: actor.id,
      instanceId: binding.instanceId,
      deckId: binding.deckId,
      objectId: binding.objectId,
      localX: actor.localX,
      localY: actor.localY,
      standingElevationM: 0.1875,
      releasePending: binding.recoveryRequested,
    },
  ];
}

/** Called by actual grant revoke/expiry events, rather than scanning every
 * character or every empty interaction object on the world tick. */
export function recoverConstructionSeatsForGrant(
  ctx: ConstructionInteractionContext,
  principal: ConstructionInteractionContext["sender"],
  workspaceId: string,
) {
  for (const actor of ctx.db.character.by_owner.filter(principal)) {
    const seat = ctx.db.couchSeat.characterId.find(actor.id),
      binding =
        seat &&
        ctx.db.constructionInteractionBinding.objectId.find(seat.objectId),
      instance =
        binding && ctx.db.constructionInstance.id.find(binding.instanceId);
    if (instance?.workspaceId === workspaceId)
      releaseConstructionSeat(ctx, actor.id, "grant-loss");
  }
}
