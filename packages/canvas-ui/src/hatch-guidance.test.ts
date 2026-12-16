import { it, expect } from "vitest";
import { hatchRevision, hatchLayout } from "./hatch-guidance";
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
