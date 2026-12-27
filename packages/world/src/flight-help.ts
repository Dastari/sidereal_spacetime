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

/** Use one real kit on one failed engine. The pilot needs both the helm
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
  const part = fightingParts(ctx, ship).find(
    (p) => p.kind === "main" && !p.works,
  );
  const damage =
    part && db.shipComponentDamage.id.find(targetId + "|" + part.id);
  if (!damage) throw new SenderError("The engine is running again");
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
