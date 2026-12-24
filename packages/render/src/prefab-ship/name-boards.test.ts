import { expect, test } from "vitest";
import { nameWindow, ownName } from "./name-boards";

test("a ship has its own name where it is not the design's old or new one", () => {
  const wren = { id: "fed.s.wren", name: "Wren" };
  for (const name of ["Wren", "Teal", "", undefined])
    expect(ownName(name, wren)).toBeUndefined();
  expect(ownName(" Late Again ", wren)).toBe("Late Again");
});

test("a word keeps its shape on wide and on less wide marks and stays inside them", () => {
  for (const drawn of [
    { size: 49, width: 90 },
    { size: 30, width: 471 },
  ])
    for (const aspect of [2, 4.5, 12]) {
      const { u, v } = nameWindow(drawn, aspect);
      expect((u * 512) / (v * 64)).toBeCloseTo(aspect);
      expect(drawn.width).toBeLessThanOrEqual(u * 512 * 0.9201);
      expect(drawn.size).toBeLessThanOrEqual(v * 64 * 0.7801);
    }
});
