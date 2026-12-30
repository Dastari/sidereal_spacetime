import { expect, it } from "vitest";
import {
  KEYSTONE_PLAN,
  TUMBE_PLAN,
  NELCYNDA_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import {
  bayPoint,
  hatchOffsets,
  onApron,
  stepApron,
  suitBays,
} from "./station-airlock";
import { berthFrame, stationToWorld, worldToStation } from "./station-docking";

const p1 = (plan: StationPlan) =>
  suitBays(plan).find((b) => b.berth.id === "P1")!;

it("sweeps across the rounded inner corner even when both ends are clear", () => {
  const bay = p1(KEYSTONE_PLAN);
  // The lip is at (17, -3). Both endpoints are just over 30 cm away.
  const from = { side: 17.13, out: -2.72 };
  const to = { side: 17.28, out: -2.87 };
  expect(onApron(bay, from)).toBe(true);
  expect(onApron(bay, to)).toBe(true);
  expect(onApron(bay, { side: 17.205, out: -2.795 })).toBe(false);
  const next = stepApron(bay, from, to)!;
  expect(next).not.toEqual(to);
  expect(next.side).toBeGreaterThan(from.side);
  expect(onApron(bay, next)).toBe(true);
  const around = stepApron(bay, next, { side: 17.45, out: -3 })!;
  expect(around.side).toBeGreaterThan(17.3);
  expect(onApron(bay, around)).toBe(true);
});

it("excludes a disconnected rear pocket when neither side fits the suit", () => {
  // 1 m of rim minus 0.5 m wall leaves 0.5 m for a 0.6 m suit.
  const plan = structuredClone(KEYSTONE_PLAN);
  const room = plan.rooms.find((r) => r.id === "pad-bay-P1")!;
  room.rect = [1, -21, 53, 15];
  const bay = p1(plan);
  expect(onApron(bay, { side: 0, out: -1 })).toBe(true);
  expect(onApron(bay, { side: 17.2, out: -20 })).toBe(false);
  expect(onApron(bay, { side: 0, out: -50 })).toBe(false);
});

it("keeps the suit against the wall and the lip on rotated wings across world round trips", () => {
  const host = { x: -32000, y: 19600, heading: 1.29 };
  for (const plan of [TUMBE_PLAN, NELCYNDA_PLAN]) {
    for (const bay of suitBays(plan)) {
      let at = { side: 18, out: -1 };
      for (let i = 0; i < 300; i++) {
        const world = stationToWorld(host, bayPoint(bay, at.side, at.out));
        const start = hatchOffsets(bay.frame, worldToStation(host, world));
        at = stepApron(bay, start, {
          side: start.side + (i < 100 ? 0.1 : -0.1),
          out: start.out - 0.2,
        })!;
        expect(onApron(bay, at)).toBe(true);
        if (i === 99) expect(at.side).toBeCloseTo(19.2, 5);
        if (i === 199) expect(at.side).toBeCloseTo(17.3, 5);
      }
      expect(at.out).toBeCloseTo(-51.2, 5);
    }
  }
});

it("resumes an old save at the front stop of a rotated berth", () => {
  const bay = p1(TUMBE_PLAN);
  const saved = bayPoint(
    { ...bay, frame: berthFrame(TUMBE_PLAN, bay.berth) },
    0,
    -2.7,
  );
  const from = hatchOffsets(bay.frame, saved);
  expect(from.out).toBeLessThan(-2.7);
  expect(onApron(bay, from)).toBe(true);
  expect(stepApron(bay, from, { side: 0.2, out: from.out })).toMatchObject({
    side: expect.closeTo(0.2),
    out: expect.closeTo(-2.7),
  });
});
