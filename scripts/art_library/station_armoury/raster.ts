/** A small painter on the processor: finds what of a model can be seen at all,
 * and draws a quick picture of the result without a browser. */
export interface Shape {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}
type Vec = readonly [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Looks from the direction `turn` and `height` (radians) at the front faces.
 * Gives the triangle at each point of the picture, -1 for none. */
export function lookAt(
  shapes: readonly Shape[],
  turn: number,
  height: number,
  size: number,
) {
  const [st, ct, sh, ch] = [turn, height].flatMap((a) => [
    Math.sin(a),
    Math.cos(a),
  ]) as [number, number, number, number];
  const right: Vec = [ct, 0, -st],
    up: Vec = [-st * sh, ch, -ct * sh],
    towards: Vec = [st * ch, sh, ct * ch];
  const flat = shapes.map(({ positions }) => {
    const out = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const p: Vec = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
      out[i] = dot(p, right);
      out[i + 1] = dot(p, up);
      out[i + 2] = dot(p, towards);
    }
    return out;
  });
  const low = [Infinity, Infinity],
    high = [-Infinity, -Infinity];
  for (const points of flat)
    for (let i = 0; i < points.length; i++)
      if (i % 3 < 2) {
        low[i % 3] = Math.min(low[i % 3]!, points[i]!);
        high[i % 3] = Math.max(high[i % 3]!, points[i]!);
      }
  const scale =
    (size - 2) / Math.max(high[0]! - low[0]!, high[1]! - low[1]!, 1e-6);
  const depth = new Float32Array(size * size).fill(-Infinity),
    face = new Int32Array(size * size).fill(-1);
  let first = 0;
  shapes.forEach(({ indices }, s) => {
    const points = flat[s]!;
    for (let i = 0; i < indices.length; i += 3) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [0, 1, 2].flatMap((k) => {
        const at = indices[i + k]! * 3;
        return [
          (points[at]! - low[0]!) * scale + 1,
          (points[at + 1]! - low[1]!) * scale + 1,
          points[at + 2]!,
        ];
      }) as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (area <= 0) continue;
      const x1 = Math.ceil(Math.max(ax, bx, cx)),
        y1 = Math.ceil(Math.max(ay, by, cy));
      for (let y = Math.floor(Math.min(ay, by, cy)); y <= y1; y++)
        for (let x = Math.floor(Math.min(ax, bx, cx)); x <= x1; x++) {
          const u = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area,
            v = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area,
            w = 1 - u - v;
          if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue;
          const z = u * az + v * bz + w * cz,
            at = y * size + x;
          if (z > depth[at]!) {
            depth[at] = z;
            face[at] = first + i / 3;
          }
        }
    }
    first += indices.length / 3;
  });
  return face;
}

/** The shapes without the faces nobody sees: what is under the clothes, inside
 * a housing or below. */
export function outside(shapes: readonly Shape[]): Shape[] {
  const seen = new Uint8Array(
    shapes.reduce((n, s) => n + s.indices.length / 3, 0),
  );
  const mark = (turn: number, height: number) => {
    for (const f of lookAt(shapes, turn, height, 640)) if (f >= 0) seen[f] = 1;
  };
  for (const height of [0, 0.6, 1.1])
    for (let i = 0; i < 8; i++) mark((i * Math.PI) / 4, height);
  mark(0, 1.55);
  let first = 0;
  return shapes.map((shape) => {
    const from = first;
    first += shape.indices.length / 3;
    return {
      ...shape,
      indices: shape.indices.filter((_, i) => seen[from + Math.floor(i / 3)]),
    };
  });
}

/** Rows of pictures from the game's side, as a PPM file. */
export function picture(models: readonly Shape[][], size = 420, across = 6) {
  const rows = Math.ceil(models.length / across),
    out = Buffer.alloc(size * across * size * rows * 3, 60);
  const light: Vec = [0.35, 0.8, 0.5];
  models.forEach((shapes, m) => {
    const faces = shapes.flatMap((shape, s) =>
      Array.from({ length: shape.indices.length / 3 }, (_, i) => ({
        shape,
        s,
        i,
      })),
    );
    lookAt(shapes, 0.25, 0.75, size).forEach((f, at) => {
      if (f < 0) return;
      const { shape, i } = faces[f]!;
      const three = [0, 1, 2].map((k) => shape.indices[i * 3 + k]!);
      // Lit at the points and blended over the face, much as the game does.
      const shade =
        three.reduce((sum, v) => {
          const n = shape.normals.subarray(v * 3, v * 3 + 3) as unknown as Vec;
          return sum + 0.35 + 0.65 * Math.max(0, dot(n, light));
        }, 0) / 3;
      const x = (at % size) + (m % across) * size,
        y = size - 1 - Math.floor(at / size) + Math.floor(m / across) * size;
      for (let k = 0; k < 3; k++) {
        const c =
          three.reduce((sum, v) => sum + shape.colors[v * 4 + k]!, 0) / 3;
        out[(y * size * across + x) * 3 + k] = Math.min(
          255,
          Math.sqrt(c * shade) * 255,
        );
      }
    });
  });
  return Buffer.concat([
    Buffer.from(`P6\n${size * across} ${size * rows}\n255\n`),
    out,
  ]);
}
