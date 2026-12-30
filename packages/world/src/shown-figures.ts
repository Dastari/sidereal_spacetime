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
import { EXHAUST_LEVELS } from "@sidereal/sim/exhaust-levels";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { SENSOR_PING } from "@sidereal/content/economy-private";
import { remembers } from "./ship-place";
import {
  orderOf,
  isPulseSlot,
  burnerOf,
  ensureRunId,
  sameRow,
  saveDrives,
  saveHeat,
  saveOrder,
  tanksOf as fuelIn,
  type RunningDb,
} from "./ship-running";
import { wakeShipFlight, wakeShipPower } from "./ship-rest";
import type { shipAfterburner } from "./shared-world-tables";
import { JETS, JET_ORDERS, noteChange, sharedRows } from "./view-marks";
import { STEP_MICROS, stepStarts } from "./world-clock";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type ReadDb = ViewCtx<InferSchema<typeof world>>["db"];
type Shown =
  | "shipBurnerShown"
  | "shipFuelShown"
  | "shipTanksShown"
  | "shipJetsShown"
  | "shipEnginesShown"
  | "shipPlumes"
  | "shipFuelMeter"
  | "shipPowerMeter"
  | "shipPingCharge"
  | "shipBurnerMeter";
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
type CompactRow = { id: number };
type CompactTable<T extends CompactRow> = {
  id: {
    find(id: number): T | null | undefined;
    update(row: T): unknown;
    delete(id: number): unknown;
  };
  insert(row: T): unknown;
};
function show<T extends ShownRow>(table: ShownTable<T> | undefined, next: T) {
  if (!table) return;
  const old = table.shipId.find(next.shipId);
  if (!old) table.insert(next);
  else if (!sameRow(old, next)) table.shipId.update(next);
}
function showById<T extends CompactRow>(
  table: CompactTable<T> | undefined,
  next: T,
) {
  if (!table) return;
  const old = table.id.find(next.id);
  if (!old) table.insert(next);
  else if (!sameRow(old, next)) table.id.update(next);
}

type Burner = Infer<typeof shipAfterburner.rowType>;
/** Whole percent, as the ship HUD shows it. */
const burnerShown = ({
  shipId,
  requested,
  mode,
  brakeMode = "",
  locked,
  heat,
}: Burner) => ({
  shipId,
  requested,
  active: mode === "burn",
  locked,
  heat: Math.round(heat * 100) / 100,
  brakeMode,
});
const burnerFlags = ({ requested, mode, brakeMode, locked }: Burner) =>
  (requested ? 1 : 0) |
  (mode === "burn" ? 2 : 0) |
  (locked ? 4 : 0) |
  (brakeMode === "brake" ? 8 : 0) |
  (brakeMode === "emergency" ? 16 : 0);
const burnerHeatPct = (heat: number) =>
  Math.max(0, Math.min(255, Math.round(heat * 100)));
/** The one way to write engine heat and the burner request. */
export function saveAfterburner(db: object, row: Burner) {
  const {
      shipAfterburner,
      shipBurnerShown,
      shipBurnerMeter,
      shipRunningOrder,
    } = db as RunningDb & ShownDb,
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
  if (shipBurnerMeter && shipRunningOrder) {
    const id = ensureRunId(db as RunningDb, row.shipId);
    showById(shipBurnerMeter, {
      id,
      flags: burnerFlags(row),
      heatPct: burnerHeatPct(row.heat),
    });
    if (shipBurnerShown?.shipId.find(row.shipId))
      shipBurnerShown.shipId.delete(row.shipId);
  } else {
    show(shipBurnerShown, burnerShown(row));
  }
}
export function shownBurner(db: ReadDb, shipId: string) {
  if (remembers(db)) {
    const runId = orderOf(db, shipId)?.runId ?? 0;
    const compact = runId > 0 ? db.shipBurnerMeter?.id.find(runId) : undefined;
    if (compact)
      return {
        shipId,
        requested: Boolean(compact.flags & 1),
        active: Boolean(compact.flags & 2),
        locked: Boolean(compact.flags & 4),
        heat: compact.heatPct / 100,
        brakeMode:
          compact.flags & 16 ? "emergency" : compact.flags & 8 ? "brake" : "",
      };
    const shown = db.shipBurnerShown?.shipId.find(shipId);
    if (shown) return { ...shown, brakeMode: shown.brakeMode ?? "" };
  }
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
function tanksOf(
  db: FuelDb,
  shipId: string,
  banks: readonly Tank[],
  mountById?: ReadonlyMap<string, string>,
) {
  return banks.flatMap(({ id, remainingL, capacityL }): ShownTank[] => {
    const mountId = mountById?.get(id);
    if (mountId !== undefined) {
      return [{ id, mountId, remainingL: Math.floor(remainingL), capacityL }];
    }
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
export function syncFuel(
  db: FuelDb & ShownDb,
  shipId: string,
  preRead?: {
    banks?: readonly Tank[];
    mountById?: ReadonlyMap<string, string>;
  },
) {
  if ((!db.shipFuelMeter && !db.shipFuelShown) || !db.shipTanksShown) return;
  const banks = preRead?.banks ?? fuelIn(db, shipId);
  const fuel = fuelOf(banks);
  if (db.shipFuelMeter && db.shipRunningOrder) {
    const id = ensureRunId(db as unknown as RunningDb, shipId);
    showById(db.shipFuelMeter, {
      id,
      remainingTenths: Math.max(
        0,
        Math.min(0xffffffff, Math.round(fuel.remainingL * 10)),
      ),
      capacityL: fuel.capacityL,
    });
    if (db.shipFuelShown?.shipId.find(shipId))
      db.shipFuelShown.shipId.delete(shipId);
  } else {
    show(db.shipFuelShown, { shipId, ...fuel });
  }
  show(db.shipTanksShown, {
    shipId,
    tanksJson: JSON.stringify(tanksOf(db, shipId, banks, preRead?.mountById)),
  });
}
/** False once after the release that adds the rows, or when an operator removed one. */
export function fuelIsShown(db: ShownDb, shipId: string) {
  if (!db.shipTanksShown) return true;
  if (!db.shipTanksShown.shipId.find(shipId)) return false;
  if (db.shipFuelMeter && (db as Partial<RunningDb>).shipRunningOrder) {
    const runId = orderOf(db, shipId)?.runId ?? 0;
    return runId > 0 && !!db.shipFuelMeter.id.find(runId);
  }
  return !db.shipFuelShown || !!db.shipFuelShown.shipId.find(shipId);
}
export function shownFuel(db: ReadDb, shipId: string) {
  let shown: { remainingL: number; capacityL: number } | undefined;
  if (remembers(db)) {
    const runId = orderOf(db, shipId)?.runId ?? 0;
    const compact = runId > 0 ? db.shipFuelMeter?.id.find(runId) : undefined;
    if (compact)
      shown = {
        remainingL: compact.remainingTenths / 10,
        capacityL: compact.capacityL,
      };
    else shown = db.shipFuelShown?.shipId.find(shipId) ?? undefined;
  }
  const resolved = shown ?? fuelOf(fuelIn(db, shipId));
  // A ship without a tank has no fuel line.
  return resolved.capacityL > 0 ? resolved : undefined;
}
export function shownTanks(db: ReadDb, shipId: string): ShownTank[] {
  const shown = remembers(db) && db.shipTanksShown?.shipId.find(shipId);
  return shown
    ? (JSON.parse(shown.tanksJson) as ShownTank[])
    : tanksOf(db, shipId, fuelIn(db, shipId));
}

/** Two digits: 1234 is 1200. */
const twoDigits = (watts: number) => Number(watts.toPrecision(2));
const chargeSteps = (energyJ: number, capacityJ: number, steps: number) =>
  energyJ <= 0
    ? 0
    : (Math.max(1, Math.round((energyJ / capacityJ) * steps)) / steps) *
      capacityJ;
/** What the cards, the lamps on the batteries and the helm show of a ship's stores. `now` writes a
 * change at once; otherwise it waits for the ship's own tick, twice a second for a capacitor bank. */
export function savePowerMeter(
  db: object,
  shipId: string,
  stores: readonly {
    energyJ: number;
    capacityJ: number;
    flowW: number;
    reserve: boolean;
  }[],
  grid: ShownGrid,
  tick: bigint,
  now: boolean,
  measure: () => { thermal: number; em: number },
  railBanks?: () => string,
) {
  const { shipPowerMeter, shipRunningOrder, shipPingCharge } = db as ShownDb &
    RunningDb;
  if (!shipPowerMeter || !shipRunningOrder) return;
  const id = ensureRunId(db as RunningDb, shipId);
  if (!now) {
    const period = stores.some((s) => s.reserve) ? 10 : 20;
    if (
      !stepStarts(
        tick * STEP_MICROS,
        BigInt(period) * STEP_MICROS,
        BigInt(id % period) * STEP_MICROS,
      )
    )
      return;
  }
  const signal = measure(),
    totalJ = fourDigits(grid.energyJ),
    generationW = fourDigits(grid.generationW),
    costJ = SENSOR_PING.energy,
    railBanksJson = railBanks ? railBanks() : "";
  showById(shipPowerMeter, {
    id,
    energyJ: stores.map((s) =>
      chargeSteps(s.energyJ, s.capacityJ, s.reserve ? 20 : 100),
    ),
    flowW: stores.map((s) => Math.fround(twoDigits(s.flowW))),
    totalJ,
    generationW,
    demandW: fourDigits(grid.demandW),
    thermal: fourDigits(signal.thermal),
    em: fourDigits(signal.em),
    railBanksJson,
  });
  showById(shipPingCharge, {
    id,
    costJ,
    low: generationW >= 0 && totalJ < costJ,
  });
}
/** Update only the exact weapon charge-bank snapshot on an existing meter row. */
export function saveRailBanks(
  db: object,
  shipId: string,
  railBanksJson: string,
) {
  const { shipPowerMeter, shipRunningOrder } = db as ShownDb & RunningDb;
  if (!shipPowerMeter || !shipRunningOrder) return;
  const runId = orderOf(db, shipId)?.runId;
  if (!runId) return;
  const old = shipPowerMeter.id.find(runId);
  if (!old || old.railBanksJson === railBanksJson) return;
  shipPowerMeter.id.update({ ...old, railBanksJson });
}
export function shownRailBanks(
  db: ReadDb,
  shipId: string,
): Record<string, number> | undefined {
  if (!remembers(db)) return undefined;
  const runId = orderOf(db, shipId)?.runId;
  const row = runId ? db.shipPowerMeter?.id.find(runId) : undefined;
  if (!row?.railBanksJson) return undefined;
  try {
    return JSON.parse(row.railBanksJson) as Record<string, number>;
  } catch {
    return undefined;
  }
}
/** Views only. Old ships and a changed cost use the meter until its next scheduled refresh.
 * Sending a ping always checks the actual stores. */
export function shownLowPingCharge(db: ReadDb, shipId: string): boolean {
  if (!remembers(db)) return false;
  const runId = orderOf(db, shipId)?.runId,
    charge = runId ? db.shipPingCharge?.id.find(runId) : undefined,
    costJ = SENSOR_PING.energy;
  return charge?.costJ === costJ
    ? charge.low
    : (shownGrid(db, shipId)?.energyJ ?? Infinity) < costJ;
}
export function powerSignal(db: ReadDb, shipId: string) {
  const runId = orderOf(db, shipId)?.runId;
  const row = runId ? db.shipPowerMeter?.id.find(runId) : undefined;
  return row && row.thermal >= 0 ? row : undefined;
}
type ShownGrid = { energyJ: number; generationW: number; demandW: number };
const fourDigits = (n: number) => Number(n.toPrecision(4));
/** What the whole ship stores, makes and asks for. The exact figures change at every step in flight.
 * Undefined for a ship that was not solved since the release that adds them. */
export function shownGrid(db: ReadDb, shipId: string): ShownGrid | undefined {
  if (!remembers(db)) return undefined;
  const runId = orderOf(db, shipId)?.runId,
    row = runId ? db.shipPowerMeter?.id.find(runId) : undefined;
  return row && row.generationW >= 0
    ? {
        energyJ: row.totalJ,
        generationW: row.generationW,
        demandW: row.demandW,
      }
    : undefined;
}
/** The stores by device. Undefined for a ship that was not solved since #1220. */
export function shownPower(db: ReadDb, shipId: string) {
  if (!remembers(db)) return undefined;
  const order = orderOf(db, shipId),
    row = order?.runId ? db.shipPowerMeter?.id.find(order.runId) : undefined;
  if (!order || !row) return undefined;
  const stores = order.stores.filter((id) => !isPulseSlot(id));
  if (row.energyJ.length !== stores.length) return undefined;
  return new Map(
    stores.map((id, i) => [
      id,
      { energyJ: row.energyJ[i]!, flowW: row.flowW[i] ?? 0 },
    ]),
  );
}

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
  return Math.max(1, Math.round(clamped * EXHAUST_LEVELS));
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
  if (EXHAUST_SOURCES.size >= 512) EXHAUST_SOURCES.clear();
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
  const {
    shipPlumes,
    shipJetsShown,
    shipEnginesShown,
    constructionFlightCompiled,
  } = db as ShownDb & Pick<Db, "constructionFlightCompiled">;
  const runningDb = db as Partial<RunningDb>;
  // Steady-state fast path (#361): when compact plumes already exist for this exact engine
  // list (and `saveDrives` is a no-op under `shipRun`), update `shipPlumes` directly without
  // re-reading `constructionFlightCompiled` or rewriting `shipRunningOrder`.
  if (shipPlumes && runningDb.shipRun && runningDb.shipRunningOrder) {
    const order = orderOf(runningDb, shipId);
    if (
      order &&
      order.runId > 0 &&
      order.engines.length === engines.length &&
      order.sources.length === engines.length &&
      (engines.length === 0 || order.sources.some(Boolean)) &&
      engines.every((e, i) => order.engines[i] === e.id)
    ) {
      const before = shipPlumes.id.find(order.runId);
      if (before) {
        const old = before.percent;
        const oldRedline = Boolean(before.redline);
        let changed = 0;
        const percent = new Array<number>(engines.length);
        for (let i = 0; i < engines.length; i++) {
          const raw = percentOf(engines[i]!.throttle);
          const prev = old[i] ?? 0;
          const next =
            raw !== 0 && prev !== 0 && raw !== 100 && Math.abs(raw - prev) < 10
              ? prev
              : raw;
          percent[i] = next;
          if (next !== prev) changed++;
        }
        const redlineChanged = oldRedline !== redline;
        if (changed > 0 || redlineChanged || old.length !== percent.length) {
          noteChange(db, JETS);
          shipPlumes.id.update({ id: order.runId, percent, redline });
        }
        return changed + Number(redlineChanged);
      }
    }
  }
  const compiled = constructionFlightCompiled?.shipId.find(shipId),
    names = new Map(
      compiled?.status === "ready"
        ? exhaustSources(shipId, compiled.actuatorsJson).map(
            (source) => [source.id, source.sourceId] as const,
          )
        : [],
    ),
    drives = new Map<string, number>();
  // Not the steady path: the list of engines or the row itself is new. Nobody sees that of cold engines.
  if (engines.some((e) => e.throttle > 0) || shownJets(db, shipId).length)
    noteChange(db, JETS);
  for (const { id, throttle } of engines) {
    const mount = prefabSourceMountId(names.get(id) ?? "");
    if (mount) drives.set(mount, Math.max(drives.get(mount) ?? 0, throttle));
  }
  saveOrder(db as RunningDb, shipId, {
    engines: engines.map(({ id }) => id),
    sources: engines.map(({ id }) => names.get(id) ?? ""),
  });
  saveDrives(db as RunningDb, shipId, drives);
  if (shipPlumes && (db as Partial<RunningDb>).shipRunningOrder) {
    const id = ensureRunId(db as RunningDb, shipId);
    const before = shipPlumes.id.find(id);
    const old =
      before?.percent ?? shipEnginesShown?.shipId.find(shipId)?.percent ?? [];
    const oldRedline = Boolean(
      before?.redline ?? shipJetsShown?.shipId.find(shipId)?.redline,
    );
    const percent = engines.map(({ throttle }, i) => {
      const raw = percentOf(throttle);
      const prev = old[i] ?? 0;
      if (raw !== 0 && prev !== 0 && raw !== 100 && Math.abs(raw - prev) < 10)
        return prev;
      return raw;
    });
    showById(shipPlumes, { id, percent, redline });
    if (shipJetsShown?.shipId.find(shipId)) shipJetsShown.shipId.delete(shipId);
    if (shipEnginesShown?.shipId.find(shipId))
      shipEnginesShown.shipId.delete(shipId);
    return (
      percent.filter((value, i) => value !== (old[i] ?? 0)).length +
      Number(oldRedline !== redline)
    );
  }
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
      raw !== EXHAUST_LEVELS &&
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
  const { shipPlumes, shipJetsShown, shipEnginesShown, shipRunning } =
    db as ShownDb & Partial<RunningDb>;
  const runId = orderOf(db, shipId)?.runId ?? 0;
  const plume = runId > 0 ? shipPlumes?.id.find(runId) : undefined;
  if (plume) {
    // Without a flame nothing goes out.
    if (plume.percent.some((percent) => percent > 0)) noteChange(db, JETS);
    shipPlumes!.id.delete(runId);
  }
  for (const table of [shipJetsShown, shipEnginesShown])
    if (table?.shipId.find(shipId)) {
      noteChange(db, JETS);
      table.shipId.delete(shipId);
    }
  if (shipRunning?.shipId.find(shipId)?.throttles.length)
    saveDrives(db as RunningDb, shipId, new Map());
}
function jetsOfPlume(
  sources: readonly string[],
  plume: { percent: ArrayLike<number>; redline: boolean },
): ShownJet[] {
  const redline = Boolean(plume.redline);
  return sources.flatMap((sourceId, i) => {
    if (!sourceId) return [];
    const step = plumeSteps((plume.percent[i] ?? 0) / 100);
    return step ? [{ sourceId, throttle: step / EXHAUST_LEVELS, redline }] : [];
  });
}
/** The jets of a ship that can be seen firing. */
export function shownJets(db: object, shipId: string): ShownJet[] {
  const order = orderOf(db, shipId);
  if (!order) return [];
  const compact =
    order.runId > 0
      ? (db as ShownDb).shipPlumes?.id.find(order.runId)
      : undefined;
  if (compact) return jetsOfPlume(order.sources, compact);
  const row = (db as ShownDb).shipJetsShown?.shipId.find(shipId);
  if (!row) return [];
  const redline = Boolean(row.redline);
  return order.sources.flatMap((sourceId, i) => {
    const step = row.steps[i];
    return sourceId && step
      ? [{ sourceId, throttle: step / EXHAUST_LEVELS, redline }]
      : [];
  });
}
/** The firing jets of a ship as every viewer gets them. */
export type ShownExhaust = {
  shipId: string;
  sources: string[];
  levels: number[];
  redline: boolean;
};
const exhaustOf = (
  shipId: string,
  jets: readonly ShownJet[],
): ShownExhaust | undefined =>
  jets.length
    ? {
        shipId,
        sources: jets.map((jet) => jet.sourceId),
        levels: jets.map((jet) => jet.throttle * EXHAUST_LEVELS),
        redline: jets[0]!.redline,
      }
    : undefined;
/** The firing jets of one ship. A view that asks this runs again only when that ship's jets change. */
export const shownExhaust = (db: object, shipId: string) =>
  exhaustOf(shipId, shownJets(db, shipId));
/** For views: `shownJets` of any ship. Those of every flying ship are made once for everybody. */
export function exhaustForViews(
  db: object,
): (shipId: string) => ShownExhaust | undefined {
  const { shipRunningOrder, shipPlumes } = db as Partial<RunningDb>;
  if (!remembers(db) || !shipRunningOrder || !shipPlumes)
    return (shipId) => shownExhaust(db, shipId);
  return sharedRows(db, JETS, () => {
    const orders = sharedRows(db, JET_ORDERS, () => {
      const byRun = new Map<number, { shipId: string; sources: string[] }>(),
        older: string[] = [];
      for (const { shipId, runId, sources } of shipRunningOrder.iter())
        if (runId > 0) byRun.set(runId, { shipId, sources });
        else older.push(shipId);
      return { byRun, older };
    });
    const ships = new Map<string, ShownExhaust>(),
      plumed = new Set<number>();
    const add = (shipId: string, jets: readonly ShownJet[]) => {
      const firing = exhaustOf(shipId, jets);
      if (firing) ships.set(shipId, firing);
    };
    for (const plume of shipPlumes.iter()) {
      const order = orders.byRun.get(plume.id);
      if (!order) continue;
      plumed.add(plume.id);
      add(order.shipId, jetsOfPlume(order.sources, plume));
    }
    for (const shipId of [
      ...orders.older,
      ...[...orders.byRun].flatMap(([id, o]) =>
        plumed.has(id) ? [] : o.shipId,
      ),
    ])
      add(shipId, shownJets(db, shipId));
    return (shipId: string) => ships.get(shipId);
  });
}
/** How hard each engine of a ship fires, 0 to 1, by actuator ID. */
export function shownThrottles(
  db: object,
  shipId: string,
): (actuatorId: string) => number {
  const order = orderOf(db, shipId);
  const compact =
    order && order.runId > 0
      ? (db as ShownDb).shipPlumes?.id.find(order.runId)
      : undefined;
  const rawPercent =
    compact?.percent ??
    (db as ShownDb).shipEnginesShown?.shipId.find(shipId)?.percent;
  const percent = new Map(
    rawPercent ? order?.engines.map((id, i) => [id, rawPercent[i] ?? 0]) : [],
  );
  return (id) => (percent.get(id) ?? 0) / 100;
}
