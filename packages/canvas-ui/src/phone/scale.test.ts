import { expect, it } from "vitest";
import { pageScale } from "./scale";
it("leaves steering targets in place and enlarges open pages", () => {
  for (const s of [1, 1.25, 1.5]) {
    expect(pageScale(s, false)).toBe(1);
    expect(pageScale(s, true)).toBe(s);
  }
  expect(pageScale(0.75, true)).toBe(1);
});
