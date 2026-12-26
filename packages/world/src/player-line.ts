/**
 * How many players may be in the game at once, and the line of those who came later (#1762).
 *
 * Every account with a proven session has one row: place 0 is in the game, place 1 and more is the
 * line. A row changes only when somebody comes, leaves or moves up. The rest of the server asks
 * `isWaiting`; whoever waits reads no game view and can do nothing.
 */
import {
  SenderError,
  t,
  table,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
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
/** The numbers of a long line are written anew at most this often. */
const RENUMBER_SECONDS = 5n;

/** The setting of the operator, one row "players". */
export const playerLimit = table(
  { name: "player_limit" },
  {
    id: t.string().primaryKey(),
    places: t.u32(),
    updatedMicros: t.u64(),
  },
);
export const playerPlace = table(
  { name: "player_place" },
  {
    owner: t.identity().primaryKey(),
    /** The order of coming. */
    ticket: t.u64(),
    /** 0: in the game. */
    place: t.u32(),
    /** When the last session ended; 0 while there is one. */
    leftMicros: t.u64(),
  },
);
type Place = {
  owner: Identity;
  ticket: bigint;
  place: number;
  leftMicros: bigint;
};
export type PlaceDb = {
  playerPlace?: { owner: { find(owner: Identity): Place | null | undefined } };
};

export const isWaiting = (db: PlaceDb, owner: Identity) =>
  !!db.playerPlace?.owner.find(owner)?.place;
export const WAITING =
  "Every place in the game is taken. You are in line and get in by yourself.";

/** The own place and nobody else's. Readable without a place in the game. */
export const ownPlayerPlaceProjection = t.row("OwnPlayerPlace", {
  id: t.string().primaryKey(),
  place: t.u32(),
});
export function ownPlayerPlace(ctx: { db: PlaceDb; sender: Identity }) {
  const row = ctx.db.playerPlace?.owner.find(ctx.sender);
  return row ? [{ id: "own", place: row.place }] : [];
}

/** The operator, developers and those who care for the catalogues never wait. */
function isStaff(ctx: Context, owner: Identity) {
  const operator = resolveShipOperator(ctx),
    now = ctx.timestamp.microsSinceUnixEpoch;
  return (
    (operator.ok && operator.identity === owner.toHexString()) ||
    rightsOf(ctx, owner).length > 0 ||
    [...ctx.db.constructionGrant.by_principal.filter(owner)].some(
      (g) =>
        g.workspaceId.startsWith("definitions:") &&
        !g.revoked &&
        g.expiresMicros > now,
    )
  );
}
const limitOf = (ctx: Context) =>
  ctx.db.playerLimit.id.find("players")?.places ?? DEFAULT_PLAYER_LIMIT;

/** Deletes the places nobody came back to. Gives the others, first come first. */
function placesNow(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    rows: Place[] = [];
  for (const row of [...ctx.db.playerPlace.iter()])
    if (row.leftMicros && row.leftMicros + PLACE_HELD_MICROS <= now)
      ctx.db.playerPlace.owner.delete(row.owner);
    else rows.push(row);
  return rows.sort((a, b) =>
    a.ticket < b.ticket ? -1 : a.ticket > b.ticket ? 1 : 0,
  );
}

/** After every change of the sessions of an account: it comes, stays or leaves. */
export function keepPlace(ctx: Context, owner: Identity, live: boolean) {
  const table = ctx.db.playerPlace;
  // Tests with a database of their own.
  if (!table) return;
  const old = table.owner.find(owner);
  if (!live) {
    if (old && !old.leftMicros)
      table.owner.update({
        ...old,
        leftMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    return;
  }
  if (old) {
    const place = old.place && isStaff(ctx, owner) ? 0 : old.place;
    if (old.leftMicros || place !== old.place)
      table.owner.update({ ...old, place, leftMicros: 0n });
    return;
  }
  const rows = placesNow(ctx),
    waiting = rows.filter((r) => r.place).length,
    free = !waiting && rows.length < limitOf(ctx);
  table.insert({
    owner,
    ticket: (rows.at(-1)?.ticket ?? 0n) + 1n,
    place: free || isStaff(ctx, owner) ? 0 : waiting + 1,
    leftMicros: 0n,
  });
}

/** Once a second: free places go to the first in line who are here. `admitted` opens the game. */
export function movePlaces(
  ctx: Context,
  previousMicros: bigint | undefined,
  admitted: (owner: Identity) => void,
) {
  const second = ctx.timestamp.microsSinceUnixEpoch / 1_000_000n;
  if (previousMicros !== undefined && previousMicros / 1_000_000n === second)
    return;
  const rows = placesNow(ctx);
  let line = rows.filter((r) => r.place),
    free = limitOf(ctx) - (rows.length - line.length);
  line = line.filter((row) => {
    if (free <= 0 || row.leftMicros) return true;
    free--;
    ctx.db.playerPlace.owner.update({ ...row, place: 0 });
    admitted(row.owner);
    return false;
  });
  if (second % RENUMBER_SECONDS) return;
  line.forEach((row, i) => {
    if (row.place !== i + 1)
      ctx.db.playerPlace.owner.update({ ...row, place: i + 1 });
  });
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
  if (before) ctx.db.playerLimit.id.update(row);
  else ctx.db.playerLimit.insert(row);
  ctx.db.shipOperatorOperation.insert({
    ...{ operationId, principal: ctx.sender, kind, request },
    summaryJson: archiveJson({ before: before?.places, places }),
    createdMicros: now,
  });
}
