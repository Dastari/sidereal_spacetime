/** Account admission (#1762). Only admitted sockets have game sessions. Waiting proofs
 * live separately so the world step never has to scan them with active players. */
import {
  Range,
  t,
  table,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
import { ownerPresenceChanged } from "./construction-passenger-session";
import { syncGameReadAccess } from "./game-read-access";
import { rightsOf } from "./developer-safety";
import { resolveShipOperator } from "./ship-operator";
import { economyFactors } from "@sidereal/content/economy-factors";
import {
  playerCapacity,
  reconnectSeconds,
  slowStepMs,
  lateSeconds,
} from "@sidereal/content/economy-private";

type Context = ReducerCtx<InferSchema<typeof world>>;
const SECOND = 1_000_000n;
const LINE_HOLD = 60n * SECOND;
/** The old operator setting stays readable on upgrade. */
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
// Line subscribers only read this summary and their own key. A developing
// slowdown must not invalidate anyone's position on every sample.
export const playerLineState = table(
  { name: "player_line_state" },
  { id: t.u8().primaryKey(), total: t.u32(), paused: t.bool() },
);
export const slowSteps = table(
  { name: "slow_steps" },
  { id: t.u8().primaryKey(), since: t.u64() },
);
const connected = 18446744073709551615n;
export const ownPlayerPlaceProjection = t.row("PlayerLinePosition", {
  id: t.string().primaryKey(),
  place: t.u32(),
  total: t.u32(),
  paused: t.bool(),
});
export function ownPlayerPlace(ctx: ViewCtx<InferSchema<typeof world>>) {
  const row = ctx.db.playerPlace.owner.find(ctx.sender);
  if (!row?.place || row.untilMicros !== connected) return [];
  const line = ctx.db.playerLineState.id.find(0);
  return [
    {
      id: "own",
      place: row.place,
      total: line?.total ?? row.place,
      paused: line?.paused ?? false,
    },
  ];
}
function publishLine(ctx: Context, total: number, paused?: boolean) {
  const line = ctx.db.playerLineState,
    old = line.id.find(0);
  const next = { id: 0, total, paused: paused ?? old?.paused ?? false };
  if (!old) line.insert(next);
  else if (old.total !== total || old.paused !== next.paused)
    line.id.update(next);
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

function occupancy(ctx: Context) {
  // A maintenance call also runs the connection lifecycle. It must not
  // occupy the very place the operator just opened.
  const operator = resolveShipOperator(ctx);
  const online = new Set<string>();
  for (const s of ctx.db.authSession.iter())
    if (s.game) online.add(s.owner.toHexString());
  if (operator.ok) online.delete(operator.identity);
  const held = [...ctx.db.playerPlace.by_place.filter(0)].length;
  const limit = playerCapacity.read(economyFactors());
  // Even on a very slow development machine the first player can get in.
  const open = ctx.db.playerLineState.id.find(0)?.paused
    ? online.size
      ? 0
      : 1
    : Infinity;
  return {
    free: Math.min(open, limit ? limit - online.size - held : Infinity),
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
    ) {
      ctx.db.authSession.insert({ ...proof, game: true });
      ownerPresenceChanged(ctx, owner, true);
    }
  }
  syncGameReadAccess(ctx.db, owner);
}

/** Only run after a departure, an expired hold or a change to the limit. A
 * disconnected head of line can move up without losing the original deadline. */
export function movePlaces(ctx: Context) {
  const places = ctx.db.playerPlace;
  if (!places.count()) return publishLine(ctx, 0);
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
  publishLine(ctx, next - 1);
}

/** Ignore the longest step of each awake sample. A clock jump among 19
 * healthy steps does not mean the world has been slow the entire time. */
export function noteStepTime(
  ctx: Context,
  meanMs: number,
  count: number,
  peakMs = meanMs,
) {
  const typicalMs =
    count > 1 ? (meanMs * count - peakMs) / (count - 1) : meanMs;
  const factors = economyFactors(),
    delay = lateSeconds.read(factors);
  const clock = ctx.db.slowSteps,
    since = clock.id.find(0)?.since;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const line = ctx.db.playerLineState.id.find(0);
  if (!delay || typicalMs <= slowStepMs.read(factors)) {
    if (since !== undefined) clock.id.delete(0);
    if (line?.paused) {
      publishLine(ctx, line.total, false);
      movePlaces(ctx);
    }
  } else if (since === undefined) {
    clock.insert({
      id: 0,
      since: now - BigInt(Math.round(typicalMs * count * 1000)),
    });
  } else if (!line?.paused && now - since >= BigInt(delay) * SECOND) {
    publishLine(ctx, line?.total ?? 0, true);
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
  if (!prior) {
    places.insert({ owner, place: waiting + 1, untilMicros: connected });
    publishLine(ctx, waiting + 1);
  } else if (prior.untilMicros !== connected)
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
  const grace = old?.place
    ? LINE_HOLD
    : BigInt(reconnectSeconds.read(economyFactors())) * SECOND;
  if (!grace) return movePlaces(ctx);
  const untilMicros = ctx.timestamp.microsSinceUnixEpoch + grace;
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
  ctx.db.waitingProof.connectionId.delete(id);
  if ([...ctx.db.waitingProof.by_owner.filter(ctx.sender)].length) return;
  ctx.db.playerPlace.owner.delete(ctx.sender);
  movePlaces(ctx);
}
