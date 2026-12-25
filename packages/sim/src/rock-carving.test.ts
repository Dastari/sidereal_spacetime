import { expect, test } from "vitest";
import { miningChunkDurationMicros } from "./mining";
import {
  cellSeconds,
  mayPart,
  nextCell,
  oreInCell,
  rockInside,
  solidParts,
} from "./rock-carving";
import { groups } from "./rock-pieces";

const R = 50,
  minerals = ["iron", "ice"];

test("whatever way a rock is carved, its cells give exactly the ore that it had", () => {
  for (const seed of [3, 11]) {
    const inside = rockInside(seed, R, minerals),
      { n, solid } = inside.grid,
      left = solid.slice(),
      total = [1801, 977],
      rest = [...total],
      got = [0, 0];
    // From one side and then from another, down to the last cell.
    for (let i = 0; left.includes(1); i++) {
      const turn = i < 300 ? 0 : i * 0.01,
        from = { x: 2 * Math.cos(turn), y: 2 * Math.sin(turn) },
        k = nextCell(left, n, from, { x: 0, y: 0 }, 2, 9);
      expect(left[k]).toBe(1);
      const v = inside.vein[k]!;
      if (v >= 0) {
        const units = oreInCell(inside, left, k, rest[v]!);
        rest[v]! -= units;
        got[v]! += units;
      }
      left[k] = 0;
    }
    expect(got).toEqual(total);
    // The core holds more than its share: a reason to go in.
    let deep = 0,
      cells = 0;
    inside.depth.forEach((depth, k) => {
      if (depth < 0.7) return;
      cells++;
      deep += inside.weight[k]!;
    });
    const sum = inside.weight.reduce((a, b) => a + b, 0);
    expect(deep / sum).toBeGreaterThan(
      (1.8 * cells) / solid.reduce((a, b) => a + b, 0),
    );
  }
});

test("a laser meets ore again and again on its way in, also in the core with its little crystal", () => {
  const ores = ["iron", "crystal", "ice"];
  for (const seed of [3, 11, 29, 83, 541]) {
    const inside = rockInside(seed, 90, ores),
      { n, solid } = inside.grid,
      left = solid.slice(),
      rest = [1000, 5, 2000];
    let empty = 0,
      longest = 0,
      k: number;
    while (
      (k = nextCell(left, n, { x: 0, y: 1.4 }, { x: 0, y: -2 }, 0.13, 9)) >= 0
    ) {
      const v = inside.vein[k]!,
        units = v < 0 ? 0 : oreInCell(inside, left, k, rest[v]!);
      if (units) rest[v]! -= units;
      empty = units ? 0 : empty + 1;
      longest = Math.max(longest, empty);
      left[k] = 0;
    }
    // Two medium lasers take about two cells in a second.
    expect(longest, `seed ${seed}`).toBeLessThan(100);
    expect(inside.vein.filter((v) => v === 1).length).toBeGreaterThan(20);
  }
});

test("a part that is cut off is never missed, and what is solid is just what is left", () => {
  const { grid } = rockInside(7, R, minerals),
    { n } = grid,
    left = grid.solid.slice(),
    aims = [0, 2.1, 4].map((a) => ({ x: Math.cos(a), y: Math.sin(a) }));
  let parted = 0,
    asked = 0;
  for (let i = 0; i < 400; i++) {
    const aim = aims[Math.floor(i / 140)]!,
      k = nextCell(
        left,
        n,
        { x: aim.x * 1.5, y: aim.y * 1.5 },
        { x: 0, y: 0 },
        0.18,
        3,
      );
    if (k < 0) continue;
    const before = groups(left, n).length;
    left[k] = 0;
    const more = groups(left, n).length > before;
    if (mayPart(left, n, k)) asked++;
    if (more) {
      parted++;
      expect(mayPart(left, n, k)).toBe(true);
    }
  }
  expect(parted).toBeGreaterThan(0);
  expect(asked).toBeLessThan(200);
  const all = solidParts(left, n, R, { minX: -R, maxX: R, minY: -R, maxY: R }),
    cell = (2 * R) / n,
    covered = new Uint8Array(n * n);
  for (const [a, , c] of all)
    for (let y = a![1]; y < c![1] - 0.1; y += cell)
      for (let x = a![0]; x < c![0] - 0.1; x += cell)
        covered[Math.round((y + R) / cell) * n + Math.round((x + R) / cell)]! +=
          1;
  expect([...covered]).toEqual([...left]);
});

test("gives ore no quicker than a rock that breaks, and takes longer for the core", () => {
  for (const rate of [0.4, 1.2, 3])
    expect(cellSeconds(rate, 0, 50)).toBeCloseTo(
      10 * (Number(miningChunkDurationMicros(rate, 1, 5)) / 1e6),
    );
  expect(cellSeconds(0.4, 1, 0)).toBeGreaterThan(2 * cellSeconds(0.4, 0, 0));
});
