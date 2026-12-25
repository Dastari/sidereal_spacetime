/**
 * Authoritative large-ship jump drive tables and filtered view projection (#248).
 *
 * Base tables remain private (`public: false`). Clients read jump drive state only
 * through the actor-scoped public view `visible_ship_jump_drives`,
 * which never discloses private pilot identifiers or non-crew fuel/target/cooldown.
 */
import { table, t } from "spacetimedb/server";

/** Authoritative jump drive installation, quantum fuel and travel sequence for a ship. */
export const shipJumpDrive = table(
  {
    name: "ship_jump_drive",
    public: false,
  },
  {
    shipId: t.string().primaryKey(),
    installed: t.bool(),
    /** `"medium"` (140 l) | `"large"` (280 l). */
    tankSize: t.string(),
    tankCapacityL: t.f64(),
    fuelL: t.f64(),
    /** standby | charging | opening | transit | exit | cooldown */
    phase: t.string(),
    phaseStartedAtMicros: t.u64(),
    phaseDurationMicros: t.u64(),
    lastSteppedMicros: t.u64(),
    cooldownUntilMicros: t.u64(),
    sequenceId: t.u64(),
    activePilotCharacterId: t.string(),
    originSystemId: t.string(),
    targetSystemId: t.string(),
    targetX: t.f64(),
    targetY: t.f64(),
    targetName: t.string(),
    arrivalX: t.f64(),
    arrivalY: t.f64(),
    arrivalHeading: t.f64(),
    energyChargedMJ: t.f64(),
    energyRequiredMJ: t.f64(),
    powerAvailableKw: t.f64(),
    fuelPlannedL: t.f64(),
    reasonCode: t.string(),
    revision: t.u64(),
    /** Parting Shot (#1465): this charge leaves the guns their power and the shields none. */
    guns: t.bool().default(false),
  },
);

/** Bounded per-actor idempotency receipts for jump drive actions. */
export const shipJumpDriveReceipt = table(
  {
    name: "ship_jump_drive_receipt",
    public: false,
    indexes: [
      { accessor: "by_actor", algorithm: "btree", columns: ["actorId"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    actorId: t.string(),
    requestJson: t.string(),
    shipId: t.string(),
    sequenceId: t.u64(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);

/**
 * Filtered public projection for `visible_ship_jump_drives`.
 * Nearby ships see active charging/opening/transit/exit cues; private fuel, target,
 * cooldown and mass fields are populated only when `own` is true.
 */
export const visibleShipJumpDriveProjection = t.row("ShipJumpDriveStatus", {
  shipId: t.string().primaryKey(),
  own: t.bool(),
  installed: t.bool(),
  tankSize: t.string(),
  tankCapacityL: t.f64(),
  fuelL: t.f64(),
  phase: t.string(),
  phaseStartedAtMicros: t.u64(),
  phaseDurationMicros: t.u64(),
  cooldownUntilMicros: t.u64(),
  sequenceId: t.u64(),
  targetSystemId: t.string(),
  targetName: t.string(),
  energyChargedMJ: t.f64(),
  energyRequiredMJ: t.f64(),
  powerAvailableKw: t.f64(),
  fuelPlannedL: t.f64(),
  shipMassKg: t.f64(),
  reasonCode: t.string(),
  revision: t.u64(),
});
