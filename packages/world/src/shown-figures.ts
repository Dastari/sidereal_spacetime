/**
 * Engine heat, fuel and firing jets as a player sees them (#512).
 *
 * In flight the exact figures change at every step, so every view that read them ran at every step.
 * The screen shows whole percent, tenths of a litre and coarse plumes. These rows hold exactly that
 * and are written only when it changes. They are for views only: reducers read the exact figures
 * (ship-running.ts). Without a row a view rounds those itself, with the same answer; for jets no row
 * means that nothing fires.
 */
import type {
  Infer,
  InferSchema,
  ReducerCtx,
  ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { remembers } from "./ship-place";
import {
  burnerOf,
  sameRow,
  saveDrives,
  saveHeat,
  saveOrder,
  tanksOf as fuelIn,
  type RunningDb,
} from "./ship-running";
import { wakeShipFlight, wakeShipPower } from "./ship-rest";
import type { shipAfterburner } from "./shared-world-tables";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type ReadDb = ViewCtx<InferSchema<typeof world>>["db"];
type Shown =
  | "shipBurnerShown"
  | "shipFuelShown"
  | "shipTanksShown"
  | "shipJetsShown"
  | "shipEnginesShown";
/** Small databases of older tests have none of these tables. */
type ShownDb = Partial<Pick<Db, Shown>>;
type ShownRow = { shipId: string };
type ShownTable<T extends ShownRow> = {
  shipId: {
    find(id: string): T | null | undefined;
    update(row: T): unknown;
    delete(id: string): unknown;
  };
  insert(row: T): unknown;
};
function show<T extends ShownRow>(table: ShownTable<T> | undefined, next: T) {
  if (!table) return;
  const old = table.shipId.find(next.shipId);
  if (!old) table.insert(next);
  else if (!sameRow(old, next)) table.shipId.update(next);
}

type Burner = Infer<typeof shipAfterburner.rowType>;
/** Whole percent, as the ship HUD shows it. */
const burnerShown = ({ shipId, requested, mode, locked, heat }: Burner) => ({
  shipId,
  requested,
  active: mode === "burn",
  locked,
  heat: Math.round(heat * 100) / 100,
});
/** The one way to write engine heat and the burner request. */
export function saveAfterburner(db: object, row: Burner) {
  const { shipAfterburner, shipBurnerShown } = db as RunningDb & ShownDb,
    old = shipAfterburner.shipId.find(row.shipId);
  if (!old) {
    shipAfterburner.insert(row);
    wakeShipFlight(db, row.shipId);
    wakeShipPower(db, row.shipId);
  }
  // Heat alone changes at every step; its place is the small row.
  else if (!sameRow({ ...old, heat: row.heat }, row)) {
    shipAfterburner.shipId.update(row);
    wakeShipFlight(db, row.shipId);
    wakeShipPower(db, row.shipId);
  }
  if (saveHeat(db as RunningDb, row.shipId, row.heat))
    wakeShipFlight(db, row.shipId);
  show(shipBurnerShown, burnerShown(row));
}
export function shownBurner(db: ReadDb, shipId: string) {
  const shown = remembers(db) && db.shipBurnerShown?.shipId.find(shipId);
  if (shown) return shown;
  const row = burnerOf(db, shipId);
  return row && burnerShown(row);
}

type Tank = { id: string; remainingL: number; capacityL: number };
type ShownTank = Tank & { mountId: string };
type FuelDb = Pick<ReadDb, "shipPropellant" | "shipPowerDevice"> &
  Partial<Pick<ReadDb, "shipRunning" | "shipRunningOrder">>;
/** A tenth of a litre, as the fuel line of the ship HUD shows it. */
function fuelOf(banks: readonly Tank[]) {
  const remainingL = banks.reduce((sum, t) => sum + t.remainingL, 0);
  return {
    remainingL: Number(remainingL.toFixed(1)),
    capacityL: banks.reduce((sum, t) => sum + t.capacityL, 0),
  };
}
/** Whole litres, as the card of a tank shows them. */
function tanksOf(db: FuelDb, shipId: string, banks: readonly Tank[]) {
  return banks.flatMap(({ id, remainingL, capacityL }): ShownTank[] => {
    const device = db.shipPowerDevice.id.find(id);
    return device?.shipId === shipId
      ? [
          {
            id,
            mountId: device.mountId,
            remainingL: Math.floor(remainingL),
            capacityL,
          },
        ]
      : [];
  });
}
/** After any change of what is in the tanks of a ship, or of which are installed. */
export function syncFuel(db: FuelDb & ShownDb, shipId: string) {
  if (!db.shipFuelShown || !db.shipTanksShown) return;
  const banks = fuelIn(db, shipId);
  show(db.shipFuelShown, { shipId, ...fuelOf(banks) });
  show(db.shipTanksShown, {
    shipId,
    tanksJson: JSON.stringify(tanksOf(db, shipId, banks)),
  });
}
/** False once after the release that adds the rows, or when an operator removed one. */
export const fuelIsShown = (db: ShownDb, shipId: string) =>
  !db.shipFuelShown ||
  !db.shipTanksShown ||
  (!!db.shipFuelShown.shipId.find(shipId) &&
    !!db.shipTanksShown.shipId.find(shipId));
export function shownFuel(db: ReadDb, shipId: string) {
  const shown =
    (remembers(db) && db.shipFuelShown?.shipId.find(shipId)) ||
    fuelOf(fuelIn(db, shipId));
  // A ship without a tank has no fuel line.
  return shown.capacityL > 0 ? shown : undefined;
}
export function shownTanks(db: ReadDb, shipId: string): ShownTank[] {
  const shown = remembers(db) && db.shipTanksShown?.shipId.find(shipId);
  return shown
    ? (JSON.parse(shown.tanksJson) as ShownTank[])
    : tanksOf(db, shipId, fuelIn(db, shipId));
}

/** Steps of a plume's strength that others can see (#558: 8 levels cut log churn in half). */
const EXHAUST_THROTTLE_STEPS = 8;
/** `sourceId` is the public blueprint mount of the jet, never a fitting UUID. */
export type ShownJet = {
  sourceId: string;
  throttle: number;
  redline: boolean;
};
const plumeSteps = (throttle: number) => {
  const clamped = Math.max(
    0,
    Math.min(1, Number.isFinite(throttle) ? throttle : 0),
  );
  if (clamped <= 0.01) return 0;
  return Math.max(1, Math.round(clamped * EXHAUST_THROTTLE_STEPS));
};
/** Prefab flight source ids only (published blueprint mounts); anything else is withheld. */
const PREFAB_FLIGHT_SOURCE =
  /^mount-[A-Za-z0-9][A-Za-z0-9._-]{0,63}(#[A-Za-z0-9._-]{1,32})?$/;
const EXHAUST_SOURCES = new Map<
  string,
  { json: string; sources: { id: string; sourceId: string }[] }
>();
export function exhaustSources(shipId: string, json: string) {
  const cached = EXHAUST_SOURCES.get(shipId);
  if (cached?.json === json) return cached.sources;
  let sources: { id: string; sourceId: string }[] = [];
  try {
    const parsed = JSON.parse(json) as unknown;
    // Prefab placed objects are `<shipId>:<sourceId>`; only the blueprint source id is disclosed.
    const prefix = shipId + ":";
    if (Array.isArray(parsed) && parsed.length <= 256)
      sources = parsed.flatMap(
        (a: { id?: unknown; placedObjectId?: unknown }) => {
          if (
            typeof a?.id !== "string" ||
            typeof a.placedObjectId !== "string" ||
            !a.placedObjectId.startsWith(prefix)
          )
            return [];
          const sourceId = a.placedObjectId.slice(prefix.length);
          return PREFAB_FLIGHT_SOURCE.test(sourceId)
            ? [{ id: a.id, sourceId }]
            : [];
        },
      );
  } catch {
    sources = [];
  }
  if (EXHAUST_SOURCES.size >= 256) EXHAUST_SOURCES.clear();
  EXHAUST_SOURCES.set(shipId, { json, sources });
  return sources;
}
/** 5% steps, keeping exact 0 and 100 while cutting flight log writes by ~8x (#558). */
const percentOf = (throttle: number) => {
  const clamped = Math.max(
    0,
    Math.min(1, Number.isFinite(throttle) ? throttle : 0),
  );
  if (clamped <= 0.005) return 0;
  return Math.max(5, Math.min(100, Math.round(clamped * 20) * 5));
};
/** Physics, with what every engine of a ship does now. Returns how many readings changed. */
export function saveJets(
  db: object,
  shipId: string,
  engines: readonly { id: string; throttle: number }[],
  redline = false,
): number {
  const { shipJetsShown, shipEnginesShown, constructionFlightCompiled } =
      db as ShownDb & Pick<Db, "constructionFlightCompiled">,
    compiled = constructionFlightCompiled?.shipId.find(shipId),
    names = new Map(
      compiled?.status === "ready"
        ? exhaustSources(shipId, compiled.actuatorsJson).map(
            (source) => [source.id, source.sourceId] as const,
          )
        : [],
    ),
    drives = new Map<string, number>();
  for (const { id, throttle } of engines) {
    const mount = prefabSourceMountId(names.get(id) ?? "");
    if (mount) drives.set(mount, Math.max(drives.get(mount) ?? 0, throttle));
  }
  saveOrder(db as RunningDb, shipId, {
    engines: engines.map(({ id }) => id),
    sources: engines.map(({ id }) => names.get(id) ?? ""),
  });
  saveDrives(db as RunningDb, shipId, drives);
  const before = shipJetsShown?.shipId.find(shipId),
    oldSteps = before?.steps ?? [],
    oldRedline = !!before?.redline;
  const nextSteps = engines.map((e, i) => {
    const raw = names.has(e.id) ? plumeSteps(e.throttle) : 0;
    const prev = oldSteps[i] ?? 0;
    // Keep exact off/full transitions, absorb single-step wobble (#558).
    if (
      raw !== 0 &&
      prev !== 0 &&
      raw !== EXHAUST_THROTTLE_STEPS &&
      Math.abs(raw - prev) < 2
    )
      return prev;
    return raw;
  });
  show(shipJetsShown, {
    shipId,
    jetsJson: "",
    steps: nextSteps,
    redline,
  });
  const old = shipEnginesShown?.shipId.find(shipId)?.percent ?? [];
  const percent = engines.map(({ throttle }, i) => {
    const raw = percentOf(throttle);
    const prev = old[i] ?? 0;
    if (raw !== 0 && prev !== 0 && raw !== 100 && Math.abs(raw - prev) < 10)
      return prev;
    return raw;
  });
  show(shipEnginesShown, { shipId, percentJson: "", percent });
  return (
    percent.filter((value, i) => value !== (old[i] ?? 0)).length +
    Number(oldRedline !== redline)
  );
}
/** After a ship's engines were removed, stopped or compiled anew: nothing fires until physics has
 * run. */
export function dropJets(db: object, shipId: string) {
  wakeShipFlight(db, shipId);
  const { shipJetsShown, shipEnginesShown, shipRunning } = db as ShownDb &
    Partial<RunningDb>;
  for (const table of [shipJetsShown, shipEnginesShown])
    if (table?.shipId.find(shipId)) table.shipId.delete(shipId);
  if (shipRunning?.shipId.find(shipId)?.throttles.length)
    saveDrives(db as RunningDb, shipId, new Map());
}
const orderOf = (db: object, shipId: string) =>
  (db as Partial<RunningDb>).shipRunningOrder?.shipId.find(shipId);
/** The jets of a ship that can be seen firing. */
export function shownJets(db: object, shipId: string): ShownJet[] {
  const row = (db as ShownDb).shipJetsShown?.shipId.find(shipId),
    order = row && orderOf(db, shipId);
  if (!order) return [];
  const redline = Boolean(row!.redline);
  return order.sources.flatMap((sourceId, i) => {
    const step = row!.steps[i];
    return sourceId && step
      ? [{ sourceId, throttle: step / EXHAUST_THROTTLE_STEPS, redline }]
      : [];
  });
}
/** How hard each engine of a ship fires, 0 to 1, by actuator ID. */
export function shownThrottles(
  db: object,
  shipId: string,
): (actuatorId: string) => number {
  const row = (db as ShownDb).shipEnginesShown?.shipId.find(shipId),
    percent = new Map(
      row
        ? orderOf(db, shipId)?.engines.map((id, i) => [id, row.percent[i] ?? 0])
        : [],
    );
  return (id) => (percent.get(id) ?? 0) / 100;
}
