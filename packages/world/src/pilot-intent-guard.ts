import { prefabBindingOf } from "./combat-damage";
import {
  constructionPilotRepository,
  type ConstructionPilotContext,
} from "./construction-pilot-authority";
import { prefabPowerReady } from "./ship-power";

/** Exact `SenderError` message when a seated, authorized pilot's ship power solve lagged past 100 ms. */
export const STALE_SHIP_POWER_ERROR =
  "Ship power state is stale; wait for the next server power tick";

/** Existing `SenderError` message for unseated, unleased, unauthorized, or unpowered helm commands. */
export const OCCUPY_CONTROL_STATION_ERROR =
  "Occupy the control station to pilot";

export const DAMAGE_UPDATE_ERROR = "Ship systems recalculating after damage";
export type PilotIntentRejectionReason =
  "stale-power" | "damage-update" | "occupy-station";

/**
 * Pure read-only check: returns true ONLY when a prefab ship has a clean,
 * revision- and inputHash-matched powered `shipPowerState` row (`corePowered`)
 * with a valid `shipPowerClock` and non-future solve timestamp/tick that failed
 * `prefabPowerReady` solely because the solve is genuinely old (`age > 100 ms`
 * or `clock.lastTick > row.tick + 2n`).
 *
 * Missing clock, `admissionValid === false`, and future-dated solves return
 * `false` so they are never classified or retried as transient stale power.
 * Never writes state and never weakens the 100 ms freshness requirement.
 */
export function isPrefabPowerStale(
  ctx: Pick<ConstructionPilotContext, "db" | "timestamp">,
  shipId: string,
): boolean {
  const instance = ctx.db.constructionInstance.id.find(shipId);
  if (!instance || !prefabBindingOf(instance)) return false;
  if (prefabPowerReady(ctx, shipId)) return false;
  const row = ctx.db.shipPowerState.shipId.find(shipId);
  const compiled = ctx.db.shipSystemsState.shipId.find(shipId);
  if (
    !row ||
    !row.corePowered ||
    !compiled ||
    ctx.db.shipSystemsDirty.shipId.find(shipId) ||
    row.instanceRevision !== instance.revision ||
    row.inputHash !== compiled.inputHash ||
    compiled.instanceRevision !== instance.revision ||
    row.tick !== row.solvedMicros / 50_000n
  )
    return false;
  const clock = ctx.db.shipPowerClock.id.find(0);
  if (!clock || !clock.admissionValid || row.tick > clock.lastTick)
    return false;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const age = now - row.solvedMicros;
  if (age < -50_000n || row.tick > now / 50_000n + 1n) return false;
  return age > 100_000n || clock.lastTick > row.tick + 2n;
}

/**
 * Classify why a non-zero piloting `setIntent` was rejected on a bound
 * construction/prefab ship without mutating any state or weakening authority.
 *
 * Returns `"stale-power"` ONLY when the actor is genuinely seated at the
 * operational station with valid scope, pose, access grant, and live input
 * lease, and `prefabPowerReady` failed solely due to power-tick staleness.
 */
export function classifyPilotIntentRejection(
  ctx: ConstructionPilotContext,
  characterId: string,
): PilotIntentRejectionReason {
  const repo = constructionPilotRepository(ctx, characterId, false);
  const actor = repo.actor();
  const seat = repo.seat(characterId);
  const station = seat && repo.station(seat.stationId);
  if (
    !actor ||
    actor.id !== characterId ||
    !actor.connected ||
    actor.ownerId !== repo.principalId ||
    !seat ||
    seat.recoveryRequested ||
    !station?.operational ||
    station.occupantId !== actor.id ||
    actor.shipId !== station.shipId ||
    actor.deckId !== station.deckId ||
    seat.shipId !== station.shipId ||
    seat.deckId !== station.deckId ||
    seat.instanceRevision !== station.instanceRevision ||
    !station.pose ||
    Math.hypot(
      actor.x - station.pose.position[0],
      actor.y - station.pose.position[1],
    ) >= 1e-5 ||
    !repo.hasCurrentAccess(actor, station) ||
    !repo.hasInputLease(actor.id)
  ) {
    return "occupy-station";
  }
  // A hit invalidates the previous solve before the scheduled compiler runs.
  // Report this distinct transient only after every seat and grant check above.
  const dirty = ctx.db.shipSystemsDirty.shipId.find(station.shipId);
  if (
    dirty?.reason === "damage" &&
    dirty.revision <= ctx.timestamp.microsSinceUnixEpoch &&
    ctx.timestamp.microsSinceUnixEpoch - dirty.revision < 400000n &&
    ctx.db.shipPowerState.shipId.find(station.shipId)?.corePowered
  )
    return "damage-update";
  return isPrefabPowerStale(ctx, station.shipId)
    ? "stale-power"
    : "occupy-station";
}
