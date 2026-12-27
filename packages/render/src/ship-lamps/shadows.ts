import { MOST_LAMPS } from "./choose";
import type { Lamp, LampBlocker } from "./types";

/** Samples across a beam. Even twelve at the highest setting fit in the 16 KiB scene block. */
export const MAX_RAYS = 256;
export const shadowRays = (lamps: number) =>
  lamps <= 2 ? 96 : lamps <= 4 ? 128 : lamps <= 8 ? 192 : MAX_RAYS;

/** Project the edges onto a line across the cone one metre ahead. A sample holds
 * forward metres, not slant distance. All three sheets of haze and the surfaces
 * they cross read this same horizontal section through the flight plane. */
export function createBeamShadows() {
  const depth = new Float32Array(MAX_RAYS * MOST_LAMPS);
  const scale = new Float32Array(MOST_LAMPS);
  function project(lamp: Lamp, index: number, n: number, b: LampBlocker) {
    if (lamp.source && lamp.source === b.source) return;
    const dx = b.x - lamp.at[0],
      dz = b.z - lamp.at[2],
      size = b.outline.radius * b.scale,
      reach = lamp.reach + size;
    if (dx * dx + dz * dz > reach * reach) return;
    const fx = lamp.way[0],
      fz = lamp.way[2],
      ahead = dx * fx + dz * fz,
      side = dz * fx - dx * fz,
      width = scale[index]!;
    if (ahead < -size || Math.abs(side) > size + (ahead + size) * width) return;
    // Transform the outline once into the lamp's frame. Only edges crossing
    // the cone touch the samples, regardless of the size of the field.
    const c = (fx * b.cos + fz * b.sin) * b.scale,
      s = (fx * b.sin - fz * b.cos) * b.scale,
      edges = b.outline.edges,
      base = index * n,
      pixels = n / (2 * width);
    for (let i = 0; i < edges.length; i += 4) {
      const x = edges[i]!,
        z = edges[i + 1]!,
        u = edges[i + 2]!,
        v = edges[i + 3]!;
      let a = ahead + c * x - s * z,
        l = side + s * x + c * z,
        bEnd = ahead + c * u - s * v,
        r = side + s * u + c * v;
      // Clip at the glass before dividing. A lamp may be inside the bounds
      // of a carved rock, looking along the passage it just opened.
      if (a < 0.01 && bEnd < 0.01) continue;
      if (a < 0.01) {
        l += ((r - l) * (0.01 - a)) / (bEnd - a);
        a = 0.01;
      }
      if (bEnd < 0.01) {
        r += ((l - r) * (0.01 - bEnd)) / (a - bEnd);
        bEnd = 0.01;
      }
      const left = (l / a) * pixels + n / 2,
        right = (r / bEnd) * pixels + n / 2,
        lo = Math.min(left, right),
        hi = Math.max(left, right);
      if (hi < 0 || lo >= n || hi === lo) continue;
      // Cover partial bins too: a thin part must not vanish between rays.
      // Inverse depth is linear along the projected edge.
      const first = Math.max(0, Math.floor(lo)),
        last = Math.min(n - 1, Math.floor(hi)),
        slope = (1 / bEnd - 1 / a) / (right - left);
      for (let j = first; j <= last; j++) {
        const at = Math.max(lo, Math.min(hi, j + 0.5)),
          distance = 1 / (1 / a + (at - left) * slope);
        if (distance < depth[base + j]!) depth[base + j] = distance;
      }
    }
  }
  return {
    depth,
    scale,
    update(
      lamps: readonly Lamp[],
      first: number,
      n: number,
      blockers: Iterable<LampBlocker>,
    ) {
      for (let i = first; i < lamps.length; i++) {
        const lamp = lamps[i]!;
        // The dip of a helmet makes its horizontal opening a little wider.
        const cos = Math.cos((lamp.outer * Math.PI) / 180),
          flat = lamp.way[0] ** 2 + lamp.way[2] ** 2;
        scale[i] = Math.sqrt(
          (1 - cos * cos) / Math.max(0.01, flat + cos * cos - 1),
        );
        depth.fill(lamp.reach + 1, i * n, (i + 1) * n);
      }
      for (const b of blockers)
        for (let i = first; i < lamps.length; i++) project(lamps[i]!, i, n, b);
    },
  };
}
