import { expect, test } from "vitest";
import { STATION_KEEPING, stationKeepingDesired } from "./station-keeping";

const berth = { x: 850, y: 0, heading: 0 };
const at = (row: object) => ({ ...berth, vx: 0, vy: 0, omega: 0, ...row });
test("a resting platform at its berth requests no motion", () => {
  expect(stationKeepingDesired(at({}), berth)).toEqual({
    vx: 0,
    vy: 0,
    angularVelocity: 0,
  });
});
test("guidance only requests motion; it never sets velocity", () => {
  const motion = at({ x: 900, vx: 6, omega: 2 });
  const before = { ...motion };
  const desired = stationKeepingDesired(motion, berth);
  expect(motion).toEqual(before);
  expect(desired.vx).toBeLessThan(0);
  expect(desired.vy).toBe(0);
  expect(Object.keys(desired).sort()).toEqual(["angularVelocity", "vx", "vy"]);
});
test("return speed and turn rate are capped inside the leash", () => {
  const d = stationKeepingDesired(at({ x: 1850, heading: 3 }), berth);
  expect(Math.hypot(d.vx, d.vy)).toBeCloseTo(STATION_KEEPING.returnSpeedMps);
  expect(Math.abs(d.angularVelocity!)).toBe(STATION_KEEPING.returnTurnRadps);
});
test("a distant platform asks only to brake where it is", () => {
  const d = stationKeepingDesired(
    at({ x: 600231, y: 554967, vx: 0.5, vy: -20.7 }),
    berth,
  );
  expect(d).toMatchObject({ vx: 0, vy: 0 });
});
