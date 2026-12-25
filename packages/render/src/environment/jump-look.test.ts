import { expect, it } from "vitest";
import { jumpLook, type JumpMoment } from "./jump-look";

const ship = { length: 19.5, width: 9 },
  phases = [
    ["build-up", 3.1, 0],
    ["travel", 12, 3.1],
    ["exit", 1.5, 15.1],
  ] as const;

it.each([false, true])(
  "lets planets fade and the walls run on without a cut (less motion: %s)",
  (calm) => {
    let last = jumpLook(
        { phase: "build-up", elapsed: 0, length: 3.1, ship },
        120,
        calm,
      ),
      now = last;
    expect(last.over).toBe(0);
    for (const [phase, length, before] of phases) {
      for (let elapsed = 0; elapsed <= length; elapsed += 1 / 60) {
        const moment: JumpMoment = { phase, elapsed, length, before, ship };
        now = jumpLook(moment, 120, calm);
        expect(Math.abs(now.over - last.over)).toBeLessThan(0.06);
        // At most two pictures' worth of the way in one.
        const run = now.travelled - last.travelled;
        expect(run).toBeGreaterThanOrEqual(0);
        expect(run).toBeLessThan((calm ? 14 : 260) / 25);
        last = now;
      }
      if (phase === "travel") expect(now.over).toBe(1);
      // No planet stands before the open mouth when the ship starts.
      if (phase === "build-up" && !calm) expect(now.over).toBe(1);
    }
    expect(now.over).toBeLessThan(0.01);
  },
);
