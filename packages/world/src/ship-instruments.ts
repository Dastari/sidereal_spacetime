import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  airDuty,
  driveHeat,
  tankSample,
  type AirPlant,
} from "@sidereal/sim/part-readings";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { saveShipInstruments } from "./ship-parts-kept";
import { shipRestOf } from "./ship-rest";
import { tanksOf } from "./ship-running";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Reader = ViewCtx<InferSchema<typeof world>>["db"];
type Samples = {
  heat: Record<string, number>;
  tanks: Record<string, ReturnType<typeof tankSample> & { outletMlS?: number }>;
};
export interface PropulsionSample {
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
  // Fuel changes wake power. Once the last transfer has settled and all
  // drives are cold, avoid reopening every parked ship's running state.
  if (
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
    Object.keys(heat).length || Object.keys(tanks).length
      ? JSON.stringify({ heat, tanks })
      : undefined,
  );
}

/** Use only the current grid. Share crew demand in proportion to the
 * working plants' rated capacities. No tank or filter inventory is inferred. */
export function circulation(
  db: Reader,
  shipId: string,
  devices: readonly { id: string; mountId: string; definition: string }[],
  grid?: { corePowered: boolean; supplyJson: string } | null,
) {
  if (!grid) return;
  const plants: AirPlant[] = [];
  let supply: Record<string, number> | undefined;
  for (const device of devices) {
    const cut = device.definition.lastIndexOf("/");
    const component = device.definition.slice(cut + 1).split("@")[0]!;
    if (!/^(life-support|air-filter)\./.test(component)) continue;
    const part = prefabComponentDefinition(
      component,
      device.definition.slice(0, cut),
    );
    if (!part) continue;
    supply ??= JSON.parse(grid.supplyJson) as Record<string, number>;
    const performance =
      db.shipComponentDamage?.id.find(shipId + "|" + device.mountId)
        ?.performance ?? 1;
    plants.push({
      id: device.id,
      crewSupported: part.fluids.crewSupported,
      airSupplyM3s: part.fluids.airSupplyM3s,
      share: grid.corePowered ? performance * (supply[device.mountId] ?? 0) : 0,
    });
  }
  if (!plants.length) return;
  let aboard = 0;
  for (const actor of db.character.by_ship.filter(shipId)) {
    if (!db.evaBody?.characterId.find(actor.id)) aboard++;
  }
  return airDuty(plants, aboard);
}
