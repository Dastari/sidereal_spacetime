/**
 * Air Cache (#1465): a small tank that a player leaves in space. It holds what their own suit paid
 * in, and the next three people who come to it with a low suit fill up to half from it.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { EVA_SUIT_RESOURCES } from "@sidereal/sim/eva-suit";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { showCue } from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { freshUuid } from "./fresh-uuid";
import { isDead } from "./combat-damage";
import { spaceObserver } from "./shared-world-views";
import { distanceToStation } from "./station-near";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** What a suit holds and a cache can take over, with the most of each. */
const TANKS = [
  ["oxygenLitres", EVA_SUIT_RESOURCES.maxOxygenLitres],
  ["powerJ", EVA_SUIT_RESOURCES.maxPowerJ],
  ["propellantKg", EVA_SUIT_RESOURCES.maxPropellantKg],
] as const;

/** Leave a cache where you float. */
export function placeCache(ctx: Context, characterId: string, lastsMs: number) {
  const body = ctx.db.evaBody.characterId.find(characterId),
    suit = ctx.db.evaSuit.characterId.find(characterId);
  if (!body || !suit) throw new SenderError("Go outside first");
  for (const host of ctx.db.stationPlanHost.iter())
    if (
      host.systemId === body.systemId &&
      distanceToStation(ctx.db, host, body) <= ABILITY_RULES.cacheKeepsM
    )
      throw new SenderError(
        `Go more than ${ABILITY_RULES.cacheKeepsM} m away from the station`,
      );
  if (
    TANKS.some(([tank, most]) => suit[tank] < most * ABILITY_RULES.cacheNeeds)
  )
    throw new SenderError("Your suit has too little left to share");
  const id = freshUuid(
    ctx,
    (candidate) => !!ctx.db.airCache.id.find(candidate),
    () => ctx.db.airCache.count(),
    "Could not place air cache. Try again.",
  );
  const own = [...ctx.db.airCache.by_character.filter(characterId)].sort(
    (a, b) => (a.startedMicros < b.startedMicros ? -1 : 1),
  );
  for (const old of own.slice(0, Math.max(0, own.length - 1)))
    ctx.db.airCache.id.delete(old.id);
  const now = ctx.timestamp.microsSinceUnixEpoch,
    [oxygenLitres, powerJ, propellantKg] = TANKS.map(
      ([tank]) => suit[tank] * ABILITY_RULES.cachePays,
    ) as [number, number, number];
  ctx.db.evaSuit.characterId.update({
    ...suit,
    oxygenLitres: suit.oxygenLitres - oxygenLitres,
    powerJ: suit.powerJ - powerJ,
    propellantKg: suit.propellantKg - propellantKg,
    revision: suit.revision + 1n,
  });
  ctx.db.airCache.insert({
    id,
    characterId,
    systemId: body.systemId,
    x: body.x,
    y: body.y,
    ...{ oxygenLitres, powerJ, propellantKg },
    guests: "",
    startedMicros: now,
    untilMicros: now + BigInt(lastsMs) * 1000n,
  });
}

/** World tick: whoever comes to a cache with a low suit fills up, and old or empty ones go. */
export function stepCaches(ctx: Context) {
  if (!ctx.db.airCache?.count()) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    { cacheReachM, cacheLow, cacheFills, cacheGuests } = ABILITY_RULES;
  for (const row of [...ctx.db.airCache.iter()]) {
    let cache = row;
    const guests = new Set(cache.guests ? cache.guests.split(",") : []);
    for (const body of ctx.db.evaBody.iter()) {
      if (guests.size >= cacheGuests) break;
      if (
        body.systemId !== cache.systemId ||
        guests.has(body.characterId) ||
        Math.hypot(body.x - cache.x, body.y - cache.y) > cacheReachM ||
        isDead(ctx, body.characterId)
      )
        continue;
      const suit = ctx.db.evaSuit.characterId.find(body.characterId);
      if (!suit || TANKS.every(([tank, most]) => suit[tank] >= most * cacheLow))
        continue;
      const filled = { ...suit, revision: suit.revision + 1n },
        rest = { ...cache };
      let given = false;
      for (const [tank, most] of TANKS) {
        const more = Math.min(
          cache[tank],
          Math.max(0, most * cacheFills - suit[tank]),
        );
        if (more > 0) given = true;
        filled[tank] += more;
        rest[tank] -= more;
      }
      if (!given) continue;
      guests.add(body.characterId);
      cache = { ...rest, guests: [...guests].join(",") };
      ctx.db.evaSuit.characterId.update(filled);
      showCue(ctx, body.characterId, "air-refill", 3_000);
    }
    if (
      cache.untilMicros <= now ||
      guests.size >= cacheGuests ||
      TANKS.every(([tank]) => cache[tank] <= 0)
    )
      ctx.db.airCache.id.delete(cache.id);
    else if (cache !== row) ctx.db.airCache.id.update(cache);
  }
}

export const cacheProjection = t.row("VisibleAirCacheRow", {
  id: t.string().primaryKey(),
  /** Who left it. */
  name: t.string(),
  /** The viewer or somebody of the same ship left it: a mark on the map. */
  crew: t.bool(),
  x: t.f64(),
  y: t.f64(),
  /** How many more people can use it. */
  left: t.u8(),
  startedMicros: t.u64(),
  untilMicros: t.u64(),
});
/** Every cache within sight, and those of the viewer's own ship in the whole system. */
export function visibleCachesView(ctx: ReadContext) {
  if (!ctx.db.airCache?.count()) return [];
  const me = activeCharacterFor(ctx.db, ctx.sender),
    origin = me && spaceObserver(ctx);
  if (!origin) return [];
  const { systemId } = origin.admitted;
  return [...ctx.db.airCache.by_system.filter(systemId)].flatMap((cache) => {
    const by = ctx.db.character.id.find(cache.characterId),
      crew =
        cache.characterId === me.id ||
        (!!by && by.shipId === me.shipId && !!ctx.db.ship.id.find(me.shipId));
    if (
      !crew &&
      !(withinSpaceDiscovery(origin.point, cache) && origin.sees(cache))
    )
      return [];
    const { id, x, y, startedMicros, untilMicros } = cache;
    return [
      {
        ...{ id, x, y, startedMicros, untilMicros, crew },
        name: by?.name ?? "",
        left:
          ABILITY_RULES.cacheGuests -
          (cache.guests ? cache.guests.split(",").length : 0),
      },
    ];
  });
}
