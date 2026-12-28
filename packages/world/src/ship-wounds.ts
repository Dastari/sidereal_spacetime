/**
 * The damage that shows on the outside of a ship (#422): one short row for each damaged ship. It is
 * written only for changes to holes, missing parts or exterior health bands.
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
/** Ships that a shot opened since the last world step, which looks at each of them once. */
export const shipWoundDue = table(
  { name: "ship_wound_due" },
  { shipId: t.string().primaryKey() },
);
export const visibleShipWoundsProjection = t.row("ShipWoundsSeen", {
  shipId: t.string().primaryKey(),
  wounds: t.string(),
});

/** Call after a hole or an outside part changed. Writes only a new picture. */
export function noteShipWounds(
  { db }: Context,
  shipId: string,
  ended = false,
  dark?: boolean,
) {
  if (!db.shipWound) return;
  const mounts = shipPrefabBinding(db, shipId)?.doc.mounts,
    outside = new Set(
      mounts
        ?.filter((m) => m.attach === "top" || m.attach === "face")
        .map((m) => `mount:${m.id}`),
    ),
    damage = [...db.shipComponentDamage.by_ship.filter(shipId)].filter((r) =>
      outside.has(r.objectId),
    ),
    lost = damage
      .filter((row) => row.hp <= 0)
      .map((row) => row.objectId.slice("mount:".length)),
    holes = hullHoles(db.shipVoxelDamage.by_ship.filter(shipId)),
    old = db.shipWound.shipId.find(shipId),
    before = readShipWounds(old?.wounds ?? ""),
    wounds = writeShipWounds(
      holes,
      lost,
      ended ||
        (!!before.ended &&
          (dark !== undefined || holes.length + lost.length > 0)),
      exteriorHealth(damage),
      dark ?? !!before.dark,
    );
  if ((old?.wounds ?? "") === wounds) return;
  if (!wounds) db.shipWound.shipId.delete(shipId);
  else if (old) db.shipWound.shipId.update({ shipId, wounds });
  else db.shipWound.insert({ shipId, wounds });
}

/** The same for a hit: a burst strikes one ship many times, and everybody near is told of each picture. */
export function noteShipHit(ctx: Context, shipId: string) {
  const { shipWoundDue } = ctx.db;
  // Small databases of older tests have no such table.
  if (!shipWoundDue) noteShipWounds(ctx, shipId);
  else if (!shipWoundDue.shipId.find(shipId)) shipWoundDue.insert({ shipId });
}
/** World step, after every gun that fires in it. */
export function stepShipWounds(ctx: Context) {
  const { shipWound, shipWoundDue } = ctx.db;
  for (const { shipId } of [...shipWoundDue.iter()]) {
    shipWoundDue.shipId.delete(shipId);
    // Its end was noted at once, and stays.
    const { ended } = readShipWounds(
      shipWound.shipId.find(shipId)?.wounds ?? "",
    );
    noteShipWounds(ctx, shipId, !!ended);
  }
}

/** After each solve of the power: whoever sees the ship sees its lamps go out when nothing is left, and
 * come back. Writes only when that changes. */
export function noteShipDark(ctx: Context, shipId: string, dark: boolean) {
  const row = ctx.db.shipWound?.shipId.find(shipId);
  if (dark !== !!readShipWounds(row?.wounds ?? "").dark)
    noteShipWounds(ctx, shipId, false, dark);
}

/** For everybody who sees the ship from near by, and the people aboard. */
export function visibleShipWounds(ctx: ReadContext) {
  return visibleShipIds(ctx).flatMap((shipId) => {
    const row = ctx.db.shipWound.shipId.find(shipId);
    return row ? [row] : [];
  });
}

/** Public damage is rounded to five percent. Only the caller's allowlisted
 * external mounts belong in here. Zero belongs in the lost list. */
export function exteriorHealth(
  rows: Iterable<{ objectId: string; hp: number; maxHp: number }>,
) {
  const health: Record<string, number> = Object.create(null);
  for (const r of rows)
    if (r.hp > 0 && r.hp < r.maxHp)
      health[r.objectId.slice(r.objectId.indexOf(":") + 1)] = Math.max(
        5,
        Math.floor((20 * r.hp) / r.maxHp) * 5,
      );
  return health;
}
