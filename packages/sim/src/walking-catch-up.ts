/** One authoritative walking step; collision is swept once per step at most this long. */
export const WALK_STEP_MICROS = 50_000n;
/** A command moves the character this long after its receipt, and no longer on its own. */
export const WALK_FRESH_MICROS = 300_000n;
/** Most walking time one world step may pay at once. */
export const WALK_CATCH_UP_MICROS = 4n * WALK_STEP_MICROS;
/** Most unpaid walking time kept for a held key. Anything older is dropped, not replayed. */
export const WALK_ARREARS_MICROS = 1_000_000n;
/** A missed reply triggers a repeat after two 50 ms beats, an acknowledged hold after three.
 * Keep the shorter allowance when commands arrive together after a stall. */
export const WALK_HEARTBEAT_MICROS = 100_000n;
/** A single command never vouches for more: by then another repeat was due. */
const WALK_VOUCHED_MICROS = 150_000n;

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/** `walk`: time to walk now. `owed`: held time not walked yet. */
export type WalkPay = { walk: bigint; owed: bigint };

/** When the stored command started to be unpaid, apart from what it is already owed.
 * Commands received while the world step was late were settled by `intentWalk`, so only
 * the time since their receipt counts. Every time here is a server timestamp. */
const unpaidFrom = (lastStep: bigint, received: bigint) =>
  received - lastStep > WALK_STEP_MICROS ? received : lastStep;

/** The server was running and heard nothing for so long that the key may well be up. */
const forgotten = (lastStep: bigint, received: bigint) =>
  lastStep - received > WALK_ARREARS_MICROS;

/** What the scheduled step pays the stored command. A command that is no longer `fresh`
 * moves nothing. Unpaid time is saved only when the server itself ran late while the
 * command was still fresh, never for silence from the client (#477). */
export function stepWalk(
  lastStep: bigint | undefined,
  received: bigint,
  owed: bigint,
  now: bigint,
  fresh: boolean,
): WalkPay {
  if (lastStep === undefined)
    return { walk: fresh ? WALK_STEP_MICROS : 0n, owed: 0n };
  if (forgotten(lastStep, received)) return { walk: 0n, owed: 0n };
  const interval = max(0n, now - unpaidFrom(lastStep, received));
  const walk = fresh ? min(interval, WALK_CATCH_UP_MICROS) : 0n;
  const serverLate = now - lastStep > WALK_STEP_MICROS;
  const wasFresh = lastStep - received < WALK_FRESH_MICROS;
  const unpaid = fresh || (serverLate && wasFresh) ? interval : 0n;
  return { walk, owed: min(owed + unpaid, WALK_ARREARS_MICROS) - walk };
}

/** What the outgoing command walks when its replacement arrives. The replacement, or a
 * release, proves that the key was held until it was sent. Zero at the normal cadence,
 * where the next step pays the whole interval. A turn or release is sent at once, on
 * average half a heartbeat after the last repeat. */
export function intentWalk(
  lastStep: bigint | undefined,
  received: bigint,
  owed: bigint,
  now: bigint,
  repeat: boolean,
): WalkPay {
  if (lastStep === undefined) return { walk: 0n, owed: 0n };
  const late =
    now - lastStep > WALK_STEP_MICROS && !forgotten(lastStep, received)
      ? max(0n, now - unpaidFrom(lastStep, received))
      : 0n;
  const unpaid = min(owed + late, WALK_ARREARS_MICROS);
  const vouched = min(
    max(
      max(now - received, late),
      repeat ? WALK_HEARTBEAT_MICROS : WALK_HEARTBEAT_MICROS / 2n,
    ),
    WALK_VOUCHED_MICROS,
  );
  const walk = min(unpaid, vouched);
  return { walk, owed: unpaid - walk };
}
