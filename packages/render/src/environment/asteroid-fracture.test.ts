import { expect, test } from "vitest";
import { buildAsteroid, type AsteroidShape } from "./asteroid-voxel";
import {
  connectedRock,
  limitFragments,
  MAX_VISIBLE_FRAGMENTS,
} from "./asteroid-fracture";
import { every } from "@sidereal/content/test-every";

const shapes: AsteroidShape[] = [
  "boulder",
  "cratered",
  "binary",
  "dumbbell",
  "ridge",
  "arch",
];

test("all shape families yield distinct contiguous silhouettes at both review sizes", () => {
  for (const resolution of [16, 48]) {
    const masks = new Set<string>();
    for (const shape of shapes) {
      const rock = buildAsteroid({ shape, seed: 941, resolution });
      expect(rock.fragments.length).toBe(1);
      expect(rock.deposits).toBe(0);
      masks.add(rock.high.map((h) => (h ? 1 : 0)).join(""));
    }
    expect(masks.size).toBe(shapes.length);
  }
});

test("preserves mass, cells, XY momentum and angular momentum during every breakup", () =>
  every(shapes, (shape) => {
    const recipe = {
      shape,
      seed: 941,
      resolution: 32,
      mineral: "crystal",
    } as const;
    const rock = buildAsteroid(recipe);
    for (const fracture of ["split", "shatter"] as const) {
      const broken = buildAsteroid({ ...recipe, fracture });
      expect(broken.high).toEqual(rock.high);
      expect(broken.low).toEqual(rock.low);
      expect(broken.ore).toEqual(rock.ore);
      expect(broken.fragments.length).toBeGreaterThanOrEqual(
        fracture === "split" ? 2 : 4,
      );
      expect(broken.indices.length).toBeGreaterThan(rock.indices.length);
      let vx = 0,
        vy = 0,
        angular = 0,
        mass = 0;
      const cells = new Set<number>();
      for (const p of broken.fragments) {
        for (const cell of p.cells) cells.add(cell);
        mass += p.mass;
        vx += p.mass * p.vx;
        vy += p.mass * p.vy;
        angular += p.inertia * p.spin + p.mass * (p.x * p.vy - p.y * p.vx);
        const indices = broken.indices.slice(
          p.indexStart,
          p.indexStart + p.indexCount,
        );
        expect(
          indices.every((i) => i >= p.first && i < p.first + p.count),
        ).toBe(true);
      }
      expect(cells.size).toBe(rock.columns);
      expect(mass).toBe(rock.fragments[0].mass);
      expect(vx).toBeCloseTo(0, 8);
      expect(vy).toBeCloseTo(0, 8);
      expect(angular).toBeCloseTo(0, 8);
    }
  }));

test("the unequal contact pair separates at the neck and the smaller lobe recoils faster", () => {
  const pair = buildAsteroid({
    seed: 941,
    resolution: 48,
    shape: "binary",
    fracture: "split",
  });
  const [big, small] = pair.fragments;
  expect(big.mass).toBeGreaterThan(small.mass * 2);
  expect(Math.hypot(small.vx, small.vy)).toBeGreaterThan(
    Math.hypot(big.vx, big.vy),
  );
  expect(
    (big.vx - small.vx) * (big.x - small.x) +
      (big.vy - small.vy) * (big.y - small.y),
  ).toBeGreaterThan(0);
});

test("through-cuts disconnect real rock even without a fracture preset", () => {
  const cuts = Array.from({ length: 11 }, (_, i) => ({
    x: 0,
    y: (i - 5) * 0.18,
    radius: 0.14,
  }));
  const rock = buildAsteroid({
    seed: 941,
    resolution: 48,
    shape: "cratered",
    cuts,
  });
  expect(rock.fragments.length).toBe(2);
  expect(rock.fragments[0].vx * rock.fragments[1].vx).toBeLessThan(0);
});

test("mineral appearances preserve a coherent rock core and crystal nodes cannot float after excavation", () => {
  const recipe = { seed: 941, shape: "cratered", resolution: 48 } as const;
  const rock = buildAsteroid(recipe),
    crystals = buildAsteroid({ ...recipe, mineral: "crystal" });
  expect(crystals.positions.every(Number.isFinite)).toBe(true);
  expect(crystals.normals.every(Number.isFinite)).toBe(true);
  expect(crystals.positions.length).toBeGreaterThan(rock.positions.length);
  expect(crystals.high).toEqual(rock.high);
  expect(
    buildAsteroid({
      ...recipe,
      mineral: "crystal",
      cuts: [{ x: 0, y: 0, radius: 1 }],
    }).indices,
  ).toHaveLength(0);
});

test("grouping tiny debris bounds draws without losing rock mass", () => {
  const high = new Int16Array(24 * 24),
    low = new Int16Array(high.length);
  for (let x = 1; x < 23; x += 2)
    for (let y = 1; y < 23; y += 2) high[y * 24 + x] = 1;
  const { pieces } = connectedRock(high, low);
  expect(pieces).toHaveLength(121);
  limitFragments(pieces);
  expect(pieces.length).toBe(MAX_VISIBLE_FRAGMENTS);
  expect(pieces.reduce((mass, p) => mass + p.mass, 0)).toBe(121);
});
