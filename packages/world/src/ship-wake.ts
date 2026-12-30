/**
 * Read the Wake (#1465): for ten minutes the place where a ship jumped keeps a trail. It tells the
 * way the ship went and the size of its hull, never who flew it or where it came out.
 */
import {
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { hasTalent } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { tryFreshUuid } from "./fresh-uuid";
import { spaceObserver } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** So many trails stay in one system; the oldest go first. */
const MOST = 64;

export function leaveWake(
  ctx: Context,
  jump: {
    shipId: string;
    pilotId: string;
    from: { systemId: string; x: number; y: number; heading: number };
    /** Where it goes, when that is in the same system. */
    to?: { x: number; y: number };
  },
) {
  const wakes = ctx.db.shipWake;
  if (!wakes) return;
  const id = tryFreshUuid(
    ctx,
    (candidate) => !!wakes.id.find(candidate),
    () => wakes.count(),
  );
  if (!id) return;
  const { from, to } = jump,
    { systemId, x, y } = from;
  const old = [...wakes.by_system.filter(systemId)].sort((a, b) =>
    a.jumpedMicros < b.jumpedMicros ? -1 : 1,
  );
  for (const row of old.slice(0, Math.max(0, old.length - MOST + 1)))
    wakes.id.delete(row.id);
  wakes.insert({
    id,
    ...{ systemId, x, y },
    heading: to ? Math.atan2(x - to.x, to.y - y) : from.heading,
    hull: shipPrefabBinding(ctx.db, jump.shipId)?.doc.sizeClass ?? "S",
    characterId: jump.pilotId,
    jumpedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** World tick: trails fade. */
export function stepWakes(ctx: Context) {
  if (!ctx.db.shipWake?.count()) return;
  const gone =
    ctx.timestamp.microsSinceUnixEpoch - BigInt(ABILITY_RULES.wakeMs) * 1000n;
  for (const row of [...ctx.db.shipWake.iter()])
    if (row.jumpedMicros <= gone) ctx.db.shipWake.id.delete(row.id);
}

export const wakeProjection = t.row("VisibleShipWakeRow", {
  id: t.string().primaryKey(),
  x: t.f64(),
  y: t.f64(),
  /** Like the heading of a ship: the way it went. */
  heading: t.f64(),
  /** S, M, L or XL. */
  hull: t.string(),
  jumpedMicros: t.u64(),
  own: t.bool(),
});
/** Trails in scanner range, for who learned to read them; a pilot also sees their own. */
export function visibleWakesView(ctx: ReadContext) {
  if (!ctx.db.shipWake?.count()) return [];
  const me = activeCharacterFor(ctx.db, ctx.sender),
    reads = !!me && hasTalent(ctx.db, me.id, "read-wake"),
    origin = me && spaceObserver(ctx);
  if (!origin) return [];
  return [
    ...ctx.db.shipWake.by_system.filter(origin.admitted.systemId),
  ].flatMap(({ id, x, y, heading, hull, jumpedMicros, characterId }) => {
    const own = characterId === me.id;
    return (own || reads) &&
      withinSpaceDiscovery(origin.point, { x, y }) &&
      origin.sees({ x, y })
      ? [{ id, x, y, heading, hull, jumpedMicros, own }]
      : [];
  });
}
