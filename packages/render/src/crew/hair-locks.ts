/** Shades of the locks: neighbours differ, none is so light that white hair burns out. */
const SHADES = [0.68, 0.84, 1, 0.76, 0.92];

/** Every block of a hair style gets its own shade, darker towards its lower end, on top of
 * the baked depth of the style. Without it a style is one patch of colour: all its blocks
 * have the same colour and their sides face the same few ways.
 *
 * Runs once when a style is attached, on the vertex colours that it has already. */
export function shadeHairLocks(
  points: ArrayLike<number>,
  indices: ArrayLike<number>,
  colors: { [at: number]: number },
  stride: number,
) {
  const count = points.length / 3,
    corner = new Int32Array(count),
    parent = new Int32Array(count),
    known = new Map<number, number>();
  // Blocks have hard edges, so their sides only meet by place.
  for (let i = 0; i < count; i++) {
    const at = i * 3,
      key =
        (Math.round(points[at] * 2048) + 8192) * 268435456 +
        (Math.round(points[at + 1] * 2048) + 8192) * 16384 +
        (Math.round(points[at + 2] * 2048) + 8192),
      first = known.get(key);
    if (first === undefined) known.set(key, i);
    corner[i] = first ?? i;
    parent[i] = i;
  }
  const top = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < indices.length; i += 3) {
    const a = top(corner[indices[i]]);
    parent[top(corner[indices[i + 1]])] = a;
    parent[top(corner[indices[i + 2]])] = a;
  }
  const locks = new Map<number, { low: number; high: number; shade: number }>();
  let low = Infinity,
    high = -Infinity;
  for (let i = 0; i < count; i++) {
    const y = points[i * 3 + 1],
      root = top(corner[i]),
      lock = locks.get(root);
    low = Math.min(low, y);
    high = Math.max(high, y);
    if (!lock)
      locks.set(root, {
        low: y,
        high: y,
        shade: SHADES[(locks.size * 2) % SHADES.length],
      });
    else {
      lock.low = Math.min(lock.low, y);
      lock.high = Math.max(lock.high, y);
    }
  }
  for (let i = 0; i < count; i++) {
    const y = points[i * 3 + 1],
      lock = locks.get(top(corner[i]))!,
      own = (y - lock.low) / Math.max(1e-4, lock.high - lock.low),
      whole = (y - low) / Math.max(1e-4, high - low),
      gain = lock.shade * (0.72 + 0.28 * own) * (0.8 + 0.5 * whole);
    for (let c = 0; c < 3; c++) {
      const at = i * stride + c;
      // The bake is deep in the gaps: keep it, but never black.
      colors[at] = (0.22 + 0.78 * colors[at]) * gain;
    }
  }
}
