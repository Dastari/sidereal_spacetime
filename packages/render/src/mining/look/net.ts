/** More than 0 in the rock, less outside, about in metres. */
export type Field = (x: number, y: number, z: number) => number;

export interface Net {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** How often the field was asked, for the measurements. */
  asked: number;
}
/** The skin of a field as triangles about `step` wide (surface nets). `rough` is without small shapes
 * and never farther from the field than `slack`; where it is far from 0, the field is not asked.
 * `part` is a rectangle from above (x0, z0, x1, z1): only its triangles are made. Parts side by side
 * meet without a gap, because all of them are made on the grid of the whole box. */
export function netOf(
  field: Field,
  rough: Field,
  slack: number,
  box: readonly [number, number, number, number, number, number],
  step: number,
  part?: readonly [number, number, number, number],
  /** So many steps a corner may move to the edge it belongs to. Where faces meet at every angle, a
   * long way folds the skin over. */
  reach = 0.85,
  onProgress?: () => void,
): Net {
  const [x0, y0, z0, x1, y1, z1] = box,
    B = 4,
    bx = Math.ceil((x1 - x0) / step / B),
    by = Math.ceil((y1 - y0) / step / B),
    bz = Math.ceil((z1 - z0) / step / B),
    nx = bx * B + 1,
    ny = by * B + 1,
    nz = bz * B + 1,
    points: number[] = [],
    where: number[] = [],
    // A brick of 4 steps: from its middle to a corner.
    far = slack + B * step * 0.9,
    // Steps of the grid that belong to the part.
    [i0, k0, i1, k1] = part
      ? [
          Math.round((part[0] - x0) / step),
          Math.round((part[1] - z0) / step),
          Math.round((part[2] - x0) / step),
          Math.round((part[3] - z0) / step),
        ]
      : [0, 0, nx, nz],
    // Only the part has a place in memory, and one row round it.
    iw = Math.max(0, i0 - 1),
    kw = Math.max(0, k0 - 1),
    wide = Math.max(0, Math.min(nx - 1, i1 + 1) - iw + 1),
    deep = Math.max(0, Math.min(nz - 1, k1 + 1) - kw + 1),
    layer = wide * ny,
    value = new Float32Array(layer * deep).fill(NaN),
    vertex = new Int32Array(layer * deep).fill(-1),
    place = (i: number, j: number, k: number) =>
      (k - kw) * layer + j * wide + i - iw;
  let asked = 0;
  const live: number[] = [];
  for (let c = 0; c < bz; c++) {
    if (onProgress && (c & 3) === 0) onProgress();
    for (let b = 0; b < by; b++)
      for (let a = 0; a < bx; a++) {
        if (a * B > i1 || a * B + B < i0 || c * B > k1 || c * B + B < k0)
          continue;
        const v = rough(
          x0 + (a + 0.5) * B * step,
          y0 + (b + 0.5) * B * step,
          z0 + (c + 0.5) * B * step,
        );
        if (Math.abs(v) < far) live.push(a, b, c);
      }
  }
  const read = (i: number, j: number, k: number) => {
    const at = place(i, j, k);
    let v = value[at]!;
    if (v !== v) {
      asked++;
      v = value[at] = field(x0 + i * step, y0 + j * step, z0 + k * step);
    }
    return v;
  };
  const corner = new Float32Array(8),
    // Where the skin crosses an edge of the grid, and which way it faces there.
    crossing = new Int32Array(3 * layer * deep).fill(-1),
    met: number[] = [],
    e = step * 0.12,
    meet = (i: number, j: number, k: number, axis: 0 | 1 | 2, t: number) => {
      const at = place(i, j, k) * 3 + axis;
      let c = crossing[at]!;
      if (c >= 0) return c;
      const x = x0 + (i + (axis === 0 ? t : 0)) * step,
        y = y0 + (j + (axis === 1 ? t : 0)) * step,
        z = z0 + (k + (axis === 2 ? t : 0)) * step,
        v = field(x, y, z);
      let a = v - field(x + e, y, z),
        b = v - field(x, y + e, z),
        d = v - field(x, y, z + e);
      asked += 4;
      const l = Math.hypot(a, b, d) || 1;
      a /= l;
      b /= l;
      d /= l;
      // What is left of the way to the skin along the edge.
      const off = (v / l) * e;
      c = met.length;
      met.push(x + a * off, y + b * off, z + d * off, a, b, d);
      crossing[at] = c;
      return c;
    },
    here: number[] = [],
    /** 1 where faces meet in an edge. */
    sharp: number[] = [],
    normal: number[] = [];
  for (let q = 0; q < live.length; q += 3) {
    if (onProgress && (q & 255) === 0) onProgress();
    for (let k = live[q + 2]! * B, ke = k + B; k < ke; k++)
      for (let j = live[q + 1]! * B, je = j + B; j < je; j++)
        for (let i = live[q]! * B, ie = i + B; i < ie; i++) {
          if (i < i0 - 1 || i > i1 || k < k0 - 1 || k > k1) continue;
          let mask = 0;
          for (let c = 0; c < 8; c++) {
            const v = (corner[c] = read(
              i + (c & 1),
              j + ((c >> 1) & 1),
              k + (c >> 2),
            ));
            if (v > 0) mask |= 1 << c;
          }
          if (!mask || mask === 255) continue;
          let x = 0,
            y = 0,
            z = 0,
            a = 0,
            b = 0,
            d = 0;
          here.length = 0;
          for (let c = 0; c < 8; c++)
            for (let axis = 0; axis < 3; axis++) {
              const other = c | (1 << axis);
              if (other === c || ((mask >> c) & 1) === ((mask >> other) & 1))
                continue;
              const m = meet(
                i + (c & 1),
                j + ((c >> 1) & 1),
                k + (c >> 2),
                axis as 0 | 1 | 2,
                corner[c]! / (corner[c]! - corner[other]!),
              );
              here.push(m);
              x += met[m]!;
              y += met[m + 1]!;
              z += met[m + 2]!;
              a += met[m + 3]!;
              b += met[m + 4]!;
              d += met[m + 5]!;
            }
          const count = here.length,
            l = Math.hypot(a, b, d) || 1;
          x /= count;
          y /= count;
          z /= count;
          let apart = 1;
          for (const m of here)
            apart = Math.min(
              apart,
              (met[m + 3]! * a + met[m + 4]! * b + met[m + 5]! * d) / l,
            );
          if (apart < 0.985) {
            // To the point where the faces meet: the edge itself.
            const [mx, my, mz] = [x, y, z];
            for (let round = 0; round < 12; round++) {
              let px = 0,
                py = 0,
                pz = 0;
              for (const m of here) {
                const off =
                  (met[m]! - x) * met[m + 3]! +
                  (met[m + 1]! - y) * met[m + 4]! +
                  (met[m + 2]! - z) * met[m + 5]!;
                px += off * met[m + 3]!;
                py += off * met[m + 4]!;
                pz += off * met[m + 5]!;
              }
              x += (1.6 * px) / count;
              y += (1.6 * py) / count;
              z += (1.6 * pz) / count;
            }
            const most = reach * step,
              far = Math.hypot(x - mx, y - my, z - mz);
            if (far > most) {
              x = mx + ((x - mx) * most) / far;
              y = my + ((y - my) * most) / far;
              z = mz + ((z - mz) * most) / far;
            }
          }
          vertex[place(i, j, k)] = points.length / 3;
          points.push(x, y, z);
          normal.push(a / l, b / l, d / l);
          sharp.push(apart < 0.93 ? 1 : 0);
          where.push(i, j, k);
        }
  }
  const indices: number[] = [];
  for (let q = 0; q < where.length; q += 3) {
    const [i, j, k] = [where[q]!, where[q + 1]!, where[q + 2]!],
      at = place(i, j, k),
      solid = value[at]! > 0;
    if (i < i0 || i >= i1 || k < k0 || k >= k1) continue;
    // Three edges start at a corner; each that crosses the skin has four cells round it.
    for (const [axis, u, v, edge] of [
      [1, wide, layer, j && k],
      [wide, layer, 1, k && i],
      [layer, 1, wide, i && j],
    ] as const) {
      if (!edge || value[at + axis]! > 0 === solid) continue;
      const a = vertex[at]!,
        b = vertex[at - u]!,
        c = vertex[at - u - v]!,
        d = vertex[at - v]!;
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      if (solid) indices.push(a, c, b, a, d, c);
      else indices.push(a, b, c, a, c, d);
    }
  }
  // Crumbs of a few triangles float free: they are not part of the rock.
  const root = Int32Array.from({ length: points.length / 3 }, (_, i) => i),
    find = (i: number) => {
      while (root[i] !== i) i = root[i] = root[root[i]!]!;
      return i;
    },
    size = new Int32Array(root.length);
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(indices[t]!);
    root[find(indices[t + 1]!)] = a;
    root[find(indices[t + 2]!)] = a;
  }
  for (let t = 0; t < indices.length; t += 3) size[find(indices[t]!)]!++;
  // What reaches the edge of a part goes on in the next one.
  if (part)
    for (let q = 0; q < where.length; q += 3)
      if (
        where[q]! <= i0 ||
        where[q]! >= i1 - 1 ||
        where[q + 2]! <= k0 ||
        where[q + 2]! >= k1 - 1
      )
        size[find(q / 3)] = 1e9;
  let kept = 0;
  const least = part ? 90 : Math.min(90, indices.length / 60);
  for (let t = 0; t < indices.length; t += 3)
    if (size[find(indices[t]!)]! >= least)
      for (let o = 0; o < 3; o++) indices[kept++] = indices[t + o]!;
  indices.length = kept;
  // On an edge each face keeps its own normal, so that the edge stays crisp.
  const made = new Map<number, number[]>();
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    if (!sharp[a] && !sharp[b] && !sharp[c]) continue;
    const p = points,
      [ux, uy, uz] = [0, 1, 2].map((o) => p[3 * b + o]! - p[3 * a + o]!) as [
        number,
        number,
        number,
      ],
      [vx, vy, vz] = [0, 1, 2].map((o) => p[3 * c + o]! - p[3 * a + o]!) as [
        number,
        number,
        number,
      ];
    let fx = uy * vz - uz * vy,
      fy = uz * vx - ux * vz,
      fz = ux * vy - uy * vx;
    const l = -Math.hypot(fx, fy, fz);
    if (l > -1e-9) continue;
    fx /= l;
    fy /= l;
    fz /= l;
    for (let o = 0; o < 3; o++) {
      const v = indices[t + o]!;
      if (!sharp[v]) continue;
      let list = made.get(v);
      if (!list) made.set(v, (list = []));
      let best = list.find(
        (w) =>
          normal[3 * w]! * fx +
            normal[3 * w + 1]! * fy +
            normal[3 * w + 2]! * fz >
          0.94,
      );
      if (best === undefined) {
        if (list.length) {
          best = points.length / 3;
          points.push(p[3 * v]!, p[3 * v + 1]!, p[3 * v + 2]!);
          normal.push(fx, fy, fz);
        } else {
          best = v;
          normal[3 * v] = fx;
          normal[3 * v + 1] = fy;
          normal[3 * v + 2] = fz;
        }
        list.push(best);
      }
      indices[t + o] = best;
    }
  }
  return {
    positions: Float32Array.from(points),
    normals: Float32Array.from(normal),
    indices: Uint32Array.from(indices),
    asked,
  };
}
