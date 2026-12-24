/**
 * Resting-ship shortcut state for the world step (#943).
 *
 * Every helper tolerates databases without `shipRest` (older focused unit tests) so
 * existing fixtures keep working unchanged.
 */
import type { Infer } from "spacetimedb/server";
import type { shipRest } from "./ship-rest-tables";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import type { contactOutline } from "@sidereal/sim/collision";

export type ShipRestRow = Infer<typeof shipRest.rowType>;
export type RestDb = {
  shipRest?: {
    iter(): Iterable<ShipRestRow>;
    insert(row: ShipRestRow): unknown;
    shipId: {
      find(id: string): ShipRestRow | null | undefined;
      update(row: ShipRestRow): unknown;
      delete(id: string): unknown;
    };
  };
};

export interface CachedFlightDefinition {
  definition: ReturnType<typeof resolveShipFlightDefinition>;
  outline: ReturnType<typeof contactOutline> | undefined;
}

const FLIGHT_DEF_CACHE = new Map<string, CachedFlightDefinition>();
const LAST_VERIFIED_TICK = new Map<string, bigint>();

export function cachedFlightDefinition(
  shipId: string,
  flightKey: string,
): CachedFlightDefinition | undefined {
  if (!flightKey) return undefined;
  return FLIGHT_DEF_CACHE.get(shipId + "|" + flightKey);
}

export function rememberFlightDefinition(
  shipId: string,
  flightKey: string,
  value: CachedFlightDefinition,
) {
  if (!flightKey) return;
  if (FLIGHT_DEF_CACHE.size >= 256) FLIGHT_DEF_CACHE.clear();
  FLIGHT_DEF_CACHE.set(shipId + "|" + flightKey, value);
}

export function powerReverifyDue(shipId: string, tick: bigint): boolean {
  const last = LAST_VERIFIED_TICK.get(shipId);
  return last !== undefined && tick - last >= 200n;
}

export function notePowerVerified(shipId: string, tick: bigint) {
  if (LAST_VERIFIED_TICK.size >= 512) LAST_VERIFIED_TICK.clear();
  LAST_VERIFIED_TICK.set(shipId, tick);
}

export function shipRestOf(
  db: object | undefined,
  shipId: string,
): ShipRestRow | undefined {
  return (db as RestDb | undefined)?.shipRest?.shipId.find(shipId) ?? undefined;
}

export function setShipRest(
  db: object | undefined,
  shipId: string,
  patch: Partial<Omit<ShipRestRow, "shipId">>,
) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = table.shipId.find(shipId);
  const next: ShipRestRow = {
    shipId,
    power: old?.power ?? false,
    flight: old?.flight ?? false,
    flightKey: old?.flightKey ?? "",
    air: old?.air ?? false,
    airRows: old?.airRows ?? 0,
    checkedTick: old?.checkedTick ?? 0n,
    ...patch,
  };
  if (!next.power && !next.flight && !next.air) {
    if (old) table.shipId.delete(shipId);
    return;
  }
  if (!old) table.insert(next);
  else if (
    old.power !== next.power ||
    old.flight !== next.flight ||
    old.flightKey !== next.flightKey ||
    old.air !== next.air ||
    old.airRows !== next.airRows ||
    old.checkedTick !== next.checkedTick
  )
    table.shipId.update(next);
}

/** Wake all subsystems of a ship (power, flight, air). */
export function wakeShip(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  if (table.shipId.find(shipId)) table.shipId.delete(shipId);
  LAST_VERIFIED_TICK.delete(shipId);
}

/** Wake power (and air, since compartment pressure and airlock fields depend on power). */
export function wakeShipPower(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = table.shipId.find(shipId);
  if (!old || (!old.power && !old.air)) return;
  LAST_VERIFIED_TICK.delete(shipId);
  if (!old.flight) table.shipId.delete(shipId);
  else
    table.shipId.update({
      ...old,
      power: false,
      air: false,
      airRows: 0,
    });
}

/** Wake flight (compiled definition, fittings, zero-throttle jets). */
export function wakeShipFlight(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = table.shipId.find(shipId);
  if (!old || !old.flight) return;
  if (!old.power && !old.air) table.shipId.delete(shipId);
  else table.shipId.update({ ...old, flight: false, flightKey: "" });
}

/** Wake compartment atmosphere stepping for a ship. */
export function wakeShipAir(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = table.shipId.find(shipId);
  if (!old || !old.air) return;
  if (!old.power && !old.flight) table.shipId.delete(shipId);
  else table.shipId.update({ ...old, air: false, airRows: 0 });
}
