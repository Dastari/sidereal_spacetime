/** One authoritative walking step; collision is swept once per step at most this long. */
export const WALK_STEP_MICROS = 50_000n;
/** Walking time repaid for one late world step. Longer stalls are dropped, not replayed. */
export const WALK_CATCH_UP_MICROS = 4n * WALK_STEP_MICROS;

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** When the stored command started to be unpaid. Commands received while the world
 * step was late were preceded by `lateIntentWalkMicros`, so only the time since
 * their receipt is owed. Every time here is a server timestamp. */
const unpaidFrom = (lastStep: bigint, received: bigint) =>
  received - lastStep > WALK_STEP_MICROS ? received : lastStep;

/** Walking time the scheduled step owes the stored command. */
export function stepWalkMicros(
  lastStep: bigint | undefined,
  received: bigint,
  now: bigint,
): bigint {
  if (lastStep === undefined) return WALK_STEP_MICROS;
  const from = unpaidFrom(lastStep, received);
  return max(
    0n,
    max(
      min(now, lastStep + WALK_CATCH_UP_MICROS) - from,
      // A command that arrives after the budget still gets an ordinary step.
      min(now - from, WALK_STEP_MICROS),
    ),
  );
}

/** Walking time owed to the outgoing command when a new one arrives while the world
 * step is late. Zero at the normal cadence, where the next step pays the whole interval. */
export function lateIntentWalkMicros(
  lastStep: bigint | undefined,
  received: bigint,
  now: bigint,
): bigint {
  if (lastStep === undefined || now - lastStep <= WALK_STEP_MICROS) return 0n;
  return max(
    0n,
    min(now, lastStep + WALK_CATCH_UP_MICROS) - unpaidFrom(lastStep, received),
  );
}
