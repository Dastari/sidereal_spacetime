import { expect, test } from "vitest";
import { createDeveloperFlight, FARTHEST_M, NEAREST_M } from "./flight";

const start = {
  x: 1000,
  y: 500,
  z: 0,
  // Behind a ship that flies up the screen.
  alpha: Math.PI / 2,
  beta: 0.9,
  halfExtent: 10,
};
const run = (flight: ReturnType<typeof createDeveloperFlight>, seconds = 2) => {
  for (let t = 0; t < seconds; t += 0.02) flight.step(0.02);
  return flight.pose;
};

test("keys move along the screen, faster from far away", () => {
  const near = createDeveloperFlight(start),
    far = createDeveloperFlight({ ...start, halfExtent: 1000 });
  for (const flight of [near, far]) flight.held.add("forward");
  const a = run(near, 1),
    b = run(far, 1);
  expect(a.x).toBeCloseTo(1000, 3);
  expect(a.y).toBeGreaterThan(505);
  expect((b.y - 500) / (a.y - 500)).toBeCloseTo(100, 0);
  near.held.clear();
  near.held.add("right");
  expect(run(near, 1).x).toBeGreaterThan(1005);
});
test("zoom keeps what is under the pointer and has two ends", () => {
  const flight = createDeveloperFlight(start);
  flight.zoom(0.5, { x: 1010, y: 500 });
  expect(flight.goal).toMatchObject({ x: 1005, y: 500, halfExtent: 5 });
  flight.zoom(1e-9);
  expect(flight.goal.halfExtent).toBe(NEAREST_M);
  flight.zoom(1e12);
  expect(run(flight).halfExtent).toBeCloseTo(FARTHEST_M, -3);
});
test("a near place is reached smoothly, a far one at once", () => {
  const flight = createDeveloperFlight(start);
  flight.goTo({ x: 1020 });
  expect(flight.pose.x).toBe(1000);
  expect(run(flight).x).toBeCloseTo(1020, 3);
  flight.goTo({ x: 9_000_000, halfExtent: 40 });
  expect(flight.pose).toMatchObject({ x: 9_000_000, halfExtent: 40 });
  const calm = createDeveloperFlight(start, () => true);
  calm.goTo({ x: 1020 });
  expect(calm.pose.x).toBe(1020);
});
test("following holds a moving thing until somebody steers", () => {
  const flight = createDeveloperFlight(start);
  let x = 1000;
  flight.follow(() => ({ x: (x += 5), y: 500 }));
  run(flight, 1);
  expect(flight.pose.x).toBeCloseTo(x, 6);
  flight.held.add("back");
  flight.step(0.02);
  expect(flight.following).toBe(false);
});
test("the view never turns upside down", () => {
  const flight = createDeveloperFlight(start);
  flight.turn(0, 9);
  expect(flight.pose.beta).toBeLessThan(Math.PI / 2);
  flight.turn(0, -9);
  expect(flight.pose.beta).toBeGreaterThan(0);
});
test("a planet is looked at in its depth, and away from it ships are in view again", () => {
  const flight = createDeveloperFlight(start);
  flight.goTo({ x: 90_000, y: 500, z: -4000, halfExtent: 3000 });
  flight.held.add("nearer");
  expect(run(flight, 0.5).z).toBe(-4000);
  flight.held.clear();
  flight.held.add("right");
  expect(run(flight, 6).z).toBeCloseTo(0, 0);
  // The upper deck of a station is not deep.
  flight.goTo({ x: 0, y: 0, z: 8, halfExtent: 20 });
  expect(run(flight, 6).z).toBe(8);
});
