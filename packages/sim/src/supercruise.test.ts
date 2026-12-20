import { it, expect } from "vitest";
import { TRANSIT_SPEED, transitStep } from "./supercruise";
const origin = { x: 0, y: 0, heading: 0 };
const course = { speed: TRANSIT_SPEED, initialHeading: 0 };
it.each([
  [90, 7],
  [150, 6.5],
  [200, 6],
])("spools a %i drive in %i seconds and holds speed", (speed, seconds) => {
  let pos = { ...origin, speed: 0, reason: "" };
  for (let i = 0; i < seconds * 20; i++) {
    if (i <= 60) expect(pos.speed).toBeCloseTo((speed * i) / 60);
    if (i === 60) expect(pos.y).toBeCloseTo(speed * 1.5);
    expect(pos.speed).toBeLessThan(TRANSIT_SPEED);
    pos = transitStep(pos, { ...course, speed: pos.speed }, speed, 0, 20, []);
  }
  expect(pos.speed).toBeCloseTo(TRANSIT_SPEED);
  expect(pos.y).toBeGreaterThan(190000);
  expect(pos.y).toBeLessThan(275000);
  expect(transitStep(pos, course, speed, 0, 20, []).y - pos.y).toBeCloseTo(
    10000,
  );
});
it("enters from local cruise without restarting the thrust ramp", () => {
  const next = transitStep(origin, { ...course, speed: 200 }, 200, 0, 20, []);
  expect(next.speed).toBeGreaterThan(200);
  expect(next.speed).toBeLessThan(300);
});
it("limits accumulated trim relative to entry bearing and allows reversal", () => {
  let pos = origin;
  for (let i = 0; i < 100; i++) pos = transitStep(pos, course, 90, 1, 20, []);
  expect(pos.heading).toBeCloseTo(Math.PI / 60, 8);
  expect(transitStep(pos, course, 90, -1, 20, []).heading).toBeLessThan(
    pos.heading,
  );
});
it("drops precisely on distant waypoints without overshoot or retained energy", () => {
  const target = { goalX: -2345, goalY: 15000120 };
  let pos = { ...origin, speed: 0, reason: "" };
  for (let i = 0; i < 2000 && !pos.reason; i++)
    pos = transitStep(
      pos,
      { ...course, ...target, speed: pos.speed },
      90,
      0,
      20,
      [],
    );
  expect(pos).toMatchObject({ speed: 0, reason: "Arrived" });
  expect(pos.x).toBeCloseTo(target.goalX, 6);
  expect(pos.y).toBeCloseTo(target.goalY, 6);
});
it("sweeps the near edge of the first exclusion, permits escape, protects the world boundary", () => {
  const obstacle = { x: 0, y: 3500, radius: 20, kind: "Traffic" };
  expect(
    transitStep(origin, course, 90, 0, 10, [
      { ...obstacle, y: 4000 },
      obstacle,
    ]),
  ).toMatchObject({ speed: 0, reason: "Traffic", y: 3469 });
  expect(
    transitStep(origin, course, 90, 0, 10, [{ ...obstacle, y: -2 }]).y,
  ).toBe(10000);
  expect(
    transitStep({ ...origin, y: 1e9 - 3000 }, course, 90, 0, 10, []),
  ).toMatchObject({ reason: "System edge", speed: 0, y: 1e9 - 1000 });
});
it("coasts at field speed during a held reading and still respects obstacles", () => {
  expect(
    transitStep(origin, { ...course, speed: 5000 }, 0, 0, 20, [], true),
  ).toMatchObject({ speed: 5000, y: 250, reason: "" });
  expect(
    transitStep(
      origin,
      course,
      0,
      0,
      10,
      [{ x: 0, y: 3500, radius: 20, kind: "Traffic" }],
      true,
    ),
  ).toMatchObject({ speed: 0, reason: "Traffic", y: 3469 });
});
