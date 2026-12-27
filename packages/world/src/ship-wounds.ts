/**
 * The damage that shows on the outside of a ship (#422): one short row for each damaged ship. It is
 * written when a hole opens or closes and when an outside part breaks or works again, not with each
 * hit, so what others see costs next to nothing in a fight.
 */
import {
  t,
  table,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { hullHoles } from "@sidereal/sim/hull-holes";
import { readShipWounds, writeShipWounds } from "@sidereal/sim/ship-wounds";
import { shipPrefabBinding } from "./ship-logic";
import { visibleShipIds } from "./shared-world-views";
import type world from "./index";

type Context = Pick<ReducerCtx<InferSchema<typeof world>>, "db">;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Private: what everybody sees of a ship's damage, as in sim `ship-wounds`. */
export const shipWound = table(
  { name: "ship_wound" },
  { shipId: t.string().primaryKey(), wounds: t.string() },
);
export const visibleShipWoundsProjection = t.row("ShipWoundsSeen", {
  shipId: t.string().primaryKey(),
  wounds: t.string(),
});

/** Call after a hole or an outside part changed, and with `ended` when nobody can save the ship any more.
 * Writes only a new picture. */
export function noteShipWounds({ db }: Context, shipId: string, ended = false) {
  if (!db.shipWound) return;
  const mounts = shipPrefabBinding(db, shipId)?.doc.mounts,
    outside = new Set(
      mounts
        ?.filter((m) => m.attach === "top" || m.attach === "face")
        .map((m) => `mount:${m.id}`),
    ),
    lost = [...db.shipComponentDamage.by_ship.filter(shipId)]
      .filter((row) => row.hp <= 0 && outside.has(row.objectId))
      .map((row) => row.objectId.slice("mount:".length)),
    holes = hullHoles(db.shipVoxelDamage.by_ship.filter(shipId)),
    old = db.shipWound.shipId.find(shipId),
    // A lost ship stays one with each later hit, until it is whole again.
    wounds = writeShipWounds(
      holes,
      lost,
      ended ||
        (holes.length + lost.length > 0 &&
          !!readShipWounds(old?.wounds ?? "").ended),
    );
  if ((old?.wounds ?? "") === wounds) return;
  if (!wounds) db.shipWound.shipId.delete(shipId);
  else if (old) db.shipWound.shipId.update({ shipId, wounds });
  else db.shipWound.insert({ shipId, wounds });
}

/** For everybody who sees the ship from near by, and the people aboard. */
export function visibleShipWounds(ctx: ReadContext) {
  return visibleShipIds(ctx).flatMap((shipId) => {
    const row = ctx.db.shipWound.shipId.find(shipId);
    return row ? [row] : [];
  });
}
