import { MOST_LAMPS } from "./choose";
import type { Lamp, LampBlocker } from "./types";

/** Samples across a beam. Even twelve at the highest setting fit in the 16 KiB scene block. */
export const MAX_RAYS = 256;
// Two 12-bit distances fit exactly in one float. At the longest reach each
// step is under 7 cm. Keep the combined scene block below 16 KiB.
export const DEPTH_STEPS = 4096;
export const shadowRays = (lamps: number) =>
  lamps <= 2 ? 96 : lamps <= 4 ? 128 : lamps <= 8 ? 192 : MAX_RAYS;

/** Project the edges onto a line across the cone one metre ahead. A sample holds
 * forward metres, not slant distance. All three sheets of haze and the surfaces
 * they cross read this same horizontal section through the flight plane. */
export function createBeamShadows() {
  const depth = new Float32Array(MAX_RAYS * MOST_LAMPS);
  const packed = new Float32Array(depth.length);
  const firstHit = new Float32Array(MAX_RAYS).fill(Infinity),
    lastHit = new Float32Array(MAX_RAYS);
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
    const base = index * n,
      pixels = n / (2 * width),
      closest = ahead - size;
    // Skip the outline if even its bounding square is behind a nearer
    // hit on every ray. Use the wider projection on each side of zero.
    if (closest > 0) {
      const left = (side - size) / (side < size ? closest : ahead + size),
        right = (side + size) / (side > -size ? closest : ahead + size),
        last = Math.min(n - 1, Math.floor(right * pixels + n / 2));
      let j = Math.max(0, Math.floor(left * pixels + n / 2));
      while (j <= last && depth[base + j]! < closest) j++;
      if (j > last) return;
    }
    // Transform the outline once into the lamp's frame. Only edges crossing
    // the cone touch the samples, regardless of the size of the field.
    const c = (fx * b.cos + fz * b.sin) * b.scale,
      s = (fx * b.sin - fz * b.cos) * b.scale,
      edges = b.outline.edges;
    let start = n,
      end = -1;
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
      start = Math.min(start, first);
      end = Math.max(end, last);
      for (let j = first; j <= last; j++) {
        const at = Math.max(lo, Math.min(hi, j + 0.5)),
          distance = 1 / (1 / a + (at - left) * slope);
        if (distance < firstHit[j]!) firstHit[j] = distance;
        if (distance > lastHit[j]!) lastHit[j] = distance;
      }
    }
    // Only the object with the nearest edge receives light. Its far edge
    // must travel with it, even if we project a farther object first.
    const units = (DEPTH_STEPS - 1) / (lamp.reach + 1);
    for (let j = start; j <= end; j++) {
      const near = firstHit[j]!;
      if (near < depth[base + j]!) {
        depth[base + j] = near;
        const back = Math.min(DEPTH_STEPS - 1, Math.round(lastHit[j]! * units));
        packed[base + j] = Math.round(near * units) + back / DEPTH_STEPS;
      }
      firstHit[j] = Infinity;
      lastHit[j] = 0;
    }
  }
  return {
    depth,
    packed,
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
        packed.fill(DEPTH_STEPS - 1, i * n, (i + 1) * n);
      }
      for (const b of blockers)
        for (let i = first; i < lamps.length; i++) project(lamps[i]!, i, n, b);
    },
  };
}
