import { expect, it } from "vitest";
import { bakeHull, projectedPaint } from "./distant-hull";
import { meshBoxes } from "./box-mesher";

function fixture() {
  const mesh = meshBoxes(
    [
      [0, 0, 0, 16, 16, 16, 0],
      [32, 0, 0, 48, 16, 16, 0],
    ],
    { chamfer: 0 },
  ).slots[0];
  const colors = new Float32Array((mesh.positions.length / 3) * 4);
  for (let i = 0; i < mesh.normals.length; i += 3) {
    colors.set(
      mesh.normals[i + 1] > 0 ? [1, 0, 0, 1] : [0, 0, 1, 1],
      (i / 3) * 4,
    );
  }
  const indices = new Uint32Array(mesh.indices.length * 100);
  for (let i = 0; i < indices.length; i += mesh.indices.length)
    indices.set(mesh.indices, i);
  return { positions: mesh.positions, indices, colors };
}

it("retains open plan gaps, outward faces and distinct roof and belly paint", () => {
  const input = fixture();
  const result = bakeHull(input)!;
  expect(result.indices.length).toBeLessThan(input.indices.length / 2);
  const {
    positions: p,
    normals: n,
    uvs,
    indices,
    pixels,
    width,
    height,
  } = result;
  const faces = new Set<number>();
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.subarray(i, i + 3).map((index) => 3 * index);
    const x = (p[a] + p[b] + p[c]) / 3;
    if (x > 1.01 && x < 1.99) throw Error("bridged gap");
    for (let d = 0; d < 3; d++) {
      if (!n[a + d]) continue;
      const u = (d + 1) % 3,
        v = (d + 2) % 3;
      const det =
        (p[b + u] - p[a + u]) * (p[c + v] - p[a + v]) -
        (p[b + v] - p[a + v]) * (p[c + u] - p[a + u]);
      if (!(det * n[a + d] > 0)) throw Error("inverted face");
      faces.add((d + 1) * n[a + d]);
    }
    if (!n[a + 1]) continue;
    const uv = (d: number) =>
      Math.floor(
        ((uvs[(2 * a) / 3 + d] + uvs[(2 * b) / 3 + d] + uvs[(2 * c) / 3 + d]) *
          (d ? height : width)) /
          3,
      );
    const index = (uv(0) + uv(1) * width) * 4;
    expect([...pixels.subarray(index, index + 4)]).toEqual(
      n[a + 1] > 0 ? [255, 0, 0, 255] : [0, 0, 255, 255],
    );
  }
  expect(faces.size).toBe(6);
});
it("declines degenerate or already cheaper sources", () => {
  const input = fixture();
  expect(
    bakeHull({ ...input, indices: input.indices.slice(0, 72) }),
  ).toBeUndefined();
  // A new hull wants it all the same, for the paint.
  expect(
    bakeHull({
      ...input,
      indices: input.indices.slice(0, 72),
      always: true,
    }),
  ).toBeDefined();
  input.positions[0] = NaN;
  expect(bakeHull(input)).toBeUndefined();
});

it("keeps the squares of a pattern on the plates that carry it", () => {
  const input = fixture();
  const { positions: p, colors } = input;
  const marks = new Float32Array(p.length);
  // The first roof has squares of half a metre, the second one is plain.
  for (let i = 0; i < p.length; i += 3)
    if (colors[(i / 3) * 4] && p[i] < 1.5)
      marks.set([2 * p[i], 2 * p[i + 2], 2], i);
  const cell = { ship: 0.5, drone: 0.04, crew: 0.0625, station: 0.25 };
  const hull = bakeHull({
    ...input,
    paintwork: {
      marks,
      pattern: {
        kind: "checker",
        a: [1, 1, 1],
        b: [0, 0, 0],
        rows: 2,
        cell,
      },
    },
  })!;
  const roof = (x: number, z: number) => {
    const uv = new Float32Array(2);
    projectedPaint(hull, [x, 1, z], [0, 1, 0], uv, 0);
    const at =
      4 *
      (Math.floor(uv[0] * hull.width) +
        Math.floor(uv[1] * hull.height) * hull.width);
    return [...hull.pixels.subarray(at, at + 3)];
  };
  const white = [255, 255, 255],
    black = [0, 0, 0];
  expect([roof(0.25, 0.25), roof(0.75, 0.25)]).toEqual([black, white]);
  expect([roof(0.25, 0.75), roof(0.75, 0.75)]).toEqual([white, black]);
  expect(roof(2.25, 0.25)).toEqual([255, 0, 0]);
});
