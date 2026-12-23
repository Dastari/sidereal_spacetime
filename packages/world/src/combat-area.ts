/** Who stands near a point on a deck, with nothing solid in between. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { isDead } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import { dronesNear } from "./drones";
import { stationDeckOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;

export interface AreaPoint {
  shipId: string;
  deckId: string;
  x: number;
  y: number;
}
export function caughtNear(
  ctx: Context,
  /** The character it comes from. Their own body is left out. */
  byId: string,
  at: AreaPoint,
  radiusM: number,
): { id: string; drone: boolean; distanceM: number }[] {
  const reached = (x: number, y: number) => {
    const dx = x - at.x,
      dy = y - at.y,
      d = Math.hypot(dx, dy);
    if (d > radiusM) return undefined;
    if (d < 0.05) return d;
    const wall = resolveShotImpact(
      ctx,
      { id: byId, shipId: at.shipId, localX: at.x, localY: at.y },
      Math.atan2(dx, dy),
      d,
    );
    return wall.kind === "none" ||
      wall.kind === "character" ||
      wall.kind === "drone" ||
      wall.distanceM >= d - 0.35
      ? d
      : undefined;
  };
  const out: { id: string; drone: boolean; distanceM: number }[] = [];
  let count = 0;
  for (const body of ctx.db.character.by_ship.filter(at.shipId)) {
    if (++count > 256) break;
    if (body.id === byId || !body.connected || isDead(ctx, body.id)) continue;
    if (
      ctx.db.constructionTraversal.characterId.find(body.id) ||
      ctx.db.constructionStairWalk.characterId.find(body.id)
    )
      continue;
    const deckId =
      stationDeckOf(ctx, body.id) ??
      ctx.db.constructionLocation.characterId.find(body.id)?.deckId ??
      "";
    const distanceM =
      deckId === at.deckId ? reached(body.localX, body.localY) : undefined;
    if (distanceM !== undefined)
      out.push({ id: body.id, drone: false, distanceM });
  }
  for (const drone of dronesNear(ctx, at)) {
    const distanceM = reached(drone.x, drone.y);
    if (distanceM !== undefined)
      out.push({ id: drone.id, drone: true, distanceM });
  }
  return out;
}
