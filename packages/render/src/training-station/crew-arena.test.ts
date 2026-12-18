import { expect, it } from "vitest";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import {
  arenaAim,
  cursorOffset,
  elevation,
  ramp,
  spawn,
  stepArena,
} from "./crew-arena";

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
    const maxRise = (Math.abs(next.y - p.y) * ramp.rise) / ramp.run;
    expect(Math.abs(next.height - height)).toBeLessThanOrEqual(maxRise + 1e-9);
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

import { fitPracticeOutfit, stores, nearestStore, dummies } from "./crew-arena";
it("keeps all practice displays reachable and solid from the front", () => {
  for (const [index, store] of stores.entries()) {
    let p = { x: store.x, y: store.y - 1.5 };
    for (let i = 0; i < 10; i++) p = stepArena(p, 0, 1, true, false, 0.1);
    expect(nearestStore(p.x, p.y)).toBe(index);
    expect(p.y).toBeLessThan(store.y - store.depth / 2);
  }
  const p = spawn("Lockers");
  expect(nearestStore(p.x, p.y)).toBe(1);
  expect(nearestStore(0, 0)).toBe(-1);
  let r = spawn("Range");
  for (let i = 0; i < 20; i++) r = stepArena(r, 0, 1, true, false, 0.1);
  expect(r.y).toBeLessThan(dummies[1].y - 0.35);
});

it("changes apparel without replacing the character or taking the display's held item", () => {
  const person = {
    bodyType: "female" as const,
    skin: "#d8a07d",
    faceVariant: "f_classic" as const,
    equipmentItem: "scanner",
  };
  expect(
    fitPracticeOutfit(person, {
      outfit: "marine",
      bodyType: "male",
      equipmentItem: "wrench",
      equippedComponents: { helmet: "marine-helmet" },
    }),
  ).toMatchObject({
    ...person,
    outfit: "marine",
    equippedComponents: { helmet: "marine-helmet" },
  });
});

it("keeps scoped combat through movement and turns, releasing the pose on exit", () => {
  const start = stepArena(spawn("Ramps"), 0, 0, false, false, 0);
  expect(arenaAim(true, start).holdPose).toBe("scoped");
  let p = start;
  for (let i = 0; i < 24; i++) {
    p = stepArena(p, 0, 1, i < 12, i >= 12, 0.1);
    const offset = cursorOffset(Math.sin(i), Math.cos(i), 0.82);
    expect(arenaAim(true, p, offset)).toEqual({
      combat: true,
      holdPose: "scoped",
      aimPoint: { x: p.x + offset.x, y: p.height + 1.08, z: -p.y + offset.z },
    });
  }
  expect(p.height).toBeGreaterThan(0);
  expect(arenaAim(false, p, cursorOffset(1, 1, 0.82))).toEqual({
    combat: false,
    holdPose: undefined,
    aimPoint: undefined,
  });
});
