import { expect, test } from "vitest";
import { deckGeometryCache } from "./deck-geometry-cache";
test("a second pass over 200 decks reuses their plans, evicting only the cold ones on overflow", () => {
  const cache = deckGeometryCache<{ size: number }>((r) => r.size);
  const plans = Array.from({ length: 200 }, () => ({ size: 100000 }));
  plans.forEach((p, i) => cache.set(String(i), p));
  plans.forEach((p, i) => expect(cache.get(String(i))).toBe(p));
  cache.get("0");
  for (let i = 200; i <= 256; i++) cache.set(String(i), { size: 1 });
  expect(cache.get("0")).toBe(plans[0]);
  expect(cache.get("1")).toBeUndefined();
  expect(cache.get("2")).toBe(plans[2]);
});
test("refit releases the old plan's budget, a single oversized deck cannot evict the fleet", () => {
  const cache = deckGeometryCache<{ size: number }>((r) => r.size, 10, 100);
  cache.set("A", { size: 90 });
  cache.set("A", { size: 20 });
  cache.set("B", { size: 80 });
  cache.set("C", { size: 101 });
  expect(cache.get("C")).toBeUndefined();
  expect(cache.get("A")?.size).toBe(20);
  cache.set("D", { size: 5 });
  expect(cache.get("B")).toBeUndefined();
  expect(cache.get("A")?.size).toBe(20);
  cache.clear();
  expect(cache.get("A")).toBeUndefined();
});
