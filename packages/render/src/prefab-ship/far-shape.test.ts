import { expect, it } from "vitest";
import { farShape, type Solid } from "./far-shape";

/** A block between two corners, X and Z along the plan, Y up. */
function block(
  [x, y, z]: readonly number[],
  [X, Y, Z]: readonly number[],
): Solid {
  const positions = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [
    i & 1 ? X! : x!,
    i & 2 ? Y! : y!,
    i & 4 ? Z! : z!,
  ]);
  return {
    positions,
    indices: [
      ...[0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1],
      ...[2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3],
    ],
  };
}
/** Everything that a point of the plan lies under or over. */
function columns({ positions: p, indices }: Solid, x: number, z: number) {
  const out: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => 3 * indices[i + k]!) as [
        number,
        number,
        number,
      ],
      side = (m: number, n: number) =>
        (p[n]! - p[m]!) * (z - p[m + 2]!) -
        (p[n + 2]! - p[m + 2]!) * (x - p[m]!),
      s = [side(a, b), side(b, c), side(c, a)];
    if (s.every((v) => v > 0) || s.every((v) => v < 0)) out.push(p[a + 1]!);
  }
  return out;
}
const hull = block([-8, 0, -3], [8, 3, 3]);

it("keeps thin ends, holes and slanted edges, and looks outwards everywhere", () => {
  const wing: Solid = {
      positions: [-6, 1, 3, 4, 1, 3, 4, 1, 9, -6, 2, 3, 4, 2, 3, 4, 2, 9],
      indices: [
        0, 1, 2, 3, 5, 4, 0, 3, 4, 0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 2, 3, 0,
      ],
    },
    nozzle = block([8, 1, -0.4], [10, 1.8, 0.4]),
    frame = [
      block([-12, 0, -3], [-8, 1, -2]),
      block([-12, 0, 2], [-8, 1, 3]),
      block([-12, 0, -2], [-11, 1, 2]),
    ],
    made = farShape([hull, wing, nozzle, ...frame], 700)!;
  expect(columns(made, 9.6, 0.1).length).toBeGreaterThan(0);
  // Inside of the frame it is open, and beside the slanted edge of the wing too.
  expect(columns(made, -9.5, 0.2)).toEqual([]);
  expect(columns(made, -11.5, 0.2).length).toBeGreaterThan(0);
  expect(columns(made, -1.5, 6.5)).toEqual([]);
  expect(columns(made, 0.5, 6.2).length).toBeGreaterThan(0);
  // A slanted edge is one line, not a stair.
  const slanted = new Set<string>();
  for (let i = 0; i < made.normals.length; i += 3) {
    const [x, , z] = made.normals.subarray(i, i + 3);
    if (Math.abs(x!) > 0.2 && Math.abs(z!) > 0.2)
      slanted.add(`${x!.toFixed(1)} ${z!.toFixed(1)}`);
  }
  expect([...slanted]).toEqual(["-0.5 0.9"]);
  const { positions: p, normals: n, indices } = made;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => 3 * indices[i + k]!) as [
        number,
        number,
        number,
      ],
      [u, v] = [b, c].map((m) =>
        [0, 1, 2].map((k) => p[m + k]! - p[a + k]!),
      ) as [number[], number[]],
      out =
        (u[1]! * v[2]! - u[2]! * v[1]!) * n[a]! +
        (u[2]! * v[0]! - u[0]! * v[2]!) * n[a + 1]! +
        (u[0]! * v[1]! - u[1]! * v[0]!) * n[a + 2]!;
    if (!(out > 0)) throw Error("a face looks inwards");
  }
});

it("stays within its triangles and does not raise a roof for one mast", () => {
  const mast = block([0, 3, 0], [0.4, 9, 0.4]);
  for (const budget of [60, 200, 900]) {
    const made = farShape([hull, mast], budget)!;
    expect(made.indices.length / 3).toBeLessThanOrEqual(budget);
    expect(Math.max(...columns(made, -5, 1))).toBeCloseTo(3, 0);
    expect(Math.max(...columns(made, 0.2, 0.2))).toBeCloseTo(9, 5);
  }
  expect(farShape([hull, mast], 10)).toBeUndefined();
  expect(farShape([], 100)).toBeUndefined();
});

it("puts a part where its own frame stands", () => {
  const at = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 12, 1],
    made = farShape([hull, { ...block([-1, 0, -1], [1, 2, 1]), at }], 400)!;
  expect(columns(made, 0.1, 12.2).length).toBeGreaterThan(0);
  expect(columns(made, 0.1, 6)).toEqual([]);
});
