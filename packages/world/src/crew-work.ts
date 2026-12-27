/**
 * Hands at work, for other people's eyes: a push on a button, typing, mending, going through a
 * crate. The client says what its player's body does; nothing is decided by it. The work itself has
 * its own reducers and rules.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { visibleBodiesToDraw } from "./construction-passenger-views";
import { seesOutside } from "./eva";
import { spaceObserver } from "./shared-world-views";
import { shipMotionOf } from "./ship-motion";
import { worldToShip } from "@sidereal/sim/eva";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** Part of the database: some callers and tests describe only the tables they use. */
type WorkDb = Partial<Pick<Context["db"], "crewWork">>;

export const CREW_WORK_KINDS: ReadonlySet<string> = new Set([
  "touch",
  "type",
  "search",
  "mend",
  "pick",
  "cut",
]);
/** Nobody works on something further away than this, metres. */
const REACH_M = 3.5,
  HIGHEST_M = 3;
/** Two starts closer together than this are one. */
const AGAIN_MICROS = 150_000n;

/** Where the body is, in the frame of its own ship: the places of its work are in that, outside too. */
function placeOf(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
) {
  const body = ctx.db.evaBody.characterId.find(actor.id);
  if (!body) return [actor.localX, actor.localY] as const;
  const ship = shipMotionOf(ctx.db, actor.shipId);
  if (!ship || ship.systemId !== body.systemId) return undefined;
  return worldToShip(ship, [body.x, body.y]);
}

export function setCrewWork(
  ctx: Context,
  args: { kind: string; x: number; y: number; heightM: number },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Enter the lab first");
  if (!args.kind) return endCrewWork(ctx, actor.id);
  const at = CREW_WORK_KINDS.has(args.kind) && placeOf(ctx, actor);
  if (
    !at ||
    !(Math.hypot(args.x - at[0], args.y - at[1]) <= REACH_M) ||
    !(args.heightM >= 0 && args.heightM <= HIGHEST_M)
  )
    throw new SenderError("Invalid input");
  const old = ctx.db.crewWork.characterId.find(actor.id);
  if (
    old?.kind === args.kind &&
    ctx.timestamp.microsSinceUnixEpoch < old.startedMicros + AGAIN_MICROS
  )
    return;
  beginCrewWork(ctx, actor, args.kind, [args.x, args.y], args.heightM);
}

/** Work that a rule of its own has begun: the server knows where. */
export function beginCrewWork(
  ctx: { db: WorkDb; timestamp: Context["timestamp"] },
  { id, shipId }: { id: string; shipId: string },
  kind: string,
  [x, y]: readonly [number, number],
  heightM: number,
) {
  const table = ctx.db.crewWork;
  if (!table) return;
  const startedMicros = ctx.timestamp.microsSinceUnixEpoch;
  const row = { characterId: id, shipId, kind, x, y, heightM, startedMicros };
  if (table.characterId.find(id)) table.characterId.update(row);
  else table.insert(row);
}

/** Hands down again: it is done, or the body walks on or falls. */
export function endCrewWork(ctx: { db: WorkDb }, characterId: string) {
  if (ctx.db.crewWork?.characterId.find(characterId))
    ctx.db.crewWork.characterId.delete(characterId);
}

export const crewWorkProjection = t.row("CrewWorkReading", {
  characterId: t.string().primaryKey(),
  kind: t.string(),
  x: t.f32(),
  y: t.f32(),
  heightM: t.f32(),
  startedMicros: t.u64(),
});
/** The own body and the others the caller sees. Reads nobody's position while nobody else there is
 * at work. */
export function visibleCrewWork(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const at = new Map(
    [...ctx.db.crewWork.by_ship.filter(actor.shipId)].map((row) => [
      row.characterId,
      row,
    ]),
  );
  const own = at.get(actor.id),
    rows = own ? [own] : [];
  if (own) at.delete(actor.id);
  if (at.size)
    for (const { body } of visibleBodiesToDraw(ctx)?.bodies ?? []) {
      const row = at.get(body.id);
      if (row && at.delete(body.id)) rows.push(row);
    }
  // Who is left may be at work outside, and is seen there or not.
  let origin: ReturnType<typeof spaceObserver>;
  for (const row of at.values()) {
    const body = ctx.db.evaBody.characterId.find(row.characterId);
    if (body && (origin ??= spaceObserver(ctx)) && seesOutside(origin, body))
      rows.push(row);
  }
  return rows.map(({ shipId: _, ...row }) => row);
}
