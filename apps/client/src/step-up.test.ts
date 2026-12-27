import { expect, test } from "vitest";
import type { TipBox } from "./object-tip";
import { createStepUp, wayToStand } from "./step-up";

const LOCKER: TipBox = [1, -0.5, 0, 1.6, 0.5, 1.9],
  CRATE: TipBox = [1, -0.5, 0, 1.6, 0.5, 0.6];

test("one steps back from doors that swing out, and up to a low crate", () => {
  // Pressed against it: the leaf would go through the body.
  expect(wayToStand(LOCKER, { x: 0.7, y: 0 })!.dx).toBeCloseTo(-0.56);
  expect(wayToStand(LOCKER, { x: 0.1, y: 0 })).toBeUndefined();
  expect(wayToStand(CRATE, { x: 0, y: 0 })!.dx).toBeCloseTo(0.36);
  // Beside the door: before its middle.
  expect(wayToStand(LOCKER, { x: 0.1, y: 0.4 })!.dy).toBeCloseTo(-0.32);
  // Not across a room, and not when it is inside of the outline.
  expect(wayToStand(CRATE, { x: -1, y: 0 })).toBeUndefined();
  expect(wayToStand(CRATE, { x: 1.2, y: 0 })).toBeUndefined();
});

test("the step is as long as it says, and a key of the player ends it", () => {
  const step = createStepUp(),
    still = { dx: 0, dy: 0 };
  const open = { kind: "container", id: "c" } as const;
  const ms = step.begin(open, LOCKER, { x: 0.7, y: 0 }, 4.8);
  let x = 0;
  for (let i = 0; i < 40; i++) x += step.steer(still).dx * 4.8 * 0.05;
  expect(x).toBeCloseTo(-0.56);
  expect(ms).toBeLessThan(500);
  step.begin(open, LOCKER, { x: 0.7, y: 0 }, 4.8);
  expect(step.steer({ dx: 0, dy: 1 })).toEqual({ dx: 0, dy: 1 });
  expect(step.steer(still)).toEqual(still);
  // A lever is reached from anywhere.
  expect(
    step.begin(
      { kind: "door", id: "d" } as never,
      LOCKER,
      { x: 0.7, y: 0 },
      4.8,
    ),
  ).toBe(0);
});
