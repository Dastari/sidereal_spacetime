import { DT, walk } from "@sidereal/sim";

// In deck metres. The rendering boundary converts north (+Y) to Babylon -Z.
export const EDGE = 10;
export const LANES = { Corridor: 0, Ramps: -6, Slalom: 6 };
export type Lane = keyof typeof LANES;
export const ramp = {
  x: LANES.Ramps,
  width: 3,
  run: 4,
  landing: 1,
  rise: 1.25,
};
const block = (
  x: number,
  y: number,
  width: number,
  depth: number,
  height: number,
) => ({ x, y, width, depth, height });
export const blocks = [
  // A 1.4 m passage with opposing exits, plus a corner beyond the far end.
  block(-0.9, 1, 0.4, 6, 1.55),
  block(0.9, 0, 0.4, 4, 1.55),
  block(-1.9, 4, 2.4, 0.4, 1.55),
  block(1.9, 2, 2.4, 0.4, 1.55),
  block(1.9, 5, 2.4, 0.4, 1.55),
  ...[-1, 1].map((sign) =>
    block(
      ramp.x + sign * (ramp.width / 2 + 0.1),
      0,
      0.2,
      2 * (ramp.landing + ramp.run),
      ramp.rise + 0.15,
    ),
  ),
  ...[-3, 0, 3, 6].map((y, index) =>
    block(
      LANES.Slalom + (index % 2 ? -0.85 : 0.85),
      y,
      2.1,
      1,
      index % 2 ? 1.25 : 0.85,
    ),
  ),
];
export const spawn = (lane: Lane) => ({
  x: LANES[lane],
  y: lane === "Corridor" ? -4 : -6,
});
export function elevation(x: number, y: number) {
  if (Math.abs(x - ramp.x) > ramp.width / 2) return 0;
  return (
    ramp.rise *
    Math.max(0, Math.min(1, (ramp.landing + ramp.run - Math.abs(y)) / ramp.run))
  );
}
const limit = (n: number) => Math.max(0.3 - EDGE, Math.min(EDGE - 0.3, n));
const constrain = (x: number, y: number) => ({ x: limit(x), y: limit(y) });

export function stepArena(
  start: { x: number; y: number },
  dx: number,
  dy: number,
  sprint: boolean,
  crouch: boolean,
  dt: number,
) {
  const norm = Math.max(1, Math.hypot(dx, dy));
  let pos = start;
  // Reuse the game’s swept axis steps. A fractional final step keeps high-refresh
  // movement smooth and never crosses a blocker after a dropped frame.
  for (let t = Math.min(dt, 0.1); t > 1e-8; t -= DT) {
    const scale = (Math.min(1, t / DT) * (crouch ? 0.5 : 1)) / norm;
    pos = walk(
      pos.x,
      pos.y,
      dx * scale,
      dy * scale,
      blocks,
      sprint && !crouch,
      constrain,
    );
  }
  const x = pos.x - start.x,
    y = pos.y - start.y;
  const speed = dt > 0 ? Math.hypot(x, y) / dt : 0;
  return {
    ...pos,
    height: elevation(pos.x, pos.y),
    speed,
    travelYaw: speed > 1e-6 ? -Math.atan2(x, y) : undefined,
  };
}

// The orthographic camera target coincides with the actor's upper body.
// Horizontal movement stays 1:1, depth is foreshortened by the camera pitch.
export function cursorOffset(x: number, y: number, pitch: number) {
  const z = y / Math.sin(pitch);
  return { x, z, yaw: Math.hypot(x, z) < 0.1 ? undefined : -Math.atan2(x, -z) };
}
