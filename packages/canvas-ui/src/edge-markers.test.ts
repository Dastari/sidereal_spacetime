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

it("stands beside a column of instruments that leaves no height, and never on the own ship", () => {
  const card = { x: 12, y: 12, w: 330, h: 200 },
    ship = { x: 22, y: 270, w: 246, h: 256 },
    mark = (dy: number) =>
      edgeLayout(
        960,
        540,
        [{ kind: "objective", dx: -250, dy, distance: 297, lines: ["Bise"] }],
        [card, ship],
      )[0]!;
  for (const dy of [-112, -40, 0, 40]) {
    const at = mark(dy),
      box = markerBounds(at);
    for (const r of [card, ship]) expect(overlaps(box, r)).toBe(false);
    expect(Math.hypot(at.x - 480, at.y - 270)).toBeGreaterThan(84);
  }
});
