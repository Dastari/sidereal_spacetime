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
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { shipAfterburner } from "./shared-world-tables";
import type { shipPowerDevice, shipPropellant } from "./ship-power-tables";
import type { shipRunning, shipRunningOrder } from "./ship-running-tables";
import { wakeShipPower } from "./ship-rest";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Running = Infer<typeof shipRunning.rowType>;
type Order = Infer<typeof shipRunningOrder.rowType>;
export type Tank = Infer<typeof shipPropellant.rowType>;
type Device = Infer<typeof shipPowerDevice.rowType>;
type Burner = Infer<typeof shipAfterburner.rowType>;
type Small = "shipRunning" | "shipCharge" | "shipRunningOrder";
type Find<R> = { shipId: { find(id: string): R | null | undefined } };
type List<R> = { by_ship: { filter(shipId: string): Iterable<R> } };
/** Small databases of older tests have only some of these tables. */
type ReadDb = {
  shipRunning?: Find<Running>;
  shipCharge?: Find<{ energyJ: readonly number[] }>;
  shipRunningOrder?: Find<Order>;
};
export type RunningDb = Pick<
  Db,
  Small | "shipPropellant" | "shipPowerDevice" | "shipAfterburner"
>;

/** Behind a mount in `burns`: the sideways nozzles, which are rated on their own. */
export const SIDE = "|side";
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
const byId = (ids: readonly string[] = [], values?: ArrayLike<number>) =>
  new Map(ids.flatMap((id, i) => (values ? [[id, values[i] ?? 0]] : [])));

// ------------------------------------------------------------------ reading

/** The tanks of a ship and what is in them now. */
export function tanksOf(
  db: ReadDb & { shipPropellant: List<Tank> },
  shipId: string,
): Tank[] {
  const rows = [...db.shipPropellant.by_ship.filter(shipId)],
    now = byId(
      db.shipRunningOrder?.shipId.find(shipId)?.tanks,
      db.shipRunning?.shipId.find(shipId)?.fuelL,
    );
  return rows.map((row) => {
    const remainingL = now.get(row.id);
    return remainingL === undefined ? row : { ...row, remainingL };
  });
}
/** The installed power devices of a ship and what each of them stores now. */
export function devicesOf(
  db: ReadDb & { shipPowerDevice: List<Device> },
  shipId: string,
): Device[] {
  const rows = [...db.shipPowerDevice.by_ship.filter(shipId)],
    now = byId(
      db.shipRunningOrder?.shipId.find(shipId)?.stores,
      db.shipCharge?.shipId.find(shipId)?.energyJ,
    );
  return rows.map((row) => {
    const energyJ = now.get(row.id);
    return energyJ === undefined ? row : { ...row, energyJ };
  });
}
type Figures = { energyJ: number; generationW: number; demandW: number };
/** A stored power solve with the totals of the last step. */
export function withFigures<T extends Figures & { shipId: string }>(
  db: ReadDb,
  solve: T,
): T {
  const now = db.shipRunning?.shipId.find(solve.shipId);
  if (!now) return solve;
  const { energyJ, generationW, demandW } = now;
  return { ...solve, energyJ, generationW, demandW };
}
/** How the afterburner of a ship is set, and how hot its engines are now. */
export function burnerOf(
  db: ReadDb & { shipAfterburner: Find<Burner> },
  shipId: string,
): Burner | undefined {
  const row = db.shipAfterburner.shipId.find(shipId);
  if (!row) return undefined;
  const heat = db.shipRunning?.shipId.find(shipId)?.heat;
  return heat === undefined ? row : { ...row, heat };
}
/** The tick of the last nonzero propulsion burn recorded for this ship, or 0n. */
export const burnTickOf = (db: ReadDb, shipId: string) =>
  db.shipRunning?.shipId.find(shipId)?.burnTick ?? 0n;
/** The last burn, in newton-seconds by `burns` key. */
export function burnsOf(db: ReadDb, shipId: string) {
  const row = db.shipRunning?.shipId.find(shipId);
  if (!row?.burnTick) return undefined;
  const { burns } = db.shipRunningOrder!.shipId.find(shipId)!;
  return { tick: row.burnTick, burns: byId(burns, row.burns) };
}
/** How hard each drive of a ship fires, 0 to 1, by blueprint mount. */
export const drivesOf = (db: ReadDb, shipId: string) =>
  byId(
    db.shipRunningOrder?.shipId.find(shipId)?.drives,
    db.shipRunning?.shipId.find(shipId)?.throttles,
  );

// ------------------------------------------------------------------ writing

type Lists = Partial<Omit<Order, "shipId">>;
/** Name the places of some lists. The caller writes the lists that belong to them. */
export function saveOrder(
  db: Pick<Db, "shipRunningOrder">,
  shipId: string,
  lists: Lists,
) {
  const old = db.shipRunningOrder.shipId.find(shipId);
  const next = {
    shipId,
    ...{ tanks: [], stores: [], burns: [], drives: [], engines: [] },
    sources: [],
    ...old,
    ...lists,
  };
  if (!old) db.shipRunningOrder.insert(next);
  else if (!sameRow(old, next)) db.shipRunningOrder.shipId.update(next);
}
const orderOf = (db: ReadDb, shipId: string) =>
  db.shipRunningOrder?.shipId.find(shipId);
/** Change some figures. The first call for a ship copies the others from the wide rows. */
function save(
  db: RunningDb,
  shipId: string,
  change: Partial<Omit<Running, "shipId">>,
): boolean {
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
) => save(db, shipId, { energyJ, generationW, demandW });

/** Every tank of the ship, as it is after a change. */
export function saveFuel(
  db: RunningDb,
  shipId: string,
  tanks: readonly Pick<Tank, "id" | "remainingL">[],
) {
  // A tank that leaves the list is no longer installed: `retire` deletes its row.
  saveOrder(db, shipId, { tanks: tanks.map((tank) => tank.id) });
  if (save(db, shipId, { fuelL: tanks.map((tank) => tank.remainingL) }))
    wakeShipPower(db, shipId);
}
/** Every device of the ship that can store energy. */
export function saveCharge(
  db: RunningDb,
  shipId: string,
  stores: readonly Pick<Device, "id" | "energyJ">[],
): boolean {
  const ids = stores.map(({ id }) => id),
    old = orderOf(db, shipId)?.stores ?? [];
  // A device that can no longer store anything keeps its last figure in its own row.
  if (!same(old, ids)) settleCharge(db, shipId);
  saveOrder(db, shipId, { stores: ids });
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
  // Keep the places while the same nozzles exist, also those that rest now.
  const old = orderOf(db, shipId)?.burns ?? [],
    keys = [...burns.keys()].every((key) => old.includes(key))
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
  saveOrder(db, shipId, { drives: [...throttles.keys()] });
  save(db, shipId, { throttles: [...throttles.values()].map(Math.fround) });
}
export const saveHeat = (db: RunningDb, shipId: string, heat: number) =>
  save(db, shipId, { heat });

/** Before a change of which devices a ship has: their rows say again what they store. */
export function settleCharge(
  db: Pick<RunningDb, "shipCharge" | "shipRunningOrder" | "shipPowerDevice">,
  shipId: string,
) {
  if (!db.shipCharge?.shipId.find(shipId)) return;
  for (const now of devicesOf(db, shipId)) {
    if (db.shipPowerDevice.id.find(now.id)!.energyJ !== now.energyJ)
      db.shipPowerDevice.id.update(now);
  }
  db.shipCharge.shipId.delete(shipId);
}
/** Put every figure back in the wide rows, before a tool copies, archives or edits those. */
export function settleShip(
  db: RunningDb & Pick<Db, "shipPowerState">,
  shipId: string,
) {
  settleCharge(db, shipId);
  const row = db.shipRunning?.shipId.find(shipId);
  if (!row) return;
  for (const now of tanksOf(db, shipId))
    if (db.shipPropellant.id.find(now.id)!.remainingL !== now.remainingL)
      db.shipPropellant.id.update(now);
  const burner = db.shipAfterburner.shipId.find(shipId);
  if (burner && burner.heat !== row.heat)
    db.shipAfterburner.shipId.update({ ...burner, heat: row.heat });
  const solve = db.shipPowerState.shipId.find(shipId);
  if (solve) db.shipPowerState.shipId.update(withFigures(db, solve));
  db.shipRunning.shipId.delete(shipId);
  wakeShipPower(db, shipId);
}
