import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { SystemActuatorConsumption } from "@sidereal/sim/system-space";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import {
  SIDE,
  REVERSE_BURN,
  burnsOf,
  clearTransientBurns,
  durableBurnTickOf,
  saveBurns,
  saveTransientBurns,
} from "./ship-running";
import { wakeShipPower } from "./ship-rest";

type Context = Pick<ReducerCtx<InferSchema<typeof world>>, "db">;
type Burn = { id: string; newtonSeconds: number };
/** IFCS reports delivered impulse by fitting, including reversers and RCS nozzles. Add up those of
 * one physical drive; its sideways nozzles apart, because they have their own rating. */
type FittingRow = { id: string; sourceDeviceId: string };
function byDrive(
  db: Pick<Context["db"], "constructionFlightFitting">,
  shipId: string,
  burns: readonly Burn[],
  preReadFittings?: Iterable<FittingRow>,
  reverseBurn?: ReadonlySet<string>,
) {
  const byId = new Map(burns.map((b) => [b.id, b.newtonSeconds]));
  const sums = new Map<string, number>();
  for (const fitting of preReadFittings ??
    db.constructionFlightFitting.by_ship.filter(shipId)) {
    const impulse = byId.get(fitting.id),
      source = fitting.sourceDeviceId,
      mount = prefabSourceMountId(source);
    if (impulse === undefined || !mount) continue;
    const side = source.endsWith("#port") || source.endsWith("#starboard"),
      key =
        "mount:" +
        mount +
        (side ? SIDE : "") +
        (reverseBurn?.has(fitting.id) ? REVERSE_BURN : "");
    sums.set(key, (sums.get(key) ?? 0) + impulse);
  }
  return sums;
}
/** What the engines of a ship did in the last step in which one fired: newton-seconds by power
 * device, sideways nozzles under their own key. */
export function lastBurn(db: Context["db"], shipId: string, minTick?: bigint) {
  const sample = burnsOf(db, shipId);
  if (sample)
    return minTick !== undefined && sample.tick < minTick ? undefined : sample;
  // A ship that has not flown since these figures got their own row (#558).
  const old = db.constructionFlightConsumption.shipId.find(shipId);
  if (!old || (minTick !== undefined && old.sampleTick < minTick))
    return undefined;
  return {
    tick: old.sampleTick,
    burns: byDrive(db, shipId, JSON.parse(old.actuatorsJson) as Burn[]),
  };
}
/** The next power solve accounts for this tick's delivered impulse once.
 * Idle ticks leave the latest nonzero sample stamped. */
export function recordFlightConsumption(
  ctx: Context,
  sampleTick: bigint,
  usage: readonly SystemActuatorConsumption[],
  options?: {
    transient?: boolean;
    compiledOf?: (shipId: string) => { status: string } | null | undefined;
    fittingsOf?: (shipId: string) => Iterable<FittingRow>;
  },
) {
  if (usage.length > 64 || sampleTick < 0n)
    throw Error("Flight consumption budget");
  const ships = new Set<string>();
  let count = 0;
  const pending = [];
  for (const sample of usage) {
    if (
      !sample.bodyId ||
      sample.bodyId.length > 128 ||
      ships.has(sample.bodyId) ||
      sample.actuators.length > 256
    )
      throw Error("Invalid flight consumption sample");
    ships.add(sample.bodyId);
    const ids = new Set<string>();
    for (const actuator of sample.actuators) {
      if (
        ++count > 1024 ||
        !actuator.id ||
        actuator.id.length > 256 ||
        ids.has(actuator.id) ||
        !Number.isFinite(actuator.newtonSeconds) ||
        actuator.newtonSeconds < 0
      )
        throw Error("Invalid flight consumption actuator");
      ids.add(actuator.id);
    }
    if (
      !sample.reverseBurn?.size &&
      !sample.actuators.some((a) => a.newtonSeconds > 0)
    )
      continue;
    const compiled = options?.compiledOf
      ? options.compiledOf(sample.bodyId)
      : ctx.db.constructionFlightCompiled.shipId.find(sample.bodyId);
    if (compiled?.status !== "ready")
      throw Error("Compiled flight consumption required");
    const burns = byDrive(
      ctx.db,
      sample.bodyId,
      sample.actuators,
      options?.fittingsOf?.(sample.bodyId),
      sample.reverseBurn,
    );
    const old = lastBurn(ctx.db, sample.bodyId);
    if (old && old.tick >= sampleTick) {
      if (
        old.tick === sampleTick &&
        [...burns].every(
          ([key, n]) => (old.burns.get(key) ?? 0) === Math.fround(n),
        )
      )
        continue;
      throw Error("Flight consumption sample conflict");
    }
    pending.push({ shipId: sample.bodyId, burns });
  }
  // Validate the whole bounded sample before any writes, even in test adapters.
  for (const { shipId, burns } of pending) {
    // If an isolate handoff stamped a durable burnTick for this ship, stay on durable
    // `saveBurns` so no ship can ever fly for free across isolates (#558).
    if (options?.transient && durableBurnTickOf(ctx.db, shipId) === 0n) {
      saveTransientBurns(shipId, sampleTick, burns);
    } else {
      clearTransientBurns(shipId);
      saveBurns(ctx.db, shipId, sampleTick, burns);
    }
    wakeShipPower(ctx.db, shipId);
    const hasLegacy =
      typeof ctx.db.constructionFlightConsumption.count !== "function" ||
      ctx.db.constructionFlightConsumption.count() > 0n;
    if (hasLegacy && ctx.db.constructionFlightConsumption.shipId.find(shipId))
      ctx.db.constructionFlightConsumption.shipId.delete(shipId);
  }
}
