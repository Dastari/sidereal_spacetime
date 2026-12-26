import type { TickWindow } from "./simulation-stats";
import { rowsOfStep } from "./step-memory";
/** The world's one row that is written on every step is `world_step`. Its `last` is the time of
 * the latest step. Everything else that used to store "I ran at this tick" reads that instead of
 * writing a row of its own (#501). Before #558 the same figures were in the wider
 * `simulation_window`, which counts until the first step writes the new row. */
export const STEP_MICROS = 50_000n;
/** With nobody online the world runs this much time in one transaction. */
export const SLEEP_MICROS = 1_000_000n;

interface WindowTable {
  insert(row: TickWindow): unknown;
  id: {
    find(id: number): TickWindow | null | undefined;
    update(row: TickWindow): unknown;
  };
}
interface ClockDatabase {
  worldStep?: WindowTable;
  simulationWindow?: WindowTable;
}
const WINDOW = Symbol("step window");
/** Read once in a step, where every part asks for the time (#616). */
export function stepWindow(db: object): TickWindow | undefined {
  const { worldStep, simulationWindow } = db as ClockDatabase,
    read = () => ({
      row: worldStep?.id.find(0) ?? simulationWindow?.id.find(0) ?? undefined,
    });
  return (rowsOfStep(db, WINDOW, read) ?? read()).row;
}
export function saveStepWindow(db: object, row: TickWindow) {
  // Small databases of older tests have only the old table.
  const { worldStep, simulationWindow } = db as ClockDatabase,
    table = worldStep ?? simulationWindow;
  if (table?.id.find(0)) table.id.update(row);
  else table?.insert(row);
  const kept = rowsOfStep(db, WINDOW, () => ({ row }));
  if (kept) kept.row = row;
}

/** Time of the latest world step, or undefined before the first one. */
export function lastStepMicros(db: object): bigint | undefined {
  return stepWindow(db)?.last;
}

/** Monotonic count of completed world steps (#508), or undefined before the first step. */
export function completedWorldSteps(db: object): number | undefined {
  return stepWindow(db)?.completedSteps;
}

/** Tick up to which a system has been simulated. The row keeps only a clock that ran
 * backwards; otherwise the latest step says it. */
export function systemTick(
  db: object,
  system: { lastSimulationTick: bigint } | null | undefined,
): bigint {
  const kept = system?.lastSimulationTick ?? 0n,
    step = system ? (lastStepMicros(db) ?? 0n) / STEP_MICROS : 0n;
  return step > kept ? step : kept;
}

/** True once in each `period`, on the first step of it. Needs no stored due time. */
export function periodStarts(
  previous: bigint | undefined,
  now: bigint,
  period: bigint,
) {
  return previous === undefined || now / period !== previous / period;
}

let before: bigint | undefined;
/** The world step says when the one before it ran; undefined when it is over. */
export function noteStepBefore(last: bigint | undefined) {
  before = last;
}
/** For work that a step does once in each `period`: true in the first step of it, however late the steps
 * are. A tick that is a multiple of something may never come on a late server (#1790). `offset` spreads
 * the work of many over the period. */
export function stepStarts(now: bigint, period: bigint, offset = 0n) {
  const last =
    before !== undefined && before < now ? before : now - STEP_MICROS;
  return (now - offset) / period !== (last - offset) / period;
}

function missed(last: bigint, now: bigint): bigint[] {
  const count = Number((now - last) / STEP_MICROS);
  return Array.from(
    { length: count },
    (_, i) => now - BigInt(count - 1 - i) * STEP_MICROS,
  );
}

/** Times to step when the schedule fires with nobody online: none until a sleep is over,
 * then each 50 ms step of it. A longer gap is a stall or a stopped server. The world has
 * always stood still through those, so it takes the one step it always took. */
export function sleepingSteps(last: bigint | undefined, now: bigint): bigint[] {
  if (last === undefined || now < last || now - last > 2n * SLEEP_MICROS)
    return [now];
  return now - last < SLEEP_MICROS ? [] : missed(last, now);
}

/** Steps still owed to a sleeping world when the first connection arrives, so everything a
 * player does next acts on the present. After a stall the schedule deals with it. */
export function wakingSteps(last: bigint | undefined, now: bigint): bigint[] {
  if (last === undefined || now < last || now - last > 2n * SLEEP_MICROS)
    return [];
  return missed(last, now);
}
