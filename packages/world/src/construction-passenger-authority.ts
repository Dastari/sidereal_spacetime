import {
  freshPassengerGrantId,
  NO_TRIP_DEADLINE,
} from "./construction-passenger-session";
import { SHIP_RIGHT, validShipRights } from "@sidereal/sim/passenger-admission";
import {
  constructionPilotRepository,
  recoverConstructionPilotAuthority,
} from "./construction-pilot-authority";
import { releaseConstructionSeat } from "./construction-interactions";
import { endShipAutopilot } from "./ship-autopilot-order";
import {
  acceptedPassengerAccess,
  finishPassengerVisit,
  endOtherTrips,
} from "./construction-passenger-access";
import { needRoomFor, onShipsOf } from "./player-shares";
import { stepStarts } from "./world-clock";
import { freeDeckSpot } from "./character-death";
import { saveCharacter } from "./character-place";
import { activeCharacterFor } from "./active-character";

import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { makeRoomForReceipt } from "./receipt-limits";
import type { constructionPassengerVisit } from "./construction-passenger-tables";
import { requireGame } from "./auth";
import { clearAim } from "./combat";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { gameShipAccess } from "@sidereal/sim/game-ship-access";
import { shipFeatureQualified } from "./ship-feature-qualification";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { constructionCollision } from "./construction-doors";
import { createConstructionStandingSupport } from "./construction-standing-support";
import { commitFlightCharacter } from "./construction-flight-dirty";
import { compileShipFlight } from "./construction-flight-compilation";
import { readConstructionFlightInput } from "./construction-flight-input";
import { shipMotionOf } from "./ship-motion";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Visit = Infer<typeof constructionPassengerVisit.rowType>;
const rawStandingSupport = createConstructionStandingSupport();
function standingSupport(
  scope: Parameters<typeof rawStandingSupport>[0],
): number {
  try {
    return rawStandingSupport(scope);
  } catch (error) {
    if (error instanceof SenderError) throw error;
    throw new SenderError(
      error instanceof Error
        ? error.message
        : "Supported deck standing surface required",
    );
  }
}
const encode = (x: unknown) =>
  JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v));
function operation(ctx: Context, operationId: string, payload: unknown) {
  if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(operationId))
    throw new SenderError("Bounded passenger operation identity required");
  const id = JSON.stringify([ctx.sender.toHexString(), operationId]),
    requestJson = encode(payload);
  const old = ctx.db.constructionPassengerReceipt.id.find(id);
  if (
    old &&
    (!old.owner.isEqual(ctx.sender) || old.requestJson !== requestJson)
  )
    throw new SenderError("Passenger operation payload conflict");
  return { id, requestJson, old };
}
function receipt(
  ctx: Context,
  op: ReturnType<typeof operation>,
  resultId: string,
  revision: bigint,
) {
  const receipts = ctx.db.constructionPassengerReceipt;
  makeRoomForReceipt(receipts.by_owner.filter(ctx.sender), (r) =>
    receipts.id.delete(r.id),
  );
  receipts.insert({
    id: op.id,
    owner: ctx.sender,
    requestJson: op.requestJson,
    resultId,
    revision,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
function actor(ctx: Context) {
  requireGame(ctx);
  const found = activeCharacterFor(ctx.db, ctx.sender);
  if (!found?.connected || !found.owner.isEqual(ctx.sender))
    throw new SenderError("Connected owned character required");
  return found;
}
function requireStanding(ctx: Context, characterId: string, shipId: string) {
  if (
    ctx.db.couchSeat.characterId.find(characterId) ||
    ctx.db.constructionPilotSeat.characterId.find(characterId) ||
    ctx.db.constructionFlightReview.characterId.find(characterId) ||
    ctx.db.station.shipId.find(shipId)?.occupantId === characterId
  )
    throw new SenderError(
      "Stand on the admitted deck and end other visits before passenger transit",
    );
}
function clearControls(ctx: Context, characterId: string) {
  const input = ctx.db.input.characterId.find(characterId);
  if (
    input &&
    (input.throttle || input.turn || input.sprint || input.dx || input.dy)
  )
    ctx.db.input.characterId.update({
      ...input,
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
      brake: false,
    });
  clearAim(ctx, characterId);
}
function availablePoint(
  ctx: Context,
  shipId: string,
  deckId: string,
  characterId: string,
  x: number,
  y: number,
) {
  let count = 0;
  for (const l of ctx.db.constructionLocation.by_instance.filter(shipId)) {
    if (++count > 256) return false;
    if (l.characterId === characterId || l.deckId !== deckId) continue;
    const a = ctx.db.character.id.find(l.characterId);
    if (
      a &&
      a.shipId === shipId &&
      Math.hypot(a.localX - x, a.localY - y) < 0.65
    )
      return false;
  }
  return true;
}
/** The owner approves whole interior geometry and walking on the entry deck.
 * The grantee must separately consent by boarding; no pilot capability is added. */
export function grantShipPassenger(
  ctx: Context,
  args: {
    shipId: string;
    granteeId: string;
    expectedInstanceRevision: bigint;
    expectedFlightRevision: bigint;
    durationSeconds: number;
    operationId: string;
  },
) {
  requireGame(ctx);
  const op = operation(ctx, args.operationId, {
    kind: "grant-passenger",
    ...args,
  });
  if (!op.old) issuePass(ctx, args, op);
}

function issuePass(
  ctx: Context,
  args: Parameters<typeof grantShipPassenger>[1] & {
    rights?: number;
    oneVisit?: boolean;
    endWithOwner?: boolean;
  },
  op: ReturnType<typeof operation>,
) {
  const i = ctx.db.constructionInstance.id.find(args.shipId),
    b = ctx.db.constructionFlightBinding.shipId.find(args.shipId),
    s = ctx.db.ship.id.find(args.shipId),
    g = ctx.db.character.id.find(args.granteeId);
  if (
    !i ||
    !b ||
    !s ||
    !g ||
    !i.owner.isEqual(ctx.sender) ||
    !b.owner.isEqual(ctx.sender) ||
    !s.owner.isEqual(ctx.sender) ||
    g.owner.isEqual(ctx.sender)
  )
    throw new SenderError("Owned ship and distinct passenger required");
  if (
    i.revision !== args.expectedInstanceRevision ||
    b.revision !== args.expectedFlightRevision ||
    b.instanceRevision !== i.revision ||
    b.blueprintSha256 !== i.blueprintSha256 ||
    b.instanceId !== i.id ||
    b.lifecycle !== "active" ||
    !shipFeatureQualified("passengers", i, ctx.db) ||
    b.deckId !== i.spawnDeckId
  )
    throw new SenderError("Current active qualified flight revision required");
  if (
    !Number.isInteger(args.durationSeconds) ||
    args.durationSeconds < 1 ||
    args.durationSeconds > 3600
  )
    throw new SenderError(
      "Passenger admission duration must be 1–3600 seconds",
    );
  needRoomFor("passes", ctx.db.constructionPassengerGrant.count(), () =>
    onShipsOf(ctx.db, ctx.sender, (id) =>
      ctx.db.constructionPassengerGrant.by_ship.filter(id),
    ),
  );
  let count = 0;
  for (const old of ctx.db.constructionPassengerGrant.by_ship.filter(
    args.shipId,
  )) {
    if (++count >= 8)
      throw new SenderError("Ship passenger admission capacity reached");
    if (old.granteeId === g.id)
      throw new SenderError("Revoke the existing passenger admission first");
  }
  const id = freshPassengerGrantId(ctx);
  ctx.db.constructionPassengerGrant.insert({
    id,
    shipId: i.id,
    owner: ctx.sender,
    granteeId: g.id,
    granteeOwner: g.owner,
    deckId: b.deckId,
    instanceRevision: i.revision,
    rights: args.rights ?? 0,
    oneVisit: args.oneVisit ?? false,
    endWithOwner: args.endWithOwner ?? false,
    accepted: false,
    expiresMicros: args.rights
      ? NO_TRIP_DEADLINE
      : ctx.timestamp.microsSinceUnixEpoch +
        BigInt(args.durationSeconds) * 1_000_000n,
    revision: 1n,
  });
  receipt(ctx, op, id, 1n);
}
function releaseHelm(ctx: Context, v: Visit) {
  const order = ctx.db.shipAutopilot?.shipId.find(v.shipId);
  if (order?.active && order.orderedBy === v.characterId)
    endShipAutopilot(ctx.db, v.shipId, "Pilot access ended");
  const seat = ctx.db.constructionPilotSeat.characterId.find(v.characterId);
  if (seat?.shipId !== v.shipId) return;
  return recoverConstructionPilotAuthority(ctx, v.characterId, "grant-loss");
}

/** An empty grant id means create. Changes compare both id and revision, so a
 * late request cannot restore a revoked invitation or change its replacement. */
export function setShipRights(
  ctx: Context,
  args: {
    shipId: string;
    granteeId: string;
    grantId: string;
    expectedRevision: bigint;
    rights: number;
    oneVisit: boolean;
    endWithOwner: boolean;
    operationId: string;
  },
) {
  requireGame(ctx);
  if (args.endWithOwner && !args.oneVisit)
    throw new SenderError("Only a visit can end at sign-out");
  if (!validShipRights(args.rights))
    throw new SenderError("Choose boarding and valid ship rights");
  const op = operation(ctx, args.operationId, {
    kind: "rights",
    shipId: args.shipId,
    granteeId: args.granteeId,
    grantId: args.grantId,
    expectedRevision: args.expectedRevision,
    rights: args.rights,
    oneVisit: args.oneVisit,
    endWithOwner: args.endWithOwner,
    operationId: args.operationId,
  });
  if (op.old) return;
  const ship = ctx.db.ship.id.find(args.shipId),
    i = ctx.db.constructionInstance.id.find(args.shipId),
    b = ctx.db.constructionFlightBinding.shipId.find(args.shipId);
  if (
    !ship?.owner.isEqual(ctx.sender) ||
    !i?.owner.isEqual(ctx.sender) ||
    !b?.owner.isEqual(ctx.sender) ||
    b.lifecycle !== "active" ||
    !shipFeatureQualified("passengers", i, ctx.db)
  )
    throw new SenderError("Owned active ship required");
  if (!args.grantId && !args.expectedRevision) {
    let granteeId = args.granteeId;
    if (granteeId.startsWith("chat:")) {
      const line = ctx.db.chatLine.id.find(granteeId.slice(5));
      if (
        !line ||
        line.reader !== actor(ctx).id ||
        line.channel === "system" ||
        line.expires <= ctx.timestamp.microsSinceUnixEpoch
      )
        throw new SenderError("Choose a current conversation");
      granteeId = line.peer;
    }
    issuePass(
      ctx,
      {
        ...args,
        granteeId,
        expectedInstanceRevision: i.revision,
        expectedFlightRevision: b.revision,
        durationSeconds: 1,
      },
      op,
    );
    return;
  }
  const g = ctx.db.constructionPassengerGrant.id.find(args.grantId);
  if (
    !g ||
    !g.owner.isEqual(ctx.sender) ||
    g.shipId !== ship.id ||
    g.granteeId !== args.granteeId ||
    g.revision !== args.expectedRevision ||
    g.instanceRevision !== i.revision ||
    g.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch ||
    !ctx.db.character.id.find(g.granteeId)?.owner.isEqual(g.granteeOwner)
  )
    throw new SenderError("Current passenger invitation required");
  if (
    g.rights === args.rights &&
    g.oneVisit === args.oneVisit &&
    g.endWithOwner === args.endWithOwner
  )
    return;
  const revision = g.revision + 1n;
  const visit = ctx.db.constructionPassengerVisit.characterId.find(g.granteeId);
  const aboard =
    visit?.grantId === g.id &&
    visit.grantRevision === g.revision &&
    !visit.recoveryReason;
  if (aboard) {
    if (
      g.rights & SHIP_RIGHT.fly &&
      !(args.rights & SHIP_RIGHT.fly) &&
      releaseHelm(ctx, visit) === "pending"
    ) {
      // A blocked aisle must not let a former pilot reserve the helm forever.
      // Transfer directly back to the proven origin if there is no safe exit.
      ctx.db.constructionPassengerGrant.id.update({
        ...g,
        rights: args.rights,
        oneVisit: args.oneVisit,
        endWithOwner: args.endWithOwner,
        revision,
      });
      recover(ctx, visit);
      receipt(ctx, op, g.id, revision);
      return;
    }
    ctx.db.constructionPassengerVisit.characterId.update({
      ...visit,
      grantRevision: revision,
      revision: visit.revision + 1n,
    });
  }
  ctx.db.constructionPassengerGrant.id.update({
    ...g,
    rights: args.rights,
    oneVisit: args.oneVisit,
    endWithOwner: args.endWithOwner,
    accepted: aboard || g.accepted,
    expiresMicros: NO_TRIP_DEADLINE,
    revision,
  });
  receipt(ctx, op, g.id, revision);
}

export function boardShipPassenger(
  ctx: Context,
  args: {
    grantId: string;
    expectedGrantRevision: bigint;
    expectedVisitId: string;
    expectedLocationRevision: bigint;
    expectedAdmissionRevision: bigint;
    operationId: string;
  },
) {
  const a = actor(ctx),
    op = operation(ctx, args.operationId, { kind: "board-passenger", ...args });
  if (op.old) return;
  const g = ctx.db.constructionPassengerGrant.id.find(args.grantId),
    source = ctx.db.constructionLocation.characterId.find(a.id),
    m = ctx.db.worldAdmission.characterId.find(a.id);
  if (
    !g ||
    !g.granteeOwner.isEqual(ctx.sender) ||
    g.granteeId !== a.id ||
    g.revision !== args.expectedGrantRevision ||
    g.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch
  )
    throw new SenderError("Current explicit passenger admission required");
  if (
    !source ||
    !m ||
    source.visitId !== args.expectedVisitId ||
    source.revision !== args.expectedLocationRevision ||
    m.revision !== args.expectedAdmissionRevision ||
    source.returnShipId ||
    ctx.db.constructionPassengerVisit.characterId.find(a.id)
  )
    throw new SenderError("Current original visit and admission required");
  if (
    !ownedGameShipAccess(
      ctx,
      a.shipId,
      source.deckId,
      ctx.timestamp.microsSinceUnixEpoch,
    ).walkDeck
  )
    throw new SenderError("Original owned deck admission required");
  requireStanding(ctx, a.id, a.shipId);
  const origin = ctx.db.constructionInstance.id.find(a.shipId)!,
    i = ctx.db.constructionInstance.id.find(g.shipId),
    b = ctx.db.constructionFlightBinding.shipId.find(g.shipId),
    ship = ctx.db.ship.id.find(g.shipId),
    deck = ctx.db.constructionDeck.id.find(g.deckId);
  const sm = shipMotionOf(ctx.db, a.shipId),
    tm = shipMotionOf(ctx.db, g.shipId);
  if (
    !i ||
    !b ||
    !ship ||
    !deck ||
    !i.owner.isEqual(g.owner) ||
    !b.owner.isEqual(g.owner) ||
    !ship.owner.isEqual(g.owner) ||
    i.revision !== g.instanceRevision ||
    b.instanceRevision !== i.revision ||
    b.blueprintSha256 !== i.blueprintSha256 ||
    b.instanceId !== i.id ||
    b.deckId !== g.deckId ||
    i.spawnDeckId !== g.deckId ||
    deck.instanceId !== i.id ||
    b.lifecycle !== "active" ||
    !shipFeatureQualified("passengers", i, ctx.db)
  )
    throw new SenderError("Passenger destination changed");
  // Bounded explicit local boarding, not arbitrary inter-system teleportation.
  if (
    !sm ||
    !tm ||
    sm.systemId !== tm.systemId ||
    sm.systemId !== m.systemId ||
    ![
      sm.vx,
      sm.vy,
      sm.omega,
      tm.vx,
      tm.vy,
      tm.omega,
      sm.x,
      sm.y,
      tm.x,
      tm.y,
    ].every(Number.isFinite) ||
    Math.hypot(sm.vx, sm.vy) > 0.01 ||
    Math.hypot(tm.vx, tm.vy) > 0.01 ||
    Math.abs(sm.omega) > 0.001 ||
    Math.abs(tm.omega) > 0.001 ||
    Math.hypot(sm.x - tm.x, sm.y - tm.y) > 50
  )
    throw new SenderError(
      "Boarding requires nearby stationary ships in the same system",
    );
  const sourceFrame = constructionCollision(ctx, origin, source.deckId);
  if (
    !canOccupyDeck(
      sourceFrame,
      {
        shipId: origin.id,
        deckId: source.deckId,
        position: [a.localX, a.localY],
      },
      0.3,
    )
  )
    throw new SenderError("Supported original boarding position required");
  const frame = constructionCollision(ctx, i, g.deckId);
  let point: [number, number] | undefined;
  // Fixed deterministic entry search around the authored spawn, with current
  // collision, standing support and all retained crew considered.
  for (let ring = 0; ring <= 3 && !point; ring++)
    for (let n = 0; n < (ring ? 8 : 1); n++) {
      const x = i.spawnX + ring * 0.75 * Math.cos((n * Math.PI) / 4),
        y = i.spawnY + ring * 0.75 * Math.sin((n * Math.PI) / 4);
      if (
        !canOccupyDeck(
          frame,
          { shipId: i.id, deckId: g.deckId, position: [x, y] },
          0.3,
        ) ||
        !availablePoint(ctx, i.id, g.deckId, a.id, x, y)
      )
        continue;
      standingSupport({
        actor: { ...a, shipId: i.id, localX: x, localY: y },
        location: { characterId: a.id, instanceId: i.id, deckId: g.deckId },
        instance: i,
        deck,
      });
      point = [x, y];
      break;
    }
  if (!point) throw new SenderError("Passenger entry is blocked");
  needRoomFor("visitors", ctx.db.constructionPassengerVisit.count(), () =>
    onShipsOf(ctx.db, i.owner, (id) =>
      ctx.db.constructionPassengerVisit.by_ship.filter(id),
    ),
  );
  compileShipFlight(ctx.db, i.id, (id) => readConstructionFlightInput(ctx, id));
  if (ctx.db.constructionFlightCompiled.shipId.find(i.id)?.status !== "ready")
    throw new SenderError("Passenger destination flight definition is invalid");
  const visitId = ctx.newUuidV4().toString();
  endOtherTrips(ctx.db, a, g.id);
  if (g.rights && !g.accepted)
    ctx.db.constructionPassengerGrant.id.update({ ...g, accepted: true });
  ctx.db.constructionPassengerVisit.insert({
    characterId: a.id,
    owner: ctx.sender,
    shipId: i.id,
    deckId: g.deckId,
    grantId: g.id,
    grantRevision: g.revision,
    visitId,
    admissionRevision: m.revision + 1n,
    sourceShipId: a.shipId,
    sourceDeckId: source.deckId,
    sourceVisitId: source.visitId,
    sourceLocationRevision: source.revision,
    sourceInstanceRevision: origin.revision,
    sourceSha256: origin.blueprintSha256,
    sourceSystemId: sm.systemId,
    sourceX: a.localX,
    sourceY: a.localY,
    revision: 1n,
    recoveryReason: "",
    retryAfterMicros: 0n,
  });
  ctx.db.constructionLocation.characterId.update({
    ...source,
    instanceId: i.id,
    deckId: g.deckId,
    visitId,
    revision: source.revision + 1n,
  });
  ctx.db.worldAdmission.characterId.update({
    ...m,
    shipId: i.id,
    systemId: tm.systemId,
    revision: m.revision + 1n,
  });
  commitFlightCharacter(
    ctx,
    {
      ...a,
      shipId: i.id,
      localX: point[0],
      localY: point[1],
      sprinting: false,
    },
    (row) => saveCharacter(ctx, row),
  );
  clearControls(ctx, a.id);
  receipt(ctx, op, visitId, 1n);
}
/** Recovery validates current original ownership, native pins, support and
 * occupancy. It never rewinds world motion, inventory or revision counters. */
function preparePassengerReturn(ctx: Context, v: Visit) {
  const a = ctx.db.character.id.find(v.characterId),
    l = ctx.db.constructionLocation.characterId.find(v.characterId),
    m = ctx.db.worldAdmission.characterId.find(v.characterId),
    i = ctx.db.constructionInstance.id.find(v.sourceShipId),
    s = ctx.db.ship.id.find(v.sourceShipId),
    b = ctx.db.gameShipAccess.shipId.find(v.sourceShipId),
    d = ctx.db.constructionDeck.id.find(v.sourceDeckId),
    motion = shipMotionOf(ctx.db, v.sourceShipId);
  if (
    !a ||
    !l ||
    !m ||
    !i ||
    !s ||
    !b ||
    !d ||
    !motion ||
    !a.owner.isEqual(v.owner) ||
    !m.owner.isEqual(v.owner) ||
    a.shipId !== v.shipId ||
    l.instanceId !== v.shipId ||
    l.visitId !== v.visitId ||
    m.shipId !== v.shipId ||
    m.revision !== v.admissionRevision ||
    i.revision !== v.sourceInstanceRevision ||
    i.blueprintSha256 !== v.sourceSha256
  )
    throw new SenderError("Original passenger return relation changed");
  const repo = constructionPilotRepository(ctx, a.id);
  const pilot = repo.seat(a.id);
  const station =
    pilot?.recoveryRequested && pilot.shipId === v.shipId
      ? repo.station(pilot.stationId)
      : undefined;
  const seat = ctx.db.couchSeat.characterId.find(a.id);
  const binding =
    seat && ctx.db.constructionInteractionBinding.objectId.find(seat.objectId);
  const transferringPilot = station && station.occupantId === a.id;
  const transferringSeat =
    binding?.recoveryRequested && binding.instanceId === v.shipId;
  if (!transferringPilot && !transferringSeat)
    requireStanding(ctx, a.id, a.shipId);
  const location = {
    ...l,
    instanceId: i.id,
    deckId: d.id,
    visitId: v.sourceVisitId,
    revision: l.revision + 1n,
  };
  const admission = {
    ...m,
    shipId: i.id,
    systemId: motion.systemId,
    revision: m.revision + 1n,
  };
  const spot =
    freeDeckSpot(ctx, a, i, d, location, [v.sourceX, v.sourceY]) ??
    freeDeckSpot(ctx, a, i, d, location, [i.spawnX, i.spawnY]);
  if (!spot)
    throw new SenderError("Original passenger return position is obstructed");
  const candidate = {
    ...a,
    shipId: i.id,
    localX: spot.x,
    localY: spot.y,
    sprinting: false,
  };
  if (
    !gameShipAccess({
      principalId: v.owner.toHexString(),
      liveGame: true,
      actor: { ...candidate, ownerId: a.owner.toHexString() },
      ship: { ...s, ownerId: s.owner.toHexString() },
      binding: {
        ...b,
        ownerId: b.owner.toHexString(),
        lifecycle: b.lifecycle as "active" | "suspended",
      },
      instance: { ...i, ownerId: i.owner.toHexString() },
      deck: d,
      location,
      admission,
      motion,
    }).walkDeck
  )
    throw new SenderError("Original passenger return access changed");
  return () => {
    // Vacate a blocked seat only in the transaction that actually moves the
    // passenger onto a supported floor. No intermediate, unsupported pose.
    if (transferringPilot) {
      repo.updateStation({
        ...station,
        occupantId: undefined,
        revision: station.revision + 1n,
      });
      repo.deleteSeat(a.id);
    }
    if (transferringSeat) {
      ctx.db.couchSeat.characterId.delete(a.id);
      ctx.db.constructionInteractionBinding.objectId.update({
        ...binding,
        recoveryRequested: false,
        recoveryReason: "",
      });
      const obj = ctx.db.interactionObject.id.find(binding.objectId);
      if (obj)
        ctx.db.interactionObject.id.update({
          ...obj,
          revision: obj.revision + 1n,
        });
    }
    ctx.db.constructionLocation.characterId.update(location);
    ctx.db.worldAdmission.characterId.update(admission);
    commitFlightCharacter(ctx, candidate, (row) => saveCharacter(ctx, row));
    clearControls(ctx, a.id);
    finishPassengerVisit(ctx, v);
  };
}
export function returnShipPassenger(
  ctx: Context,
  args: {
    expectedVisitId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  const a = actor(ctx),
    op = operation(ctx, args.operationId, {
      kind: "return-passenger",
      ...args,
    });
  if (op.old) return;
  const v = ctx.db.constructionPassengerVisit.characterId.find(a.id);
  if (
    !v ||
    !v.owner.isEqual(ctx.sender) ||
    v.visitId !== args.expectedVisitId ||
    v.revision !== args.expectedRevision
  )
    throw new SenderError("Current passenger visit revision required");
  freeSeat(ctx, v);
  preparePassengerReturn(ctx, v)();
  receipt(ctx, op, v.visitId, v.revision + 1n);
}
/**
 * Stepping ashore ends deck access but leaves the trip open. Keep
 * the station's system until the shuttle actually goes to the visitor's
 * ship. Old saves can still have both visits, even after a pass expired.
 */
export function settlePassengerAshore(ctx: Context, characterId: string) {
  const { db } = ctx,
    v = db.constructionPassengerVisit?.characterId.find(characterId);
  if (!v) return false;
  const station = db.stationVisit?.characterId.find(characterId),
    admission = db.worldAdmission.characterId.find(characterId),
    actor = db.character.id.find(characterId);
  if (
    !station ||
    !admission ||
    !actor ||
    actor.shipId !== station.stationId ||
    station.returnShipId !== v.shipId ||
    admission.shipId !== v.shipId ||
    !v.owner.isEqual(actor.owner) ||
    !station.owner.isEqual(actor.owner) ||
    !admission.owner.isEqual(actor.owner) ||
    !v.sourceShipId
  )
    return false;
  db.stationVisit.characterId.update({
    ...station,
    returnShipId: v.sourceShipId,
    returnX: v.sourceX,
    returnY: v.sourceY,
    revision: station.revision + 1n,
  });
  db.worldAdmission.characterId.update({
    ...admission,
    shipId: v.sourceShipId,
    revision: admission.revision + 1n,
  });
  finishPassengerVisit(ctx, v, true);
  return true;
}

function freeSeat(ctx: Context, v: Visit) {
  releaseHelm(ctx, v);
  if (ctx.db.couchSeat.characterId.find(v.characterId))
    releaseConstructionSeat(ctx, v.characterId, "grant-loss");
}
/** Recheck the current pass on entry, before the next expiry tick. A jump
 * moves the whole admission, including a disconnected passenger. A refit or
 * another crew member can still have occupied the old standing point. */
export function resumePassenger(ctx: Context, characterId: string) {
  const { db } = ctx;
  const v = db.constructionPassengerVisit.characterId.find(characterId);
  if (!v) return;
  if (
    !acceptedPassengerAccess(
      ctx,
      characterId,
      ctx.timestamp.microsSinceUnixEpoch,
    ).walkDeck
  )
    return recover(ctx, v);
  const a = db.character.id.find(characterId)!,
    i = db.constructionInstance.id.find(v.shipId)!,
    d = db.constructionDeck.id.find(v.deckId)!,
    location = db.constructionLocation.characterId.find(characterId)!;
  const spot =
    freeDeckSpot(ctx, a, i, d, location, [a.localX, a.localY]) ??
    freeDeckSpot(ctx, a, i, d, location, [i.spawnX, i.spawnY]);
  if (!spot) return recover(ctx, v);
  if (spot.x !== a.localX || spot.y !== a.localY)
    commitFlightCharacter(
      ctx,
      { ...a, localX: spot.x, localY: spot.y, sprinting: false },
      (row) => saveCharacter(ctx, row),
    );
}
function recover(ctx: Context, v: Visit) {
  freeSeat(ctx, v);
  if (settlePassengerAshore(ctx, v.characterId)) return;
  let commit: () => void;
  try {
    commit = preparePassengerReturn(ctx, v);
  } catch (e) {
    clearControls(ctx, v.characterId);
    const reason = (
      e instanceof Error ? e.message : "Passenger return unavailable"
    ).slice(0, 512);
    ctx.db.constructionPassengerVisit.characterId.update({
      ...v,
      recoveryReason: reason,
      retryAfterMicros: ctx.timestamp.microsSinceUnixEpoch + 500_000n,
      revision: v.revision + (v.recoveryReason === reason ? 0n : 1n),
    });
    return;
  }
  // Mutation failures propagate so the reducer transaction rolls back.
  commit();
}
/** Explicit owner sign-out only. A guest's disconnect releases their
 * controls through clearOwner, but leaves their place aboard intact. */
export function endOwnerVisits(ctx: Context) {
  for (const g of [
    ...ctx.db.constructionPassengerGrant.by_owner.filter(ctx.sender),
  ]) {
    if (g.endWithOwner && g.oneVisit) withdrawPass(ctx, g);
  }
}
function withdrawPass(ctx: Context, g: { id: string; granteeId: string }) {
  ctx.db.constructionPassengerGrant.id.delete(g.id);
  const v = ctx.db.constructionPassengerVisit.characterId.find(g.granteeId);
  if (v?.grantId === g.id) recover(ctx, v);
}
export function revokeShipPassenger(
  ctx: Context,
  args: { grantId: string; expectedRevision: bigint; operationId: string },
) {
  requireGame(ctx);
  const op = operation(ctx, args.operationId, {
    kind: "revoke-passenger",
    ...args,
  });
  if (op.old) return;
  const g = ctx.db.constructionPassengerGrant.id.find(args.grantId),
    s = g && ctx.db.ship.id.find(g.shipId);
  if (
    !g ||
    !s?.owner.isEqual(ctx.sender) ||
    !g.owner.isEqual(ctx.sender) ||
    g.revision !== args.expectedRevision
  )
    throw new SenderError(
      "Current owned passenger admission revision required",
    );
  withdrawPass(ctx, g);
  receipt(ctx, op, g.id, g.revision + 1n);
}
/** Four times a second. Recover at most eight bodies at once. Revocation denies access immediately even when recovery is blocked. */
export function expireShipPassengers(ctx: Context) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity))
    throw new SenderError("Server passenger expiry only");
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!stepStarts(now, 250_000n)) return;
  for (const g of [...ctx.db.constructionPassengerGrant.iter()])
    if (g.expiresMicros <= now)
      ctx.db.constructionPassengerGrant.id.delete(g.id);
  if (ctx.db.shipInventoryGrant)
    for (const g of [...ctx.db.shipInventoryGrant.iter()])
      if (g.expiresMicros <= now) ctx.db.shipInventoryGrant.id.delete(g.id);
  let attempts = 0;
  for (const v of ctx.db.constructionPassengerVisit.iter()) {
    const g = ctx.db.constructionPassengerGrant.id.find(v.grantId);
    if (
      (!g ||
        g.revision !== v.grantRevision ||
        v.recoveryReason ||
        (ctx.db.character.id.find(v.characterId)?.connected !== false &&
          !acceptedPassengerAccess(
            { ...ctx, sender: v.owner },
            v.characterId,
            now,
          ).walkDeck)) &&
      v.retryAfterMicros <= now
    ) {
      recover(ctx, v);
      if (++attempts === 8) break;
    }
  }
}
