import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshoptSimplifier } from "meshoptimizer";
import {
  compareShapes,
  openEdges,
  weldedIndices,
} from "./technology-geometry.mjs";

const tetra = {
  points: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  triangles: [
    [0, 1, 2],
    [2, 1, 3],
    [3, 1, 0],
    [0, 2, 3],
  ],
};
test("a missing face opens three edges", () => {
  assert.equal(openEdges(tetra), 0);
  assert.equal(openEdges({ ...tetra, triangles: tetra.triangles.slice(1) }), 3);
});
test("closed but flattened parts change the projected silhouette", () => {
  assert.equal(compareShapes(tetra, tetra).difference, 0);
  const points = tetra.points.map(([x, y, z]) => [x, y, z * 0.75]);
  assert.ok(compareShapes(tetra, { ...tetra, points }).difference > 0.03);
});
test("weld flat-shaded corners and lock borders before simplification", async () => {
  await MeshoptSimplifier.ready;
  const positions = tetra.triangles.flat().flatMap((i) => tetra.points[i]);
  const indices = Uint32Array.from({ length: 12 }, (_, i) => i);
  const probe = {
    generatePositionRemap: MeshoptSimplifier.generatePositionRemap,
    simplify(welded, points, stride, budget, error, flags) {
      assert.equal(new Set(welded).size, 4);
      assert.ok(flags.includes("LockBorder"));
      return [welded.slice(0, 9), 0];
    },
  };
  const [survivors] = weldedIndices(
    probe,
    indices,
    { POSITION: { values: positions }, NORMAL: { values: positions } },
    { targetRatio: 0.75, absoluteError: 0.01 },
  );
  assert.deepEqual(survivors, indices.slice(0, 9));
});
