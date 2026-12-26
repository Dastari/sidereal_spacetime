import { expect, it } from "vitest";
import { ROCK_FORM, rockForm } from "./rock-form";

it("makes bulky rocks that fill their circle, and no two alike", () => {
  const n = 32,
    seen = new Set<string>(),
    circle = (Math.PI / 4) * n * n;
  for (let seed = 1; seed <= 120; seed++) {
    const cells = rockForm(seed * 7919, n);
    let far = 0,
      filled = 0;
    cells.forEach((there, k) => {
      if (!there) return;
      filled++;
      far = Math.max(
        far,
        Math.hypot((k % n) + 0.5 - n / 2, Math.floor(k / n) + 0.5 - n / 2),
      );
    });
    // Never outside of the circle that ships and scanners know, and as large as it.
    expect(far).toBeLessThan(n / 2);
    expect(far).toBeGreaterThan(0.85 * (n / 2));
    expect(filled / circle).toBeGreaterThan(ROCK_FORM.least - 0.02);
    expect(filled / circle).toBeLessThan(ROCK_FORM.most + 0.06);
    seen.add(cells.join(""));
  }
  expect(seen.size).toBe(120);
  expect(rockForm(5, n)).toEqual(rockForm(5, n));
});
