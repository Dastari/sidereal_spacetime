import { expect, test } from "vitest";
import { skillAim } from "./skill-aim";

test("a skill at the helm goes where the player means, with any device", () => {
  const helm = { x: 100, y: 50, heading: Math.PI / 2 },
    // The bow looks to -x, so this lies to starboard.
    target = { x: 100, y: 90 },
    starboard = -Math.PI / 2,
    ask = (mouse: boolean, aimed: boolean, pointer: number, chosen = true) =>
      skillAim({
        mouse,
        aimed,
        helm,
        target: chosen ? target : undefined,
        heading: (pointed) => (pointed ? pointer : 0.3),
      });
  // The mouse is exact. A tap or a press without aiming means the target.
  expect(ask(true, false, 1)).toBe(1);
  expect(ask(false, false, 1)).toBeCloseTo(starboard);
  expect(ask(false, false, 1, false)).toBe(0.3);
  // A stick that points about there means it too, but not one that points elsewhere.
  expect(ask(false, true, starboard + 0.4)).toBeCloseTo(starboard);
  expect(ask(false, true, 1)).toBe(1);
});
