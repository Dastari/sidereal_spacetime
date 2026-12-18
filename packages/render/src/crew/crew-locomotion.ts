import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";

type DeckPoint = { localX: number; localY: number };
type DeckTarget = DeckPoint & {
  sprinting?: boolean;
  constructionDeckId?: string;
  selfCharacterId?: string;
};

const TICK_S = 0.05;
const START_RESERVE_S = 0.02;

/** Consume only accepted on-foot positions. Chasing each new target with exponential
 * damping makes every 20 Hz update a speed spike, including in the follow camera.
 * Start moving on the first accepted step, keeping a short reserve for jitter.
 * Keep corners in order and stop exactly at the last received position. */
export function createDeckMotion() {
  const path: (DeckPoint & { remaining: number })[] = [];
  let age = Infinity,
    late = 0,
    reserve = 0,
    rate = 1;
  let deck: string | undefined;
  let character: string | undefined;
  return function advance(
    shown: DeckPoint,
    target: DeckTarget,
    dt: number,
    onFoot: boolean,
  ) {
    const { localX, localY } = target;
    const relocation =
      (onFoot &&
        (deck !== target.constructionDeckId ||
          character !== target.selfCharacterId)) ||
      Math.hypot(localX - shown.localX, localY - shown.localY) > 2;
    deck = target.constructionDeckId;
    character = target.selfCharacterId;
    if (!onFoot || relocation) {
      path.length = 0;
      age = Infinity;
      // Keep the existing EVA, seat and traversal handoff smoothing.
      const amount = relocation ? 1 : -Math.expm1(-18 * dt);
      shown.localX += (localX - shown.localX) * amount;
      shown.localY += (localY - shown.localY) * amount;
      return;
    }

    const last = path.at(-1) ?? shown;
    if (last.localX !== localX || last.localY !== localY) {
      const speed = target.sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
      const length = Math.hypot(localX - last.localX, localY - last.localY);
      // One render can receive multiple ticks. Bound catch-up after a stall.
      const ticks = Math.min(
        4,
        Math.max(1, Math.round(length / (speed * TICK_S))),
      );
      // A late delivery can empty the path even though the actor never
      // stopped. Replaying the slow first step each time causes a hitch.
      // Distinguish three or four accepted steps in one packet from an
      // actual restart. Reserve at most the duration of three extra steps.
      const starting = age > (ticks + 3) * TICK_S;
      if (starting) {
        rate = 1;
        reserve = late = 0;
      } else {
        // Ignore up to 2 ms of regular cadence drift. Keep the learned
        // reserve until the walk ends so periodic gaps do not drain it.
        late = Math.max(
          0,
          Math.min(3 * TICK_S, late + age - TICK_S * ticks - 0.002),
        );
        if (!path.length || reserve > 0)
          reserve = Math.min(
            3 * TICK_S,
            Math.max(
              reserve,
              age - TICK_S + START_RESERVE_S,
              late + START_RESERVE_S,
            ),
          );
      }
      const remaining = TICK_S * ticks + (starting ? START_RESERVE_S : 0);
      age = 0;
      path.push({ localX, localY, remaining });
      if (path.length > 6) path.shift();
      // Only adjust playback after a miss. A normal stream keeps the
      // exact gait speed, even if 20 Hz falls between render frames.
      if (reserve) {
        const buffered = path.reduce((sum, step) => sum + step.remaining, 0);
        // A batch adds several steps at once. Don't treat those extra
        // steps as a sudden surplus and accelerate just after the gap.
        const error = buffered - remaining - reserve;
        rate += (1 + Math.max(-0.08, Math.min(0.08, error / 0.4)) - rate) * 0.3;
      }
    }
    age += dt;
    let budget = dt * rate;
    while (budget > 0 && path.length) {
      const step = path[0];
      if (step.remaining <= budget + 1e-8) {
        shown.localX = step.localX;
        shown.localY = step.localY;
        budget -= step.remaining;
        path.shift();
      } else {
        const amount = budget / step.remaining;
        shown.localX += (step.localX - shown.localX) * amount;
        shown.localY += (step.localY - shown.localY) * amount;
        step.remaining -= budget;
        break;
      }
    }
  };
}

/** Measure the presented body's travel, never input or a target still across a wall.
 * The 20 Hz snapshots arrive in bursts. Filter metres/sec before normalizing so
 * changing walk/run clips preserves the body's current momentum. */
export function createCrewLocomotion() {
  let pace = 0;
  return (
    speedMps: number,
    dt: number,
    sprinting: boolean,
    blocked = false,
  ) => {
    const nominal = sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
    if (blocked || !Number.isFinite(speedMps) || !Number.isFinite(dt)) pace = 0;
    else if (dt > 0) {
      const speed = Math.min(nominal * 1.65, Math.max(0, speedMps));
      const decay = speed < 0.25 ? 38 : 16;
      pace += (speed - pace) * -Math.expm1(-Math.min(0.1, dt) * decay);
    }
    const ratio = pace / nominal;
    return {
      moving: pace > 0.3,
      speed: Math.abs(ratio - 1) < 0.12 ? 1 : Math.min(1.12, ratio),
    };
  };
}
