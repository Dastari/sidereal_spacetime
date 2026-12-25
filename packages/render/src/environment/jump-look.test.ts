import { expect, it } from "vitest";
import { jumpLook, type JumpMoment } from "./jump-look";

const ship = { length: 19.5, width: 9 },
  phases = [
    ["build-up", 3.1, 0],
    ["travel", 12, 3.1],
    ["exit", 1.5, 15.1],
  ] as const;

it.each([false, true])(
  "lets the walls run on from phase to phase without a cut (less motion: %s)",
  (calm) => {
    let last = jumpLook(
        { phase: "build-up", elapsed: 0, length: 3.1, ship },
        120,
        calm,
      ),
      now = last;
    for (const [phase, length, before] of phases) {
      for (let elapsed = 0; elapsed <= length; elapsed += 1 / 60) {
        const moment: JumpMoment = { phase, elapsed, length, before, ship };
        now = jumpLook(moment, 120, calm);
        // At most two pictures' worth of the way in one.
        const run = now.travelled - last.travelled;
        expect(run).toBeGreaterThanOrEqual(0);
        expect(run).toBeLessThan((calm ? 14 : 260) / 25);
        last = now;
      }
    }
  },
);
