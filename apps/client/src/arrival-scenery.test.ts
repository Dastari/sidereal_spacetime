import { test, expect } from "vitest";
import { arrivalReader } from "./arrival-scenery";
test("only one ordered crossing is staged and revocation drops the cached destination", () => {
  const read = arrivalReader();
  const pages = Array.from({ length: 6 }, (_, page) => ({
    page,
    startMicros: 5n,
    systemId: "next",
    x: 12,
    y: 0,
    mode: "drive",
    stations: [],
    gates: [],
    rocks:
      page === 2
        ? [{ id: "r", seed: 1, radius: 5, height: 0, x: 0, y: 0 }]
        : [],
    bodies: [],
  }));
  const rows = pages.slice(0, 1);
  const db = {
    ownArrivalScenery: { count: () => rows.length, iter: () => rows.values() },
  } as unknown as Parameters<typeof read>[0];
  expect(read(db)?.complete).toBe(false);
  rows.push(...pages.slice(2));
  expect(read(db)).toBeUndefined();
  rows.push(pages[1]!);
  const scene = read(db)!;
  expect(scene.complete).toBe(true);
  expect(scene.rocks.map((r) => r.id)).toEqual(["r"]);
  expect(read(db)).toBe(scene);
  rows[0] = { ...rows[0]!, startMicros: 6n };
  expect(read(db)).toBeUndefined();
  rows.length = 0;
  expect(read(db)).toBeUndefined();
});
