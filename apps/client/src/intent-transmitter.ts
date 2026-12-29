import { isDamageUpdate, isStalePower, SEAT_RETRY_MS } from "./pilot-power";
/** The server may be behind for this long before the pilot hears of it. */
const BEHIND_MS = 400;
/** This long without any answer, a connection counts as dead. */
const STALLED_MS = 8_000;
// Offers arrive every 50 ms. Once replies take two beats, leave a third
// beat between unchanged movement commands. Braking keeps its usual cadence.
const HEARTBEAT_MS = 100;
const BUSY_MS = 140;
export type MovementIntent = {
  throttle: number;
  turn: number;
  dx: number;
  dy: number;
  sprint: boolean;
};
const same = (a: MovementIntent, b: MovementIntent) =>
  a.throttle === b.throttle &&
  a.turn === b.turn &&
  a.dx === b.dx &&
  a.dy === b.dy &&
  a.sprint === b.sprint;
const moving = (a: MovementIntent) =>
  a.throttle !== 0 || a.turn !== 0 || a.dx !== 0 || a.dy !== 0;
const idle = (a: MovementIntent) => !moving(a) && !a.sprint;
/** Sequence/lease ownership belongs to the authenticated reducer adapter.
 * Piloting needs fresh zero-input commands too: zero demand asks IFCS to brake.
 * Acknowledgements must never block heartbeats or key releases. */
export function createIntentTransmitter<T extends object>(options: {
  now: () => number;
  send: (connection: T, intent: MovementIntent) => Promise<unknown>;
  onError: (error: unknown) => void;
  onStalled: (connection: T) => void;
}) {
  type Attempt = {
    intent: MovementIntent;
    at: number;
    piloting: boolean;
    release: boolean;
    acknowledged: boolean;
  };
  let previous: Attempt | undefined;
  let replyMs = 0;
  let pending = new Set<Attempt>();
  let currentConnection: T | undefined;
  let failedUntil = 0;
  let stale: { since: number; at: number; error: unknown } | undefined;
  let stalled = false;
  let disposed = false;
  return {
    offer(connection: T, intent: MovementIntent, piloting = false) {
      if (disposed) return false;
      const now = options.now();
      if (currentConnection !== connection) {
        currentConnection = connection;
        replyMs = 0;
        previous = undefined;
        pending = new Set();
        failedUntil = 0;
        stale = undefined;
        stalled = false;
      }
      if (stalled || now < failedUntil) return false;
      // Do not queue a retry of an old turn. The next offer always has the
      // current controls. A release/brake can go through immediately.
      if (!piloting || !moving(intent)) stale = undefined;
      if (stale) {
        if (now - stale.since >= BEHIND_MS) {
          const error = stale.error;
          stale = undefined;
          failedUntil = now + 1000;
          options.onError(error);
          return false;
        }
        // Two world steps later power is solved again. The row of the power says so only when one
        // of its figures changes.
        if (now - stale.at < SEAT_RETRY_MS) return false;
      }
      const isIdle = !piloting && idle(intent);
      let held = false;
      if (previous && same(previous.intent, intent)) {
        held = previous.piloting === piloting && moving(intent);
        if (isIdle && previous.acknowledged) return false;
        // Two outstanding commands also identify a backlog before the
        // first reply. Never let the delay carry over to a different input.
        // Pilots need another fresh packet before the server stops applying
        // thrust. Slow a held helm only once its last command has landed.
        const slow = piloting
          ? !pending.size && replyMs >= HEARTBEAT_MS
          : replyMs >= HEARTBEAT_MS || pending.size > 1;
        const heartbeat =
          held && slow
            ? BUSY_MS
            : piloting || moving(intent) || previous.release
              ? HEARTBEAT_MS
              : 1000;
        const enteredPiloting = piloting && !previous.piloting;
        if (!enteredPiloting && now - previous.at < heartbeat) return false;
      }
      // Bound SDK requests if the socket stops acknowledging. Reconnect instead
      // of dropping the queue and accumulating another batch on the same socket.
      // A busy server gets time to catch up first: the next offer after its
      // answer carries the controls of that moment.
      // Keep two slots free for steering and release behind a held input.
      if (pending.size >= (held ? 30 : 32)) {
        const [oldest] = pending;
        if (now - oldest!.at < STALLED_MS) return false;
        stalled = true;
        options.onStalled(connection);
        return false;
      }
      const attempt: Attempt = {
        intent: { ...intent },
        at: now,
        piloting,
        // Retry a lost stop promptly once, then use the idle socket check.
        release: isIdle && !!previous && moving(previous.intent),
        acknowledged: false,
      };
      const batch = pending;
      batch.add(attempt);
      previous = attempt;
      Promise.resolve()
        .then(() => {
          if (disposed || pending !== batch) return;
          return options.send(connection, attempt.intent);
        })
        .then(
          () => {
            batch.delete(attempt);
            if (!disposed && pending === batch) {
              attempt.acknowledged = true;
              replyMs = options.now() - attempt.at;
              if (previous === attempt) stale = undefined;
            }
          },
          (error) => {
            batch.delete(attempt);
            if (disposed || pending !== batch || previous !== attempt) return;
            previous = undefined;
            if (
              attempt.piloting &&
              moving(attempt.intent) &&
              (isDamageUpdate(error) || isStalePower(error))
            ) {
              const at = options.now();
              stale = { since: stale?.since ?? at, at, error };
              return;
            }
            stale = undefined;
            failedUntil = options.now() + 1000;
            options.onError(error);
          },
        );
      return true;
    },
    reset() {
      replyMs = 0;
      previous = undefined;
      pending = new Set();
      failedUntil = 0;
      stale = undefined;
      stalled = false;
    },
    dispose() {
      disposed = true;
      pending.clear();
    },
  };
}
