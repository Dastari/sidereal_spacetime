/**
 * Ships held by a jump gate or their own jump drive (#248). Everything that could take somebody off
 * such a ship, bind another one to it, or interrupt an active jump drive on a hit asks here.
 * A file of its own, so that doors, docking and combat damage need not know the gates or drives.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { isJumpDrivePreCommitPhase } from "@sidereal/sim/jump-drive";
import type world from "./index";

type Db = Pick<ViewCtx<InferSchema<typeof world>>["db"], "transitGateState"> &
  Partial<Pick<ViewCtx<InferSchema<typeof world>>["db"], "shipJumpDrive">>;
type WriteCtx = Pick<ReducerCtx<InferSchema<typeof world>>, "timestamp"> & {
  db: Partial<
    Pick<ReducerCtx<InferSchema<typeof world>>["db"], "shipJumpDrive">
  >;
};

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

/**
 * Interrupts an active pre-commit jump drive sequence (`charging` / `opening`) when
 * the drive or a reactor takes a hit. Charge is lost; quantum fuel is kept.
 */
export function interruptJumpDriveOnHit(
  ctx: WriteCtx,
  shipId: string,
  reason: "reactor_hit" | "drive_hit" | "tank_destroyed",
): boolean {
  const table = ctx.db.shipJumpDrive;
  const row = table?.shipId.find(shipId);
  if (!table || !row || !isJumpDrivePreCommitPhase(row.phase)) return false;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  table.shipId.update({
    ...row,
    phase: "standby",
    phaseStartedAtMicros: now,
    phaseDurationMicros: 0n,
    lastSteppedMicros: now,
    activePilotCharacterId: "",
    energyChargedMJ: 0,
    energyRequiredMJ: 0,
    powerAvailableKw: 0,
    fuelPlannedL: 0,
    reasonCode: reason,
    revision: row.revision + 1n,
  });
  return true;
}

/** The quantum fuel tank of the plan is destroyed: what was in it is gone, and so is the charge. */
export function spillQuantumFuel(ctx: WriteCtx, shipId: string) {
  interruptJumpDriveOnHit(ctx, shipId, "tank_destroyed");
  const table = ctx.db.shipJumpDrive,
    row = table?.shipId.find(shipId);
  if (table && row?.fuelL)
    table.shipId.update({ ...row, fuelL: 0, revision: row.revision + 1n });
}
