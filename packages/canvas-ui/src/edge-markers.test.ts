import { expect, it } from "vitest";
import { aboveWords, markerBounds } from "./edge-markers";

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
