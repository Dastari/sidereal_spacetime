type Pose = { x: number; y: number; heading: number };
type Observation = Pose & { vx?: number; vy?: number };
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
 * can span several steps. Shorten the interval only if both velocities and
 * the accepted displacement agree on a whole number of coasting steps. */
function stepCount(a: Observation, b: Observation, ticks: number) {
  if (
    ticks < 2 ||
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
          prev.heading === p.heading
        )
          return;
      }
      if (
        !prev ||
        scope !== stamp.scope ||
        ticks > 10 ||
        now - received > 500 ||
        Math.hypot(p.x - prev.x, p.y - prev.y) > 10 + ticks * 6
      ) {
        queue.length = 0;
        latest = 0;
        delay = BASE_DELAY_MS;
        lateMs = 0;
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
        latest += stepCount(prev, p, ticks) * 50;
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
        at: latest,
      });
      if (queue.length > 12) queue.shift();
    },
    // Advertise only this stream's own demand. Echoing the combined
    // reserve back to peers would prevent recovery after a single hiccup.
    movingReserve(now: number) {
      const last = queue.at(-1);
      return last &&
        now - received < MAX_DELAY_MS &&
        Math.hypot(last.vx ?? 0, last.vy ?? 0) > 0.05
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
        held: clock >= latest && Math.hypot(last.vx ?? 0, last.vy ?? 0) > 0.05,
      };
    },
    sample(out: Pose, now: number, formationMs = 0) {
      if (!queue.length) return false;
      const dt = Math.max(0, now - lastFrame);
      lastFrame = now;
      peerDelay = Number.isFinite(formationMs)
        ? Math.min(formationMs, MAX_DELAY_MS)
        : 0;
      const target =
        latest + Math.max(0, now - received) - Math.max(delay, peerDelay);
      // Correct the playback rate gradually. Applying each packet's phase
      // error directly makes a missed 50 ms bucket an abrupt speed drop
      // for the whole formation, camera and world-anchored dust. Rebuild
      // the reserve faster only when the requested slowdown saturates.
      const phase = target - clock - dt;
      const correction = Math.max(
        -RATE_LIMIT,
        Math.min(RATE_LIMIT, phase / RATE_RESPONSE_MS),
      );
      const response = correction === -RATE_LIMIT ? 150 : RATE_RESPONSE_MS;
      rate += (1 + correction - rate) * -Math.expm1(-dt / response);
      clock = Math.min(latest, clock + dt * rate);
      while (queue.length > 1 && queue[1].at <= clock) queue.shift();
      interpolate(out, queue[0], queue[1] ?? queue[0], clock);
      return true;
    },
  };
}
