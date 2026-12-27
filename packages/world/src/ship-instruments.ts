import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { driveHeat, tankSample } from "@sidereal/sim/part-readings";
import { settleAir, type AirCheckpoint } from "./ship-air";
import { saveShipInstruments } from "./ship-parts-kept";
import { shipRestOf } from "./ship-rest";
import { tanksOf } from "./ship-running";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Reader = ViewCtx<InferSchema<typeof world>>["db"];
export type Samples = {
  air?: AirCheckpoint;
  heat: Record<string, number>;
  tanks: Record<string, ReturnType<typeof tankSample> & { outletMlS?: number }>;
};
export interface PropulsionSample {
  flying?: boolean;
  drives: Map<string, { load: number; burning: boolean }>;
  /** Installed tank id to delivered fuel on this power step. */
  outlets?: Map<string, number>;
}

export function readSamples(db: Reader, shipId: string) {
  const raw = db.shipInstruments?.shipId.find(shipId)?.samplesJson;
  return raw ? (JSON.parse(raw) as Samples) : undefined;
}

/** Once per second, including cooling after the grid goes to sleep. Tank
 * differences include every way of moving fuel, even a hand refill. */
export function sampleInstruments(
  db: Db,
  shipId: string,
  tick: bigint,
  loads?: PropulsionSample,
) {
  const previous = db.shipInstruments.shipId.find(shipId)?.samplesJson;
  const before = previous ? (JSON.parse(previous) as Samples) : undefined;
  const now = Number(tick / 20n);
  const air =
    !loads && !before?.air?.flying && now < (before?.air?.coolAt ?? Infinity)
      ? before?.air
      : settleAir(db, shipId, now, !!loads?.flying, before?.air);
  // Fuel changes wake power. Once the last transfer has settled and all
  // drives are cold, avoid reopening every parked ship's running state.
  if (
    air === before?.air &&
    !loads &&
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
    ...(loads?.drives.keys() ?? []),
  ]);
  for (const id of ids) {
    const sample = loads?.drives.get(id);
    const next = driveHeat(
      before?.heat[id] ?? 0,
      sample?.load ?? 0,
      !!sample?.burning,
    );
    if (next) heat[id] = next;
  }
  for (const tank of tanksOf(db, shipId).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const sample = tankSample(tank.remainingL, before?.tanks[tank.id]?.ml);
    const outletMlS = loads?.outlets?.get(tank.id);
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
