/**
 * (#2969) Turns shapes of many colours into one mesh whose corners say what they
 * are made of. Only numbers here, no Babylon, so that a worker or the asset build can do it.
 */
export interface Shape {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** The part of `indices` that belongs to this shape. */
  from?: number;
  count?: number;
  /** Row of the material list, two places in the palette, the part it belongs to, the ship's paint. */
  material: number;
  first: number;
  second: number;
  part: number;
  paint?: number;
  /** For a review page only: puts the shape somewhere else, turned by quarter turns around the height. */
  move?: readonly [x: number, y: number, z: number, quarters?: number];
}
export interface Joined {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Four bytes: material, first colour, second colour, 255 on the edges that wear. */
  keys: Uint8Array;
  /** Two halves: part, paint. */
  parts: Uint16Array;
  /** Borders of the flat plate that a corner belongs to, in the two directions that the plate lies in. */
  plates: Float32Array;
}

/** An edge narrower than this is a bevel, in metres. */
const BEVEL = 0.045;
/** So many steps fit into one direction of the number that stands for a point: three times 17 bits. */
const SPAN = 2 ** 17;

export function joinSurfaces(shapes: readonly Shape[]): Joined {
  let most = 0;
  for (const s of shapes) most += s.count ?? s.indices.length;
  const positions = new Float32Array(most * 3),
    normals = new Float32Array(most * 3),
    keys = new Uint8Array(most * 4),
    parts = new Uint16Array(most * 2),
    plates = new Float32Array(most * 4),
    indices = new Uint32Array(most);
  let corners = 0,
    used = 0;
  for (const s of shapes) {
    const from = s.from ?? 0,
      count = s.count ?? s.indices.length,
      triangles = count / 3,
      p = new Float32Array(count * 3),
      n = new Float32Array(count * 3),
      [mx, my, mz, quarters = 0] = s.move ?? [0, 0, 0, 0],
      cos = [1, 0, -1, 0][quarters & 3]!,
      sin = [0, 1, 0, -1][quarters & 3]!;
    for (let i = 0; i < count; i++) {
      const at = s.indices[from + i]! * 3,
        x = s.positions[at]!,
        z = s.positions[at + 2]!,
        a = s.normals[at]!,
        c = s.normals[at + 2]!;
      p[i * 3] = cos * x + sin * z + mx;
      p[i * 3 + 1] = s.positions[at + 1]! + my;
      p[i * 3 + 2] = cos * z - sin * x + mz;
      n[i * 3] = cos * a + sin * c;
      n[i * 3 + 1] = s.normals[at + 1]!;
      n[i * 3 + 2] = cos * c - sin * a;
    }
    // Triangles that lie in one plane and touch are one plate.
    const face = new Float32Array(triangles * 3),
      area = new Float32Array(triangles),
      plate = Int32Array.from({ length: triangles }, (_, i) => i),
      root = (i: number) => {
        while (plate[i] !== i) i = plate[i] = plate[plate[i]!]!;
        return i;
      },
      points = new Map<number, number>(),
      weld = new Uint32Array(count),
      low = [Infinity, Infinity, Infinity];
    let long = 0;
    for (let d = 0; d < 3; d++) {
      let high = -Infinity;
      for (let i = d; i < count * 3; i += 3) {
        low[d] = Math.min(low[d]!, p[i]!);
        high = Math.max(high, p[i]!);
      }
      long = Math.max(long, high - low[d]!);
    }
    // A quarter of a millimetre, counted from the shape itself, wherever it stands. Only a shape longer than 32 metres
    // gets wider steps.
    const step = Math.max(1 / 4000, long / (SPAN - 1)),
      grid = (i: number, d: number) =>
        Math.round((p[i * 3 + d]! - low[d]!) / step);
    for (let i = 0; i < count; i++) {
      const key = (grid(i, 0) * SPAN + grid(i, 1)) * SPAN + grid(i, 2);
      let at = points.get(key);
      if (at === undefined) points.set(key, (at = points.size));
      weld[i] = at;
    }
    const sides = new Map<number, number>(),
      size = points.size;
    for (let t = 0; t < triangles; t++) {
      const o = t * 9,
        ax = p[o + 3]! - p[o]!,
        ay = p[o + 4]! - p[o + 1]!,
        az = p[o + 5]! - p[o + 2]!,
        bx = p[o + 6]! - p[o]!,
        by = p[o + 7]! - p[o + 1]!,
        bz = p[o + 8]! - p[o + 2]!,
        x = ay * bz - az * by,
        y = az * bx - ax * bz,
        z = ax * by - ay * bx,
        long = Math.hypot(x, y, z) || 1;
      face.set([x / long, y / long, z / long], t * 3);
      area[t] = long / 2;
      for (let k = 0; k < 3; k++) {
        const a = weld[t * 3 + k]!,
          b = weld[t * 3 + ((k + 1) % 3)]!,
          key = a < b ? a * size + b : b * size + a,
          other = sides.get(key);
        if (other === undefined) {
          sides.set(key, t);
          continue;
        }
        const same =
          face[t * 3]! * face[other * 3]! +
          face[t * 3 + 1]! * face[other * 3 + 1]! +
          face[t * 3 + 2]! * face[other * 3 + 2]!;
        if (same > 0.9995) plate[root(t)] = root(other);
      }
    }
    // The place and size of each plate, seen along its main direction like in the shader.
    const extent = new Map<number, number[]>(),
      axisOf = (t: number) => {
        const x = Math.abs(face[t * 3]!),
          y = Math.abs(face[t * 3 + 1]!),
          z = Math.abs(face[t * 3 + 2]!);
        return x >= y && x >= z ? 0 : y >= z ? 1 : 2;
      };
    for (let t = 0; t < triangles; t++) {
      const id = root(t),
        axis = axisOf(id),
        u = axis === 0 ? 2 : 0,
        v = axis === 1 ? 2 : 1;
      let e = extent.get(id);
      if (!e)
        extent.set(id, (e = [Infinity, Infinity, -Infinity, -Infinity, 0]));
      for (let k = 0; k < 3; k++) {
        const at = (t * 3 + k) * 3;
        e[0] = Math.min(e[0]!, p[at + u]!);
        e[1] = Math.min(e[1]!, p[at + v]!);
        e[2] = Math.max(e[2]!, p[at + u]!);
        e[3] = Math.max(e[3]!, p[at + v]!);
      }
      e[4]! += area[t]!;
    }
    /** Corners made so far at a point with a direction: plate, corner, plate, corner ... */
    const made = new Map<number, number[]>();
    for (let t = 0; t < triangles; t++) {
      if (area[t]! < 1e-9) continue;
      const id = root(t),
        e = extent.get(id)!,
        straight = Math.max(
          Math.abs(face[id * 3]!),
          Math.abs(face[id * 3 + 1]!),
          Math.abs(face[id * 3 + 2]!),
        ),
        wide = e[4]! / Math.max(e[2]! - e[0]!, e[3]! - e[1]!, 1e-4),
        edge = straight < 0.99 && wide < BEVEL ? 255 : 0;
      for (let k = 0; k < 3; k++) {
        const i = t * 3 + k,
          key =
            weld[i]! * 2 ** 24 +
            ((Math.round(n[i * 3]! * 99) + 100) * 2 ** 16 +
              (Math.round(n[i * 3 + 1]! * 99) + 100) * 2 ** 8 +
              (Math.round(n[i * 3 + 2]! * 99) + 100));
        let there = made.get(key);
        if (!there) made.set(key, (there = []));
        let at = -1;
        for (let q = 0; q < there.length; q += 2)
          if (there[q] === id) at = there[q + 1]!;
        if (at < 0) {
          there.push(id, (at = corners++));
          positions.set(p.subarray(i * 3, i * 3 + 3), at * 3);
          normals.set(n.subarray(i * 3, i * 3 + 3), at * 3);
          keys.set([s.material, s.first, s.second, edge], at * 4);
          parts.set([s.part, s.paint ?? 0], at * 2);
          plates.set([e[0]!, e[1]!, e[2]!, e[3]!], at * 4);
        }
        indices[used++] = at;
      }
    }
  }
  return {
    positions: positions.slice(0, corners * 3),
    normals: normals.slice(0, corners * 3),
    indices: indices.slice(0, used),
    keys: keys.slice(0, corners * 4),
    parts: parts.slice(0, corners * 2),
    plates: plates.slice(0, corners * 4),
  };
}
