/**
 * Authoritative EVA tethers and incapacitated crew rescue (issue #187).
 *
 * - An alive EVA spacewalker may attach one outgoing tether to another EVA body
 *   (alive, zero-propellant, downed, or dead) or to a nearby ship hull anchor point.
 * - Supports `"slack"`, `"tow"`, and `"reel_in"` modes via `@sidereal/sim/eva-tether`
 *   with momentum conservation, hard cable-length clamping, and excess-tension snap.
 * - `boardTetheredRescue` lets a rescuer near an open passable exterior airlock pull
 *   their tethered EVA target directly aboard onto a free standing deck spot.
 * - Private-by-default tables with `own_eva_tether_links` and redacted `visible_eva_tether_links`.
 */
import { SenderError, t } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { localToWorld, worldToLocal, type ShipPose } from "@sidereal/sim/eva";
import {
  EVA_TETHER_LIMITS,
  evaluateShipTetherRange,
  isEvaTetherMode,
  normalizeTetherConfig,
  stepEvaTetherConstraint,
  type EvaTetherMode,
} from "@sidereal/sim/eva-tether";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { spatialCell, withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { rescueAnswerSeconds } from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import { BRING_ABOARD, abilityKey, showCue } from "./ability-state";
import { isDead } from "./combat-damage";
import { freeDeckSpot } from "./character-death";
import { spaceObserver } from "./shared-world-views";
import { recordLifecycleEvent } from "./lifecycle";
import { openExteriorDoors, shipPrefabBinding } from "./ship-logic";
import {
  boardRescuedEvaActor,
  evaEntryAllowed,
  resolveBoardingAuthority,
} from "./eva";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type TetherRow = NonNullable<ReturnType<Db["evaTetherLink"]["id"]["find"]>>;

const OPERATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{3,127}$/;
const MAX_RECEIPTS_PER_ACTOR = 128;
const STEP_DT = 0.05;
const DEFAULT_BODY_MASS_KG = 100;
/** Twice what the longest thrown line needs to be reeled in. */
const THROWN_LINE_MICROS = 30_000_000n;

export const evaTetherLinkProjection = t.row("EvaTetherLinkStatus", {
  id: t.string().primaryKey(),
  sourceCharacterId: t.string(),
  targetKind: t.string(),
  targetId: t.string(),
  systemId: t.string(),
  anchorLocalX: t.f64(),
  anchorLocalY: t.f64(),
  maxLengthM: t.f64(),
  reelSpeedMs: t.f64(),
  mode: t.string(),
  revision: t.u64(),
  updatedMicros: t.u64(),
});

function requireActor(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (isDead(ctx, actor.id)) throw new SenderError("You are dead");
  return actor;
}

function requireOpId(operationId: string) {
  if (!OPERATION_ID_RE.test(operationId)) {
    throw new SenderError("Invalid operationId");
  }
}

function checkReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  requestJson: string,
): boolean {
  const key = `${actorId}:${operationId}`;
  const prior = ctx.db.evaTetherReceipt.key.find(key);
  if (!prior) return false;
  if (prior.requestJson !== requestJson) {
    throw new SenderError(
      "Operation ID already used for a different tether request",
    );
  }
  return true;
}

function writeReceipt(
  ctx: Context,
  actorId: string,
  operationId: string,
  requestJson: string,
  linkId: string,
  revision: bigint,
) {
  const key = `${actorId}:${operationId}`;
  ctx.db.evaTetherReceipt.insert({
    key,
    actorId,
    requestJson,
    linkId,
    revision,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  const own = [...ctx.db.evaTetherReceipt.by_actor.filter(actorId)].sort(
    (a, b) =>
      a.createdMicros < b.createdMicros
        ? -1
        : a.createdMicros > b.createdMicros
          ? 1
          : a.key.localeCompare(b.key),
  );
  for (let i = 0; i < own.length - MAX_RECEIPTS_PER_ACTOR; i++) {
    ctx.db.evaTetherReceipt.key.delete(own[i].key);
  }
}

function shipPoseOf(motion: {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  omega: number;
}): ShipPose {
  return {
    x: motion.x,
    y: motion.y,
    vx: motion.vx,
    vy: motion.vy,
    heading: motion.heading,
    omega: motion.omega,
  };
}

function evaMassOf(db: Db, characterId: string): number {
  const suit = db.evaSuit?.characterId.find(characterId);
  return suit && Number.isFinite(suit.massKg) && suit.massKg > 0
    ? suit.massKg
    : DEFAULT_BODY_MASS_KG;
}

function updateEvaBodyKinematics(
  ctx: Context,
  characterId: string,
  next: { x: number; y: number; vx: number; vy: number },
) {
  const body = ctx.db.evaBody.characterId.find(characterId);
  if (!body) return;
  const cell = spatialCell({ x: next.x, y: next.y });
  let localX = body.localX;
  let localY = body.localY;
  if (body.phase === "local" && body.anchorShipId) {
    const anchor = shipMotionOf(ctx.db, body.anchorShipId);
    if (anchor) {
      const loc = worldToLocal(shipPoseOf(anchor), {
        x: next.x,
        y: next.y,
        vx: next.vx,
        vy: next.vy,
        heading: body.heading,
        omega: 0,
      });
      localX = loc.x;
      localY = loc.y;
    }
  }
  ctx.db.evaBody.characterId.update({
    ...body,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
    x: next.x,
    y: next.y,
    vx: next.vx,
    vy: next.vy,
    localX,
    localY,
    revision: body.revision + 1n,
  });
}

/** Attach an EVA tether from the caller's EVA body to another EVA body or a ship hull anchor. */
export function attachEvaTether(
  ctx: Context,
  args: {
    targetKind: string;
    targetId: string;
    maxLengthM: number;
    mode: string;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "attach_tether",
    targetKind: args.targetKind,
    targetId: args.targetId,
    maxLengthM: args.maxLengthM,
    mode: args.mode,
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;

  const sourceBody = ctx.db.evaBody.characterId.find(actor.id);
  if (sourceBody?.phase === "bay")
    throw new SenderError("Step outside the bay first");
  if (!sourceBody) {
    throw new SenderError("EVA tether can only be attached while in EVA");
  }
  if (args.targetKind !== "eva_body" && args.targetKind !== "ship_anchor") {
    throw new SenderError(
      "Tether targetKind must be 'eva_body' or 'ship_anchor'",
    );
  }
  let config;
  try {
    config = normalizeTetherConfig({
      maxLengthM: args.maxLengthM,
      mode: args.mode as EvaTetherMode,
    });
  } catch (error) {
    throw new SenderError(String(error));
  }

  let anchorLocalX = 0;
  let anchorLocalY = 0;
  if (args.targetKind === "eva_body") {
    if (args.targetId === actor.id) {
      throw new SenderError("Cannot attach an EVA tether to yourself");
    }
    const targetBody = ctx.db.evaBody.characterId.find(args.targetId);
    if (targetBody?.phase === "bay")
      throw new SenderError("They are on the bay floor");
    if (!targetBody || targetBody.systemId !== sourceBody.systemId) {
      throw new SenderError("Target spacewalker is not in the same system");
    }
    const dist = Math.hypot(
      targetBody.x - sourceBody.x,
      targetBody.y - sourceBody.y,
    );
    if (dist > config.maxLengthM) {
      throw new SenderError(
        `Target is ${dist.toFixed(1)} m away (max tether length ${config.maxLengthM} m)`,
      );
    }
  } else {
    const shipMotion = shipMotionOf(ctx.db, args.targetId);
    if (!shipMotion || shipMotion.systemId !== sourceBody.systemId) {
      throw new SenderError("Target ship is not in the same system");
    }
    const binding = shipPrefabBinding(ctx.db, args.targetId);
    const resolved = evaluateShipTetherRange(
      shipPoseOf(shipMotion),
      [sourceBody.x, sourceBody.y],
      binding?.eva ?? null,
      config.maxLengthM,
    );
    if (!resolved.inRange) {
      throw new SenderError(
        `Ship hull anchor is ${resolved.distanceM.toFixed(1)} m away (max tether length ${config.maxLengthM} m)`,
      );
    }
    anchorLocalX = resolved.anchorLocalX;
    anchorLocalY = resolved.anchorLocalY;
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const existing = ctx.db.evaTetherLink.id.find(actor.id);
  const nextRevision = (existing?.revision ?? 0n) + 1n;
  const row = {
    id: actor.id,
    sourceCharacterId: actor.id,
    sourceOwner: actor.owner,
    targetKind: args.targetKind,
    targetId: args.targetId,
    systemId: sourceBody.systemId,
    anchorLocalX,
    anchorLocalY,
    maxLengthM: config.maxLengthM,
    reelSpeedMs: config.reelSpeedMs,
    mode: config.mode,
    revision: nextRevision,
    createdMicros: existing?.createdMicros ?? now,
    updatedMicros: now,
    thrownBy: "",
    askedShipId: "",
  };
  if (existing) ctx.db.evaTetherLink.id.update(row);
  else ctx.db.evaTetherLink.insert(row);
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    actor.id,
    nextRevision,
  );
}

/** Update the active outgoing tether mode (`"slack" | "reel_in" | "tow"`). */
export function setEvaTetherMode(
  ctx: Context,
  args: {
    mode: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "set_tether_mode",
    mode: args.mode,
    expectedRevision: args.expectedRevision.toString(),
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;
  if (!isEvaTetherMode(args.mode)) {
    throw new SenderError(`Invalid tether mode ${args.mode}`);
  }
  const link = ctx.db.evaTetherLink.id.find(actor.id);
  if (!link) throw new SenderError("No active EVA tether");
  if (link.revision !== args.expectedRevision) {
    throw new SenderError("Tether revision mismatch");
  }
  const nextRevision = link.revision + 1n;
  ctx.db.evaTetherLink.id.update({
    ...link,
    mode: args.mode,
    revision: nextRevision,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    link.id,
    nextRevision,
  );
}

/** Detach an EVA tether (permitted for either the source rescuer or the tethered target). */
export function detachEvaTether(
  ctx: Context,
  args: {
    linkId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const actor = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "detach_tether",
    linkId: args.linkId,
    expectedRevision: args.expectedRevision.toString(),
  });
  if (checkReceipt(ctx, actor.id, args.operationId, requestJson)) return;
  const link = ctx.db.evaTetherLink.id.find(args.linkId);
  if (!link) throw new SenderError("EVA tether not found");
  if (link.revision !== args.expectedRevision) {
    throw new SenderError("Tether revision mismatch");
  }
  const isSource = link.sourceCharacterId === actor.id;
  const isTarget = link.targetKind === "eva_body" && link.targetId === actor.id;
  if (!isSource && !isTarget) {
    throw new SenderError("Only tether participants may detach it");
  }
  ctx.db.evaTetherLink.id.delete(link.id);
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    requestJson,
    link.id,
    link.revision + 1n,
  );
}

type Character = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type Body = NonNullable<ReturnType<Db["evaBody"]["characterId"]["find"]>>;

/** Nobody is asked who cannot answer or cannot get anywhere alone, nor on the way back to the ship
 * they own or came out of. A pass does not count: its owner gives it without asking. */
function comesWithoutAsking(
  ctx: Context,
  target: Character,
  body: Body,
  shipId: string,
) {
  if (!target.connected || isDead(ctx, target.id)) return true;
  if (
    body.exitShipId === shipId ||
    ctx.db.ship.id.find(shipId)?.owner.isEqual(target.owner)
  )
    return true;
  const suit = ctx.db.evaSuit.characterId.find(target.id);
  return (
    !!suit &&
    !(suit.propellantKg > 0 && suit.powerJ > 0 && suit.oxygenLitres > 0)
  );
}

/**
 * Pull a tethered EVA spacewalker aboard `shipId` through an open exterior door that the rescuer is
 * authorized to enter. Somebody who can look after themselves is asked first and comes with their
 * yes (`agreeToRescue`).
 */
export function boardTetheredRescue(
  ctx: Context,
  args: {
    targetCharacterId: string;
    shipId: string;
    operationId: string;
  },
) {
  requireOpId(args.operationId);
  const rescuer = requireActor(ctx);
  const requestJson = JSON.stringify({
    kind: "board_tethered_rescue",
    targetCharacterId: args.targetCharacterId,
    shipId: args.shipId,
  });
  if (checkReceipt(ctx, rescuer.id, args.operationId, requestJson)) return;
  const way = rescueWay(ctx, rescuer, args.targetCharacterId, args.shipId);
  if (comesWithoutAsking(ctx, way.targetActor, way.targetBody, args.shipId))
    bringAboard(ctx, rescuer, way, args.operationId);
  else {
    const now = ctx.timestamp.microsSinceUnixEpoch,
      open = ctx.db.abilityCue.key.find(abilityKey(rescuer.id, BRING_ABOARD));
    if (open?.target === way.targetActor.id && open.untilMicros > now)
      throw new SenderError("You asked them already. Wait for the answer");
    ctx.db.evaTetherLink.id.update({ ...way.link, askedShipId: args.shipId });
    showCue(
      ctx,
      rescuer.id,
      BRING_ABOARD,
      rescueAnswerSeconds.read(economyFactors()) * 1000,
      way.targetActor.id,
    );
  }
  writeReceipt(
    ctx,
    rescuer.id,
    args.operationId,
    requestJson,
    way.link.id,
    way.link.revision + 1n,
  );
}
/** The yes of the person on the line. All that was true when they were asked must still be true. */
export function agreeToRescue(
  ctx: Context,
  rescuer: Character,
  target: Character,
) {
  const shipId = ctx.db.evaTetherLink.id.find(rescuer.id)?.askedShipId;
  if (!shipId) throw new SenderError("This offer is over");
  bringAboard(
    ctx,
    rescuer,
    rescueWay(ctx, rescuer, target.id, shipId),
    `agreed:${ctx.newUuidV4().toString()}`,
  );
}

/** The open door, the free way and the right to go through it, or the reason why not. */
function rescueWay(
  ctx: Context,
  rescuer: Character,
  targetCharacterId: string,
  shipId: string,
) {
  const link = ctx.db.evaTetherLink.id.find(rescuer.id);
  if (
    !link ||
    link.targetKind !== "eva_body" ||
    link.targetId !== targetCharacterId
  ) {
    throw new SenderError("Target character is not tethered to you");
  }
  const rescuerBody = ctx.db.evaBody.characterId.find(rescuer.id);
  const targetBody = ctx.db.evaBody.characterId.find(targetCharacterId);
  const targetActor = ctx.db.character.id.find(targetCharacterId);
  if (!rescuerBody || !targetBody || !targetActor) {
    throw new SenderError("Both rescuer and target must be in EVA");
  }
  if (rescuerBody.systemId !== targetBody.systemId) {
    throw new SenderError("Rescuer and target are in different systems");
  }

  const access = evaEntryAllowed(ctx, rescuer, shipId, {
    kind: "door",
    id: "",
  });
  if (!access) {
    throw new SenderError("Ship entry access required for tethered rescue");
  }
  const targetBoarding = resolveBoardingAuthority(
    ctx,
    targetActor,
    shipId,
    targetBody.exitShipId || targetActor.shipId,
  );
  if (!targetBoarding.ok) {
    throw new SenderError(targetBoarding.reason);
  }
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding) throw new SenderError("Ship has no exterior airlock doors");
  const open = openExteriorDoors(ctx.db, binding);
  const shipPose = shipPoseOf(targetBoarding.access.motion);
  let nearestDoor: (typeof binding.eva.entries)[number] | null = null;
  let bestDist = Infinity;
  for (const entry of binding.eva.entries) {
    if (!open.has(entry.id)) continue;
    const worldDoor = localToWorld(shipPose, {
      x: entry.outside[0],
      y: entry.outside[1],
      vx: 0,
      vy: 0,
      heading: 0,
      omega: 0,
    });
    const dRescuer = Math.hypot(
      worldDoor.x - rescuerBody.x,
      worldDoor.y - rescuerBody.y,
    );
    const dTarget = Math.hypot(
      worldDoor.x - targetBody.x,
      worldDoor.y - targetBody.y,
    );
    const worst = Math.max(dRescuer, dTarget);
    if (worst <= EVA_TETHER_LIMITS.rescueBoardRangeM && worst < bestDist) {
      bestDist = worst;
      nearestDoor = entry;
    }
  }
  if (!nearestDoor) {
    throw new SenderError(
      `Open exterior door within ${EVA_TETHER_LIMITS.rescueBoardRangeM} m of both rescuer and target required`,
    );
  }
  return { link, targetActor, targetBody, targetBoarding, nearestDoor, shipId };
}
function bringAboard(
  ctx: Context,
  rescuer: Character,
  way: ReturnType<typeof rescueWay>,
  operationId: string,
) {
  const { link, targetActor, targetBody, targetBoarding, nearestDoor, shipId } =
    way;
  if (
    !takeAboard(
      ctx,
      targetActor,
      targetBody,
      shipId,
      targetBoarding,
      nearestDoor.inside,
    )
  )
    throw new SenderError("No free standing space inside airlock for rescue");
  if (ctx.db.evaTetherLink.id.find(link.id)) {
    ctx.db.evaTetherLink.id.delete(link.id);
  }
  recordLifecycleEvent(
    ctx,
    { objectId: targetActor.id, objectKind: "character" },
    "object.updated",
    {
      causationId: `rescue:${link.id}:${operationId}`,
      actorId: rescuer.id,
    },
    {
      action: "eva.tether_rescued",
      shipId,
      entryId: nearestDoor.id,
      rescuerId: rescuer.id,
    },
  );
}

/** Put a person from outside on a free spot behind a door. False when there is none. */
export function takeAboard(
  ctx: Context,
  target: NonNullable<ReturnType<Db["character"]["id"]["find"]>>,
  body: NonNullable<ReturnType<Db["evaBody"]["characterId"]["find"]>>,
  shipId: string,
  {
    access,
    homeAccess,
  }: ReturnType<typeof resolveBoardingAuthority> & {
    ok: true;
  },
  inside: readonly [number, number],
) {
  const spot = freeDeckSpot(
    ctx,
    target,
    access.instance,
    access.deck,
    {
      characterId: target.id,
      visitId: body.visitId || ctx.newUuidV4().toString(),
      instanceId: shipId,
      deckId: access.deck.id,
      returnShipId: "",
      returnX: 0,
      returnY: 0,
      gantryVisit: "",
      revision: 0n,
    },
    [inside[0], inside[1]],
  );
  if (!spot) return false;
  // Boarding also clears every tether that touches them.
  boardRescuedEvaActor(
    ctx,
    target,
    body,
    shipId,
    access.deck.id,
    [spot.x, spot.y],
    access,
    homeAccess,
  );
  // Stabilize emergency baseline suit oxygen if alive.
  const suit =
    !isDead(ctx, target.id) && ctx.db.evaSuit.characterId.find(target.id);
  if (suit && suit.oxygenLitres < EVA_SUIT_RESOURCES.maxOxygenLitres * 0.25)
    ctx.db.evaSuit.characterId.update({
      ...suit,
      oxygenLitres: EVA_SUIT_RESOURCES.maxOxygenLitres * 0.25,
      revision: suit.revision + 1n,
    });
  return true;
}

/** Throw a Line (#471): reel a person from outside to an open door of the ship. */
export function reelToDoor(
  ctx: Context,
  body: NonNullable<ReturnType<Db["evaBody"]["characterId"]["find"]>>,
  thrownBy: string,
  shipId: string,
  hatch: readonly [number, number],
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    old = ctx.db.evaTetherLink.id.find(body.characterId);
  const row = {
    id: body.characterId,
    sourceCharacterId: body.characterId,
    sourceOwner: body.owner,
    targetKind: "ship_anchor",
    targetId: shipId,
    systemId: body.systemId,
    anchorLocalX: hatch[0],
    anchorLocalY: hatch[1],
    ...normalizeTetherConfig({
      maxLengthM: ABILITY_RULES.lineReachM,
      reelSpeedMs: ABILITY_RULES.lineReelMs,
      mode: "reel_in",
    }),
    revision: (old?.revision ?? 0n) + 1n,
    createdMicros: now,
    updatedMicros: now,
    thrownBy,
    askedShipId: "",
  };
  if (old) ctx.db.evaTetherLink.id.update(row);
  else ctx.db.evaTetherLink.insert(row);
}
/** A thrown line ends at the door: those who may enter are helped in, others are let go. */
function endThrownLine(ctx: Context, link: TetherRow) {
  ctx.db.evaTetherLink.id.delete(link.id);
  const actor = ctx.db.character.id.find(link.sourceCharacterId),
    body = ctx.db.evaBody.characterId.find(link.sourceCharacterId),
    binding = shipPrefabBinding(ctx.db, link.targetId);
  if (!actor || !body || !binding) return;
  const open = openExteriorDoors(ctx.db, binding),
    door = binding.eva.entries.find(
      ({ id, hatch }) =>
        open.has(id) &&
        hatch[0] === link.anchorLocalX &&
        hatch[1] === link.anchorLocalY,
    );
  if (!door) return;
  const boarding = resolveBoardingAuthority(
    ctx,
    actor,
    link.targetId,
    body.exitShipId || actor.shipId,
  );
  if (boarding.ok)
    takeAboard(ctx, actor, body, link.targetId, boarding, door.inside);
}

/** Clear any outgoing tether owned by `characterId` (used on boarding or rescuer death). */
export function clearOutgoingEvaTethers(ctx: Context, characterId: string) {
  if (!ctx.db.evaTetherLink) return;
  if (ctx.db.evaTetherLink.id.find(characterId)) {
    ctx.db.evaTetherLink.id.delete(characterId);
  }
}

/** Clear all incoming & outgoing tethers touching `characterId` (used when a rescued body boards). */
export function clearAllEvaTethersFor(ctx: Context, characterId: string) {
  if (!ctx.db.evaTetherLink) return;
  clearOutgoingEvaTethers(ctx, characterId);
  for (const row of [
    ...ctx.db.evaTetherLink.by_target.filter(["eva_body", characterId]),
  ]) {
    ctx.db.evaTetherLink.id.delete(row.id);
  }
}

/** Scheduled 20 Hz step (runs inside `stepEva` after `stepBody`). */
export function stepEvaTethers(ctx: Context) {
  if (!ctx.db.evaTetherLink) return;
  // One for each person outside at most.
  const links = [...ctx.db.evaTetherLink.iter()];
  links.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const link of links) {
    const sourceBody = ctx.db.evaBody.characterId.find(link.sourceCharacterId);
    if (!sourceBody || sourceBody.systemId !== link.systemId) {
      ctx.db.evaTetherLink.id.delete(link.id);
      continue;
    }
    const mode: EvaTetherMode = isEvaTetherMode(link.mode) ? link.mode : "tow";
    const config = {
      maxLengthM: link.maxLengthM,
      reelSpeedMs: link.reelSpeedMs,
      mode,
    };

    if (link.targetKind === "eva_body") {
      const targetBody = ctx.db.evaBody.characterId.find(link.targetId);
      if (!targetBody || targetBody.systemId !== link.systemId) {
        ctx.db.evaTetherLink.id.delete(link.id);
        continue;
      }
      const res = stepEvaTetherConstraint(
        {
          x: sourceBody.x,
          y: sourceBody.y,
          vx: sourceBody.vx,
          vy: sourceBody.vy,
          massKg: evaMassOf(ctx.db, sourceBody.characterId),
        },
        {
          x: targetBody.x,
          y: targetBody.y,
          vx: targetBody.vx,
          vy: targetBody.vy,
          massKg: evaMassOf(ctx.db, targetBody.characterId),
        },
        config,
        STEP_DT,
      );
      if (res.broken) {
        ctx.db.evaTetherLink.id.delete(link.id);
        continue;
      }
      if (res.changed) {
        updateEvaBodyKinematics(ctx, sourceBody.characterId, res.source);
        updateEvaBodyKinematics(ctx, targetBody.characterId, res.target);
      }
    } else if (link.targetKind === "ship_anchor") {
      const shipMotion = shipMotionOf(ctx.db, link.targetId);
      if (!shipMotion || shipMotion.systemId !== link.systemId) {
        ctx.db.evaTetherLink.id.delete(link.id);
        continue;
      }
      const worldAnchor = localToWorld(shipPoseOf(shipMotion), {
        x: link.anchorLocalX,
        y: link.anchorLocalY,
        vx: 0,
        vy: 0,
        heading: 0,
        omega: 0,
      });
      const res = stepEvaTetherConstraint(
        {
          x: sourceBody.x,
          y: sourceBody.y,
          vx: sourceBody.vx,
          vy: sourceBody.vy,
          massKg: evaMassOf(ctx.db, sourceBody.characterId),
        },
        {
          x: worldAnchor.x,
          y: worldAnchor.y,
          vx: worldAnchor.vx,
          vy: worldAnchor.vy,
          massKg: Number.POSITIVE_INFINITY,
        },
        config,
        STEP_DT,
      );
      if (res.broken) {
        ctx.db.evaTetherLink.id.delete(link.id);
        continue;
      }
      if (res.changed) {
        updateEvaBodyKinematics(ctx, sourceBody.characterId, res.source);
      }
      if (
        link.thrownBy &&
        (res.distanceM <= EVA_TETHER_LIMITS.minLengthM + 0.1 ||
          // Something holds them back on the way.
          ctx.timestamp.microsSinceUnixEpoch - link.createdMicros >
            THROWN_LINE_MICROS)
      )
        endThrownLine(ctx, link);
    } else {
      ctx.db.evaTetherLink.id.delete(link.id);
    }
  }
}

// ------------------------------------------------------------------ views

function projectTether(row: TetherRow) {
  return {
    id: row.id,
    sourceCharacterId: row.sourceCharacterId,
    targetKind: row.targetKind,
    targetId: row.targetId,
    systemId: row.systemId,
    anchorLocalX: row.anchorLocalX,
    anchorLocalY: row.anchorLocalY,
    maxLengthM: row.maxLengthM,
    reelSpeedMs: row.reelSpeedMs,
    mode: row.mode,
    revision: row.revision,
    updatedMicros: row.updatedMicros,
  };
}

/** Tethers where the authenticated caller's character is the rescuer or tethered EVA body. */
export function ownEvaTetherLinks(ctx: ReadContext) {
  if (!ctx.db.evaTetherLink) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const seen = new Set<string>();
  const out = [];
  const own = ctx.db.evaTetherLink.id.find(actor.id);
  if (own) {
    seen.add(own.id);
    out.push(projectTether(own));
  }
  for (const row of ctx.db.evaTetherLink.by_target.filter([
    "eva_body",
    actor.id,
  ])) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(projectTether(row));
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Tethers visible within the observer's admitted system & space discovery range. */
export function visibleEvaTetherLinks(ctx: ReadContext) {
  if (!ctx.db.evaTetherLink) return [];
  const origin = spaceObserver(ctx);
  if (!origin) return [];
  const { admitted } = origin;
  const out = [];
  for (const row of ctx.db.evaTetherLink.by_system.filter(admitted.systemId)) {
    const sourceBody = ctx.db.evaBody.characterId.find(row.sourceCharacterId);
    if (
      sourceBody &&
      withinSpaceDiscovery(origin.point, sourceBody) &&
      origin.sees(sourceBody)
    ) {
      out.push(projectTether(row));
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
