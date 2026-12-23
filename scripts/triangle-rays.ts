/** Rays against a few thousand triangles, both sides, for offline measurements. */
export function rayIndex(triangles: readonly (readonly number[])[]) {
  const order = triangles.map((_, i) => i);
  const middle = triangles.map((v) => [
    (v[0] + v[3] + v[6]) / 3,
    (v[1] + v[4] + v[7]) / 3,
    (v[2] + v[5] + v[8]) / 3,
  ]);
  // A node: its box, then either [second child, 0] or [first triangle, count].
  const box: number[] = [],
    link: number[] = [];
  const build = (from: number, to: number) => {
    const node = link.length / 2;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = from; i < to; i++)
      for (let k = 0; k < 9; k++) {
        const x = triangles[order[i]][k];
        lo[k % 3] = Math.min(lo[k % 3], x);
        hi[k % 3] = Math.max(hi[k % 3], x);
      }
    box.push(...lo.map((x) => x - 1e-7), ...hi.map((x) => x + 1e-7));
    link.push(from, to - from);
    if (to - from <= 4) return;
    const size = hi.map((x, d) => x - lo[d]);
    const axis = size.indexOf(Math.max(...size));
    const part = order
      .slice(from, to)
      .sort((a, b) => middle[a][axis] - middle[b][axis]);
    for (let i = from; i < to; i++) order[i] = part[i - from];
    const half = (from + to) >> 1;
    build(from, half);
    link[node * 2] = link.length / 2;
    link[node * 2 + 1] = 0;
    build(half, to);
  };
  build(0, triangles.length);
  const B = Float64Array.from(box),
    L = Int32Array.from(link),
    T = Float64Array.from(order.flatMap((i) => triangles[i]));
  /** Distance along the ray to one triangle, or Infinity. */
  const meet = (
    i: number,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
  ) => {
    const o = i * 9,
      ax = T[o + 3] - T[o],
      ay = T[o + 4] - T[o + 1],
      az = T[o + 5] - T[o + 2],
      bx = T[o + 6] - T[o],
      by = T[o + 7] - T[o + 1],
      bz = T[o + 8] - T[o + 2];
    const px = dy * bz - dz * by,
      py = dz * bx - dx * bz,
      pz = dx * by - dy * bx;
    const det = ax * px + ay * py + az * pz;
    if (Math.abs(det) < 1e-15) return Infinity;
    const sx = x - T[o],
      sy = y - T[o + 1],
      sz = z - T[o + 2];
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) return Infinity;
    const qx = sy * az - sz * ay,
      qy = sz * ax - sx * az,
      qz = sx * ay - sy * ax;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) return Infinity;
    const t = (bx * qx + by * qy + bz * qz) / det;
    return t > 1e-7 ? t : Infinity;
  };
  const stack = new Int32Array(128);
  let last = 0;
  const walk = (
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    any: boolean,
  ) => {
    let best = any ? meet(last, x, y, z, dx, dy, dz) : Infinity;
    if (any && best < Infinity) return best;
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    let depth = 0;
    stack[depth++] = 0;
    while (depth) {
      const node = stack[--depth],
        o = node * 6;
      const x0 = (B[o] - x) * ix,
        x1 = (B[o + 3] - x) * ix,
        y0 = (B[o + 1] - y) * iy,
        y1 = (B[o + 4] - y) * iy,
        z0 = (B[o + 2] - z) * iz,
        z1 = (B[o + 5] - z) * iz;
      const near = Math.max(
        Math.min(x0, x1),
        Math.min(y0, y1),
        Math.min(z0, z1),
        0,
      );
      if (
        near > Math.max(x0, x1) ||
        near > Math.max(y0, y1) ||
        near > Math.max(z0, z1) ||
        near > best
      )
        continue;
      const count = L[node * 2 + 1];
      if (!count) {
        stack[depth++] = L[node * 2];
        stack[depth++] = node + 1;
        continue;
      }
      for (let i = L[node * 2]; i < L[node * 2] + count; i++) {
        const t = meet(i, x, y, z, dx, dy, dz);
        if (t < best) {
          best = t;
          last = i;
          if (any) return t;
        }
      }
    }
    return best;
  };
  type Ray = [
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
  ];
  return {
    /** Nothing at all in the way? */
    escapes: (...ray: Ray) => walk(...ray, true) === Infinity,
    /** Distance to the first surface, or Infinity. */
    first: (...ray: Ray) => walk(...ray, false),
    /** The triangle that the last ray met first. */
    struck: () => order[last],
  };
}

/** Rays from all around toward random points of a box, the same ones for a seed. */
export function* raysToward(
  triangles: readonly (readonly number[])[],
  count: number,
  seed: number,
) {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (const v of triangles)
    for (let k = 0; k < 9; k++) {
      low[k % 3] = Math.min(low[k % 3], v[k]);
      high[k % 3] = Math.max(high[k % 3], v[k]);
    }
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const away = 3 * Math.max(...high.map((x, d) => x - low[d]));
  for (let i = 0; i < count; i++) {
    const y = 2 * random() - 1,
      a = 2 * Math.PI * random(),
      r = Math.sqrt(1 - y * y);
    const d = [r * Math.cos(a), y, r * Math.sin(a)];
    const o = d.map(
      (x, k) => low[k] + (high[k] - low[k]) * random() - away * x,
    );
    yield [o[0], o[1], o[2], d[0], d[1], d[2]] as const;
  }
}
