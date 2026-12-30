import { PREFAB_FLIGHT_DEFINITION } from "@sidereal/sim/prefab-flight";
import { burnerOf } from "./ship-running";
import { saveAfterburner } from "./shown-figures";
import { POWER_HELP } from "@sidereal/sim/power-help";
import { prefabBindingOf } from "./combat-damage";
import { shipPlan } from "./ship-parts-kept";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { endShipAutopilot } from "./ship-autopilot-order";
import { prefabPowerReady } from "./ship-power";
import { endField } from "./supercruise";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const FLIGHT_OFFLINE = "No power. " + POWER_HELP;

/** The legacy unbound helm has no prefab grid. A prefab binding must never fall
 * through to that path, even while its instance or solve is missing. */
export function flightComputerOnline(ctx: Context, shipId: string) {
  // Older isolated fixtures have no grid tables or prefab definition pin.
  const binding = ctx.db.constructionFlightBinding?.shipId.find(shipId);
  if (!ctx.db.shipPowerClock)
    return binding?.definitionId !== PREFAB_FLIGHT_DEFINITION;
  const instance = shipPlan(ctx.db, shipId);
  if (!instance) return !binding;
  if (!prefabBindingOf(instance))
    return binding?.definitionId !== PREFAB_FLIGHT_DEFINITION;
  return (
    binding?.lifecycle === "active" && prefabPowerReady(ctx, shipId, instance)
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
