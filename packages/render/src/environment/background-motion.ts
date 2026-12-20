import { TRANSIT_SPEED } from "@sidereal/sim/supercruise";

type Motion = {
  vx?: number;
  vy?: number;
  heading?: number;
  transitSpeed?: number;
  reducedMotion: boolean;
};
const smooth = (v: number) => {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
};
/** Star streak strength from accepted speed. Ordinary flight leaves points,
 * local cruise adds a trace and the transit field draws the rest. */
export function backgroundStreak(input: Motion) {
  if (input.reducedMotion) return 0;
  const speed = input.transitSpeed ?? Math.hypot(input.vx ?? 0, input.vy ?? 0);
  if (!Number.isFinite(speed)) return 0;
  const cruise = 0.12 * smooth((speed - 30) / 170);
  if (speed <= 200) return cruise;
  // Only the field reaches this range. A fast drifting hull keeps the trace.
  return input.transitSpeed === undefined
    ? cruise
    : cruise +
        0.88 * Math.sqrt(Math.min(1, (speed - 200) / (TRANSIT_SPEED - 200)));
}

/** Eases the streak so spool-up and drop-out read as motion, never a cut. */
export function createBackgroundMotion() {
  let amount = 0,
    x = 0,
    z = -1;
  return (input: Motion & { dt: number }) => {
    const target = backgroundStreak(input);
    const dt = Math.max(0, Math.min(0.1, input.dt));
    // Dropping out settles faster than spooling up.
    amount +=
      (target - amount) * (1 - Math.exp(-dt * (target < amount ? 9 : 4)));
    if (input.reducedMotion || (target === 0 && amount < 0.001)) amount = 0;
    const vx = input.vx ?? 0,
      vy = input.vy ?? 0,
      speed = Math.hypot(vx, vy);
    if (input.transitSpeed !== undefined) {
      x = -Math.sin(input.heading ?? 0);
      z = -Math.cos(input.heading ?? 0);
    } else if (speed > 30 && Number.isFinite(speed)) {
      x = vx / speed;
      z = -vy / speed;
    }
    return { x, z, amount };
  };
}
