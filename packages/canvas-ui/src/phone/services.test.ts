import { it, expect } from "vitest";
import { talkBoxes } from "./services";
it("keeps replies clear of the speaker, including offers with many choices", () => {
  for (const [w, h] of [
    [615, 293],
    [354, 722],
    [748, 308],
  ]) {
    const l = talkBoxes({ x: 28, y: 72, w, h }, 8);
    expect(l.choices.h).toBeGreaterThan(56);
    expect(l.text.h).toBeGreaterThan(100);
    expect(
      l.text.x + l.text.w <= l.choices.x || l.text.y + l.text.h <= l.choices.y,
    ).toBe(true);
    expect(l.choices.y + l.choices.h).toBe(72 + h);
  }
});
