import { expect, it } from "vitest";
import { overlaps } from "./layout";
import { aboveWords, edgeLayout, markerBounds } from "./edge-markers";

it("lifts the mark of a quest over what the person under it says", () => {
  const mark = { x: 640, y: 380, label: "Go here" },
    said = { x: 535, y: 350, w: 208, h: 58 },
    second = { x: 560, y: 290, w: 160, h: 50 };
  // Nobody speaks, or somebody else does.
  expect(aboveWords(mark, [])).toBe(380);
  expect(aboveWords(mark, [{ ...said, x: 100 }])).toBe(380);
  for (const words of [[said], [second, said]]) {
    const seen = markerBounds({ ...mark, y: aboveWords(mark, words) });
    for (const r of words) expect(seen.y + seen.h).toBeLessThanOrEqual(r.y);
  }
});

it("steps aside where the column has no free height", () => {
  const mark = {
      ...{ kind: "objective" as const, dx: -400, dy: 300 },
      ...{ distance: 2e6, label: "Station" },
    },
    [free] = edgeLayout(900, 540, [mark]);
  // Readings, and the rows of a weapon under them.
  const taken = [
      { x: 0, y: 0, w: 330, h: 230 },
      { x: 0, y: 260, w: 268, h: 280 },
      { x: 288, y: 370, w: 390, h: 170 },
    ],
    [at] = edgeLayout(900, 540, [mark], taken);
  expect(taken.some((r) => overlaps(r, markerBounds(free!)))).toBe(true);
  for (const r of taken) expect(overlaps(r, markerBounds(at!))).toBe(false);
});
