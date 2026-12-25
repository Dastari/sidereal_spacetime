import { isStalePower } from "./pilot-power";
/** This long without any answer, a connection counts as dead. */
const STALLED_MS = 8_000;
const DAMAGE_UPDATE = "Ship systems recalculating after damage";
function isDamageUpdate(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message === DAMAGE_UPDATE || message === "SenderError: " + DAMAGE_UPDATE
  );
}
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
    powerTick?: bigint;
  };
  let previous: Attempt | undefined;
  let pending = new Set<Attempt>();
  let currentConnection: T | undefined;
  let failedUntil = 0;
  let stale:
    | {
        tick: bigint | undefined;
        damage: boolean;
        since: number;
        count: number;
        error: unknown;
      }
    | undefined;
  let stalled = false;
  let disposed = false;
  return {
    offer(
      connection: T,
      intent: MovementIntent,
      piloting = false,
      powerTick?: bigint,
    ) {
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
        if (
          (!stale.damage && powerTick === undefined) ||
          now - stale.since >= 400
        ) {
          const error = stale.error;
          stale = undefined;
          failedUntil = now + 1000;
          options.onError(error);
          return false;
        }
        // The power view can temporarily disappear during a damage rebuild.
        if (
          powerTick === undefined ||
          (stale.tick !== undefined && powerTick <= stale.tick)
        )
          return false;
      }
      const isIdle = !piloting && idle(intent);
      if (previous && same(previous.intent, intent)) {
        if (isIdle && previous.acknowledged) return false;
        const heartbeat = piloting || moving(intent) ? 100 : 1000;
        const enteredPiloting = piloting && !previous.piloting;
        if (!enteredPiloting && now - previous.at < heartbeat) return false;
      }
      // Bound SDK requests if the socket stops acknowledging. Reconnect instead
      // of dropping the queue and accumulating another batch on the same socket.
      // A busy server gets time to catch up first: the next offer after its
      // answer carries the controls of that moment.
      if (pending.size >= 32) {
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
        powerTick,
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
            const damage = isDamageUpdate(error);
            if (
              attempt.piloting &&
              moving(attempt.intent) &&
              (damage ||
                (attempt.powerTick !== undefined && isStalePower(error))) &&
              (stale?.count ?? 0) < 3
            ) {
              stale = {
                tick: attempt.powerTick,
                damage,
                since: stale?.since ?? options.now(),
                count: (stale?.count ?? 0) + 1,
                error,
              };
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
