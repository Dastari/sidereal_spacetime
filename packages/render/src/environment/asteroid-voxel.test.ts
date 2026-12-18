import { expect, test } from "vitest";
import { buildAsteroid, MAX_ASTEROID_CUTS } from "./asteroid-voxel";

const recipe = { seed: 941, resolution: 24, mineral: "ice" } as const;
const cuts = [
  { x: 0, y: 0, radius: 0.3 },
  { x: 0.22, y: 0.33, radius: 0.24 },
];

test("the same body and XY cuts replay exactly and overlap only removes cells once", () => {
  const intact = buildAsteroid(recipe);
  const hit = buildAsteroid({ ...recipe, cuts });
  const replay = buildAsteroid({ ...recipe, cuts: [cuts[1], ...cuts] });
  expect(hit.columns + hit.excavated).toBe(intact.columns);
  expect(hit.excavated).toBeGreaterThan(0);
  expect(replay).toEqual(hit);
  expect(buildAsteroid({ ...recipe, seed: 42 }).high).not.toEqual(intact.high);
  expect(
    buildAsteroid({ ...recipe, cuts: [{ x: 0, y: 0, radius: 1 }] }).indices,
  ).toHaveLength(0);
});

test("preview seams follow connected runs, remain fixed after a cut and never appear by default", () => {
  const data = buildAsteroid(recipe);
  const hit = buildAsteroid({ ...recipe, cuts });
  const empty = buildAsteroid({
    seed: recipe.seed,
    resolution: recipe.resolution,
  });
  expect(empty.deposits).toBe(0);
  expect(data.deposits).toBeGreaterThan(20);
  expect(hit.deposits).toBeLessThan(data.deposits);
  let connected = 0;
  data.ore.forEach((value, k) => {
    if (!value) return;
    expect(hit.ore[k]).toBe(hit.removed[k] ? 0 : 1);
    if (
      [1, -1, recipe.resolution, -recipe.resolution].some(
        (d) => data.ore[k + d],
      )
    )
      connected++;
  });
  expect(connected / data.deposits).toBeGreaterThan(0.9);
  expect(buildAsteroid({ ...recipe, mineral: "iron" }).colors).not.toEqual(
    data.colors,
  );
});

test("mesh covers exactly exposed column area, including the inside walls of through-cuts", () => {
  const {
    high,
    low,
    columns,
    indices,
    positions: p,
    normals: n,
    colors,
  } = buildAsteroid({ ...recipe, cuts });
  const step = 2 / recipe.resolution;
  let area = 2 * columns;
  high.forEach((top, i) => {
    if (!top) return;
    for (const delta of [1, -1, recipe.resolution, -recipe.resolution]) {
      area +=
        Math.max(top - high[i + delta], 0) +
        Math.max(low[i + delta] - low[i], 0);
    }
  });
  let emitted = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3;
    const ab = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const ac = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const signedArea =
      ((ac[1] * ab[2] - ac[2] * ab[1]) * n[a] +
        (ac[2] * ab[0] - ac[0] * ab[2]) * n[a + 1] +
        (ac[0] * ab[1] - ac[1] * ab[0]) * n[a + 2]) /
      2;
    if (!(signedArea > 0))
      throw new Error("Inverted or degenerate face at " + i);
    emitted += signedArea;
  }
  expect(emitted).toBeCloseTo(area * step * step, 8);
  expect(colors.length).toBe((4 * p.length) / 3);
});

test("bounded builds stay inside the contact footprint at every live resolution", () => {
  for (const resolution of [8, 14, 20, 32]) {
    for (let seed = 0; seed < 8; seed++) {
      const { positions, indices } = buildAsteroid({ seed, resolution });
      let maxRadius = 0;
      for (let i = 0; i < positions.length; i += 3)
        maxRadius = Math.max(
          maxRadius,
          Math.hypot(positions[i], positions[i + 2]),
        );
      expect(maxRadius).toBeLessThanOrEqual(1.000001);
      expect(indices.length / 3).toBeLessThan(7 * resolution * resolution);
    }
  }
  expect(() => buildAsteroid({ ...recipe, resolution: 65 })).toThrow(
    RangeError,
  );
  expect(() =>
    buildAsteroid({
      ...recipe,
      cuts: Array(MAX_ASTEROID_CUTS + 1).fill(cuts[0]),
    }),
  ).toThrow(RangeError);
});
