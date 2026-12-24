/**
 * Ships held by a jump gate or their own jump drive (#248). Everything that could take somebody off
 * such a ship, or bind another one to it, asks here. A file of its own, so that doors and docking
 * need not know the gates or drives.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";

type Db = Pick<ViewCtx<InferSchema<typeof world>>["db"], "transitGateState"> &
  Partial<Pick<ViewCtx<InferSchema<typeof world>>["db"], "shipJumpDrive">>;

export const GATE_HOLD_TEXT = "A jump gate has the ship. Wait until it is out";

function heldIn(db: Db, shipId: string, phases: readonly string[]): boolean {
  if (!shipId) return false;
  if (db.transitGateState) {
    for (const { phase } of db.transitGateState.by_active_ship.filter(shipId))
      if (phases.includes(phase)) return true;
  }
  const drive = db.shipJumpDrive?.shipId?.find(shipId);
  if (drive && phases.includes(drive.phase)) return true;
  return false;
}
/** In the light, and until the gate or drive lets go of it at the other side. */
export const isShipLockedInTransit = (db: Db, shipId: string) =>
  heldIn(db, shipId, ["transit", "exit"]);
/** In the light: nobody sees it, and nothing can touch it. */
export const isShipInTheLight = (db: Db, shipId: string) =>
  heldIn(db, shipId, ["transit"]);
