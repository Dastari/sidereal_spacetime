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

/**
 * Stamp `updatedMicros` on resting atmosphere rows of a ship when a door opens
 * or a breach changes, so subsequent pressure flow steps from `now` instead of
 * charging idle time spent behind a closed door (#892). Writes nothing when the
 * ship has no non-nominal or vented rows.
 */
export function touchShipAtmosphere(ctx: Context, shipId: string) {
  wakeShipAir(ctx.db, shipId);
  const table = ctx.db.prefabCompartmentAtmosphere;
  if (!table?.by_ship) return;
  const rows = [...table.by_ship.filter(shipId)];
  if (rows.length === 0) return;
  const active = rows.some(
    (r) => r.vented || r.pressureKpa !== COMPARTMENT_PRESSURE.nominalKpa,
  );
  if (!active) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of rows) {
    if (row.updatedMicros !== now) {
      table.id.update({ ...row, updatedMicros: now });
    }
  }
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
  if (!door) return;
  if (!door.exterior) {
    touchShipAtmosphere(ctx, binding.shipId);
    return;
  }
  const entry = binding.eva.entries.find((e) => e.id === door.doorId);
  if (!entry?.room) return;
  const shipId = binding.shipId;
  const id = compartmentAtmosphereId(shipId, entry.room);
  const existing = table.id.find(id);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!existing) {
    table.insert({
      id,
      shipId,
      compartmentId: entry.room,
      pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
      vented: false,
      powered: !!currentShipPower(ctx, shipId)?.corePowered,
      revision: 0n,
      updatedMicros: now,
    });
  } else if (existing.updatedMicros !== now) {
    table.id.update({ ...existing, updatedMicros: now });
  }
  wakeShipAir(ctx.db, shipId);
}
