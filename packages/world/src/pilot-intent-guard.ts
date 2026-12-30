import { FUEL_RULES } from "@sidereal/content/ship-fuel";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { POWER_STEP_SECONDS } from "@sidereal/sim/ship-power";
import { isDead, prefabBindingOf } from "./combat-damage";
import {
  canConsumeConstructionPilot,
  canRecordConstructionPilot,
  constructionPilotRepository,
  type ConstructionPilotContext,
} from "./construction-pilot-authority";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { flightComputerOnline } from "./flight-computer";
import { isHelmBroken } from "./helm-damage";
import { HELM_BROKEN_ERROR } from "./construction-pilot";
export { HELM_BROKEN_ERROR };
import { shipPowerExpired, shipPowerPassedCommand } from "./ship-power";
import { shipPlan } from "./ship-parts-kept";
import { tanksOf } from "./ship-running";

/** Exact `SenderError` message when a seated, authorized pilot's ship power solve lagged past 100 ms. */
export const STALE_SHIP_POWER_ERROR =
  "Ship power state is stale; wait for the next server power tick";

/** Existing `SenderError` message for unseated, unleased, unauthorized, or unpowered helm commands. */
export const OCCUPY_CONTROL_STATION_ERROR =
  "Occupy the control station to pilot";

export const DAMAGE_UPDATE_ERROR = "Ship systems recalculating after damage";
/** Exact message when a seated, authorized pilot's command waited so long in the server's
 * queue that its input has expired (#230). Sending the current controls again is right. */
export const LATE_COMMAND_ERROR =
  "Steering command arrived too late; send the current controls again";
/** Exact message when a seated, authorized pilot's ship has power but cannot fly due to empty/insufficient fuel (#596). */
export const NO_FUEL_ERROR =
  "The ship has no fuel. Buy some at a station, or pour a canister into its tank";
export type PilotIntentRejectionReason =
  | "stale-power"
  | "damage-update"
  | "late-command"
  | "no-fuel"
  | "broken-helm"
  | "occupy-station";

/** True when a powered, non-browned-out ship's flight failed due to empty/insufficient fuel for a step (#596). */
export function isShipOutOfFuel(
  ctx: Pick<ConstructionPilotContext, "db">,
  shipId: string,
): boolean {
  const power = ctx.db.shipPowerState?.shipId.find(shipId);
  if (!power?.corePowered || power.brownout) return false;
  const compiled = ctx.db.constructionFlightCompiled?.shipId.find(shipId);
  if (!compiled || compiled.status === "ready") return false;
  const db = ctx.db as Parameters<typeof tanksOf>[0] & {
    shipPropellant?: { by_ship?: { filter(id: string): Iterable<unknown> } };
  };
  if (!db.shipPropellant && !db.shipRunning) return false;
  const tanks = tanksOf(db, shipId);
  if (!tanks.some((t) => t.capacityL > 0)) return false;
  const totalRemainingL = tanks.reduce((sum, t) => sum + t.remainingL, 0);
  if (totalRemainingL <= 0) return true;
  let hasPartialSupply = false;
  try {
    const supply = JSON.parse(power.supplyJson) as Record<string, number>;
    hasPartialSupply = Object.values(supply).some(
      (s) => typeof s === "number" && s >= 0 && s < 1,
    );
  } catch {
    return false;
  }
  if (!hasPartialSupply) return false;
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  if (binding) {
    const parts = new Map(
      shipComponentCatalogFor(binding.catalog).components.map((c) => [c.id, c]),
    );
    let stepBudgetL = 0;
    for (const mount of binding.doc.mounts) {
      const part = parts.get(mount.component);
      if (part && part.kind !== "ion-drive" && part.fluids.fuelActiveLps > 0) {
        stepBudgetL +=
          part.fluids.fuelActiveLps * POWER_STEP_SECONDS * FUEL_RULES.use;
      }
    }
    return (
      stepBudgetL > 0 &&
      tanks.some((t) => t.capacityL > 0 && t.remainingL < stepBudgetL)
    );
  }
  return totalRemainingL < 1;
}

/**
 * Pure read-only check: returns true ONLY when a prefab ship has a clean,
 * revision- and inputHash-matched powered `shipPowerState` row (`corePowered`)
 * with a valid `shipPowerClock` and non-future solve time that failed
 * `prefabPowerReady` solely because its last solve is genuinely old
 * (`age > 100 ms`). A row's own tick may be older than the shared clock: that
 * means later solves changed nothing, not that they were missed.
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
  return shipPowerExpired(ctx, shipId);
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
  // A refused command can arrive for every pilot between two steps. Reuse the
  // plan for pose, access and helm checks, but always recheck the live seat,
  // lease, grant, damage and power before selecting a refusal.
  const shipId =
    ctx.db.constructionPilotSeat.characterId.find(characterId)?.shipId;
  if (!shipId) return "occupy-station";
  const instance = shipPlan(ctx.db, shipId);
  const repo = constructionPilotRepository(ctx, characterId, false, {
    shipId,
    instance,
  });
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
  if (isHelmBroken(ctx.db, station.shipId, () => instance))
    return "broken-helm";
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
  if (isPrefabPowerStale(ctx, station.shipId)) return "stale-power";
  if (shipPowerPassedCommand(ctx, station.shipId)) return "late-command";
  return isShipOutOfFuel(ctx, station.shipId) ? "no-fuel" : "occupy-station";
}

/** The pilot is at the helm of a ship with power; the server is only behind with its own work. */
const SERVER_BEHIND: ReadonlySet<PilotIntentRejectionReason> = new Set([
  "stale-power",
  "damage-update",
  "late-command",
]);
/** Seat and permission check for local actions. Flight orders also require
 * a current solve and may never use the server-behind exception. */
export function pilotHoldsHelm(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  characterId: string,
  shipId: string,
  flight = false,
): boolean {
  const { db } = ctx,
    actor = db.character.id.find(characterId),
    seat = db.station.shipId.find(shipId),
    asked = !!actor?.owner.isEqual(ctx.sender);
  if (
    !actor?.connected ||
    !(asked || ctx.sender.isEqual(ctx.databaseIdentity)) ||
    actor.shipId !== shipId ||
    !seat?.operational ||
    seat.occupantId !== characterId ||
    isDead(ctx, characterId) ||
    db.evaBody?.characterId.find(characterId) ||
    db.stationVisitorAdmission?.characterId.find(characterId)
  )
    return false;
  if (flight && !flightComputerOnline(ctx, shipId)) return false;
  if (!db.constructionFlightBinding?.shipId.find(shipId)) return true;
  // Only a command may work out a flight that waits for its turn; a world step has a budget for it.
  const may = asked ? canRecordConstructionPilot : canConsumeConstructionPilot;
  return (
    may(ctx, characterId) ||
    (!flight &&
      SERVER_BEHIND.has(classifyPilotIntentRejection(ctx, characterId)))
  );
}

/** What the pilot is told. `otherwise` is for a seat, a right or power that is really missing; a
 * server that is only behind says so, and the client asks again by itself. */
export function pilotRefusal(
  ctx: ConstructionPilotContext,
  characterId: string,
  otherwise: string,
): string {
  switch (classifyPilotIntentRejection(ctx, characterId)) {
    case "stale-power":
      return STALE_SHIP_POWER_ERROR;
    case "damage-update":
      return DAMAGE_UPDATE_ERROR;
    case "late-command":
      return LATE_COMMAND_ERROR;
    case "no-fuel":
      return NO_FUEL_ERROR;
    case "broken-helm":
      return HELM_BROKEN_ERROR;
    default:
      return otherwise;
  }
}

/**
 * Explain why `flightComputerOnline(ctx, shipId)` returned false without weakening it.
 * Returns a transient server-behind message ONLY when the ship has an active prefab flight
 * binding and a clean, revision- and inputHash-matched powered solve (`corePowered`) whose
 * only defect is a late server tick (`age > 100 ms`) or a queued command (`age < -300 ms`).
 * Missing solves, dirty systems, mismatched revisions, future clocks, unpowered/disrupted
 * cores and inactive bindings always return `otherwise`.
 */
export function flightComputerRefusal(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  shipId: string,
  otherwise: string,
): string {
  if (!ctx.db.shipPowerClock) return otherwise;
  const binding = ctx.db.constructionFlightBinding?.shipId.find(shipId);
  const instance = shipPlan(ctx.db, shipId);
  if (
    !instance ||
    !prefabBindingOf(instance) ||
    binding?.lifecycle !== "active"
  )
    return otherwise;
  if (shipPowerExpired(ctx, shipId)) return STALE_SHIP_POWER_ERROR;
  if (shipPowerPassedCommand(ctx, shipId)) return LATE_COMMAND_ERROR;
  return otherwise;
}
