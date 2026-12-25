import { SUPERCRUISE_SPEED } from "@sidereal/sim/flight-definition";
import { TRANSIT_SPEED } from "@sidereal/sim/supercruise";
type Pose = { x: number; y: number; heading: number };
type Observation = Pose & {
  vx?: number;
  vy?: number;
  omega?: number;
  transitSpeed?: number;
};
type Sample = Observation & { at: number };
export type FlightMetrics = {
  ageMs: number;
  bufferMs: number;
  targetMs: number;
  held: boolean;
};
export type FlightStamp = { scope: string; tick: bigint };

/** serverTick is a wall-clock bucket. The simulation integrates one fixed
 * step when a scheduler tick is missed, whereas a coalesced network update
 * can span several steps. Shorten the interval only if rates and
 * the accepted displacement agree on a whole number of steps. */
function stepCount(a: Observation, b: Observation, ticks: number) {
  if (ticks < 2) return ticks;
  // Transit moves the origin outside rigid-body physics (vx/vy are zero).
  if (a.transitSpeed !== undefined && b.transitSpeed !== undefined) {
    const stride = (a.transitSpeed + b.transitSpeed) * 0.025;
    if (stride > 0) {
      const steps = Math.hypot(b.x - a.x, b.y - a.y) / stride;
      const rounded = Math.round(steps);
      if (rounded > 0 && rounded <= ticks && Math.abs(steps - rounded) < 0.1)
        return rounded;
    }
    return ticks;
  }
  // During a turn the authored origin can describe an arc about the COM.
  // Use the shortest heading delta and measured angular speed instead of
  // relying on linear velocity, including when turning in place.
  if (a.omega !== undefined && b.omega !== undefined) {
    const stride = (a.omega + b.omega) * 0.025;
    if (Math.abs(stride) > 0.001 && a.omega * b.omega >= 0) {
      const angle = b.heading - a.heading;
      const turns = Math.atan2(Math.sin(angle), Math.cos(angle)) / stride;
      const steps = Math.round(turns);
      if (steps > 0 && steps <= ticks && Math.abs(turns - steps) < 0.12)
        return steps;
    }
  }
  if (
    a.vx === undefined ||
    a.vy === undefined ||
    b.vx === undefined ||
    b.vy === undefined
  )
    return ticks;
  const x = (a.vx + b.vx) * 0.025,
    y = (a.vy + b.vy) * 0.025;
  const stride = Math.hypot(x, y);
  if (stride < 0.05 || Math.hypot(a.vx - b.vx, a.vy - b.vy) > 2 * stride)
    return ticks;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const steps = Math.round((dx * x + dy * y) / (stride * stride));
  return steps >= 1 &&
    steps < ticks &&
    Math.hypot(dx - x * steps, dy - y * steps) < 0.1 * stride
    ? steps
    : ticks;
}

/** The field speed of somebody else's ship, which only its place gives away: it has no velocity then.
 * Farther than this in one step is no flight that anybody could follow. */
const FOLLOWED_M = 1500;
export function seenFieldSpeed(
  last: (Pose & { tick: bigint }) | undefined,
  now: Observation & { tick: bigint },
) {
  const ticks = last ? Number(now.tick - last.tick) : 0;
  if (!last || ticks < 1 || now.vx || now.vy) return undefined;
  const step = Math.hypot(now.x - last.x, now.y - last.y) / ticks;
  return step > SUPERCRUISE_SPEED * 0.05 && step < FOLLOWED_M
    ? step / 0.05
    : undefined;
}

function isMoving(last: Observation) {
  return (
    (last.transitSpeed ?? 0) > 0 ||
    Math.hypot(last.vx ?? 0, last.vy ?? 0) > 0.05 ||
    Math.abs(last.omega ?? 0) > 0.01
  );
}

function interpolate(out: Pose, a: Sample, b: Sample, clock: number) {
  const t = b === a ? 0 : Math.max(0, (clock - a.at) / (b.at - a.at));
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  const angle = b.heading - a.heading;
  out.heading = a.heading + Math.atan2(Math.sin(angle), Math.cos(angle)) * t;
}

// Allow one more render interval after a late update. A single outlier
// costs at most three extra ticks and drains at 5 ms/s on a steady stream.
const BASE_DELAY_MS = 100;
/** The last speed of a field that ran down in the ordinary way or fell together, m/s, and some room. */
const RUN_DOWN_SPEED = 1000;
const MAX_DELAY_MS = 250;
const ARRIVAL_MARGIN_MS = 20;
const RATE_LIMIT = 0.08;
const RATE_RESPONSE_MS = 800;

/** Render about two simulation ticks behind the helm. Arrival jitter must not
 * reset the presentation clock on every packet. Never predict past a pose. */
export function createFlightMotion() {
  const queue: Sample[] = [];
  let scope = "",
    lastTick = 0n,
    received = 0,
    clock = 0,
    latest = 0,
    lastFrame = 0,
    lateMs = 0,
    cadence = 1,
    fullTicks = 11,
    priorTicks = 0,
    priorSteps = 0,
    peerDelay = 0,
    rate = 1,
    delay = BASE_DELAY_MS;
  return {
    receive(stamp: FlightStamp | undefined, p: Observation, now: number) {
      if (!stamp) {
        queue.length = 0;
        return;
      }
      const prev = queue.at(-1);
      const ticks = Number(stamp.tick - lastTick);
      if (prev && scope === stamp.scope) {
        if (ticks < 0) return;
        if (
          ticks === 0 &&
          prev.x === p.x &&
          prev.y === p.y &&
          prev.heading === p.heading &&
          prev.transitSpeed === p.transitSpeed
        )
          return;
      }
      if (
        !prev ||
        scope !== stamp.scope ||
        // A field that ends at once: drop the kilometre-scale reserve. One that has run down hands the
        // ship over at the speed of ordinary cruise, without a break in the picture.
        ((prev.transitSpeed ?? 0) > RUN_DOWN_SPEED &&
          p.transitSpeed === undefined) ||
        ticks > 10 ||
        now - received > 500 ||
        Math.hypot(p.x - prev.x, p.y - prev.y) >
          // Preserve the normal 10 m/tick discontinuity guard outside transit.
          10 +
            ticks *
              0.05 *
              Math.min(
                TRANSIT_SPEED,
                Math.max(
                  SUPERCRUISE_SPEED,
                  p.transitSpeed ?? 0,
                  // While it slows down it still covers the way of the faster half of the step.
                  prev.transitSpeed ?? 0,
                ),
              )
      ) {
        queue.length = 0;
        latest = 0;
        delay = BASE_DELAY_MS;
        lateMs = 0;
        cadence = 1;
        fullTicks = 11;
        peerDelay = 0;
        rate = 1;
        clock = -delay;
        lastFrame = now;
      } else if (ticks === 0) {
        // Correct the endpoint in place. Preserve the displayed point if
        // already partway along this segment, instead of jumping to its end.
        if (queue.length === 1 && clock === latest) {
          prev.at = clock = latest - 50;
        } else {
          const a = queue[0];
          if (queue.length === 2 && clock > a.at) {
            interpolate(a, a, prev, clock);
            a.at = clock;
          }
          queue.pop();
        }
      } else {
        const steps = stepCount(prev, p, ticks);
        latest += steps * 50;
        // A busy world may integrate one step every two wall ticks for
        // seconds. A jitter buffer alone cannot cover a sustained shortfall.
        // Track integrated time per wall tick, not packet arrival frequency.
        // One isolated miss is already covered by phase correction. Enter
        // reduced cadence on a second miss within half a second. Return to
        // normal after a continuous run of full steps.
        if (cadence < 1) {
          const window = fullTicks >= 4 ? 3 : 12;
          cadence += (steps / ticks - cadence) * -Math.expm1(-ticks / window);
          if (cadence > 0.99) cadence = 1;
        } else if (steps < ticks && fullTicks + ticks <= 10) {
          cadence =
            (priorSteps + fullTicks + steps) / (priorTicks + fullTicks + ticks);
        }
        if (steps < ticks) {
          fullTicks = 0;
          priorTicks = ticks;
          priorSteps = steps;
        } else fullTicks += ticks;
        // Learn the actual gap. A fixed reserve repeatedly runs dry if
        // several 50 ms samples arrive together. Don't mistake a paused
        // render loop for network jitter, or reset the reserve on a burst.
        const gap = now - received;
        // Several slightly late arrivals can exhaust the reserve even if
        // none of the individual gaps is large. Measure cumulative lateness
        // against wall buckets, not distance, and pay it down on catch-up.
        const active = lastFrame > received && now - lastFrame < 80;
        lateMs = active
          ? Math.min(
              MAX_DELAY_MS,
              Math.max(0, lateMs + gap - ticks * 50 - 0.25),
            )
          : 0;
        const needed = active
          ? Math.max(
              gap + ARRIVAL_MARGIN_MS,
              lateMs > 50
                ? lateMs + ticks * 50 + 2 * ARRIVAL_MARGIN_MS
                : lateMs + 50 + ARRIVAL_MARGIN_MS,
            )
          : BASE_DELAY_MS;
        delay = Math.min(
          MAX_DELAY_MS,
          Math.max(BASE_DELAY_MS, delay - 0.25, needed),
        );
      }
      lastTick = stamp.tick;
      scope = stamp.scope;
      received = now;
      queue.push({
        x: p.x,
        y: p.y,
        heading: p.heading,
        vx: p.vx,
        vy: p.vy,
        omega: p.omega,
        transitSpeed: p.transitSpeed,
        at: latest,
      });
      if (queue.length > 12) queue.shift();
    },
    // Advertise only this stream's own demand. Echoing the combined
    // reserve back to peers would prevent recovery after a single hiccup.
    movingReserve(now: number) {
      const last = queue.at(-1);
      return last && now - received < MAX_DELAY_MS && isMoving(last)
        ? delay
        : 0;
    },
    get targetDelay() {
      return queue.length ? Math.max(delay, peerDelay) : 0;
    },
    metrics(now: number): FlightMetrics | undefined {
      const last = queue.at(-1);
      if (!last) return;
      return {
        ageMs: Math.max(0, now - received),
        bufferMs: latest - clock,
        targetMs: Math.max(delay, peerDelay),
        held: clock >= latest && isMoving(last),
      };
    },
    sample(out: Pose, now: number, formationMs = 0) {
      if (!queue.length) return false;
      const dt = Math.max(0, now - lastFrame);
      lastFrame = now;
      peerDelay = Number.isFinite(formationMs)
        ? Math.min(formationMs, MAX_DELAY_MS)
        : 0;
      const elapsed = dt * cadence;
      const target =
        latest +
        Math.max(0, now - received) * cadence -
        Math.max(BASE_DELAY_MS, Math.max(delay, peerDelay) * cadence);
      // Correct the playback rate gradually. Applying each packet's phase
      // error directly makes a missed 50 ms bucket an abrupt speed drop
      // for the whole formation, camera and world-anchored dust. Rebuild
      // the reserve faster only when the requested slowdown saturates.
      const phase = target - clock - elapsed;
      const correction = Math.max(
        -RATE_LIMIT,
        Math.min(RATE_LIMIT, phase / RATE_RESPONSE_MS),
      );
      const response = correction === -RATE_LIMIT ? 150 : RATE_RESPONSE_MS;
      rate += (1 + correction - rate) * -Math.expm1(-dt / response);
      clock = Math.min(latest, clock + elapsed * rate);
      while (queue.length > 1 && queue[1].at <= clock) queue.shift();
      interpolate(out, queue[0], queue[1] ?? queue[0], clock);
      return true;
    },
  };
}
