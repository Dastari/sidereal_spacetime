import { expect, it } from "vitest";
import {
  crossedArch,
  judgeCheckpoint,
  OPEN_CHECKPOINT,
} from "./station-checkpoint";

const armed = { weaponDrawn: true, wanted: true, permits: [] };
it("forbids nothing here, and says why where rules exist", () => {
  expect(judgeCheckpoint(OPEN_CHECKPOINT, armed)).toEqual({
    clear: true,
    reasons: [],
  });
  expect(
    judgeCheckpoint(
      [
        { rule: "no-drawn-weapon" },
        { rule: "not-wanted" },
        { rule: "permit", permit: "arms" },
      ],
      armed,
    ).reasons,
  ).toEqual(["weapon-drawn", "wanted", "no-permit"]);
});
it("scans once for each passage between the posts, either way", () => {
  const a = [0, 0] as const,
    b = [2, 0] as const;
  expect(crossedArch(a, b, [1, -0.1], [1, 0.1])).toBe(true);
  expect(crossedArch(a, b, [1, 0.1], [1, -0.1])).toBe(true);
  expect(crossedArch(a, b, [3, -0.1], [3, 0.1])).toBe(false);
  // Stopping on the line and going on is one passage.
  const steps = [-0.1, 0, 0.1].map((y) => [1, y] as const);
  expect(
    steps.slice(1).filter((p, i) => crossedArch(a, b, steps[i]!, p)),
  ).toHaveLength(1);
});
