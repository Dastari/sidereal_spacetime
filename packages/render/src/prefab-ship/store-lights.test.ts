import { expect, test } from "vitest";
import { barsLit, chargeBars, runningBar } from "./store-lights";

test("the bars burn from the bottom by the charge", () => {
  expect([1, 0.6, 0.25, 0.1, 0.01, 0].map((v) => barsLit(v, 6))).toEqual([
    6, 4, 2, 1, 1, 0,
  ]);
  // Up over the dark ones, then a rest, then again.
  const seen = [0, 0.5, 0.9, 1.5].map((s) => runningBar(s, 4, 6));
  expect(seen).toEqual([4, 5, undefined, undefined]);
  expect(runningBar(0, 6, 6)).toBeUndefined();
});

test("the bars of a model are found by their height", () => {
  // Two bars of two triangles each, the upper one first.
  const bar = (y: number) => [0, y, 0, 1, y, 0, 0, y + 0.03, 0, 1, y + 0.03, 0];
  const { indices, starts } = chargeBars(
    [...bar(0.6), ...bar(0.2)],
    [0, 1, 2, 1, 3, 2, 4, 5, 6, 5, 7, 6],
  );
  expect(starts).toEqual([0, 6, 12]);
  expect(Math.min(...indices.slice(0, 6))).toBe(4);
});
