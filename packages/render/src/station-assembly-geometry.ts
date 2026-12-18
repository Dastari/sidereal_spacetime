import type { Channel } from "./atlas-paint";

// Assembly metres stay in the layout plane until a vertex is emitted.
// CCW loops describe an outward-facing upper plate or wall in XY / height.
export type Surface =
  Channel | "window" | "solar" | "ice" | "amber" | "locator";
type Point = [number, number, number];
type Section = [number, number][];
type Batch = {
  positions: number[];
  normals: number[];
  indices: number[];
  uvs: number[];
  colors: number[];
};
const tau = Math.PI * 2;
export function assemblyPanels({ undersides = true } = {}) {
  const batches = new Map<Surface, Batch>();
  let minX = Infinity,
    minY = Infinity,
    minH = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxH = -Infinity;
  function face(
    surface: Surface,
    points: Point[],
    tile: number,
    gain: number,
    rgb?: readonly number[],
  ) {
    let batch = batches.get(surface);
    if (!batch) {
      batch = { positions: [], normals: [], indices: [], uvs: [], colors: [] };
      batches.set(surface, batch);
    }
    const { positions, normals, indices, uvs, colors } = batch;
    const first = positions.length / 3;
    const [x, y, h] = points[0];
    const [u, v, w] = points[1];
    const [a, b, d] = points[points.length - 1];
    const nx = (v - y) * (d - h) - (w - h) * (b - y);
    const ny = (w - h) * (a - x) - (u - x) * (d - h);
    const nh = (u - x) * (b - y) - (v - y) * (a - x);
    const norm = Math.hypot(nx, ny, nh);
    if (norm < 1e-8) return;
    // Preserve the ship's atlas panel proportions. Long bulkheads repeat
    // at the same world scale. Narrow lips sample the machined centre.
    const broad = Math.abs(nh) > 0.78 * norm;
    const scale = broad ? 1 / 16 : 1 / 24;
    const centerU = ((tile & 3) + 0.5) * 0.25;
    const centerV = (((tile >> 2) & 3) + 0.5) * 0.25;
    const side = Math.abs(nx) > Math.abs(ny);
    for (const [px, py, pz] of points) {
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
      minH = Math.min(minH, pz);
      maxH = Math.max(maxH, pz);
      positions.push(px, pz, -py);
      normals.push(nx / norm, nh / norm, -ny / norm);
      uvs.push(
        centerU + (broad || !side ? px : py) * scale,
        centerV + (broad ? py : pz) * scale,
      );
      const shade = gain * (broad || pz > h ? 1 : 0.76);
      if (rgb) colors.push(shade * rgb[0], shade * rgb[1], shade * rgb[2], 1);
      else colors.push(shade, shade, shade, 1);
    }
    for (let i = 2; i < points.length; i++)
      indices.push(first, first + i, first + i - 1);
  }
  function frame(x: number, y: number, angle: number) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    function point(u: number, v: number, h: number): Point {
      return [x + u * c - v * s, y + u * s + v * c, h];
    }
    function child(u: number, v: number, theta = 0) {
      const [a, b] = point(u, v, 0);
      return frame(a, b, angle + theta);
    }
    // A stencil needs just two triangles. Fold it into the existing hull
    // material so painting thousands of lane marks adds no draw calls.
    function mark(
      surface: Surface | "gold" | "blue",
      u: number,
      v: number,
      z: number,
      length: number,
      width: number,
      gain = 1,
    ) {
      if (width <= 0 || length <= 0) return;
      const x = length / 2,
        y = width / 2;
      const paint =
        surface === "gold"
          ? [2.55, 1.24, 0.071]
          : surface === "blue"
            ? [0.19, 0.42, 1.04]
            : undefined;
      face(
        surface === "gold" || surface === "blue" ? "metal" : surface,
        [
          point(u - x, v - y, z),
          point(u + x, v - y, z),
          point(u + x, v + y, z),
          point(u - x, v + y, z),
        ],
        0,
        gain,
        paint,
      );
    }
    function shell(
      surface: Surface,
      section: Section,
      z: number,
      height: number,
      inset = 0,
    ) {
      const top = z + height;
      const tile =
        (Math.floor(x + section[0][0] * 4) ^
          Math.floor(y + section[0][1] * 7)) &
        15;
      const bevel = Math.min(height * 0.44, inset);
      const low = section.map(([u, v]) => point(u, v, z));
      const shoulders = section.map(([u, v]) => point(u, v, top - bevel));
      let lid = shoulders;
      if (bevel) {
        let x0 = 0,
          y0 = 0;
        for (const [u, v] of section) {
          x0 += u / section.length;
          y0 += v / section.length;
        }
        let dx = 0,
          dy = 0;
        for (const [u, v] of section) {
          dx = Math.max(dx, Math.abs(u - x0));
          dy = Math.max(dy, Math.abs(v - y0));
        }
        const sx = 1 - Math.min(0.55, bevel / dx),
          sy = 1 - Math.min(0.55, bevel / dy);
        lid = section.map(([u, v]) =>
          point(x0 + (u - x0) * sx, y0 + (v - y0) * sy, top),
        );
      }
      for (let i = 0; i < low.length; i++) {
        const j = (i + 1) % low.length;
        face(surface, [low[i], low[j], shoulders[j], shoulders[i]], tile, 0.92);
        if (bevel)
          face(
            surface,
            [shoulders[i], shoulders[j], lid[j], lid[i]],
            tile,
            1.24,
          );
      }
      face(surface, lid, tile, 1);
      if (undersides) face(surface, low.reverse(), tile, 0.71);
    }
    // Height is measured from the underside. All structural plates use
    // the same corner cuts, including small duct covers and port collars.
    function plate(
      surface: Surface,
      u: number,
      v: number,
      z: number,
      length: number,
      width: number,
      height: number,
      corner = 0,
      bevel = 0,
    ) {
      const l = u - length / 2,
        r = u + length / 2,
        f = v - width / 2,
        b = v + width / 2;
      const p = Math.min(corner, length * 0.43, width * 0.43);
      shell(
        surface,
        p
          ? [
              [l + p, f],
              [r - p, f],
              [r, f + p],
              [r, b - p],
              [r - p, b],
              [l + p, b],
              [l, b - p],
              [l, f + p],
            ]
          : [
              [l, f],
              [r, f],
              [r, b],
              [l, b],
            ],
        z,
        height,
        bevel,
      );
    }
    function drum(
      surface: Surface,
      radius: number,
      z: number,
      height: number,
      bevel = 0,
      sides = 12,
    ) {
      const loop: Section = [];
      for (let i = 0; i < sides; i++) {
        const a = ((i + 0.5) * tau) / sides;
        loop.push([radius * Math.cos(a), radius * Math.sin(a)]);
      }
      shell(surface, loop, z, height, bevel);
    }
    // Concentric trapezoids share exact radial boundaries, including
    // the final segment where the two ends of a ring meet.
    function sector(
      surface: Surface,
      r: number,
      width: number,
      start: number,
      span: number,
      z: number,
      height: number,
    ) {
      const at = (r: number, t: number): [number, number] => [
        r * Math.cos(t),
        r * Math.sin(t),
      ];
      const a = Math.min(start, start + span),
        b = Math.max(start, start + span);
      const ri = r - width / 2,
        ro = r + width / 2;
      shell(surface, [at(ri, a), at(ro, a), at(ro, b), at(ri, b)], z, height);
    }
    return { plate, drum, sector, child, mark };
  }
  return {
    batches,
    frame,
    bounds: () => ({ minX, minY, minH, maxX, maxY, maxH }),
  };
}
export type ModuleFrame = ReturnType<
  ReturnType<typeof assemblyPanels>["frame"]
>;
