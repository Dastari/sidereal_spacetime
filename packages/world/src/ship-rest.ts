/**
 * Resting-ship shortcut state for the world step (#943).
 *
 * Every helper tolerates databases without `shipRest` (older focused unit tests) so
 * existing fixtures keep working unchanged.
 *
 * Safety net: every resting subsystem is re-checked in full at least once every
 * `REST_SAFETY_INTERVAL_TICKS` (200 ticks = 10 s at 20 Hz), staggered deterministically
 * by ship ID so at most one or two ships re-check in the same step. Any silent drift
 * detected without a wake logs a warning and self-heals immediately.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Infer } from "spacetimedb/server";
import type { shipRest } from "./ship-rest-tables";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import { rowsOfStep } from "./step-memory";
import type { contactOutline } from "@sidereal/sim/collision";

export type ShipRestRow = Infer<typeof shipRest.rowType>;
export type RestSubsystem = "power" | "flight" | "air" | "damage";

/** Re-verify every resting ship in full at least once every 10 s (200 ticks at 20 Hz). */
export const REST_SAFETY_INTERVAL_TICKS = 200n;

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
  readonly contentKey: string;
  readonly definition: ReturnType<typeof resolveShipFlightDefinition>;
  readonly outline: ReturnType<typeof contactOutline> | undefined;
}

const FLIGHT_DEF_CACHE = new Map<string, CachedFlightDefinition>();
const LAST_SAFETY_TICK = new Map<string, bigint>();

export function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) deepFreeze(value[i]);
  } else {
    for (const v of Object.values(value as Record<string, unknown>))
      deepFreeze(v);
  }
  return value;
}

/** Deterministic staggered tick slot in `[0, REST_SAFETY_INTERVAL_TICKS)` per ship. */
export function shipRestSlot(shipId: string): bigint {
  let h = 2166136261;
  for (let i = 0; i < shipId.length; i++) {
    h ^= shipId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return BigInt((h >>> 0) % Number(REST_SAFETY_INTERVAL_TICKS));
}

/**
 * Returns true when a resting ship's subsystem is due for its staggered 10-second
 * full safety re-check.
 */
export function safetyCheckDue(
  shipId: string,
  part: RestSubsystem,
  tick: bigint,
): boolean {
  const key = shipId + "|" + part;
  const last = LAST_SAFETY_TICK.get(key);
  if (last === tick) return false;
  if (
    last !== undefined &&
    (tick < last || tick - last >= REST_SAFETY_INTERVAL_TICKS)
  )
    return true;
  const mod =
    ((tick % REST_SAFETY_INTERVAL_TICKS) + REST_SAFETY_INTERVAL_TICKS) %
    REST_SAFETY_INTERVAL_TICKS;
  return mod === shipRestSlot(shipId);
}

export function noteSafetyChecked(
  shipId: string,
  part: RestSubsystem,
  tick: bigint,
) {
  if (LAST_SAFETY_TICK.size >= 1536) LAST_SAFETY_TICK.clear();
  LAST_SAFETY_TICK.set(shipId + "|" + part, tick);
}

export function warnUnwokenDrift(
  shipId: string,
  part: RestSubsystem,
  reason?: string,
) {
  console.warn(
    `[ship-rest] drift detected without wake: ship=${shipId} part=${part}${reason ? " reason=" + reason : ""}`,
  );
}

/** Compact content digest stored in `ship_rest.flightKey`. */
export function flightKeyDigest(contentKey: string): string {
  return bytesToHex(sha256(utf8ToBytes(contentKey)));
}

/**
 * Look up a cached resolved flight definition only by its exact content key digest.
 * Because `flightKey` is the SHA-256 of the full committed binding, compiled JSON,
 * fittings, dirty flag and hull outline inputs, an entry populated during a rolled-back
 * reducer can never match a different committed row.
 */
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
  value: {
    contentKey: string;
    definition: ReturnType<typeof resolveShipFlightDefinition>;
    outline: ReturnType<typeof contactOutline> | undefined;
  },
) {
  if (!flightKey) return;
  if (FLIGHT_DEF_CACHE.size >= 512) FLIGHT_DEF_CACHE.clear();
  FLIGHT_DEF_CACHE.set(
    shipId + "|" + flightKey,
    deepFreeze({
      contentKey: value.contentKey,
      definition: value.definition,
      outline: value.outline,
    }),
  );
}

export function clearRestCaches() {
  FLIGHT_DEF_CACHE.clear();
  LAST_SAFETY_TICK.clear();
}

const REST = Symbol("ship rest rows");
/** During a world step every rest row (#616): each step asks for every ship in air, power and physics.
 * All writes are in this file and noted here. */
const restRows = (db: object | undefined) =>
  rowsOfStep(
    db,
    REST,
    () =>
      new Map(
        [...((db as RestDb).shipRest?.iter() ?? [])].map((row) => [
          row.shipId,
          Object.freeze(row),
        ]),
      ),
  );
function keepRest(db: object | undefined, row: ShipRestRow, isNew = false) {
  // Before the write, so that the first question of a step does not read the row it adds.
  const rows = restRows(db),
    table = (db as RestDb).shipRest!;
  if (isNew) table.insert(row);
  else table.shipId.update(row);
  rows?.set(row.shipId, Object.freeze(row));
}
function dropRest(db: object | undefined, shipId: string) {
  (db as RestDb).shipRest!.shipId.delete(shipId);
  restRows(db)?.delete(shipId);
}
/** Every rest row. */
export const allShipRests = (db: object): Iterable<ShipRestRow> =>
  restRows(db)?.values() ?? (db as RestDb).shipRest?.iter() ?? [];

export function shipRestOf(
  db: object | undefined,
  shipId: string,
): ShipRestRow | undefined {
  const rows = restRows(db);
  if (rows) return rows.get(shipId);
  return (db as RestDb | undefined)?.shipRest?.shipId.find(shipId) ?? undefined;
}

export function setShipRest(
  db: object | undefined,
  shipId: string,
  patch: Partial<Omit<ShipRestRow, "shipId">>,
) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = shipRestOf(db, shipId);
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
    if (old) dropRest(db, shipId);
    return;
  }
  if (!old) keepRest(db, next, true);
  else if (
    old.power !== next.power ||
    old.flight !== next.flight ||
    old.flightKey !== next.flightKey ||
    old.air !== next.air ||
    old.airRows !== next.airRows ||
    old.checkedTick !== next.checkedTick
  )
    keepRest(db, next);
}

/** Wake all subsystems of a ship (power, flight, air). */
export function wakeShip(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  if (shipRestOf(db, shipId)) dropRest(db, shipId);
  LAST_SAFETY_TICK.delete(shipId + "|power");
  LAST_SAFETY_TICK.delete(shipId + "|flight");
  LAST_SAFETY_TICK.delete(shipId + "|air");
}

/** Wake power (and air, since compartment pressure and airlock fields depend on power). */
export function wakeShipPower(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = shipRestOf(db, shipId);
  if (!old || (!old.power && !old.air)) return;
  LAST_SAFETY_TICK.delete(shipId + "|power");
  LAST_SAFETY_TICK.delete(shipId + "|air");
  if (!old.flight) dropRest(db, shipId);
  else
    keepRest(db, {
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
  const old = shipRestOf(db, shipId);
  if (!old || !old.flight) return;
  LAST_SAFETY_TICK.delete(shipId + "|flight");
  if (!old.power && !old.air) dropRest(db, shipId);
  else keepRest(db, { ...old, flight: false, flightKey: "" });
}

/** Wake compartment atmosphere stepping for a ship. */
export function wakeShipAir(db: object | undefined, shipId: string) {
  const table = (db as RestDb | undefined)?.shipRest;
  if (!table || !shipId) return;
  const old = shipRestOf(db, shipId);
  if (!old || !old.air) return;
  LAST_SAFETY_TICK.delete(shipId + "|air");
  if (!old.power && !old.flight) dropRest(db, shipId);
  else keepRest(db, { ...old, air: false, airRows: 0 });
}
