import { expect, it } from "vitest";
import { WALK_SPEED_MPS } from "@sidereal/sim";
import { createArenaMotion, type ArenaFrame } from "./crew-arena";
const idle: ArenaFrame = {
  x: 2,
  y: 1,
  z: -2,
  dt: 1 / 60,
  time: 0,
  speed: 0,
  yaw: 0,
  travelYaw: 0,
  sprinting: false,
  crouching: false,
  combat: true,
  holdPose: "aim",
};

it("keeps the same local stance around a full turn and offsets the aim plane by ramp height", () => {
  const advance = createArenaMotion();
  for (let i = 0; i <= 120; i++) {
    const angle = (i * Math.PI) / 60;
    const result = advance({
      ...idle,
      yaw: Math.atan2(Math.sin(angle), Math.cos(angle)),
    });
    expect(Math.abs(result.facing - angle)).toBeLessThan(0.11);
    expect(result.motion).toMatchObject({
      moving: false,
      combat: true,
      holdPose: "aim",
      seated: false,
    });
    expect(result.motion.aimPoint?.y).toBeCloseTo(2.08);
  }
});
it("resolves opposite right/left strafes independently of the facing and stops at an obstacle", () => {
  const advance = createArenaMotion();
  for (const sign of [-1, 1]) {
    const walk = advance({
      ...idle,
      travelYaw: (sign * Math.PI) / 2,
      speed: WALK_SPEED_MPS,
    });
    expect(walk.motion.travelYaw).toBeCloseTo((-sign * Math.PI) / 2);
  }
  for (let i = 0; i < 10; i++) advance(idle);
  const rest = advance({ ...idle, combat: false });
  expect(rest.motion.moving).toBe(false);
  expect(rest.motion.aimPoint).toBeUndefined();
});
