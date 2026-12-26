import { it, expect } from "vitest";
import { stellarPull } from "./stellar-gravity";
import { stepSystemSpace } from "./system-space";
const star = { x: 0, y: 0, radius: 72 };
it("Helion has a soft centre and edge and accelerates freely drifting bodies towards it before drift", () => {
  const source = {
    id: "ship",
    x: 6000,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    massKg: 130000,
    inertia: 100000,
    radius: 12,
    halfLength: 4,
  };
  const pull = (x: number) => stellarPull({ x, y: 0 }, [star]).ax;
  expect(pull(0)).toBe(0);
  expect(pull(72000)).toBe(0);
  expect(pull(71999)).toBeCloseTo(0, 8);
  expect(pull(-6000)).toBeCloseTo(-pull(6000));
  const step = stepSystemSpace([source], [], undefined, undefined, [star]);
  expect(step.bodies[0].vx).toBeCloseTo(pull(6000) * 0.05, 6);
  expect(step.bodies[0].x).toBeLessThan(source.x);
  expect(step.changedBodyIds).toEqual(["ship"]);
  expect(stepSystemSpace([source]).changedBodyIds).toEqual([]);
  // Not a ship that nobody flies (#1716).
  const left = stepSystemSpace(
    ...([[source], [], undefined, undefined, [star]] as const),
    new Set(["ship"]),
  );
  expect(left.bodies[0]).toMatchObject({ x: 6000, vx: 0 });
});
