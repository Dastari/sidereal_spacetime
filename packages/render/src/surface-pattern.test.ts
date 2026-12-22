import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import {
  bakePattern,
  levelBand,
  PATTERN_ATTRIBUTE,
  patternAround,
  patternCoordinates,
  scaleLimits,
  SHIP_PLATES,
  type PatternBand,
  type PatternSource,
} from "./surface-pattern";

/** Rectangles facing up: [x0, x1, z0, z1, height]. */
type Rect = [number, number, number, number, number];
function plates(...rects: Rect[]): PatternSource {
  const positions: number[] = [],
    indices: number[] = [];
  for (const [x0, x1, z0, z1, y] of rects) {
    const n = positions.length / 3;
    positions.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  return {
    positions,
    indices,
    painted: [{ start: 0, count: indices.length }],
  };
}
const band: PatternBand = {
  id: "roof",
  along: [0, 0, 1],
  up: [1, 0, 0],
  base: 0,
  rows: 2,
  cell: 0.5,
};
const marks = (source: PatternSource, limits = SHIP_PLATES, b = band) => {
  const [values] = patternCoordinates([source], () => b, limits);
  // One entry a rectangle: is it painted?
  return Array.from(
    { length: source.positions.length / 12 },
    (_, i) => (values?.[12 * i + 2] ?? 0) > 0,
  );
};

it("counts squares from the band, so neighbouring plates line up", () => {
  const source = plates([0, 1, 0, 2, 3], [0, 1, 2.1, 4, 3]);
  const [values] = patternCoordinates([source], () => band);
  expect(Array.from(values!.slice(0, 3))).toEqual([0, 0, 2]);
  expect(Array.from(values!.slice(6, 9))).toEqual([4, 2, 2]);
  expect(values![12]).toBeCloseTo(4.2);
});

it("leaves small parts plain, alone or on top of a painted plate", () => {
  const source = plates(
    [0, 1, 0, 4, 3],
    [0.2, 0.4, 1, 1.3, 3.1],
    [0.1, 0.9, 1.5, 1.6, 3.1],
  );
  expect(marks(source)).toEqual([true, false, false]);
});

it("needs an unbroken line of plates", () => {
  expect(marks(plates([0, 1, 0, 1, 3]))).toEqual([false]);
  expect(marks(plates([0, 1, 0, 1, 3], [0, 1, 1.05, 2.05, 3]))).toEqual([
    true,
    true,
  ]);
  expect(marks(plates([0, 1, 0, 1, 3], [0, 1, 1.6, 2.6, 3]))).toEqual([
    false,
    false,
  ]);
});

it("leaves a plate plain when most of it is behind another part", () => {
  const cover: Rect = [0, 1, 1, 4, 5];
  const source = plates([0, 1, 0, 4, 3], cover);
  source.painted = [{ start: 0, count: 6 }];
  expect(marks(source)[0]).toBe(false);
  // The same cover below the plate hides nothing.
  cover[4] = 1;
  const under = plates([0, 1, 0, 4, 3], cover);
  under.painted = [{ start: 0, count: 6 }];
  expect(marks(under)[0]).toBe(true);
});

it("never paints outside the given ranges", () => {
  const source = plates([0, 1, 0, 4, 3], [0, 1, 4, 8, 3]);
  source.painted = [{ start: 6, count: 6 }];
  expect(marks(source)).toEqual([false, true]);
});

it("shares the rows over a rail narrower than the band", () => {
  const [values] = patternCoordinates([plates([0.3, 0.7, 0, 4, 3])], () => ({
    ...band,
    fit: true,
  }));
  expect(values![1]).toBeCloseTo(0);
  expect(values![7]).toBeCloseTo(2);
});

it("keeps a slightly twisted panel in one piece", () => {
  const source = plates([0, 1, 0, 2.2, 3]);
  (source.positions as number[])[7] += 0.04;
  const [values] = patternCoordinates([source], () => band);
  expect([2, 5, 8, 11].map((i) => values![i])).toEqual([2, 2, 2, 2]);
});

it("works at the size of a drone with scaled limits", () => {
  const small = plates([0, 0.08, 0, 0.3, 0.2]);
  const b = { ...band, cell: 0.04 };
  expect(marks(small, SHIP_PLATES, b)).toEqual([false]);
  expect(marks(small, scaleLimits(SHIP_PLATES, 0.08), b)).toEqual([true]);
});

it("runs round a smooth shape and stops where the caller says", () => {
  const ring = [0, 1, 2, 3].flatMap((i) => [
    0.2 * Math.cos((i * Math.PI) / 2),
    i === 3 ? 0.5 : 1.3,
    0.2 * Math.sin((i * Math.PI) / 2),
  ]);
  const values = patternAround(ring, { rows: 2, cell: 0.05 }, (p) =>
    p[1] > 1 ? [Math.atan2(p[2], p[0]) * 0.2, p[1] - 1.25] : undefined,
  );
  expect(values[3]).toBeCloseTo((Math.PI / 2) * 4);
  expect(values[1]).toBeCloseTo(1);
  expect(Array.from(values.slice(9))).toEqual([0, 0, 0]);
});

it("bands a drone body and a wall panel, and leaves their small parts plain", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    paint = new PBRMaterial("paint", scene);
  const box = (width: number, height: number, depth: number, at: number[]) => {
    const mesh = CreateBox("box", { width, height, depth }, scene);
    mesh.position.fromArray(at);
    mesh.bakeCurrentTransformIntoVertices();
    mesh.material = paint;
    return mesh;
  };
  const rows = (mesh: ReturnType<typeof box>) => {
    const v = mesh.getVerticesData(PATTERN_ATTRIBUTE)!;
    // The six sides of a box have four corners each.
    return Array.from({ length: 6 }, (_, i) => v[12 * i + 2]);
  };
  // A body 0.6 m wide with a sensor box standing on it: all four sides, not the top or the bottom.
  const body = box(0.6, 0.3, 0.6, [0, 0.15, 0]),
    sensor = box(0.08, 0.06, 0.08, [0, 0.33, 0]);
  const cell = 0.08;
  const drawn = bakePattern(
    [{ mesh: body }, { mesh: sensor }],
    levelBand(0.05, { rows: 2, cell }),
    scaleLimits(SHIP_PLATES, cell / 0.5),
  );
  expect(drawn).toEqual([body]);
  expect(rows(body)).toEqual([2, 2, 2, 2, 0, 0]);
  expect(rows(sensor)).toEqual([0, 0, 0, 0, 0, 0]);

  // Panels a whole number of squares wide run on: the end of one is the start of the next.
  const panel = box(2, 3, 0.2, [1, 1.5, 0]);
  bakePattern(
    [{ mesh: panel }],
    levelBand(1.5, { rows: 2, cell: 0.25 }),
    scaleLimits(SHIP_PLATES, 0.5),
  );
  const marks = panel.getVerticesData(PATTERN_ATTRIBUTE)!;
  const along = [0, 1, 2, 3].map((v) => Math.abs(marks[3 * v]));
  expect(Math.min(...along)).toBeCloseTo(0);
  expect(Math.max(...along)).toBeCloseTo(8);
  engine.dispose();
});
