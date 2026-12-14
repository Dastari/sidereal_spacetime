import { expect, it } from "vitest";
import { gridNeighbor, gridStep, revealOffset } from "./inventory-focus";

it("follows the facing edge of large footprints before reaching diagonally", () => {
  const cells = [
    { id: "diagonal", x: 3, y: 3, w: 1, h: 1 },
    { id: "aligned", x: 9, y: 2, w: 2, h: 3 },
    { id: "origin", x: 0, y: 0, w: 3, h: 3 },
    { id: "below", x: 1, y: 7, w: 1, h: 1 },
  ];
  const next = (from: string, code: string) =>
    gridNeighbor(cells, from, code)?.id;
  expect(next("origin", "ArrowRight")).toBe("aligned");
  expect(next("origin", "ArrowDown")).toBe("below");
  expect(next("below", "ArrowUp")).toBe("origin");
  expect(next("origin", "ArrowLeft")).toBe("origin");
  expect(next("aligned", "Home")).toBe("origin");
  expect(next("origin", "End")).toBe("below");
  expect(gridNeighbor([], "removed", "ArrowRight")).toBeUndefined();
});

it("moves one logical cell and reveals only the required part of a scrolled pane", () => {
  expect(gridStep(0, 2, 8, 5, "ArrowLeft")).toEqual({ x: 0, y: 2 });
  expect(gridStep(1, 1, 8, 5, "ArrowDown")).toEqual({ x: 1, y: 2 });
  expect(gridStep(2, 1, 8, 5, "End")).toEqual({ x: 7, y: 4 });
  expect(revealOffset(70, 60, 100, 50, 400)).toBe(50);
  expect(revealOffset(275, 60, 100, 50, 400)).toBe(235);
  expect(revealOffset(0, 60, 100, 50, 400)).toBe(0);
  expect(revealOffset(420, 200, 100, 50, 400)).toBe(400);
});
