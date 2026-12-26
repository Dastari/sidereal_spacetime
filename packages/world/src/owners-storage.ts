/** The right to the cargo of a friend's ship opens its crates, lockers and gun lockers. The clothes
 * in the suit lockers stay with its owner. */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { isSuitLockerKind } from "@sidereal/sim/inventory-slot-policy";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

export const OWNER_ONLY = "Only the owner of the ship can use this";
/** Does `sender` stand on somebody else's ship? A place without a ship has no owner to ask. */
export function isGuestShip(ctx: ReadContext, shipId: string) {
  const ship = ctx.db.ship?.id.find(shipId);
  return !!ship && !ship.owner.isEqual(ctx.sender);
}
export const isSuitLocker = (
  { db }: Pick<ReadContext, "db">,
  rootContainerId: string,
) =>
  isSuitLockerKind(
    db.inventoryContainerSlotPolicy?.containerId.find(rootContainerId)
      ?.fixtureKind ?? "",
  );
