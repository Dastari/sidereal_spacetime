import { expect, it } from "vitest";
import { areaNoisePixels } from "./area-noise";

it("clouds repeat without a seam and have no upright and level edges", () => {
  const n = 128,
    pixels = areaNoisePixels(n);
  for (const part of [0, 1]) {
    const at = (x: number, y: number) =>
      pixels[(((y + n) % n) * n + ((x + n) % n)) * 4 + part]!;
    // How much the picture turns from one point to the next, over the seam and in the middle.
    const bend = (x: number) => {
      let sum = 0;
      for (let y = 0; y < n; y++)
        sum +=
          Math.abs(at(x - 1, y) - 2 * at(x, y) + at(x + 1, y)) +
          Math.abs(at(y, x - 1) - 2 * at(y, x) + at(y, x + 1));
      return sum;
    };
    expect(bend(0)).toBeLessThan(1.5 * bend(n / 2));
    // Steep places: 1 when all slopes go along the sides of the picture, -1 when all go between them.
    let along = 0,
      all = 0;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const dx = at(x + 2, y) - at(x - 2, y),
          dy = at(x, y + 2) - at(x, y - 2),
          steep = dx * dx + dy * dy;
        along += steep * Math.cos(4 * Math.atan2(dy, dx));
        all += steep;
      }
    expect(Math.abs(along / all)).toBeLessThan(0.06);
  }
});
