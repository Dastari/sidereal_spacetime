import { expect, test } from "vitest";
import { bite, rockGrid, rockKind } from "@sidereal/sim/rock-pieces";
import { rockColumns } from "@sidereal/sim/rock-shape";
import { buildRock, type RockLook, type RockVolume } from "./rock";

/** How deep in its cells a look may draw the skin, for dents. Outside of them it is never more than two. */
test.each([
  ["facets", 2],
  ["geode", 2.5],
] as [RockLook, number][])(
  "%s: at the height of the ships the skin of a cut rock lies at the edge of its cells",
  (look, most) => {
    const R = 11,
      { n, solid } = rockGrid(2, R),
      { ore } = rockColumns({
        ...rockKind(2),
        ...{ resolution: n, mineral: "iron" },
      }),
      left = solid.slice();
    for (let i = 0; i < 6; i++)
      bite(left, n, { x: 0.1, y: -1.5 }, { x: 0, y: 0 }, 14);
    const data = buildRock({
        ...{ look, seed: 5, n, radius: R, solid, left, step: 0.7 },
        ...{ host: "iron", veins: [{ mineral: "iron", mask: ore }] },
      }),
      cell = (2 * R) / n,
      there = (x: number, z: number) => {
        const i = Math.floor(((x + R) * n) / (2 * R)),
          j = Math.floor(((R - z) * n) / (2 * R));
        return i >= 0 && j >= 0 && i < n && j < n && !!left[j * n + i];
      };
    let near = 0,
      outside = 0,
      all = 0;
    for (let i = 0; i < data.positions.length; i += 3) {
      const [x, y, z] = data.positions.subarray(i, i + 3);
      if (Math.abs(y!) > 0.35) continue;
      all++;
      const around = (...way: number[]) =>
          way.flatMap((far) =>
            Array.from({ length: 16 }, (_, a) =>
              there(
                x! + Math.cos((a * Math.PI) / 8) * far * cell,
                z! + Math.sin((a * Math.PI) / 8) * far * cell,
              ),
            ),
          ),
        // Rock and open space both lie near the skin.
        seen = around(0.5, 1, most);
      if (seen.includes(true) && seen.includes(false)) near++;
      // Nobody flies into rock that is drawn where there is none.
      if (!there(x!, z!) && !around(0.5, 1, 1.5, 2).includes(true)) outside++;
    }
    expect(all).toBeGreaterThan(40);
    expect(near / all).toBeGreaterThan(0.93);
    expect(outside).toBe(0);
    expect(data.normals.some(Number.isNaN)).toBe(false);
  },
);

test("parts of a carved rock that are made alone meet like the whole one", () => {
  const R = 11,
    { n, solid } = rockGrid(2, R),
    left = solid.slice();
  for (let i = 0; i < 6; i++)
    bite(left, n, { x: 0.1, y: -1.5 }, { x: 0, y: 0 }, 14);
  const rock: RockVolume = {
      ...{ look: "geode", seed: 5, n, radius: R, solid, left, step: 0.9 },
      ...{ host: "iron", veins: [] },
    },
    whole = buildRock(rock).indices.length,
    edges = new Map<string, number>();
  let sum = 0;
  for (let z = -18; z < 18; z += 9)
    for (let x = -18; x < 18; x += 9) {
      const { positions: p, indices } = buildRock(rock, [x, z, x + 9, z + 9]),
        id = (i: number) => p.subarray(3 * i, 3 * i + 3).join();
      sum += indices.length;
      for (let t = 0; t < indices.length; t++) {
        const next = t % 3 === 2 ? t - 2 : t + 1,
          name = [id(indices[t]!), id(indices[next]!)].sort().join("/");
        edges.set(name, (edges.get(name) ?? 0) + 1);
      }
    }
  expect(Math.abs(sum - whole) / whole).toBeLessThan(0.02);
  // Every edge has a triangle on both of its sides.
  expect([...edges.values()].filter((count) => count % 2).length).toBe(0);
});
