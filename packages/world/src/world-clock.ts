/** The world's one row that is written on every step is `simulation_window`. Its `last` is
 * the time of the latest step. Everything else that used to store "I ran at this tick"
 * reads that instead of writing a row of its own (#501). */
export const STEP_MICROS = 50_000n;
/** With nobody online the world runs this much time in one transaction. */
export const SLEEP_MICROS = 1_000_000n;

interface ClockDatabase {
  simulationWindow?: {
    id: { find(id: number): { last: bigint } | null | undefined };
  };
}

/** Time of the latest world step, or undefined before the first one. */
export function lastStepMicros(db: object): bigint | undefined {
  return (db as ClockDatabase).simulationWindow?.id.find(0)?.last;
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
