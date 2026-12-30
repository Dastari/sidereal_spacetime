/**
 * The figures of a running ship that change at every step: fuel, heat, stored energy, power totals
 * and what its engines just did (#558).
 *
 * They live in the small rows of ship-running-tables.ts. The wide rows of a tank, a battery, a power
 * solve or the afterburner say what is installed and how it is set, and are written when that
 * changes. Always read and write the figures through this file (ship-place.test.ts looks for code
 * that does not). A ship without the small rows, such as one from before them, has its figures in
 * the wide rows; the first write copies them.
 */
import { noteShipParts, shipParts, updatePart } from "./ship-parts-kept";
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import type world from "./index";
import type { shipAfterburner } from "./shared-world-tables";
import type { shipPowerDevice, shipPropellant } from "./ship-power-tables";
import type {
  shipRun,
  shipRunning,
  shipRunningOrder,
} from "./ship-running-tables";
import type {
  shipBurnerMeter,
  shipEnginesShown,
  shipFuelMeter,
  shipPlumes,
} from "./shown-figures-tables";
import { wakeShipPower } from "./ship-rest";
import { rowsOfStep } from "./step-memory";
import { JETS, JET_ORDERS, noteChange } from "./view-marks";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Running = Infer<typeof shipRunning.rowType>;
type CompactRun = Infer<typeof shipRun.rowType>;
type Order = Infer<typeof shipRunningOrder.rowType>;
export type Tank = Infer<typeof shipPropellant.rowType>;
type Device = Infer<typeof shipPowerDevice.rowType>;
type Burner = Infer<typeof shipAfterburner.rowType>;
type Small = "shipRunning" | "shipCharge" | "shipRunningOrder";
type Find<R> = { shipId: { find(id: string): R | null | undefined } };
type List<R> = { by_ship: { filter(shipId: string): Iterable<R> } };
type ReadRunTable = {
  id: { find(id: number): CompactRun | null | undefined };
};
type IdTable<R extends { id: number }> = {
  id: {
    find(id: number): R | null | undefined;
    delete(id: number): unknown;
  };
  iter(): Iterable<R>;
};
/** Small databases of older tests have only some of these tables. */
type ReadDb = {
  shipRun?: ReadRunTable;
  shipRunning?: Find<Running>;
  shipCharge?: Find<{ energyJ: readonly number[] }>;
  shipRunningOrder?: Find<Order>;
  shipEnginesShown?: Find<Infer<typeof shipEnginesShown.rowType>>;
  shipPlumes?: {
    id: {
      find(id: number): Infer<typeof shipPlumes.rowType> | null | undefined;
    };
  };
};
export type RunningDb = Pick<
  Db,
  Small | "shipPropellant" | "shipPowerDevice" | "shipAfterburner"
> &
  Partial<
    Pick<
      Db,
      | "shipWeaponCharge"
      | "shipRailCharge"
      | "shipRun"
      | "shipEnginesShown"
      | "shipPlumes"
      | "shipFuelMeter"
      | "shipPowerMeter"
      | "shipPingCharge"
      | "shipBurnerMeter"
    >
  >;

/** Per-step propulsion impulse handed off from `stepSharedWorld(T)` to `stepShipPower(T+1)`
 * without logging `burns` to the WAL on every flight step (#558). Cleared on `init`, wipe,
 * and `settleShip`; durable `ship_run.burns` remains supported for direct callers and tests. */
const TRANSIENT_BURNS = new Map<
  string,
  { tick: bigint; burns: Map<string, number> }
>();
const MAX_TRANSIENT_BURNS = 1024;
/** Last `sampleTick` stepped by `stepSharedWorld` in this V8 isolate (#558). */
let lastTransientStepTick = 0n;

export function noteTransientStepTick(tick: bigint) {
  if (tick > lastTransientStepTick) lastTransientStepTick = tick;
}

export function transientStepTick(): bigint {
  return lastTransientStepTick;
}

export function saveTransientBurns(
  shipId: string,
  burnTick: bigint,
  burns: ReadonlyMap<string, number>,
) {
  if (
    TRANSIENT_BURNS.size >= MAX_TRANSIENT_BURNS &&
    !TRANSIENT_BURNS.has(shipId)
  )
    TRANSIENT_BURNS.clear();
  const rounded = new Map<string, number>();
  for (const [key, value] of burns) rounded.set(key, Math.fround(value));
  TRANSIENT_BURNS.set(shipId, { tick: burnTick, burns: rounded });
  if (burnTick > lastTransientStepTick) lastTransientStepTick = burnTick;
}

export function clearTransientBurns(shipId?: string) {
  if (shipId === undefined) {
    TRANSIENT_BURNS.clear();
    lastTransientStepTick = 0n;
  } else {
    TRANSIENT_BURNS.delete(shipId);
  }
}

/** Durable `burnTick` stored in `ship_run` / `ship_running`, ignoring in-memory transient burns. */
export function durableBurnTickOf(db: ReadDb, shipId: string): bigint {
  return runRowOf(db, shipId)?.burnTick ?? 0n;
}
/** In-memory transient burn tick recorded for this ship (0n if none). Pure map read, zero DB I/O. */
export function transientBurnTickOf(shipId: string): bigint {
  return TRANSIENT_BURNS.get(shipId)?.tick ?? 0n;
}

/**
 * Guard against SpacetimeDB routing consecutive `step_world` ticks to different V8 isolates (#558):
 * if this isolate already stepped an earlier tick (`lastTransientStepTick > 0n`) yet missed
 * `expectedTick` (`lastTransientStepTick < expectedTick`, within a 4-tick active window) while a
 * ship's persisted `ship_plumes` show active thrust and no burn is present for `expectedTick`,
 * stamp `ship_run.burnTick` so `recordFlightConsumption` in every isolate falls back to durable
 * `saveBurns` and the ship can never fly for free unnoticed.
 */
export function ensureDurableBurnsOnIsolateMiss(
  db: RunningDb,
  shipId: string,
  expectedTick: bigint,
): boolean {
  if (
    expectedTick <= 0n ||
    lastTransientStepTick <= 0n ||
    lastTransientStepTick >= expectedTick ||
    expectedTick - lastTransientStepTick > 4n
  )
    return false;
  if (burnTickOf(db, shipId) >= expectedTick) return false;
  const order = orderOf(db, shipId);
  const plumes =
    order?.runId && db.shipPlumes
      ? db.shipPlumes.id.find(order.runId)
      : undefined;
  const percent =
    plumes?.percent ?? db.shipEnginesShown?.shipId.find(shipId)?.percent;
  if (!percent?.some((p) => p > 0)) return false;
  console.warn(
    `[ship-running] isolate handoff missed tick ${expectedTick} (last local ${lastTransientStepTick}); switching ship ${shipId} to durable burns`,
  );
  saveBurns(db, shipId, expectedTick, new Map());
  return true;
}

/** Behind a mount in `burns`: the sideways nozzles, which are rated on their own. */
export const SIDE = "|side";
/** A lit reverse nozzle, distinct from the ordinary nozzles on this mount.
 * Presence matters even at zero impulse (pilot flame). */
export const REVERSE_BURN = "|reverse";
const same = <T>(a: ArrayLike<T>, b: ArrayLike<T>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
/** Equal rows, with lists compared by what is in them. */
export function sameRow<T extends object>(a: T, b: T) {
  return (Object.keys(b) as (keyof T)[]).every((key) => {
    const x = a[key] as unknown,
      y = b[key] as unknown;
    return y && typeof y === "object" && "length" in y
      ? !!x && same(x as unknown[], y as unknown[])
      : x === y;
  });
}
const byId = (ids: readonly string[] = [], values?: ArrayLike<number>) => {
  const now = new Map<string, number>();
  if (values)
    for (let i = 0; i < ids.length; i++) now.set(ids[i], values[i] ?? 0);
  return now;
};

const trimTrailingZeros = (values: number[]) => {
  let end = values.length;
  while (end > 0 && values[end - 1] === 0) end--;
  return end === values.length ? values : values.slice(0, end);
};

const ORDERS = Symbol("running orders"),
  RUNS = Symbol("running figures");
const kept = <K, R>(db: object, key: symbol) =>
  rowsOfStep(db, key, () => new Map<K, R | undefined>());
function keptRow<K, R>(
  db: object,
  key: symbol,
  id: K,
  read: () => R | null | undefined,
): R | undefined {
  const rows = kept<K, R>(db, key);
  if (!rows) return read() ?? undefined;
  if (!rows.has(id)) rows.set(id, read() ?? undefined);
  return rows.get(id);
}
/** The names of the places in the lists of a ship. A step asks for them some fifteen times for each
 * ship, so it reads them once (#616); `saveOrder` is the only one to write them. */
export const orderOf = (db: object, shipId: string): Order | undefined =>
  keptRow(db, ORDERS, shipId, () =>
    (db as Partial<Pick<Db, "shipRunningOrder">>).shipRunningOrder?.shipId.find(
      shipId,
    ),
  );
/** Written only by `save` below. */
const runOf = (db: ReadDb, id: number): CompactRun | undefined =>
  keptRow(db, RUNS, id, () => db.shipRun?.id.find(id));

function runRowOf(
  db: ReadDb,
  shipId: string,
): Omit<CompactRun, "id"> | undefined {
  const runId = orderOf(db, shipId)?.runId ?? 0;
  if (runId > 0) {
    const compact = runOf(db, runId);
    if (compact) return compact;
  }
  return db.shipRunning?.shipId.find(shipId) ?? undefined;
}

// ------------------------------------------------------------------ reading

/** The tanks of a ship and what is in them now. */
export function tanksOf(
  db: ReadDb & { shipPropellant: List<Tank> },
  shipId: string,
): Tank[] {
  const rows = [...db.shipPropellant.by_ship.filter(shipId)],
    now = byId(orderOf(db, shipId)?.tanks, runRowOf(db, shipId)?.fuelL);
  return rows.map((row) => {
    const remainingL = now.get(row.id);
    return remainingL === undefined ? row : { ...row, remainingL };
  });
}
/** The installed power devices of a ship, without what they store now: `energyJ` may be old. */
export const fittedDevices = (
  db: { shipPowerDevice: List<Device> },
  shipId: string,
) =>
  shipParts(db, shipId, "shipPowerDevice", () =>
    db.shipPowerDevice.by_ship.filter(shipId),
  );
/** The installed power devices of a ship and what each of them stores now. */
export function devicesOf(
  db: ReadDb & { shipPowerDevice: List<Device> },
  shipId: string,
): Device[] {
  const rows = shipParts(db, shipId, "shipPowerDevice", () =>
      db.shipPowerDevice.by_ship.filter(shipId),
    ),
    now = byId(
      orderOf(db, shipId)?.stores,
      db.shipCharge?.shipId.find(shipId)?.energyJ,
    );
  return rows.map((row) => {
    const energyJ = now.get(row.id);
    return energyJ === undefined ? row : { ...row, energyJ };
  });
}
// Rail and plasma pulses share the private per-ship charge write. The suffix
// belongs to the installed UUID, never to a mount or to the spendable grid.
const PULSE = "pulse/";
export const pulseSlot = (deviceId: string) => PULSE + deviceId;
export const isPulseSlot = (id: string) => id.startsWith(PULSE);
export function pendingPulses(db: ReadDb, shipId: string) {
  const ids = orderOf(db, shipId)?.stores;
  if (!ids?.length || !isPulseSlot(ids[ids.length - 1]!)) return;
  const values = db.shipCharge?.shipId.find(shipId)?.energyJ;
  if (!values) return;
  const pulses = new Map<string, number>();
  for (let i = ids.length - 1; i >= 0 && isPulseSlot(ids[i]!); --i)
    pulses.set(ids[i]!.slice(PULSE.length), values[i]!);
  return pulses;
}
function gridEnergy(db: ReadDb, shipId: string) {
  const ids = orderOf(db, shipId)?.stores;
  const values = db.shipCharge?.shipId.find(shipId)?.energyJ;
  if (!ids || !values) return undefined;
  let total = 0;
  for (let i = 0; i < ids.length && !isPulseSlot(ids[i]!); ++i)
    total += values[i]!;
  return total;
}
type Figures = { energyJ: number; generationW: number; demandW: number };
/** A stored power solve with the totals of the last step. */
export function withFigures<T extends Figures & { shipId: string }>(
  db: ReadDb,
  solve: T,
): T {
  const now = runRowOf(db, solve.shipId);
  if (!now) return solve;
  const { energyJ, generationW, demandW } = now;
  return {
    ...solve,
    energyJ:
      energyJ < 0 ? (gridEnergy(db, solve.shipId) ?? solve.energyJ) : energyJ,
    generationW,
    demandW,
  };
}
/** How the afterburner of a ship is set, and how hot its engines are now. */
export function burnerOf(
  db: ReadDb & { shipAfterburner: Find<Burner> },
  shipId: string,
): Burner | undefined {
  const row = db.shipAfterburner.shipId.find(shipId);
  if (!row) return undefined;
  const heat = runRowOf(db, shipId)?.heat;
  return heat === undefined ? row : { ...row, heat };
}
/** The tick of the last nonzero propulsion burn recorded for this ship, or 0n. */
export function burnTickOf(db: ReadDb, shipId: string): bigint {
  const transient = TRANSIENT_BURNS.get(shipId)?.tick ?? 0n;
  const stored = runRowOf(db, shipId)?.burnTick ?? 0n;
  return transient > stored ? transient : stored;
}
/** The last burn, in newton-seconds by `burns` key. */
export function burnsOf(db: ReadDb, shipId: string) {
  const transient = TRANSIENT_BURNS.get(shipId);
  const row = runRowOf(db, shipId);
  const storedTick = row?.burnTick ?? 0n;
  if (transient && transient.tick >= storedTick) {
    return { tick: transient.tick, burns: new Map(transient.burns) };
  }
  if (!row?.burnTick) return undefined;
  const { burns } = orderOf(db, shipId)!;
  return { tick: row.burnTick, burns: byId(burns, row.burns) };
}
/** How hard each drive of a ship fires, 0 to 1, by blueprint mount. */
export function drivesOf(db: ReadDb, shipId: string) {
  const order = orderOf(db, shipId);
  const plumes =
    order?.runId && db.shipPlumes
      ? db.shipPlumes.id.find(order.runId)
      : undefined;
  const percent =
    plumes?.percent ?? db.shipEnginesShown?.shipId.find(shipId)?.percent;
  if (percent && order?.sources?.length) {
    const drives = new Map<string, number>();
    for (let i = 0; i < order.sources.length; i++) {
      const mount = prefabSourceMountId(order.sources[i] ?? "");
      if (!mount) continue;
      const throttle = (percent[i] ?? 0) / 100;
      drives.set(mount, Math.max(drives.get(mount) ?? 0, throttle));
    }
    return drives;
  }
  return byId(order?.drives, db.shipRunning?.shipId.find(shipId)?.throttles);
}

// ------------------------------------------------------------------ writing

type Lists = Partial<Omit<Order, "shipId">>;
/** Name the places of some lists. The caller writes the lists that belong to them. */
export function saveOrder(
  db: Pick<Db, "shipRunningOrder">,
  shipId: string,
  lists: Lists,
) {
  const old = orderOf(db, shipId);
  const next = {
    shipId,
    ...{ tanks: [], stores: [], burns: [], drives: [], engines: [] },
    sources: [],
    runId: 0,
    ...old,
    ...lists,
  };
  // Views remember which engines a ship lists, not its tanks and stores.
  if (!old || old.runId !== next.runId || !same(old.sources, next.sources))
    for (const topic of [JET_ORDERS, JETS]) noteChange(db, topic);
  if (!old) db.shipRunningOrder.insert(next);
  else if (!sameRow(old, next)) db.shipRunningOrder.shipId.update(next);
  else return;
  kept<string, Order>(db, ORDERS)?.set(shipId, next);
}
type RunIdDb = Pick<Db, "shipRunningOrder"> &
  Partial<
    Pick<
      Db,
      | "shipRun"
      | "shipPlumes"
      | "shipFuelMeter"
      | "shipPowerMeter"
      | "shipPingCharge"
      | "shipBurnerMeter"
    >
  >;
function freeRunId(db: RunIdDb) {
  const named = new Set(
    [...db.shipRunningOrder.iter()].map((r) => r.runId ?? 0),
  );
  let highest = 0;
  for (const id of named) if (id > highest) highest = id;
  for (const table of [
    db.shipRun,
    db.shipPlumes,
    db.shipFuelMeter,
    db.shipPowerMeter,
    db.shipPingCharge,
    db.shipBurnerMeter,
  ] as (IdTable<{ id: number }> | undefined)[]) {
    if (!table) continue;
    for (const { id } of [...table.iter()]) {
      if (named.has(id)) highest = Math.max(highest, id);
      else table.id.delete(id);
    }
  }
  return highest + 1;
}
/** Ensure the ship has a stable nonzero `u32` `runId` in `ship_running_order`. */
export function ensureRunId(db: RunIdDb, shipId: string): number {
  const current = orderOf(db, shipId)?.runId ?? 0;
  if (current > 0) return current;
  const id = freeRunId(db);
  saveOrder(db, shipId, { runId: id });
  return id;
}
/** Delete compact `u32`-keyed shown rows for a ship being upgraded, replaced or removed. */
export function dropCompactShown(
  db: Partial<
    Pick<
      Db,
      | "shipRunningOrder"
      | "shipPlumes"
      | "shipFuelMeter"
      | "shipPowerMeter"
      | "shipPingCharge"
      | "shipBurnerMeter"
    >
  >,
  shipId: string,
) {
  clearTransientBurns(shipId);
  const runId = orderOf(db, shipId)?.runId ?? 0;
  if (runId <= 0) return;
  noteChange(db, JETS);
  for (const table of [
    db.shipPlumes,
    db.shipFuelMeter,
    db.shipPowerMeter,
    db.shipPingCharge,
    db.shipBurnerMeter,
  ] as (
    | {
        id: {
          find(id: number): unknown;
          delete(id: number): unknown;
        };
      }
    | undefined
  )[]) {
    if (table?.id.find(runId)) table.id.delete(runId);
  }
}
/** Change some figures. The first call for a ship copies the others from the wide rows. */
function save(
  db: RunningDb,
  shipId: string,
  change: Partial<Omit<Running, "shipId">>,
): boolean {
  if (db.shipRun) {
    const order = orderOf(db, shipId);
    const currentId = order?.runId ?? 0;
    const oldCompact = currentId > 0 ? runOf(db, currentId) : undefined;
    if (!oldCompact) {
      const legacy = db.shipRunning.shipId.find(shipId);
      const tanks = legacy ? [] : [...db.shipPropellant.by_ship.filter(shipId)];
      if (!legacy && !change.fuelL)
        saveOrder(db, shipId, { tanks: tanks.map((t) => t.id) });
      const id = currentId > 0 ? currentId : freeRunId(db);
      saveOrder(db, shipId, { runId: id });
      const first = db.shipRun.insert({
        id,
        burnTick: change.burnTick ?? legacy?.burnTick ?? 0n,
        energyJ: change.energyJ ?? legacy?.energyJ ?? 0,
        generationW: Math.fround(
          change.generationW ?? legacy?.generationW ?? 0,
        ),
        demandW: Math.fround(change.demandW ?? legacy?.demandW ?? 0),
        heat: Math.fround(
          change.heat ??
            legacy?.heat ??
            db.shipAfterburner?.shipId.find(shipId)?.heat ??
            0,
        ),
        fuelL: change.fuelL ?? legacy?.fuelL ?? tanks.map((t) => t.remainingL),
        burns: trimTrailingZeros([...(change.burns ?? legacy?.burns ?? [])]),
      });
      kept<number, CompactRun>(db, RUNS)?.set(id, first);
      if (legacy) db.shipRunning.shipId.delete(shipId);
      return true;
    }
    const next: CompactRun = {
      id: oldCompact.id,
      burnTick: change.burnTick ?? oldCompact.burnTick,
      energyJ: change.energyJ ?? oldCompact.energyJ,
      generationW:
        change.generationW !== undefined
          ? Math.fround(change.generationW)
          : oldCompact.generationW,
      demandW:
        change.demandW !== undefined
          ? Math.fround(change.demandW)
          : oldCompact.demandW,
      heat:
        change.heat !== undefined ? Math.fround(change.heat) : oldCompact.heat,
      fuelL: change.fuelL ?? oldCompact.fuelL,
      burns:
        change.burns !== undefined
          ? trimTrailingZeros([...change.burns])
          : oldCompact.burns,
    };
    if (!sameRow(oldCompact, next)) {
      db.shipRun.id.update(next);
      kept<number, CompactRun>(db, RUNS)?.set(next.id, next);
      return true;
    }
    return false;
  }
  let old = db.shipRunning.shipId.find(shipId);
  if (!old) {
    const tanks = [...db.shipPropellant.by_ship.filter(shipId)];
    if (!change.fuelL) saveOrder(db, shipId, { tanks: tanks.map((t) => t.id) });
    old = db.shipRunning.insert({
      shipId,
      burnTick: 0n,
      ...{ energyJ: 0, generationW: 0, demandW: 0 },
      heat: db.shipAfterburner?.shipId.find(shipId)?.heat ?? 0,
      fuelL: tanks.map((t) => t.remainingL),
      burns: [],
      throttles: [],
      ...change,
    });
    return true;
  }
  const next = { ...old, ...change };
  if (!sameRow(old, next)) {
    db.shipRunning.shipId.update(next);
    return true;
  }
  return false;
}
export const saveFigures = (
  db: RunningDb,
  shipId: string,
  { energyJ, generationW, demandW }: Figures,
  fuel?: readonly Pick<Tank, "id" | "remainingL">[],
) => {
  if (fuel) {
    const tankIds = fuel.map((tank) => tank.id);
    const oldTanks = orderOf(db, shipId)?.tanks ?? [];
    if (!same(oldTanks, tankIds)) saveOrder(db, shipId, { tanks: tankIds });
    return save(db, shipId, {
      energyJ,
      generationW,
      demandW,
      fuelL: fuel.map((tank) => tank.remainingL),
    });
  }
  return save(db, shipId, { energyJ, generationW, demandW });
};

/** Every tank of the ship, as it is after a change. */
export function saveFuel(
  db: RunningDb,
  shipId: string,
  tanks: readonly Pick<Tank, "id" | "remainingL">[],
) {
  // A tank that leaves the list is no longer installed: `retire` deletes its row.
  const tankIds = tanks.map((tank) => tank.id);
  const oldTanks = orderOf(db, shipId)?.tanks ?? [];
  if (!same(oldTanks, tankIds)) saveOrder(db, shipId, { tanks: tankIds });
  if (save(db, shipId, { fuelL: tanks.map((tank) => tank.remainingL) }))
    wakeShipPower(db, shipId);
}
/** Every device of the ship that can store energy. */
export function saveCharge(
  db: RunningDb,
  shipId: string,
  stores: readonly Pick<Device, "id" | "energyJ">[],
  pulses?: readonly Pick<Device, "id" | "energyJ">[],
): boolean {
  // A ping or an emergency draw changes the grid only.
  if (!pulses && !stores.some((s) => isPulseSlot(s.id)))
    pulses = Array.from(
      pendingPulses(db, shipId) ?? [],
      ([deviceId, energyJ]) => ({ id: pulseSlot(deviceId), energyJ }),
    ).reverse();
  if (pulses?.length) stores = [...stores, ...pulses];
  const ids = stores.map(({ id }) => id),
    old = orderOf(db, shipId)?.stores ?? [];
  // A device that can no longer store anything keeps its last figure in its own row.
  if (!same(old, ids)) {
    settleCharge(db, shipId);
    saveOrder(db, shipId, { stores: ids });
  }
  const next = { shipId, energyJ: stores.map((store) => store.energyJ) },
    row = db.shipCharge.shipId.find(shipId);
  if (!row) {
    db.shipCharge.insert(next);
    return true;
  }
  if (!sameRow(row, next)) {
    db.shipCharge.shipId.update(next);
    return true;
  }
  return false;
}
/** The burn of this step, by `burns` key. */
export function saveBurns(
  db: RunningDb,
  shipId: string,
  burnTick: bigint,
  burns: ReadonlyMap<string, number>,
) {
  // A resting nozzle keeps its place. A reverse pilot flame is different:
  // even zero impulse means it is lit, so drop its key when the burn ends.
  const old = orderOf(db, shipId)?.burns ?? [],
    keys =
      old.every((key) => !key.endsWith(REVERSE_BURN) || burns.has(key)) &&
      [...burns.keys()].every((key) => old.includes(key))
        ? old
        : [...burns.keys()].sort();
  saveOrder(db, shipId, { burns: keys });
  save(db, shipId, {
    burnTick,
    burns: keys.map((key) => Math.fround(burns.get(key) ?? 0)),
  });
}
/** What every drive does now, by blueprint mount. */
export function saveDrives(
  db: RunningDb,
  shipId: string,
  throttles: ReadonlyMap<string, number>,
) {
  if (db.shipRun) return;
  saveOrder(db, shipId, { drives: [...throttles.keys()] });
  save(db, shipId, { throttles: [...throttles.values()].map(Math.fround) });
}
export const saveHeat = (db: RunningDb, shipId: string, heat: number) =>
  save(db, shipId, { heat });

/** Zero out an unfinished pulse slot in `ship_charge` without rewriting store order. */
export function clearPulseSlot(
  db: RunningDb,
  shipId: string,
  deviceId: string,
) {
  if (!deviceId || !db.shipCharge) return;
  const ids = orderOf(db, shipId)?.stores;
  const row = db.shipCharge.shipId.find(shipId);
  if (!ids || !row) return;
  const index = ids.indexOf(pulseSlot(deviceId));
  if (index < 0 || !row.energyJ[index]) return;
  const energyJ = [...row.energyJ];
  energyJ[index] = 0;
  db.shipCharge.shipId.update({ shipId, energyJ });
}

/** Before a change of which devices a ship has: their rows say again what they store. */
export function settleCharge(db: RunningDb, shipId: string) {
  if (!db.shipCharge?.shipId.find(shipId)) return;
  const pulses = pendingPulses(db, shipId);
  if (runRowOf(db, shipId)?.energyJ === -1)
    save(db, shipId, { energyJ: gridEnergy(db, shipId)! });
  for (const now of devicesOf(db, shipId)) {
    const energyJ = pulses?.get(now.id);
    if (energyJ) {
      const key = shipId + "/" + now.mountId.slice(6);
      const rail = db.shipRailCharge?.key.find(key);
      if (rail?.active && rail.deviceId === now.id && rail.requiredJ > 0) {
        const fundedJ = Math.min(
          rail.requiredJ,
          Math.max(rail.fundedJ, energyJ),
        );
        if (fundedJ !== rail.fundedJ)
          db.shipRailCharge!.key.update({ ...rail, fundedJ });
      } else if (db.shipWeaponCharge) {
        const row = db.shipWeaponCharge.key.find(key);
        if (row?.deviceId === now.id && !row.energyJ)
          db.shipWeaponCharge.key.update({ ...row, energyJ });
      }
    }
    if (db.shipPowerDevice.id.find(now.id)!.energyJ !== now.energyJ)
      updatePart(db, "shipPowerDevice", now);
  }
  db.shipCharge.shipId.delete(shipId);
}
/** Put every figure back in the wide rows, before a tool copies, archives or edits those. */
export function settleShip(
  db: RunningDb & Pick<Db, "shipPowerState">,
  shipId: string,
) {
  noteShipParts(db, shipId);
  settleCharge(db, shipId);
  const row = runRowOf(db, shipId);
  if (!row) return;
  for (const now of tanksOf(db, shipId))
    if (db.shipPropellant.id.find(now.id)!.remainingL !== now.remainingL)
      db.shipPropellant.id.update(now);
  const burner = db.shipAfterburner.shipId.find(shipId);
  if (burner && burner.heat !== row.heat)
    db.shipAfterburner.shipId.update({ ...burner, heat: row.heat });
  const solve = db.shipPowerState.shipId.find(shipId);
  if (solve) db.shipPowerState.shipId.update(withFigures(db, solve));
  clearTransientBurns(shipId);
  const order = orderOf(db, shipId);
  if (order?.runId && db.shipRun) {
    if (db.shipRun.id.find(order.runId)) db.shipRun.id.delete(order.runId);
    kept<number, CompactRun>(db, RUNS)?.delete(order.runId);
  }
  if (db.shipRunning?.shipId.find(shipId)) db.shipRunning.shipId.delete(shipId);
  wakeShipPower(db, shipId);
}
