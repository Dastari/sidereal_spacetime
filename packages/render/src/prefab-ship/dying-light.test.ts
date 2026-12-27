import { expect, test } from "vitest";
import { dyingLight, litAfter } from "./dying-light";

test("the light of a lost ship coughs, never strobes, and is out before its core goes", () => {
  const starts: number[] = [];
  let lit = true;
  for (let ms = 0; ms < 4000; ms += 5) {
    const next = litAfter("lost", ms);
    if (next && !lit) starts.push(ms);
    lit = next;
    if (ms >= 2000) expect(next).toBe(false);
  }
  expect(starts.length).toBeGreaterThan(1);
  // Three flashes in one second at the most.
  for (const at of starts)
    expect(starts.filter((t) => t >= at && t < at + 1000).length).toBeLessThan(
      4,
    );
});

test("a wreck that is met lies in the dark, and power that comes back lights the ship at once", () => {
  const met = dyingLight();
  for (const now of [5000, 5100, 5350]) expect(met("lost", now)).toBe(false);
  const ship = dyingLight();
  expect(ship(undefined, 0)).toBe(true);
  expect(ship("dark", 1000)).toBe(true);
  expect(ship("dark", 1150)).toBe(false);
  expect(ship("dark", 1400)).toBe(true);
  expect(ship("dark", 9000)).toBe(false);
  // Shot to pieces while it lay without power.
  expect(ship("lost", 9100)).toBe(false);
  expect(ship("lost", 9500)).toBe(false);
  expect(ship(undefined, 9600)).toBe(true);
  // Without flicker for whoever asked for less motion.
  expect(ship("lost", 9700, true)).toBe(false);
});
