import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ENCOUNTERS as rules } from "@sidereal/content/economy-private";
import { canAccessShipCargo } from "./cargo-containers";
import { itemsIn, takeFromCrate } from "./factory-lines";
import { gridStorageOf } from "./grid-storage";
import { repairMount } from "./ship-mount-repair";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { apart, fightingParts } from "./pirate-ships";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = { id: string; shipId: string };

/** A kit restores an installed engine that has actually lost thrust.
 * An empty socket requires a new engine, even when the hull is intact. */
export function repairableMain(ctx: Context, ship: ShipMotionRow) {
  const { db } = ctx;
  for (const damage of db.shipComponentDamage.by_ship.filter(ship.shipId)) {
    if (damage.state === "detached" || damage.performance >= 1) continue;
    if (
      fightingParts(ctx, ship).some(
        (p) => p.kind === "main" && p.id === damage.objectId,
      )
    )
      return damage;
  }
}

/** Use one real kit on one damaged engine. The pilot needs both the helm
 * and cargo rights. Sealed freight and crates on a crane stay untouched. */
export function lendParts(ctx: Context, actor: Actor, targetId: string) {
  const { db } = ctx,
    here = shipMotionOf<ShipMotionRow>(db, actor.shipId),
    ship = shipMotionOf<ShipMotionRow>(db, targetId);
  if (!here || !ship || apart(here, ship) > rules.reach)
    throw new SenderError("Come within " + rules.reach + " m to send parts");
  if (
    !canAccessShipCargo(
      ctx,
      actor.shipId,
      actor,
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    throw new SenderError("You need access to the cargo grid");
  const damage = repairableMain(ctx, ship);
  if (!damage) throw new SenderError("No engine can take a patch kit now");
  const kit = "patch-kit";
  const crate = gridStorageOf(db, actor.shipId).find(({ container }) =>
    itemsIn(ctx, container.id).some(
      (item) => item.definitionId === kit && item.quantity > 0,
    ),
  );
  if (!crate)
    throw new SenderError("Put a patch kit in a crate on the cargo grid");
  takeFromCrate(ctx, crate.container.id, kit, 1);
  repairMount(ctx, damage);
}
