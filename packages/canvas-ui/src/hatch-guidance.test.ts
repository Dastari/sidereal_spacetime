import { it, expect } from "vitest";
import { hatchHighlight, hatchRevision, hatchLayout } from "./hatch-guidance";
const cue = { x: 600, y: 300, dx: -30, dy: 40, status: "Locked" };
it("places the approach on the outward side of a rotated hatch at HUD scale", () => {
  expect(hatchLayout(cue, 1.5, 600, 400)).toMatchObject({
    x: 400,
    y: 200,
    dx: -0.6,
    dy: 0.8,
  });
  expect(hatchLayout({ ...cue, x: -2 }, 1, 900, 400)).toBeUndefined();
  expect(hatchLayout({ ...cue, dx: 0, dy: 0 }, 1, 900, 400)).toBeUndefined();
});
it("repaints for movement, lock changes or removal but ignores subpixel jitter", () => {
  const key = hatchRevision([cue]);
  expect(hatchRevision([{ ...cue, x: 600.1 }])).toBe(key);
  for (const rows of [[], [{ ...cue, x: 603 }], [{ ...cue, status: "Open" }]])
    expect(hatchRevision(rows)).not.toBe(key);
});

it("sweeps from far to near and completes on the hatch before repeating", () => {
  const peaks = [210, 430, 650, 870];
  for (const [step, ms] of peaks.entries()) {
    for (const index of [2, 1, 0, -1]) {
      const intensity = index === 2 - step ? 1 : 0;
      expect(hatchHighlight(index, ms)).toBe(intensity);
      expect(hatchHighlight(index, ms + 1200)).toBe(intensity);
      expect(hatchHighlight(index, 0)).toBe(0);
    }
  }
});
