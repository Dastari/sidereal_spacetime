import { expect, test } from "vitest";
import { nameLines } from "./decal-art";

/** Every letter is 0.7 times as wide as it is high. */
const ctx = {
  font: "",
  measureText(text: string) {
    return { width: text.length * 70 };
  },
} as unknown as CanvasRenderingContext2D;

test("a name of two words takes two lines only where its letters get much larger", () => {
  // The board at the bow of a cutter is half as high as it is wide.
  expect(nameLines(ctx, 512, 256, "Long Watch")).toEqual(["LONG", "WATCH"]);
  // The boards on a roof are long and low.
  expect(nameLines(ctx, 512, 96, "Long Watch")).toEqual(["LONG WATCH"]);
  expect(nameLines(ctx, 512, 256, "Tipstaff")).toEqual(["TIPSTAFF"]);
});
