import { FIRE } from "@sidereal/sim/ship-fire";
import { ignitePart } from "./ship-fire";
import { fittedDevices } from "./ship-running";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { driveHeat, tankSample } from "@sidereal/sim/part-readings";
import { settleAir, type AirCheckpoint } from "./ship-air";
import { saveShipInstruments } from "./ship-parts-kept";
import { shipRestOf } from "./ship-rest";
import { tanksOf } from "./ship-running";

type Reader = ViewCtx<InferSchema<typeof world>>["db"];
export type Samples = {
  air?: AirCheckpoint;
  heat: Record<string, number>;
  tanks: Record<string, ReturnType<typeof tankSample> & { outletMlS?: number }>;
};
export interface PropulsionSample {
  flying?: boolean;
}
/** What the engines and tank pumps of a ship have done since its last reading, by
 * installed part. Thrusters fire in short bursts, so one step in twenty says little. */
interface Work {
  tick: bigint;
  /** Load summed over the steps without afterburner, and the steps with it. */
  drives: Map<string, { load: number; lit: number }>;
  /** Millilitres sent to the engines. */
  outlets: Map<string, number>;
}
/** Kept in memory like the thrust between two steps (`ship-running.ts`): a table
 * would write at every step. After a restart a reading covers the steps since. */
const WORK = new Map<string, Work>();
const MAX_WORK = 1024,
  STEPS = 20;
/** Where the work of this step is added. Nothing for a step that was counted already. */
export function stepWork(shipId: string, tick: bigint) {
  const old = WORK.get(shipId);
  if (old && tick <= old.tick && old.tick - tick < BigInt(STEPS))
    return undefined;
  if (old && tick - old.tick <= BigInt(2 * STEPS) && tick > old.tick) {
    old.tick = tick;
    return old;
  }
  if (WORK.size >= MAX_WORK) WORK.clear();
  const work: Work = { tick, drives: new Map(), outlets: new Map() };
  WORK.set(shipId, work);
  return work;
}
function takeWork(shipId: string, tick: bigint) {
  const work = WORK.get(shipId);
  WORK.delete(shipId);
  return work && work.tick <= tick && tick - work.tick <= BigInt(2 * STEPS)
    ? work
    : undefined;
}

export function readSamples(db: Reader, shipId: string) {
  const raw = db.shipInstruments?.shipId.find(shipId)?.samplesJson;
  return raw ? (JSON.parse(raw) as Samples) : undefined;
}

/** Once per second, including cooling after the grid goes to sleep. Tank
 * differences include every way of moving fuel, even a hand refill. */
export function sampleInstruments(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  shipId: string,
  tick: bigint,
  loads?: PropulsionSample,
) {
  const { db } = ctx;
  const previous = db.shipInstruments.shipId.find(shipId)?.samplesJson;
  const before = previous ? (JSON.parse(previous) as Samples) : undefined;
  const now = Number(tick / 20n);
  const work = takeWork(shipId, tick);
  const air =
    !loads && !before?.air?.flying && now < (before?.air?.coolAt ?? Infinity)
      ? before?.air
      : settleAir(db, shipId, now, !!loads?.flying, before?.air);
  // Fuel changes wake power. Once the last transfer has settled and all
  // drives are cold, avoid reopening every parked ship's running state.
  if (
    air === before?.air &&
    !loads &&
    !work &&
    before &&
    !Object.keys(before.heat).length &&
    Object.values(before.tanks).every(
      (tank) => tank.flow === 0 && !tank.outletMlS,
    )
  ) {
    const rest = shipRestOf(db, shipId);
    if (rest?.power && rest.checkedTick + 20n < tick) return;
  }
  const heat: Samples["heat"] = {},
    tanks: Samples["tanks"] = {};
  const ids = new Set([
    ...Object.keys(before?.heat ?? {}),
    ...(work?.drives.keys() ?? []),
  ]);
  for (const id of ids) {
    const { load = 0, lit = 0 } = work?.drives.get(id) ?? {};
    const next = driveHeat(before?.heat[id] ?? 0, load, lit);
    if (next) heat[id] = next;
    if (
      next >= FIRE.redline * 1000 &&
      (before?.heat[id] ?? 0) < FIRE.redline * 1000
    ) {
      const drive = fittedDevices(db, shipId).find((d) => d.id === id);
      if (drive) ignitePart(ctx, shipId, drive.mountId, "hot");
    }
  }
  for (const tank of tanksOf(db, shipId).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const sample = tankSample(tank.remainingL, before?.tanks[tank.id]?.ml);
    const outletMlS = Math.round(work?.outlets.get(tank.id) ?? 0);
    tanks[tank.id] = outletMlS ? { ...sample, outletMlS } : sample;
  }
  saveShipInstruments(
    db,
    shipId,
    previous,
    air || Object.keys(heat).length || Object.keys(tanks).length
      ? JSON.stringify({ heat, tanks, air })
      : undefined,
  );
}
