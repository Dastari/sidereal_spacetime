import { expect, test } from "vitest";
import {
  bite,
  breakLines,
  driftApart,
  groups,
  packCells,
  rockGrid,
  shareUnits,
  unpackCells,
} from "./rock-pieces";

const rocks = Array.from({ length: 40 }, (_, i) => ({
  seed: Math.imul(i + 1, 0x51ed27),
  radius: 5 + (i % 12),
}));

test("a rock comes apart into 2 to 4 whole parts that keep every cell but crumbs", () => {
  for (const { seed, radius } of rocks) {
    const grid = rockGrid(seed, radius),
      left = grid.solid.slice(),
      before = groups(left, grid.n);
    expect(before).toHaveLength(1);
    // A quarter has been eaten from one side.
    bite(left, grid.n, { x: 2, y: 1 }, { x: 0, y: 0 }, before[0]!.length / 4);
    const rock = {
        id: `sys:field:1:2:${seed}`,
        middle: { x: 0, y: 0 },
        size: 1,
        radiusM: radius,
      },
      parts = breakLines(left, grid.n, rock),
      cells = left.reduce((sum, cell) => sum + cell, 0);
    expect(parts.length, `${seed} ${radius}`).toBeGreaterThanOrEqual(2);
    expect(parts.length).toBeLessThanOrEqual(4);
    expect(new Set(parts.flat()).size).toBe(parts.flat().length);
    expect(parts.flat().length).toBeGreaterThan(cells * 0.85);
    for (const part of parts) {
      const alone = new Uint8Array(left.length);
      for (const k of part) alone[k] = left[k]!;
      expect(groups(alone, grid.n)).toHaveLength(1);
      expect(groups(alone, grid.n)[0]).toHaveLength(part.length);
      expect(unpackCells(packCells(alone), grid)).toEqual(alone);
    }
    const rest = driftApart(parts, grid.n, radius);
    for (const a of rest)
      for (const b of rest)
        if (a !== b)
          expect(
            Math.hypot(b.x + b.dx - a.x - a.dx, b.y + b.dy - a.y - a.dy),
          ).toBeGreaterThan(a.radius + b.radius + 0.5);
  }
});

test("shares of ore add up to exactly what there was", () => {
  for (const units of [0, 1, 7, 156, 999])
    for (const weights of [[1], [1, 1, 1], [97, 12, 55, 3], [0.2, 0.7]]) {
      const shares = shareUnits(units, weights);
      expect(shares.reduce((a, b) => a + b, 0)).toBe(units);
      expect(shares.every((share) => share >= 0)).toBe(true);
    }
});
