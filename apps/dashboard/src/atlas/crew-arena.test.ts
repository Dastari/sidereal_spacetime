import { expect, it } from "vitest";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import { cursorOffset, elevation, spawn, stepArena } from "./crew-arena";

it("matches deck speeds and diagonal normalization at different frame rates", () => {
  for (const fps of [24, 60, 144]) {
    for (const sprint of [true, false]) {
      let p = { x: 0, y: -9 };
      for (let i = 0; i < fps; i++)
        p = stepArena(p, 1, 1, sprint, false, 1 / fps);
      expect(Math.hypot(p.x, p.y + 9)).toBeCloseTo(
        sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS,
        7,
      );
    }
  }
});
it("slides down the corridor, stops at barriers and cannot enter a ramp sideways", () => {
  let p = { x: 0, y: 0 };
  for (let i = 0; i < 5; i++) p = stepArena(p, 1, 1, true, false, 0.06);
  expect(p.x).toBeLessThanOrEqual(0.4);
  expect(p.y).toBeGreaterThan(1);
  let q = { x: -3, y: 0 };
  for (let i = 0; i < 8; i++) q = stepArena(q, -1, 0, true, false, 0.1);
  expect(q.x).toBeGreaterThan(-4.1);
  expect(stepArena(q, -1, 0, true, false, 0.1).speed).toBe(0);
});
it("walks both ramps end to end with no jump at either landing", () => {
  let p = spawn("Ramps");
  let height = 0,
    peak = 0;
  for (let i = 0; i < 40; i++) {
    const next = stepArena(p, 0, 1, false, false, 0.1);
    expect(Math.abs(next.height - height)).toBeLessThanOrEqual(0.101);
    height = next.height;
    peak = Math.max(height, peak);
    p = next;
  }
  expect(p.y).toBeGreaterThan(6);
  expect(peak).toBe(1.25);
  expect(height).toBe(0);
  expect(elevation(0, 0)).toBe(0);
});
it("keeps the last heading at cursor centre and follows a complete orbit through the seam", () => {
  for (const pitch of [0.7, 1.2]) {
    expect(cursorOffset(0.01, 0.01, pitch).yaw).toBeUndefined();
    for (let i = 0; i < 360; i++) {
      const angle = (i * Math.PI) / 180;
      const actual = cursorOffset(
        -Math.sin(angle),
        -Math.cos(angle) * Math.sin(pitch),
        pitch,
      ).yaw!;
      expect(Math.cos(actual - angle)).toBeCloseTo(1);
    }
  }
});
