/** Account admission (#1762). Only admitted sockets have game sessions. Waiting proofs
 * live separately so the world step never has to scan them with active players. */
import {
  Range,
  SenderError,
  t,
  table,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
import { syncGameReadAccess } from "./game-read-access";
import { rightsOf } from "./developer-safety";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
  resolveShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** Until the operator says otherwise. */
export const DEFAULT_PLAYER_LIMIT = 200;
/** Whoever lost the connection finds the place free for so long, in the game and in the line. */
export const PLACE_HELD_MICROS = 180_000_000n;
/** The setting of the operator, one row "players". */
export const playerLimit = table(
  { name: "player_limit" },
  {
    id: t.string().primaryKey(),
    places: t.u32(),
    updatedMicros: t.u64(),
  },
);
/** Positive places form a dense FIFO. Zero reserves a disconnected player's seat.
 * Connected players are counted from auth_session, including open pre-upgrade pages. */
export const playerPlace = table(
  {
    name: "player_place",
    indexes: [
      { accessor: "by_expiry", algorithm: "btree", columns: ["untilMicros"] },
      { accessor: "by_place", algorithm: "btree", columns: ["place"] },
    ],
  },
  { owner: t.identity().primaryKey(), place: t.u32(), untilMicros: t.u64() },
);
export const waitingProof = table(
  {
    name: "waiting_proof",
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_expiry", algorithm: "btree", columns: ["expiresMicros"] },
    ],
  },
  {
    connectionId: t.string().primaryKey(),
    owner: t.identity(),
    kind: t.string(),
    expiresMicros: t.u64(),
  },
);
const connected = 18446744073709551615n;
export const ownPlayerPlaceProjection = t.row("PlayerLinePosition", {
  id: t.string().primaryKey(),
  place: t.u32(),
});
export function ownPlayerPlace(ctx: ViewCtx<InferSchema<typeof world>>) {
  const row = ctx.db.playerPlace.owner.find(ctx.sender);
  return row?.place && row.untilMicros === connected
    ? [{ id: "own", place: row.place }]
    : [];
}

/** The operator, developers and those who care for the catalogues never wait. */
function isStaff(ctx: Context, owner: Identity, kind: string) {
  const realm = ctx.senderAuth.jwt?.fullPayload.realm_access as
    { roles?: unknown } | undefined;
  const operator = resolveShipOperator(ctx),
    now = ctx.timestamp.microsSinceUnixEpoch;
  return (
    (operator.ok && operator.identity === owner.toHexString()) ||
    (kind === "oidc" &&
      Array.isArray(realm?.roles) &&
      realm.roles.includes("sidereal-construction-admin")) ||
    rightsOf(ctx, owner).length > 0 ||
    [...ctx.db.constructionGrant.by_principal.filter(owner)].some(
      (g) =>
        g.workspaceId.startsWith("definitions:") &&
        (g.capability === "definition.write" ||
          g.capability === "definition.publish") &&
        !g.revoked &&
        g.expiresMicros > now,
    )
  );
}
const limitOf = (ctx: Context) =>
  ctx.db.playerLimit.id.find("players")?.places ?? DEFAULT_PLAYER_LIMIT;

function occupancy(ctx: Context) {
  // A maintenance call also runs the connection lifecycle. It must not
  // occupy the very place the operator just opened.
  const operator = resolveShipOperator(ctx);
  const online = new Set<string>();
  for (const s of ctx.db.authSession.iter())
    if (s.game) online.add(s.owner.toHexString());
  if (operator.ok) online.delete(operator.identity);
  const held = [...ctx.db.playerPlace.by_place.filter(0)].length;
  return {
    free: limitOf(ctx) - online.size - held,
    waiting: Number(ctx.db.playerPlace.count()) - held,
  };
}

function admitProofs(ctx: Context, owner: Identity) {
  for (const proof of [...ctx.db.waitingProof.by_owner.filter(owner)]) {
    ctx.db.waitingProof.connectionId.delete(proof.connectionId);
    if (
      proof.expiresMicros > ctx.timestamp.microsSinceUnixEpoch &&
      ctx.db.connectionPresence.connectionId.find(proof.connectionId) &&
      !ctx.db.retiredIdentity.source.find(owner)
    )
      ctx.db.authSession.insert({ ...proof, game: true });
  }
  syncGameReadAccess(ctx.db, owner);
}

/** Only run after a departure, an expired hold or a change to the limit. A
 * disconnected head of line can move up without losing the original deadline. */
function movePlaces(ctx: Context) {
  const places = ctx.db.playerPlace;
  if (!places.count()) return;
  let { free } = occupancy(ctx),
    next = 1;
  const queue = [...places.iter()]
    .filter((r) => r.place)
    .sort((a, b) => a.place - b.place);
  for (const row of queue) {
    if (free > 0) {
      free--;
      if (row.untilMicros === connected) {
        places.owner.delete(row.owner);
        admitProofs(ctx, row.owner);
      } else places.owner.update({ ...row, place: 0 });
    } else {
      if (row.place !== next) places.owner.update({ ...row, place: next });
      next++;
    }
  }
}

/** Called only for an authenticated socket or verified original provider proof.
 * A refresh can replace the proof but cannot buy a second place or jump the line. */
export function waitForPlace(
  ctx: Context,
  proof: {
    connectionId: string;
    owner: Identity;
    kind: string;
    expiresMicros: bigint;
  },
) {
  const { owner, connectionId, kind, expiresMicros } = proof;
  const places = ctx.db.playerPlace;
  expirePlaces(ctx);
  if ([...ctx.db.authSession.by_owner.filter(owner)].some((s) => s.game))
    return false;
  const prior = places.owner.find(owner);
  if (prior?.place === 0) {
    places.owner.delete(owner);
    return false;
  }
  const { waiting, free } = occupancy(ctx);
  if ((!prior && !waiting && free > 0) || isStaff(ctx, owner, kind)) {
    if (prior) {
      places.owner.delete(owner);
      admitProofs(ctx, owner);
      movePlaces(ctx);
    }
    return false;
  }
  if (!prior)
    places.insert({ owner, place: waiting + 1, untilMicros: connected });
  else if (prior.untilMicros !== connected)
    places.owner.update({ ...prior, untilMicros: connected });
  const pending = ctx.db.waitingProof;
  const old = pending.connectionId.find(connectionId);
  if (!old) {
    ctx.db.authSession.connectionId.delete(connectionId);
    pending.insert({ owner, connectionId, kind, expiresMicros });
  } else if (old.expiresMicros !== expiresMicros)
    pending.connectionId.update({ ...old, expiresMicros });
  return true;
}

/** Last proven socket only. A transient HTTP connection or pending OIDC ticket
 * must neither acquire a place nor extend the hold. */
export function holdPlace(ctx: Context, owner: Identity) {
  const operator = resolveShipOperator(ctx);
  if (
    (operator.ok && operator.identity === owner.toHexString()) ||
    [...ctx.db.authSession.by_owner.filter(owner)].some((s) => s.game) ||
    [...ctx.db.waitingProof.by_owner.filter(owner)].length ||
    ctx.db.retiredIdentity.source.find(owner)
  )
    return;
  const places = ctx.db.playerPlace,
    old = places.owner.find(owner);
  const untilMicros = ctx.timestamp.microsSinceUnixEpoch + PLACE_HELD_MICROS;
  if (!old) places.insert({ owner, place: 0, untilMicros });
  else if (old.untilMicros === connected)
    places.owner.update({ ...old, untilMicros });
}

export function expirePlaces(ctx: Context) {
  const due = new Range(null, {
    tag: "included",
    value: ctx.timestamp.microsSinceUnixEpoch,
  });
  for (const proof of [...ctx.db.waitingProof.by_expiry.filter(due)]) {
    ctx.db.waitingProof.connectionId.delete(proof.connectionId);
    holdPlace(ctx, proof.owner);
  }
  const expired = [...ctx.db.playerPlace.by_expiry.filter(due)];
  if (!expired.length) return;
  for (const row of expired) ctx.db.playerPlace.owner.delete(row.owner);
  movePlaces(ctx);
}

export function cancelPlayerLine(ctx: Context) {
  const id = ctx.connectionId?.toHexString();
  if (
    !id ||
    !ctx.db.waitingProof.connectionId.find(id)?.owner.isEqual(ctx.sender)
  )
    return;
  for (const proof of [...ctx.db.waitingProof.by_owner.filter(ctx.sender)])
    ctx.db.waitingProof.connectionId.delete(proof.connectionId);
  ctx.db.playerPlace.owner.delete(ctx.sender);
  movePlaces(ctx);
}

/** Nobody is sent away by a smaller number; it only lets nobody new in. */
export function operatorSetPlayerLimit(
  ctx: Context,
  { operationId, places }: { operationId: string; places: number },
) {
  requireShipOperator(ctx);
  if (places > 10_000)
    throw new SenderError("Use a number of places between 0 and 10,000");
  const kind = "player-limit",
    request = JSON.stringify({ places });
  if (priorOperation(ctx.db, ctx.sender, operationId, kind, request)) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    row = { id: "players", places, updatedMicros: now },
    before = ctx.db.playerLimit.id.find("players");
  if (before?.places !== places) {
    if (before) ctx.db.playerLimit.id.update(row);
    else ctx.db.playerLimit.insert(row);
    movePlaces(ctx);
  }
  ctx.db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ before: before?.places, places }),
    createdMicros: now,
  });
}
