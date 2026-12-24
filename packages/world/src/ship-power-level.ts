/**
 * What the last power solve gave a ship, for views (#512).
 *
 * The world step solves every ship 20 times a second and stamps one shared clock row, so any view
 * that asked "does this ship have power" ran at every step. A view has no clock of its own: a solve
 * that belongs to the last step is current for it, whichever tick that was. `ship_power_level`
 * holds such solves, without their time and their changing figures, and is written only when one of
 * the rest changes. No row means: ask `ship_power_state` and the clock.
 *
 * It is a remembered answer. Reducers do not read it, and `matchedSolve` (ship-power.ts) still checks
 * the compile, the ship's revision and the dirty mark for every reader.
 */
import type {
  Infer,
  InferSchema,
  ReducerCtx,
  ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { remembers } from "./ship-place";
import type { shipPowerLevel } from "./ship-place-tables";
import type { shipPowerState } from "./ship-power-tables";
import { withFigures } from "./ship-running";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type ReadDb = ViewCtx<InferSchema<typeof world>>["db"];
type State = Infer<typeof shipPowerState.rowType>;
type Level = Infer<typeof shipPowerLevel.rowType>;
type LevelDb = Partial<Pick<Db, "shipPowerLevel">>;

type Figures = Pick<State, "generationW" | "energyJ">;
/** Nothing generated and nothing stored. A level knows it without the figures. */
export const isDark = (row: Figures & { dark?: boolean }) =>
  row.dark ?? (row.generationW <= 0 && row.energyJ <= 0);
const levelOf = (row: State): Level => ({
  shipId: row.shipId,
  instanceRevision: row.instanceRevision,
  inputHash: row.inputHash,
  brownout: row.brownout,
  corePowered: row.corePowered,
  dark: isDark(row),
  supplyJson: row.supplyJson,
});
export function dropPowerLevel(db: LevelDb, shipId: string) {
  if (db.shipPowerLevel?.shipId.find(shipId))
    db.shipPowerLevel.shipId.delete(shipId);
}
/** End of the power step. `fleet` is the shared clock as this step leaves it, `written` the ships
 * whose stored solve this step changed. All are looked at only when a row is missing or left over. */
export function syncPowerLevels(
  db: LevelDb & Pick<Db, "shipPowerState">,
  fleet: { lastTick: bigint; admissionValid: boolean },
  written: Iterable<string>,
) {
  const levels = db.shipPowerLevel;
  if (!levels) return;
  // A solve ahead of the fleet, after a clock ran backwards, is refused by every reader.
  const current = (row: State | null | undefined): row is State =>
    !!row &&
    fleet.admissionValid &&
    row.tick === row.solvedMicros / 50_000n &&
    row.tick <= fleet.lastTick;
  let kept = 0n;
  const complete =
    fleet.admissionValid && levels.count() === db.shipPowerState.count();
  for (const shipId of complete
    ? written
    : [...db.shipPowerState.iter()].map((row) => row.shipId)) {
    const row = db.shipPowerState.shipId.find(shipId);
    if (!current(row)) {
      dropPowerLevel(db, shipId);
      continue;
    }
    kept++;
    const old = levels.shipId.find(row.shipId),
      next = levelOf(row);
    if (!old) levels.insert(next);
    else if (
      (Object.keys(next) as (keyof Level)[]).some((k) => next[k] !== old[k])
    )
      levels.shipId.update(next);
  }
  if (levels.count() !== (complete ? db.shipPowerState.count() : kept))
    for (const { shipId } of [...levels.iter()])
      if (!current(db.shipPowerState.shipId.find(shipId)))
        levels.shipId.delete(shipId);
}
/** The stored solve as a view reads it. The figures come from `ship_running`. Its time
 * changes at every step: `dated` gives it when a view asks. */
export function powerLevelFor(
  db: Pick<ReadDb, "shipPowerState"> &
    Partial<
      Pick<
        ReadDb,
        "shipPowerLevel" | "shipRun" | "shipRunning" | "shipRunningOrder"
      >
    >,
  shipId: string,
  dated: (stored: State) => State,
): State | undefined {
  const level = remembers(db) && db.shipPowerLevel?.shipId.find(shipId);
  if (!level) return undefined;
  let row: State | undefined, solved: State | undefined;
  const exact = () =>
      (row ??= withFigures(db, db.shipPowerState.shipId.find(shipId)!)),
    latest = () => (solved ??= dated(exact()));
  return {
    ...level,
    get tick() {
      return latest().tick;
    },
    get solvedMicros() {
      return latest().solvedMicros;
    },
    get energyJ() {
      return exact().energyJ;
    },
    get generationW() {
      return exact().generationW;
    },
    get demandW() {
      return exact().demandW;
    },
    get networksJson() {
      return exact().networksJson;
    },
  };
}
