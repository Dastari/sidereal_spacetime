import { expect, test } from "vitest";
import { bite, rockGrid, rockKind } from "@sidereal/sim/rock-pieces";
import { rockColumns } from "@sidereal/sim/rock-shape";
import { caveEdge, caveFields, type CavePlan } from "./cave";
import { buildRock, type RockLook } from "./rock";

/** How far from the edge of its cells a look may draw the skin, in cells. */
test.each([
  ["facets", 1.6],
  ["geode", 1.6],
  ["strata", 3],
  ["shards", 3],
] as [RockLook, number][])(
  "%s: at the height of the ships the skin of a cut rock lies at the edge of its cells",
  (look, most) => {
    const R = 11,
      { n, solid } = rockGrid(2, R),
      { ore, pit } = rockColumns({
        ...rockKind(2),
        ...{ resolution: n, mineral: "iron" },
      }),
      left = solid.slice();
    for (let i = 0; i < 6; i++)
      bite(left, n, { x: 0.1, y: -1.5 }, { x: 0, y: 0 }, 14);
    const data = buildRock({
        ...{ look, seed: 5, n, radius: R, solid, left, pit, step: 0.7 },
        ...{ host: "iron", veins: [{ mineral: "iron", mask: ore }] },
      }),
      cell = (2 * R) / n,
      there = (x: number, z: number) => {
        const i = Math.floor(((x + R) * n) / (2 * R)),
          j = Math.floor(((R - z) * n) / (2 * R));
        return i >= 0 && j >= 0 && i < n && j < n && !!left[j * n + i];
      };
    let near = 0,
      all = 0;
    for (let i = 0; i < data.positions.length; i += 3) {
      const [x, y, z] = data.positions.subarray(i, i + 3);
      if (Math.abs(y!) > 0.35) continue;
      all++;
      // Rock and open space both lie near the skin.
      const seen = new Set<boolean>();
      for (let a = 0; a < 16; a++)
        for (const far of [0.5, 1, most])
          seen.add(
            there(
              x! + Math.cos((a * Math.PI) / 8) * far * cell,
              z! + Math.sin((a * Math.PI) / 8) * far * cell,
            ),
          );
      if (seen.size === 2) near++;
    }
    expect(all).toBeGreaterThan(40);
    expect(near / all).toBeGreaterThan(0.93);
    expect(data.normals.some(Number.isNaN)).toBe(false);
  },
);

const plan: CavePlan = {
  ...{ seed: 3, stone: "none", cut: 6, dents: [], seams: [] },
  body: [{ x: 0, y: 0, r: 120, tall: 0.6 }],
  hollows: [
    {
      at: [
        { x: 0, y: -140, r: 25, up: 20, down: 16 },
        { x: 0, y: -40, r: 25, up: 20, down: 16 },
        { x: 30, y: 20, r: 40, up: 28, down: 18 },
      ],
    },
  ],
};
test("a way into a giant asteroid is nowhere narrower than on its plan, and its walls are one line", () => {
  const { hollow } = caveFields(plan);
  for (let y = -130; y < -45; y += 3)
    for (const side of [-1, 1])
      expect(hollow(side * 24.5, 0, -y)).toBeGreaterThan(0);
  for (let a = 0; a < 6.28; a += 0.1)
    expect(
      hollow(30 + 39 * Math.cos(a), 0, -(20 + 39 * Math.sin(a))),
    ).toBeGreaterThan(0);
  const lines = caveEdge(plan, 0);
  expect(lines).toHaveLength(1);
  expect(lines[0]!.closed).toBe(true);
  for (const p of lines[0]!.at) {
    expect(Math.abs(hollow(p.x, 0, -p.y))).toBeLessThan(0.8);
    expect(hollow(p.x + 2 * p.nx, 0, -(p.y + 2 * p.ny))).toBeLessThan(0.5);
  }
});
