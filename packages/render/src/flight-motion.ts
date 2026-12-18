type Pose = { x: number; y: number; heading: number };
type Sample = Pose & { at: number };
export type FlightStamp = { scope: string; tick: bigint };

/** Render two simulation ticks behind the helm. Arrival jitter must not
 * reset the presentation clock on every packet. Never predict past a pose. */
export function createFlightMotion() {
  const queue: Sample[] = [];
  let scope = "",
    lastTick = 0n,
    received = 0,
    clock = 0,
    latest = 0,
    lastFrame = 0;
  return {
    receive(stamp: FlightStamp | undefined, p: Pose, now: number) {
      if (!stamp) {
        queue.length = 0;
        return;
      }
      const prev = queue.at(-1);
      const ticks = Number(stamp.tick - lastTick);
      if (
        prev &&
        scope === stamp.scope &&
        ticks === 0 &&
        prev.x === p.x &&
        prev.y === p.y &&
        prev.heading === p.heading
      )
        return;
      if (
        !prev ||
        scope !== stamp.scope ||
        ticks <= 0 ||
        ticks > 10 ||
        now - received > 500 ||
        Math.hypot(p.x - prev.x, p.y - prev.y) > 10 + ticks * 6
      ) {
        queue.length = 0;
        latest = 0;
        clock = -100;
        lastFrame = now;
      } else latest += ticks * 50;
      lastTick = stamp.tick;
      scope = stamp.scope;
      received = now;
      queue.push({ x: p.x, y: p.y, heading: p.heading, at: latest });
      if (queue.length > 12) queue.shift();
    },
    sample(out: Pose, now: number) {
      if (!queue.length) return false;
      const dt = Math.max(0, now - lastFrame);
      lastFrame = now;
      const target = latest + Math.max(0, now - received) - 100;
      // Slew towards the target at most 8% per frame. A delayed packet
      // cannot move the timeline backwards or create a one-frame jump.
      const correction = Math.max(
        -0.08 * dt,
        Math.min(0.08 * dt, (target - clock - dt) * Math.min(1, dt / 500)),
      );
      clock = Math.min(latest, clock + dt + correction);
      while (queue.length > 1 && queue[1].at <= clock) queue.shift();
      const a = queue[0],
        b = queue[1] ?? a;
      const t = b === a ? 0 : Math.max(0, (clock - a.at) / (b.at - a.at));
      out.x = a.x + (b.x - a.x) * t;
      out.y = a.y + (b.y - a.y) * t;
      const angle = b.heading - a.heading;
      out.heading =
        a.heading + Math.atan2(Math.sin(angle), Math.cos(angle)) * t;
      return true;
    },
  };
}
