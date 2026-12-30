import { PREFAB_FLIGHT_DEFINITION } from "@sidereal/sim/prefab-flight";
import { POWER_HELP } from "@sidereal/sim/power-help";
import { prefabBindingOf } from "./combat-damage";
import { shipPlan } from "./ship-parts-kept";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { endShipAutopilot } from "./ship-autopilot-order";
import { currentShipPower, prefabPowerReady } from "./ship-power";
import { burnerOf } from "./ship-running";
import { saveAfterburner } from "./shown-figures";
import { endField } from "./supercruise";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const FLIGHT_OFFLINE = "No power. " + POWER_HELP;

type Binding = ReturnType<
  Context["db"]["constructionFlightBinding"]["shipId"]["find"]
>;
type Instance = NonNullable<ReturnType<typeof shipPlan>>;

/** The legacy unbound helm has no prefab grid. A prefab binding must never fall
 * through to that path, even while its instance or solve is missing. */
export function hasFlightComputer(
  binding: Binding | undefined,
  instance: Instance | null | undefined,
  powered: (instance: Instance) => boolean,
) {
  if (!instance) return !binding;
  if (!prefabBindingOf(instance))
    return binding?.definitionId !== PREFAB_FLIGHT_DEFINITION;
  return binding?.lifecycle === "active" && powered(instance);
}

export function flightComputerOnline(ctx: Context, shipId: string) {
  const binding = ctx.db.constructionFlightBinding?.shipId.find(shipId);
  // Older isolated fixtures have no grid tables or prefab definition pin.
  if (!ctx.db.shipPowerClock)
    return binding?.definitionId !== PREFAB_FLIGHT_DEFINITION;
  return hasFlightComputer(binding, shipPlan(ctx.db, shipId), (instance) =>
    prefabPowerReady(ctx, shipId, instance),
  );
}

/** Clear only flight intent. Keep the lease, seat, walking/EVA input, switches,
 * and the ship's momentum. An existing field must still run down safely. */
export function releaseOfflineFlight(
  ctx: Context,
  shipId: string,
  pilot?: string,
) {
  const { db } = ctx;
  if (pilot) {
    const input = db.input.characterId.find(pilot);
    if (input && (input.throttle || input.turn || input.dx || input.sprint))
      db.input.characterId.update({
        ...input,
        throttle: 0,
        turn: 0,
        dx: 0,
        sprint: false,
      });
  }
  const burner = burnerOf(db, shipId);
  if (burner?.requested) saveAfterburner(db, { ...burner, requested: false });
  endShipAutopilot(db, shipId, FLIGHT_OFFLINE);
  endField(db, shipId, "Drive offline");
}

/** A solve can disappear between two steps (for example when the last core is
 * switched off and back on). Retire outstanding commands before a new solve
 * could make them usable again. Only ships holding commands need this read. */
export function releaseInterruptedFlight(
  ctx: Context,
  stations: ReadonlyMap<string, { occupantId?: string } | null | undefined>,
) {
  const { db } = ctx;
  const held = new Set<string>();
  for (const [id, seat] of stations) if (seat?.occupantId) held.add(id);
  if (db.shipAutopilot.count())
    for (const order of db.shipAutopilot.by_active.filter(true))
      held.add(order.shipId);
  if (db.shipTransit.count())
    for (const field of db.shipTransit.iter())
      if (!field.reason && !field.ending) held.add(field.shipId);
  for (const id of held) {
    const binding = db.constructionFlightBinding.shipId.find(id);
    if (binding?.definitionId !== PREFAB_FLIGHT_DEFINITION) continue;
    if (
      binding.lifecycle !== "active" ||
      !db.shipPowerState.shipId.find(id) ||
      // Compare to the last completed step. A late timer alone is not an
      // outage. Actuation below still requires the fresh solve of this step.
      !currentShipPower({ db }, id)?.corePowered
    )
      releaseOfflineFlight(ctx, id, stations.get(id)?.occupantId);
  }
}
