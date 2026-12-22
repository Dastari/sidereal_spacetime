/**
 * Engine heat, fuel and firing jets as a player sees them (#512).
 *
 * In flight the exact figures change at every step, so every view that read them ran at every step.
 * The screen shows whole percent, tenths of a litre and coarse plumes. These rows hold exactly that
 * and are written only when it changes. They are for views only: reducers read the exact rows, and
 * without a row a view rounds the exact ones itself, with the same answer.
 */
import type {
  Infer,
  InferSchema,
  ReducerCtx,
  ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { remembers } from "./ship-place";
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
  else if ((Object.keys(next) as (keyof T)[]).some((k) => next[k] !== old[k]))
    table.shipId.update(next);
}

type Burner = Infer<typeof shipAfterburner.rowType>;
/** Whole percent, as the ship HUD shows it. */
const burnerOf = ({ shipId, requested, mode, locked, heat }: Burner) => ({
  shipId,
  requested,
  active: mode === "burn",
  locked,
  heat: Math.round(heat * 100) / 100,
});
/** The one way to write engine heat and the burner request. */
export function saveAfterburner(db: object, row: Burner) {
  const { shipAfterburner, shipBurnerShown } = db as Pick<
    Db,
    "shipAfterburner"
  > &
    ShownDb;
  if (shipAfterburner.shipId.find(row.shipId))
    shipAfterburner.shipId.update(row);
  else shipAfterburner.insert(row);
  show(shipBurnerShown, burnerOf(row));
}
export function shownBurner(db: ReadDb, shipId: string) {
  const shown = remembers(db) && db.shipBurnerShown?.shipId.find(shipId);
  if (shown) return shown;
  const row = db.shipAfterburner.shipId.find(shipId);
  return row && burnerOf(row);
}

type Tank = { id: string; remainingL: number; capacityL: number };
type ShownTank = Tank & { mountId: string };
type FuelDb = Pick<ReadDb, "shipPropellant" | "shipPowerDevice">;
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
const banksOf = (db: FuelDb, shipId: string) => [
  ...db.shipPropellant.by_ship.filter(shipId),
];
/** After any change of a ship's `ship_propellant` rows, or of which tanks are installed. */
export function syncFuel(db: FuelDb & ShownDb, shipId: string) {
  if (!db.shipFuelShown || !db.shipTanksShown) return;
  const banks = banksOf(db, shipId);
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
    fuelOf(banksOf(db, shipId));
  // A ship without a tank has no fuel line.
  return shown.capacityL > 0 ? shown : undefined;
}
export function shownTanks(db: ReadDb, shipId: string): ShownTank[] {
  const shown = remembers(db) && db.shipTanksShown?.shipId.find(shipId);
  return shown
    ? (JSON.parse(shown.tanksJson) as ShownTank[])
    : tanksOf(db, shipId, banksOf(db, shipId));
}

/** Steps of a plume's strength that others can see. */
const EXHAUST_THROTTLE_STEPS = 16;
/** `sourceId` is the public blueprint mount of the jet, never a fitting UUID. */
export type ShownJet = { sourceId: string; throttle: number };
function firingJets(
  sources: readonly { id: string; sourceId: string }[],
  throttleOf: (actuatorId: string) => number | undefined,
): ShownJet[] {
  return sources.flatMap(({ id, sourceId }) => {
    const raw = throttleOf(id) ?? 0;
    const throttle =
      Math.round(
        Math.max(0, Math.min(1, Number.isFinite(raw) ? raw : 0)) *
          EXHAUST_THROTTLE_STEPS,
      ) / EXHAUST_THROTTLE_STEPS;
    return throttle > 0 ? [{ sourceId, throttle }] : [];
  });
}
export interface ExhaustReadDatabase {
  constructionFlightCompiled: {
    shipId: {
      find(
        id: string,
      ): { status: string; actuatorsJson: string } | null | undefined;
    };
  };
  constructionFlightDirty: { shipId: { find(id: string): unknown } };
  actuatorOutput: {
    id: { find(id: string): { throttle: number } | null | undefined };
  };
}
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
/** From the compiled ship and the exact outputs. */
export function measuredJets(db: ExhaustReadDatabase, shipId: string) {
  const compiled = db.constructionFlightCompiled.shipId.find(shipId);
  return compiled?.status === "ready"
    ? firingJets(
        exhaustSources(shipId, compiled.actuatorsJson),
        (id) => db.actuatorOutput.id.find(`${shipId}:${id}`)?.throttle,
      )
    : [];
}
/** Whole percent, finer than any plume or reading on the owner's screen. */
const percentOf = (throttle = 0) => Math.round(throttle * 100);
/** Physics, after it wrote the outputs of a ship. */
export function saveJets(db: object, shipId: string) {
  const { shipJetsShown, shipEnginesShown } = db as ShownDb;
  if (!shipJetsShown || !shipEnginesShown) return;
  const jets = measuredJets(db as ExhaustReadDatabase, shipId);
  show(shipJetsShown, { shipId, jetsJson: JSON.stringify(jets) });
  const firing: [string, number][] = [];
  for (const row of (db as Db).actuatorOutput.by_ship.filter(shipId)) {
    const percent = percentOf(row.throttle);
    if (percent) firing.push([row.actuatorId, percent]);
  }
  firing.sort(([a], [b]) => (a < b ? -1 : 1));
  show(shipEnginesShown, {
    shipId,
    percentJson: JSON.stringify(Object.fromEntries(firing)),
  });
}
export const jetsAreShown = (db: object, shipId: string) => {
  const { shipJetsShown, shipEnginesShown } = db as ShownDb;
  return (
    !shipJetsShown ||
    !shipEnginesShown ||
    (!!shipJetsShown.shipId.find(shipId) &&
      !!shipEnginesShown.shipId.find(shipId))
  );
};
/** After any other write of a ship's outputs or of its compiled jets: views measure until physics
 * has run. */
export function dropJets(db: object, shipId: string) {
  const { shipJetsShown, shipEnginesShown } = db as ShownDb;
  for (const table of [shipJetsShown, shipEnginesShown])
    if (table?.shipId.find(shipId)) table.shipId.delete(shipId);
}
export function shownJets(db: object, shipId: string) {
  const shown =
    remembers(db) && (db as ShownDb).shipJetsShown?.shipId.find(shipId);
  return shown ? (JSON.parse(shown.jetsJson) as ShownJet[]) : undefined;
}
/** How hard each engine of a ship fires, 0 to 1. */
export function shownThrottles(
  db: Pick<ExhaustReadDatabase, "actuatorOutput">,
  shipId: string,
): (actuatorId: string) => number {
  const shown =
    remembers(db) && (db as ShownDb).shipEnginesShown?.shipId.find(shipId);
  if (!shown)
    return (id) =>
      percentOf(db.actuatorOutput.id.find(`${shipId}:${id}`)?.throttle) / 100;
  const percent = JSON.parse(shown.percentJson) as Record<string, number>;
  return (id) => (percent[id] ?? 0) / 100;
}
