import { clamp } from "@sidereal/sim/rock-noise";

/** A map in plan view over the cells of a rock, in metres from its middle; `z` is -y of the world. */
export type PlanMap = (x: number, z: number) => number;

/** Squared distance to the nearest cell that is 1, for every cell (Felzenszwalb and Huttenlocher). */
function nearest(mask: ArrayLike<number>, n: number) {
  const out = new Float64Array(n * n).fill(1e9);
  for (let k = 0; k < out.length; k++) if (mask[k]) out[k] = 0;
  const line = new Float64Array(n),
    at = new Int32Array(n),
    edge = new Float64Array(n + 1);
  for (const [first, step] of [
    [1, n],
    [n, 1],
  ] as const)
    for (let row = 0; row < n; row++) {
      const start = row * first;
      for (let i = 0; i < n; i++) line[i] = out[start + i * step]!;
      let k = 0;
      at[0] = 0;
      edge[0] = -Infinity;
      edge[1] = Infinity;
      for (let q = 1; q < n; q++) {
        let s = 0;
        for (;;) {
          const v = at[k]!;
          s = (line[q]! + q * q - (line[v]! + v * v)) / (2 * q - 2 * v);
          if (s > edge[k]! || !k) break;
          k--;
        }
        if (s > edge[k]!) k++;
        at[k] = q;
        edge[k] = k ? s : -Infinity;
        edge[k + 1] = Infinity;
      }
      k = 0;
      for (let q = 0; q < n; q++) {
        while (edge[k + 1]! < q) k++;
        out[start + q * step] = (q - at[k]!) ** 2 + line[at[k]!]!;
      }
    }
  return out;
}

/** Values of the cells as a soft map: round where the cells have corners. */
export function softMap(
  values: ArrayLike<number>,
  n: number,
  radius: number,
  outside = 0,
): PlanMap {
  // Three points for each cell, by a quadratic spline, and straight lines between them.
  const m = 3 * n + 1,
    fine = new Float32Array(m * m),
    read = (i: number, j: number) =>
      i < 0 || j < 0 || i >= n || j >= n ? outside : values[j * n + i]!,
    weights = (at: number) => {
      const i = Math.round(at),
        t = at - i;
      return [i, 0.5 * (0.5 - t) ** 2, 0.75 - t * t, 0.5 * (0.5 + t) ** 2] as [
        number,
        number,
        number,
        number,
      ];
    };
  for (let b = 0; b < m; b++) {
    const [j, ...wy] = weights(b / 3 - 0.5);
    for (let a = 0; a < m; a++) {
      const [i, ...wx] = weights(a / 3 - 0.5);
      let sum = 0;
      for (let y = 0; y < 3; y++)
        for (let x = 0; x < 3; x++)
          sum += wx[x]! * wy[y]! * read(i + x - 1, j + y - 1);
      fine[b * m + a] = sum;
    }
  }
  const scale = (3 * n) / (2 * radius),
    most = m - 1.001;
  return (x, z) => {
    const a = clamp((x + radius) * scale, 0, most),
      // The rows of the cells go along +y of the world, which is -z of the picture.
      b = clamp((radius - z) * scale, 0, most),
      i = a | 0,
      j = b | 0,
      u = a - i,
      v = b - j,
      k = j * m + i,
      near = fine[k]! + (fine[k + 1]! - fine[k]!) * u,
      far = fine[k + m]! + (fine[k + m + 1]! - fine[k + m]!) * u;
    return near + (far - near) * v;
  };
}
/** Metres to the border of the cells that are 1: more than 0 in them, less outside. */
export function distanceMap(
  mask: ArrayLike<number>,
  n: number,
  radius: number,
): PlanMap {
  const wide = n + 2,
    unit = (2 * radius) / n,
    inside = new Uint8Array(wide * wide),
    outside = new Uint8Array(wide * wide).fill(1);
  for (let k = 0; k < n * n; k++)
    if (mask[k]) {
      const at = (Math.floor(k / n) + 1) * wide + (k % n) + 1;
      inside[at] = 1;
      outside[at] = 0;
    }
  const to = nearest(outside, wide),
    from = nearest(inside, wide),
    values = Float32Array.from(to, (d, k) =>
      inside[k]
        ? (Math.sqrt(d) - 0.5) * unit
        : -(Math.min(1e4, Math.sqrt(from[k]!)) - 0.5) * unit,
    );
  return softMap(values, wide, radius + unit, -unit);
}
