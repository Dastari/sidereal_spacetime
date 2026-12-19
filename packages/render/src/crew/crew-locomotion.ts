import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";

type DeckPoint = { localX: number; localY: number };
type DeckTarget = DeckPoint & {
  sprinting?: boolean;
  constructionDeckId?: string;
  selfCharacterId?: string;
};

const TICK_S = 0.05;
const START_RESERVE_S = 0.02;

type StepInterval = { elapsed: number; integrated: number };

/** Infer the sustained simulation rate from elapsed time and accepted steps.
 * At 10 Hz a single step per update needs twice as long to play. Two steps
 * delivered together at the same frequency still play at the full 20 Hz. */
function acceptedCadence(
  history: StepInterval[],
  elapsed: number,
  integrated: number,
  cadence: number,
  depleted: boolean,
) {
  const previous = history.at(-1);
  // Two consecutive overruns during a walk outweigh an older fast stream.
  if (
    depleted &&
    previous &&
    elapsed * cadence > 1.5 * integrated &&
    previous.elapsed * cadence > 1.5 * previous.integrated
  ) {
    history.splice(0, history.length - 1);
    cadence = 1;
  }
  history.push({ elapsed, integrated });
  if (history.length > 10) history.shift();

  let wall = 0,
    simulated = 0,
    recentLag = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const sample = history[i];
    wall += sample.elapsed;
    simulated += sample.integrated;
    if (i >= history.length - 3) recentLag = wall - simulated;
  }
  // Ignore ordinary frame quantisation and small arrival jitter. On the
  // first single-step gap, start adapting before the next step arrives.
  const slowStart =
    history.length === 1 && integrated === TICK_S && elapsed > 0.085;
  if (
    cadence === 1 &&
    !slowStart &&
    wall - simulated <= TICK_S + START_RESERVE_S
  )
    return 1;
  const measured = Math.min(1, simulated / wall);
  const next = cadence === 1 ? measured : cadence + (measured - cadence) * 0.25;
  // Once three timely samples follow a slow stream, stop accumulating lag.
  if (next < 0.8 && history.length >= 3 && recentLag < START_RESERVE_S) {
    history.length = 0;
    return 1;
  }
  return next > 0.98 ? 1 : next;
}

/** Consume only accepted on-foot positions. Chasing each new target with exponential
 * damping makes every 20 Hz update a speed spike, including in the follow camera.
 * Start moving on the first accepted step, keeping a short reserve for jitter.
 * Keep corners in order and stop exactly at the last received position. */
export function createDeckMotion() {
  const path: (DeckPoint & { remaining: number })[] = [];
  const history: StepInterval[] = [];
  let cadence = 1,
    age = Infinity,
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
        history.length = 0;
        cadence = rate = 1;
        reserve = late = 0;
      } else {
        const previousCadence = cadence;
        cadence = acceptedCadence(
          history,
          age,
          ticks * TICK_S,
          cadence,
          !path.length,
        );
        if (previousCadence < 1 && cadence === 1) late = 0;
        // Ignore up to 2 ms of regular cadence drift. Keep the learned
        // reserve until the walk ends so periodic gaps do not drain it.
        late = Math.max(
          0,
          Math.min(3 * TICK_S, late + age * cadence - TICK_S * ticks - 0.002),
        );
        if (!path.length || reserve > 0)
          reserve = Math.min(
            // At half cadence each buffered step already costs 100 ms.
            cadence < 1 ? TICK_S : 3 * TICK_S,
            Math.max(
              reserve,
              age * cadence - TICK_S + START_RESERVE_S,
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
    let budget = dt * rate * cadence;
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
      speed: Math.min(1.12, ratio),
    };
  };
}
