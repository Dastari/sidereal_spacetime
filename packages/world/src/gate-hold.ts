/**
 * Ships that a jump gate has (#248). Everything that could take somebody off such a ship, or bind another
 * one to it, asks here. A file of its own, so that doors and docking need not know the gates.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";

type Db = Pick<ViewCtx<InferSchema<typeof world>>["db"], "transitGateState">;

export const GATE_HOLD_TEXT = "A jump gate has the ship. Wait until it is out";

function heldIn(db: Db, shipId: string, phases: readonly string[]): boolean {
  if (!db.transitGateState || !shipId) return false;
  for (const { phase } of db.transitGateState.by_active_ship.filter(shipId))
    if (phases.includes(phase)) return true;
  return false;
}
/** In the light, and until the gate lets go of it at the other side. */
export const isShipLockedInTransit = (db: Db, shipId: string) =>
  heldIn(db, shipId, ["transit", "exit"]);
/** In the light: nobody sees it, and nothing can touch it. */
export const isShipInTheLight = (db: Db, shipId: string) =>
  heldIn(db, shipId, ["transit"]);
