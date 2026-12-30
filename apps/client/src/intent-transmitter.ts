import { isDamageUpdate, isStalePower, SEAT_RETRY_MS } from "./pilot-power";
/** The server may be behind for this long before the pilot hears of it. */
const BEHIND_MS = 400;
/** This long without any answer, a connection counts as dead. */
const STALLED_MS = 8_000;
const MAX_PENDING = 32;
// Leave space for a turn followed by a stop even when no replies are arriving.
const REPEAT_LIMIT = MAX_PENDING - 2;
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
 * Acknowledgements must not serialize the 100ms heartbeat or key releases. */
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
    acknowledged: boolean;
  };
  let previous: Attempt | undefined;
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
      const repeat =
        previous &&
        previous.piloting === piloting &&
        same(previous.intent, intent);
      if (previous && repeat) {
        if (isIdle && previous.acknowledged) return false;
        // Slow repeats when replies fall behind without waiting for an ACK.
        // Keep braking and held movement fresh even when replies are slow.
        const activeMs = pending.size >= 4 ? 200 : 100;
        const heartbeat = piloting || moving(intent) ? activeMs : 1000;
        if (now - previous.at < heartbeat) return false;
      }
      // Bound SDK requests if the socket stops acknowledging. Reconnect instead
      // of dropping the queue and accumulating another batch on the same socket.
      // A busy server gets time to catch up first: the next offer after its
      // answer carries the controls of that moment.
      if (pending.size >= (repeat ? REPEAT_LIMIT : MAX_PENDING)) {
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
