/**
 * (#2969) What the surface shader needs to know about the shape of a model: which triangles form one flat plate,
 * and which narrow strips are bevels, where paint wears off first. That never depends on where the model stands,
 * so it is worked out once for each model (the slow part), and placing it only moves points.
 *
 * Triangles keep their number and order, so the lists that say which triangles belong to which part stay right.
 * Only numbers here, no Babylon.
 */
export interface Faces {
  /** For each corner of the new mesh, the corner of the model that it comes from. */
  source: Uint32Array;
  /** The triangles, in the order of the model. */
  indices: Uint32Array;
  /** For each new corner, the plate it lies on. */
  plate: Uint16Array | Uint32Array;
  /** For each plate, the direction it looks in, three numbers. The first two are no real plates, see below. */
  facing: Float32Array;
}
/** Everything round shares one plate without borders, and all bevels share one that is nothing but border. */
export const ROUND = 0,
  BEVELS = 1;

/** An edge narrower than this is a bevel, in metres. */
const BEVEL = 0.045;

/** The numbers of equal points are equal: a hash table on whole quarter millimetres. */
function weld(positions: ArrayLike<number>, count: number) {
  const bits = Math.ceil(Math.log2(count * 2 + 2)),
    mask = 2 ** bits - 1,
    table = new Int32Array(mask + 1).fill(-1),
    grid = new Int32Array(count * 3),
    same = new Uint32Array(count);
  for (let i = 0; i < count * 3; i++)
    grid[i] = Math.round(positions[i]! * 4000);
  for (let i = 0; i < count; i++) {
    const x = grid[i * 3]!,
      y = grid[i * 3 + 1]!,
      z = grid[i * 3 + 2]!;
    let at =
      (Math.imul(x, 73856093) ^
        Math.imul(y, 19349663) ^
        Math.imul(z, 83492791)) >>>
      0;
    at = (at ^ (at >>> 15)) & mask;
    for (; ; at = (at + 1) & mask) {
      const j = table[at]!;
      if (j < 0) {
        table[at] = i;
        same[i] = i;
        break;
      }
      if (grid[j * 3] === x && grid[j * 3 + 1] === y && grid[j * 3 + 2] === z) {
        same[i] = j;
        break;
      }
    }
  }
  return same;
}

export function facesOf(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  indices: ArrayLike<number>,
): Faces {
  const triangles = indices.length / 3,
    points = positions.length / 3,
    same = weld(positions, points),
    face = new Float32Array(triangles * 3),
    area = new Float32Array(triangles),
    plate = new Int32Array(triangles),
    root = (i: number) => {
      while (plate[i] !== i) i = plate[i] = plate[plate[i]!]!;
      return i;
    };
  // Triangles that touch along an edge and lie in one plane are one plate. The edges are chained by their lower point.
  const first = new Int32Array(points).fill(-1),
    next = new Int32Array(triangles * 3),
    far = new Uint32Array(triangles * 3);
  for (let t = 0; t < triangles; t++) {
    plate[t] = t;
    const a = indices[t * 3]! * 3,
      b = indices[t * 3 + 1]! * 3,
      c = indices[t * 3 + 2]! * 3,
      ax = positions[b]! - positions[a]!,
      ay = positions[b + 1]! - positions[a + 1]!,
      az = positions[b + 2]! - positions[a + 2]!,
      bx = positions[c]! - positions[a]!,
      by = positions[c + 1]! - positions[a + 1]!,
      bz = positions[c + 2]! - positions[a + 2]!,
      x = ay * bz - az * by,
      y = az * bx - ax * bz,
      z = ax * by - ay * bx,
      long = Math.sqrt(x * x + y * y + z * z) || 1;
    face[t * 3] = x / long;
    face[t * 3 + 1] = y / long;
    face[t * 3 + 2] = z / long;
    area[t] = long / 2;
    for (let k = 0; k < 3; k++) {
      const p = same[indices[t * 3 + k]!]!,
        q = same[indices[t * 3 + ((k + 1) % 3)]!]!,
        low = Math.min(p, q),
        high = Math.max(p, q),
        side = t * 3 + k;
      let other = first[low]!;
      while (other >= 0 && far[other] !== high) other = next[other]!;
      if (other >= 0) {
        const o = Math.floor(other / 3);
        if (
          face[t * 3]! * face[o * 3]! +
            face[t * 3 + 1]! * face[o * 3 + 1]! +
            face[t * 3 + 2]! * face[o * 3 + 2]! >
          0.9995
        )
          plate[root(t)] = root(o);
        continue;
      }
      far[side] = high;
      next[side] = first[low]!;
      first[low] = side;
    }
  }
  // How wide each plate is: a narrow slanted strip is a bevel.
  const box = new Float32Array(triangles * 6),
    whole = new Float32Array(triangles);
  for (let i = 0; i < box.length; i += 6) {
    box[i] = box[i + 1] = box[i + 2] = Infinity;
    box[i + 3] = box[i + 4] = box[i + 5] = -Infinity;
  }
  for (let t = 0; t < triangles; t++) {
    const id = root(t);
    whole[id]! += area[t]!;
    for (let k = 0; k < 3; k++)
      for (let d = 0; d < 3; d++) {
        const v = positions[indices[t * 3 + k]! * 3 + d]!,
          at = id * 6 + d;
        if (v < box[at]!) box[at] = v;
        if (v > box[at + 3]!) box[at + 3] = v;
      }
  }
  const number = new Int32Array(triangles).fill(-1),
    facing: number[] = [0, 1, 0, 0, 1, 0],
    /** A triangle whose corners look where it looks itself is flat; the others are part of something round. */
    flat = (t: number) => {
      for (let k = 0; k < 3; k++) {
        const n = indices[t * 3 + k]! * 3;
        // Some models list their corners the other way round.
        if (
          Math.abs(
            normals[n]! * face[t * 3]! +
              normals[n + 1]! * face[t * 3 + 1]! +
              normals[n + 2]! * face[t * 3 + 2]!,
          ) < 0.998
        )
          return false;
      }
      return true;
    };
  let plates = 2;
  const plateAt = (t: number) => {
    const id = root(t);
    if (number[id]! < 0) {
      const [x, y, z] = [face[id * 3]!, face[id * 3 + 1]!, face[id * 3 + 2]!],
        at = id * 6,
        long = Math.max(
          box[at + 3]! - box[at]!,
          box[at + 4]! - box[at + 1]!,
          box[at + 5]! - box[at + 2]!,
          1e-4,
        );
      if (
        Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) < 0.99 &&
        whole[id]! / long < BEVEL
      )
        number[id] = BEVELS;
      else {
        number[id] = plates++;
        facing.push(x, y, z);
      }
    }
    return number[id] === BEVELS || flat(t) ? number[id]! : ROUND;
  };
  // A corner of the model that belongs to several plates becomes several corners.
  const made = new Int32Array(points).fill(-1),
    after: number[] = [],
    source: number[] = [],
    plateOf: number[] = [],
    out = new Uint32Array(indices.length);
  for (let t = 0; t < triangles; t++) {
    const own = plateAt(t);
    for (let k = 0; k < 3; k++) {
      const from = indices[t * 3 + k]!;
      let at = made[from]!;
      while (at >= 0 && plateOf[at] !== own) at = after[at]!;
      if (at < 0) {
        at = source.length;
        source.push(from);
        plateOf.push(own);
        after.push(made[from]!);
        made[from] = at;
      }
      out[t * 3 + k] = at;
    }
  }
  return {
    source: Uint32Array.from(source),
    indices: out,
    plate:
      plates < 65536 ? Uint16Array.from(plateOf) : Uint32Array.from(plateOf),
    facing: Float32Array.from(facing),
  };
}

/** The largest distance to a border that a corner can hold, in metres. Beyond it nothing changes any more. */
export const FAR_BORDER = 16;

/**
 * For each corner the distances to the four borders of its plate, seen along the main direction the plate looks in
 * (the same two directions as in the shader): low first, low second, high first, high second.
 * `positions` are those of the new corners where they stand, from corner `at` on; `turn` is the 3 x 3 part that brought
 * directions there. A bevel is nothing but border, something round has none.
 */
export function plateBorders(
  faces: Faces,
  positions: ArrayLike<number>,
  turn: ArrayLike<number>,
  out: Uint16Array,
  at: number,
) {
  const from = at * 3,
    { plate, facing } = faces,
    plates = facing.length / 3,
    axis = new Uint8Array(plates),
    box = new Float64Array(plates * 4);
  for (let i = 0; i < plates; i++) {
    const [x, y, z] = [facing[i * 3]!, facing[i * 3 + 1]!, facing[i * 3 + 2]!],
      a = Math.abs(x * turn[0]! + y * turn[3]! + z * turn[6]!),
      b = Math.abs(x * turn[1]! + y * turn[4]! + z * turn[7]!),
      c = Math.abs(x * turn[2]! + y * turn[5]! + z * turn[8]!);
    axis[i] = a >= b && a >= c ? 0 : b >= c ? 1 : 2;
    box.fill(Infinity, i * 4, i * 4 + 2).fill(-Infinity, i * 4 + 2, i * 4 + 4);
  }
  const u = (p: number) => positions[from + p * 3 + (axis[plate[p]!] ? 0 : 2)]!,
    v = (p: number) =>
      positions[from + p * 3 + (axis[plate[p]!] === 1 ? 2 : 1)]!;
  for (let p = 0; p < plate.length; p++) {
    const i = plate[p]! * 4,
      x = u(p),
      y = v(p);
    if (x < box[i]!) box[i] = x;
    if (y < box[i + 1]!) box[i + 1] = y;
    if (x > box[i + 2]!) box[i + 2] = x;
    if (y > box[i + 3]!) box[i + 3] = y;
  }
  const pack = (d: number) =>
    Math.min(65535, Math.round((d / FAR_BORDER) * 65535));
  for (let p = 0; p < plate.length; p++) {
    const i = plate[p]! * 4,
      x = u(p),
      y = v(p),
      o = (at + p) * 4;
    if (i < 8) {
      out.fill(i === ROUND * 4 ? 65535 : 0, o, o + 4);
      continue;
    }
    out[o] = pack(x - box[i]!);
    out[o + 1] = pack(y - box[i + 1]!);
    out[o + 2] = pack(box[i + 2]! - x);
    out[o + 3] = pack(box[i + 3]! - y);
  }
}
