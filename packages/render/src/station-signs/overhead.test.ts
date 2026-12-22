import { expect, it } from "vitest";
import { signHides, type SignCover } from "./overhead";

const cover: SignCover = { at: [10, 10], facing: 0, width: 8, height: 2 };

it("gives way only to people it really hides from the camera", () => {
  // In front of it, right under it, behind it, and far behind.
  expect(signHides(cover, [10, 8])).toBe(false);
  expect(signHides(cover, [10, 10.5])).toBe(false);
  expect(signHides(cover, [10, 13])).toBe(true);
  expect(signHides(cover, [10, 18])).toBe(false);
  // Beside it.
  expect(signHides(cover, [16, 13])).toBe(false);
});
it("turns with the camera", () => {
  const east = { ...cover, facing: 1 as const };
  expect(signHides(east, [13, 10])).toBe(true);
  expect(signHides(east, [10, 13])).toBe(false);
});
