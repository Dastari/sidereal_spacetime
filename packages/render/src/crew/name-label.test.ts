import { expect, it } from "vitest";
import { nameScale, NAME_PLATE, paintName } from "./name-label";

it("keeps a name readable from the usual height and drops it from far away", () => {
  const letters = (px: number) =>
    nameScale(px) * (46 / NAME_PLATE.py) * NAME_PLATE.height * px;
  // A metre is 25 page pixels at 1280x720 and 43 on a phone.
  for (const px of [25, 43]) expect(letters(px)).toBeCloseTo(14);
  expect(nameScale(400)).toBe(1);
  expect(nameScale(4)).toBe(0);
});

it("puts the name on a plate of its own width and shortens a long one", () => {
  const said: string[] = [],
    arcs: number[] = [];
  const g = {
    measureText: (t: string) => ({ width: t.length * 24 }),
    fillText: (t: string) => said.push(t),
    arc: (x: number) => arcs.push(x),
    ...{ clearRect() {}, beginPath() {}, closePath() {}, fill() {} },
  } as unknown as CanvasRenderingContext2D;
  expect(paintName(g, "Flight A", "#fff")).toBe((8 * 24 + 56) / NAME_PLATE.px);
  expect(said).toEqual(["FLIGHT A"]);
  expect(arcs[1]! - arcs[0]!).toBe(8 * 24);
  paintName(g, "A name that is far too long for a plate", "#fff");
  expect(said[1]).toMatch(/^A NAME THAT .*[^…]…$/);
});
