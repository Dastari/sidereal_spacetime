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

export type PilotIntentRejectionReason = "stale-power" | "occupy-station";

/**
 * Pure read-only check: returns true only when a prefab ship has a clean,
 * revision- and inputHash-matched powered `shipPowerState` row (`corePowered`)
 * that failed `prefabPowerReady` solely because `step_world` has not refreshed
 * its `solvedMicros` / `shipPowerClock` within the 100 ms freshness gate.
 *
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
  return true;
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
  return isPrefabPowerStale(ctx, station.shipId)
    ? "stale-power"
    : "occupy-station";
}
