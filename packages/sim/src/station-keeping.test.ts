import { expect, test } from "vitest";
import { STATION_KEEPING, stationKeepingKick } from "./station-keeping";

const berth = { x: 850, y: 0, heading: 0 };
function run(
  start: Partial<Parameters<typeof stationKeepingKick>[0]>,
  seconds: number,
) {
  let m = { ...berth, vx: 0, vy: 0, omega: 0, ...start };
  let fastest = 0;
  for (let i = 0; i < seconds * 20; i++) {
    m = { ...m, ...stationKeepingKick(m, berth) };
    m.x += m.vx * 0.05;
    m.y += m.vy * 0.05;
    m.heading += m.omega * 0.05;
    fastest = Math.max(fastest, Math.hypot(m.vx, m.vy));
  }
  return { ...m, fastest };
}
test("a resting platform at its berth needs no correction", () => {
  expect(
    stationKeepingKick({ ...berth, vx: 0, vy: 0, omega: 0 }, berth),
  ).toEqual({ vx: 0, vy: 0, omega: 0 });
});
test("a shoved, spinning platform settles back at the berth", () => {
  const m = run({ vx: 6, vy: -3, omega: 2 }, 60);
  expect(Math.hypot(m.x - 850, m.y)).toBeLessThan(0.05);
  expect(Math.hypot(m.vx, m.vy)).toBeLessThan(0.02);
  expect(m.omega).toBeCloseTo(0, 2);
  expect(Math.sin(m.heading)).toBeCloseTo(0, 1);
});
test("return speed is capped inside the leash", () => {
  expect(run({ x: 1850 }, 30).fastest).toBeCloseTo(
    STATION_KEEPING.returnSpeedMps,
  );
});
test("a distant platform stops where it is", () => {
  const m = run({ x: 600231, y: 554967, vx: 0.5, vy: -20.7, omega: -2.87 }, 30);
  expect(m).toMatchObject({ vx: 0, vy: 0 });
  expect(Math.hypot(m.x - 600231, m.y - 554967)).toBeLessThan(120);
  expect(Math.abs(m.omega)).toBeLessThanOrEqual(
    STATION_KEEPING.returnTurnRadps,
  );
  expect(m.fastest).toBeLessThan(20.8);
});
