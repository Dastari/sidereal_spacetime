/** A survey fix belongs to the character who saw it. A moved or removed body
 * does not update an old chart from across the system. */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import type { Giant } from "./giant-asteroids";
import type world from "./index";
import { ownWorldAdmission, type spaceObserver } from "./shared-world-views";

const fields = () => ({
  key: t.string().primaryKey(),
  characterId: t.string(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  seenMicros: t.u64(),
});
export const giantDiscovery = table(
  {
    name: "giant_discovery",
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId", "systemId"],
      },
    ],
  },
  fields(),
);
export const discoveryProjection = t.row("ChartedGiant", fields());

const fixKey = (characterId: string, systemId: string, id: string) =>
  JSON.stringify([characterId, systemId, id]);

/** The pilot may plan for a surveyed location. An echo or an obsolete fix is insufficient. */
export function giantKnownTo(
  db: ReducerCtx<InferSchema<typeof world>>["db"],
  ship: { x: number; y: number },
  characterId: string,
  place: Giant["row"],
) {
  if (
    Math.hypot(place.x - ship.x, place.y - ship.y) <
    place.radius + SPACE_DISCOVERY_RADIUS_METERS
  )
    return true;
  const fix = db.giantDiscovery.key.find(
    fixKey(characterId, place.systemId, place.id),
  );
  return fix?.x === place.x && fix.y === place.y;
}

export function discoverGiants(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  origin: NonNullable<ReturnType<typeof spaceObserver>>,
) {
  const { db } = ctx,
    {
      point,
      admitted: { systemId, characterId },
    } = origin;
  for (const place of db.giantAsteroid?.by_system.filter(systemId) ?? []) {
    if (
      Math.hypot(place.x - point.x, place.y - point.y) >=
        place.radius + SPACE_DISCOVERY_RADIUS_METERS ||
      !origin.sees(point)
    )
      continue;
    const key = fixKey(characterId, systemId, place.id),
      old = db.giantDiscovery.key.find(key);
    if (old?.x === place.x && old.y === place.y) continue;
    const row = {
      key,
      characterId,
      systemId,
      x: place.x,
      y: place.y,
      seenMicros: ctx.timestamp.microsSinceUnixEpoch,
    };
    if (old) db.giantDiscovery.key.update(row);
    else db.giantDiscovery.insert(row);
  }
}
export function ownDiscoveries(
  ctx: Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">,
) {
  const admitted = ownWorldAdmission(ctx)[0];
  return admitted
    ? [
        ...ctx.db.giantDiscovery.by_character.filter([
          admitted.characterId,
          admitted.systemId,
        ]),
      ]
    : [];
}
