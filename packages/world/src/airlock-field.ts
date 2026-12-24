import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import type { ShipPrefabBinding } from "./ship-logic";
import { currentShipPower } from "./ship-power";
import { wakeShipAir } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type PowerContext = {
  db: ViewCtx<InferSchema<typeof world>>["db"];
  timestamp?: Context["timestamp"];
};

export function compartmentAtmosphereId(shipId: string, compartmentId: string) {
  return `${shipId}:${compartmentId}`;
}

/** The field is integral to an airlock fitting. A disconnected or destroyed
 * mount gets no supply even when the rest of the ship remains powered. */
export function airlockFieldPowered(
  ctx: PowerContext,
  binding: ShipPrefabBinding,
  doorId: string,
): boolean {
  const entry = binding.eva.entries.find((e) => e.id === doorId);
  if (!entry?.airlock || !entry.room || !ctx.db.shipPowerState) return false;
  const power = currentShipPower(ctx, binding.shipId);
  if (!power?.corePowered) return false;
  const supply: Record<string, number> = JSON.parse(power.supplyJson);
  return supply[`mount:${entry.id}`] === 1;
}

/** Track pressure from the first opening even if nobody has touched the
 * manual vent. Existing pressure and vent CAS revisions must survive cycles. */
export function trackOpenHatch(
  ctx: Context,
  binding: ShipPrefabBinding,
  deviceId: string,
) {
  const table = ctx.db.prefabCompartmentAtmosphere;
  if (!table) return;
  const door = binding.logic?.doors.find((d) => d.deviceId === deviceId);
  if (!door?.exterior) return;
  const entry = binding.eva.entries.find((e) => e.id === door.doorId);
  if (!entry?.room) return;
  const shipId = binding.shipId;
  const id = compartmentAtmosphereId(shipId, entry.room);
  if (table.id.find(id)) return;
  table.insert({
    id,
    shipId,
    compartmentId: entry.room,
    pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
    vented: false,
    powered: !!currentShipPower(ctx, shipId)?.corePowered,
    revision: 0n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  wakeShipAir(ctx.db, shipId);
}
