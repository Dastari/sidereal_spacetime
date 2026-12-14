import { it, expect } from "vitest";
import {
  displayStock,
  moveSample,
  rackState,
  fixtures,
  rackSocket,
  samples,
  type Fixture,
} from "./station-display";
it("moves one sample between compatible displays without changing its identity or duplicating it", () => {
  const id = displayStock.case[1]!;
  expect(moveSample(displayStock, "locker", id, 3)).toBe(displayStock);
  const taken = moveSample(displayStock, "case", id, -1);
  expect(taken.case[1]).toBeNull();
  expect(
    rackState(taken, "locker").items.find((i) => i.id === id)?.compatible,
  ).toBe(true);
  expect(moveSample(taken, "cubby", id, 4)).toBe(taken);
  for (const i of [-1, 2, 4, 2.1, NaN])
    expect(moveSample(taken, "locker", id, i)).toBe(taken);
  const placed = moveSample(taken, "locker", id, 3);
  expect(placed.locker[3]).toBe(id);
  expect(rackState(placed, "case").items.some((i) => i.id === id)).toBe(false);
  expect(
    Object.values(placed)
      .flat()
      .filter((v) => v === id),
  ).toHaveLength(1);
  expect(moveSample(placed, "case", "unknown", 1)).toBe(placed);
});
it("uses non-intersecting slots within a single two by half metre display", () => {
  const ids = Object.values(displayStock).flat().filter(Boolean);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(samples.map((x) => x.id)).size).toBe(samples.length);
  for (const fixture of Object.keys(fixtures) as Fixture[]) {
    const cells = displayStock[fixture].map((_, i) => rackSocket(fixture, i));
    expect(cells.length).toBe(fixtures[fixture].capacity);
    expect(() => rackSocket(fixture, cells.length)).toThrow();
    cells.forEach((c, i) => {
      expect(c.x - c.width / 2).toBeGreaterThan(0);
      expect(c.x + c.width / 2).toBeLessThan(2);
      expect(c.z - c.height / 2).toBeGreaterThan(0);
      expect(c.z + c.height / 2).toBeLessThan(2.5);
      expect(c.y + c.depth / 2).toBeLessThan(0.41);
      for (const d of cells.slice(i + 1))
        expect(
          Math.abs(c.x - d.x) > c.width || Math.abs(c.z - d.z) > c.height,
        ).toBe(true);
    });
  }
});
