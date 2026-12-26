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
    const key = JSON.stringify([characterId, systemId, place.id]),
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
