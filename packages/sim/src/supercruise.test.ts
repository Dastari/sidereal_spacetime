import { it, expect } from "vitest";
import { cruiseBrakeM } from "./afterburner";
import {
  DROP_SECONDS,
  LET_GO,
  SPOOL_DOWN_SECONDS,
  TRANSIT_SPEED,
  transitStep,
  type TransitObstacle,
} from "./supercruise";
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
const REVERSE = 4;
/** Flies until the field is gone. No step may take more speed than the ramp of an emergency. */
function fly({
  y = 0,
  speed = TRANSIT_SPEED,
  ceiling = 200,
  goalY,
  ending,
  obstacles = () => [],
}: {
  y?: number;
  speed?: number;
  ceiling?: number;
  goalY?: number;
  ending?: string;
  obstacles?: (y: number) => TransitObstacle[];
}) {
  const share = (v: number) =>
    Math.sqrt(Math.max(0, v - ceiling) / (TRANSIT_SPEED - ceiling));
  const from = y;
  let at = { x: 0, y, heading: 0 },
    hardest = 0;
  for (let ticks = 1; ticks < 200_000; ticks++) {
    const next = transitStep(
      at,
      { initialHeading: 0, speed, ...(goalY && { goalX: 0, goalY }) },
      ceiling,
      0,
      10,
      obstacles(at.y),
      { ending, reverse: REVERSE },
    );
    if (next.reason)
      return {
        ...next,
        hardest,
        seconds: ticks * 0.05,
        flown: next.y - from,
        lastSpeed: speed,
      };
    hardest = Math.max(hardest, share(speed) - share(next.speed));
    speed = next.speed;
    at = next;
  }
  throw new Error("never ended");
}
it.each([
  [LET_GO, SPOOL_DOWN_SECONDS, 200_400],
  ["Drive offline", DROP_SECONDS, 66_900],
])("%s: runs down smoothly into ordinary cruise", (ending, seconds, far) => {
  const end = fly({ ending });
  expect(end).toMatchObject({ reason: ending, speed: 0, leaves: 200 });
  expect(end.seconds).toBeCloseTo(seconds);
  expect(end.flown).toBeGreaterThan(far * 0.99);
  expect(end.flown).toBeLessThan(far * 1.01);
  expect(end.hardest).toBeLessThan(0.05 / seconds + 1e-6);
  // The last step is hardly faster than what comes after it.
  expect(end.lastSpeed).toBeLessThan(1000);
  // Half the way up it is over sooner, and before the field was there at once.
  expect(fly({ ending, speed: 50_000 }).seconds).toBeLessThan(seconds * 0.6);
  expect(fly({ ending, speed: 120 })).toMatchObject({
    seconds: 0.05,
    leaves: 120,
  });
});
it("comes to a goal at ordinary cruise with just the way it needs to brake", () => {
  const brake = cruiseBrakeM(200, REVERSE);
  for (const goalY of [10_000, 60_000, 250_000, 15_000_120]) {
    const end = fly({ y: 0, speed: 0, goalY });
    expect(end).toMatchObject({ reason: "Arrived", leaves: 200 });
    expect(goalY - end.y).toBeGreaterThan(brake * 0.95);
    expect(goalY - end.y).toBeLessThan(brake + 120);
    expect(end.hardest).toBeLessThan(0.05 / SPOOL_DOWN_SECONDS + 0.002);
  }
});
it("never flies through what stands in its way, however late it is seen", () => {
  const wall = { x: 0, y: 1e6, radius: 200, kind: "Traffic" },
    front = wall.y - wall.radius - 10;
  for (const seenAt of [1e9, 210_000, 120_000, 70_000, 30_000, 9_000, 500]) {
    const end = fly({
      y: 0,
      obstacles: (y) => (front - y < seenAt ? [wall] : []),
    });
    expect(end.reason).toBe("Traffic");
    expect(end.y).toBeLessThan(front);
    // Seen in time it is left at cruise with room to brake. Too late, it stands at once in front of it.
    if (seenAt >= 70_000)
      expect(front - end.y).toBeGreaterThan(cruiseBrakeM(200, REVERSE) * 0.95);
    else expect(front - end.y).toBeLessThan(1500);
    expect(end.leaves).toBe(seenAt >= 70_000 ? 200 : 0);
  }
});
it("permits escape and protects the world boundary", () => {
  const behind = { x: 0, y: -2, radius: 20, kind: "Traffic" };
  expect(transitStep(origin, course, 90, 0, 10, [behind]).y).toBe(10000);
  const end = fly({ y: 999_000_000 - 500_000 });
  expect(end.reason).toBe("System edge");
  expect(end.y).toBeLessThan(1e9 - 1000);
});
it("coasts at field speed during a held reading and still respects obstacles", () => {
  const hold = { hold: true };
  expect(
    transitStep(origin, { ...course, speed: 5000 }, 90, 0, 20, [], hold),
  ).toMatchObject({ speed: 5000, y: 250, reason: "" });
  expect(
    transitStep(
      origin,
      course,
      90,
      0,
      10,
      [{ x: 0, y: 3500, radius: 20, kind: "Traffic" }],
      hold,
    ),
  ).toMatchObject({ speed: 0, leaves: 0, reason: "Traffic", y: 3469 });
});
