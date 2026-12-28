import { it, expect } from "vitest";
import { entryBoxes, readyToPlay } from "./entry";
import { safeRect } from "../kit/phone/frame";
it("keeps the stage clear of the crew and version in either orientation", () => {
  for (const [w, h] of [
    [667, 375],
    [844, 390],
    [932, 430],
    [390, 844],
  ]) {
    const a = safeRect({ x: 0, y: 0, w, h }, 1),
      { list, stage, bar } = entryBoxes(a);
    if (w > h) expect(stage.x + 48 + 8).toBeLessThan(w / 2 - 36);
    expect(stage.w).toBeGreaterThan(220);
    expect(list.h).toBeGreaterThan(150);
    expect(
      stage.x >= list.x + list.w + 8 || stage.y + stage.h + 8 <= list.y,
    ).toBe(true);
    expect(bar.y).toBeGreaterThanOrEqual(list.y + list.h + 8);
  }
});
it("waits for confirmation of a selected character and handles a stale active id", () => {
  const crew = {
    kind: "character" as const,
    characters: ["one", "two"].map((id) => ({
      id,
      name: id,
      shipName: "Wren",
      look: {},
      appearance: {},
    })),
    limit: 3,
    activeId: "one",
    error: "",
  };
  expect(readyToPlay(crew, "one", false)).toBe(true);
  expect(readyToPlay(crew, "two", false)).toBe(false);
  expect(readyToPlay(crew, "one", true)).toBe(false);
  expect(readyToPlay({ ...crew, busy: "enter" }, "one", false)).toBe(false);
  expect(readyToPlay({ ...crew, characters: [] }, "one", false)).toBe(false);
});
