import { expect, it } from "vitest";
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

it("reserves space for the direction alone at the edge of the screen", () => {
  const [mark] = edgeLayout(960, 540, [
    {
      kind: "objective",
      label: "To the General store",
      waypoint: true,
      dx: 1000,
      dy: 0,
      distance: 139,
    },
  ]);
  const box = markerBounds(mark!);
  expect(box.w).toBeGreaterThan(160);
  expect(box.x + box.w).toBeLessThan(960);
  expect(box.h).toBe(markerBounds({ x: 0, y: 0 }).h);
});
