type Pose = { x: number; y: number; heading: number };
type Observation = Pose & { vx?: number; vy?: number };
type Sample = Observation & { at: number };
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
    delay = 100;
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
        delay = 100;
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
        // A stream with occasional late packets benefits from a half tick
        // of reserve. Slew into it and slowly release it on stable delivery.
        delay = now - received > 85 ? 125 : Math.max(100, delay - 0.25);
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
    sample(out: Pose, now: number) {
      if (!queue.length) return false;
      const dt = Math.max(0, now - lastFrame);
      lastFrame = now;
      const target = latest + Math.max(0, now - received) - delay;
      // Slew towards the target at most 8% per frame. A delayed packet
      // cannot move the timeline backwards or create a one-frame jump.
      const correction = Math.max(
        -0.08 * dt,
        Math.min(0.08 * dt, (target - clock - dt) * Math.min(1, dt / 500)),
      );
      clock = Math.min(latest, clock + dt + correction);
      while (queue.length > 1 && queue[1].at <= clock) queue.shift();
      interpolate(out, queue[0], queue[1] ?? queue[0], clock);
      return true;
    },
  };
}
