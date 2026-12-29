import { GetFloatData } from "@babylonjs/core/Buffers/bufferUtils";
import { texelAt, type FacePrint } from "./component-print";

/** Faces with a picture on them, with the paint and the light of their material. */
export interface PrintedFaces {
  first: number;
  count: number;
  print: FacePrint;
  shine: readonly number[];
}
// Small depth-buffered portrait of the actual selected triangles. Avoid a
// second engine, texture readback stalls, per-frame PNG encoding or a second
// asset load. Only the active portrait owns scratch buffers.
export const width = 544,
  height = 288;
const channel = (linear: number) =>
  Math.min(255, 255 * Math.sqrt(Math.max(0, linear)));
export function drawComponent(
  positions: Float32Array,
  colors: Float32Array,
  projected: Float32Array,
  pixels: Uint8ClampedArray,
  depth: Float32Array,
  /** Quarter turns that bring the front of a piece before the camera. */
  turns = 0,
  cover?: Float32Array,
  prints: readonly PrintedFaces[] = [],
) {
  const cos = [1, 0, -1, 0][turns & 3],
    sin = [0, 1, 0, -1][turns & 3];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  // A fixed three-quarter angle keeps the direction of slew apparent.
  for (let face = 0; face < positions.length; face += 9) {
    // Hidden door boards collapse to a single point far outside the frame.
    const hidden =
      positions[face] === positions[face + 3] &&
      positions[face] === positions[face + 6] &&
      positions[face + 1] === positions[face + 4] &&
      positions[face + 1] === positions[face + 7] &&
      positions[face + 2] === positions[face + 5] &&
      positions[face + 2] === positions[face + 8];
    for (let i = face; i < face + 9; i += 3) {
      const x = positions[i] * cos - positions[i + 2] * sin,
        y = positions[i + 1],
        z = positions[i] * sin + positions[i + 2] * cos;
      // The scenes of the game are right-handed: seen from the bow, starboard is on the left.
      const u = -(x * 0.8 + z * 0.6),
        front = x * 0.6 - z * 0.8;
      const v = front * 0.6 - y * 0.8;
      projected[i] = u;
      projected[i + 1] = v;
      projected[i + 2] = front * 0.8 + y * 0.6;
      if (hidden) continue;
      x0 = Math.min(x0, u);
      x1 = Math.max(x1, u);
      y0 = Math.min(y0, v);
      y1 = Math.max(y1, v);
    }
  }
  const scale = Math.min(
    (width - 24) / Math.max(0.01, x1 - x0),
    (height - 18) / Math.max(0.01, y1 - y0),
  );
  for (let i = 0; i < positions.length; i += 3) {
    projected[i] = (projected[i] - (x1 + x0) / 2) * scale + width / 2;
    projected[i + 1] = (projected[i + 1] - (y1 + y0) / 2) * scale + height / 2;
  }
  depth.fill(-Infinity);
  pixels.fill(0);
  const printOf: (PrintedFaces | undefined)[] = [];
  for (const faces of prints)
    for (let i = 0; i < faces.count; i++) printOf[faces.first + i] = faces;
  const ink = [0, 0, 0];
  const clear: number[] = [];
  for (let i = 0; i < positions.length; i += 9)
    if ((cover?.[i / 9] ?? 1) < 1 || printOf[i / 9]?.print.cutOut)
      clear.push(i);
    else face(i, 1);
  // Glass last, the farthest pane first, over what stands behind it.
  const far = (i: number) =>
    projected[i + 2] + projected[i + 5] + projected[i + 8];
  clear.sort((a, b) => far(a) - far(b));
  for (const i of clear) face(i, Math.max(0.12, cover?.[i / 9] ?? 1));

  function face(i: number, solid: number) {
    const x = projected[i],
      y = projected[i + 1],
      z = projected[i + 2];
    const a = projected[i + 3] - x,
      b = projected[i + 4] - y,
      c = projected[i + 5] - z;
    const d = projected[i + 6] - x,
      e = projected[i + 7] - y,
      f = projected[i + 8] - z;
    const det = a * e - b * d;
    if (Math.abs(det) < 0.00001) return;
    const minX = Math.ceil(x + Math.min(0, a, d)),
      maxX = Math.floor(x + Math.max(0, a, d));
    const minY = Math.ceil(y + Math.min(0, b, e)),
      maxY = Math.floor(y + Math.max(0, b, e));
    if (minX > maxX || minY > maxY) return;
    // Light from upper left, cool reflected light on grazing edges.
    const nx = ((b * f - c * e) * scale) / det,
      ny = ((c * d - a * f) * scale) / det;
    const nz = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    const light =
      0.42 + Math.max(0, (-0.45 * nx - 0.77 * ny + 0.42) * nz) * 0.96;
    const rim = (1 - nz) ** 3 * 0.18,
      k = i / 3;
    let red = channel(colors[k] * light + rim * 0.3),
      green = channel(colors[k + 1] * light + rim * 0.65),
      blue = channel(colors[k + 2] * light + rim);
    const printed = printOf[i / 9],
      { paint, glow, uv, cutOut } = printed?.print ?? {},
      at = printed ? (i / 9 - printed.first) * 6 : 0,
      shine = printed?.shine;
    // A lit poster that also shines keeps its colours.
    const most = shine
      ? Math.max(
          1,
          shine[0] + shine[3],
          shine[1] + shine[4],
          shine[2] + shine[5],
        )
      : 1;
    /** The picture at one point; false where it is clear. */
    function print(u: number, v: number) {
      const s =
          uv![at]! +
          (uv![at + 2]! - uv![at]!) * u +
          (uv![at + 4]! - uv![at]!) * v,
        t =
          uv![at + 1]! +
          (uv![at + 3]! - uv![at + 1]!) * u +
          (uv![at + 5]! - uv![at + 1]!) * v,
        from = paint && texelAt(paint, s, t),
        shone = glow && texelAt(glow, s, t);
      if (cutOut && from !== undefined && paint!.data[from + 3]! < 128)
        return false;
      for (let c = 0; c < 3; c++) {
        const here =
            from === undefined ? 1 : (paint!.data[from + c]! / 255) ** 2,
          own = shone === undefined ? 1 : (glow!.data[shone + c]! / 255) ** 2;
        ink[c] = (here * shine![c]! + own * shine![c + 3]!) / most;
      }
      red = channel(ink[0]! * light + rim * 0.3);
      green = channel(ink[1]! * light + rim * 0.65);
      blue = channel(ink[2]! * light + rim);
      return true;
    }
    for (let row = minY; row <= maxY; row++) {
      for (let col = minX; col <= maxX; col++) {
        const u = ((col - x) * e - (row - y) * d) / det;
        if (u < 0 || u > 1) continue;
        const v = ((row - y) * a - (col - x) * b) / det;
        if (v < 0 || u + v > 1) continue;
        const sample = z + c * u + f * v,
          index = row * width + col;
        if (sample <= depth[index]) continue;
        if ((paint || glow) && !print(u, v)) continue;
        const to = index * 4;
        if (solid === 1) {
          depth[index] = sample;
          pixels[to] = red;
          pixels[to + 1] = green;
          pixels[to + 2] = blue;
          pixels[to + 3] = 255;
          continue;
        }
        const behind = (pixels[to + 3] / 255) * (1 - solid),
          all = solid + behind;
        pixels[to] = (red * solid + pixels[to] * behind) / all;
        pixels[to + 1] = (green * solid + pixels[to + 1] * behind) / all;
        pixels[to + 2] = (blue * solid + pixels[to + 2] * behind) / all;
        pixels[to + 3] = all * 255;
      }
    }
  }
}

interface Attribute {
  data: Uint8Array | Float32Array;
  format?: readonly [number, number, number, number, boolean, number];
}
function unpack(attribute?: Attribute) {
  return attribute?.format
    ? GetFloatData(attribute.data, ...attribute.format)
    : attribute?.data;
}
interface Part {
  points: Float32Array;
  indices: Uint32Array;
  paint?: Attribute;
  uv?: Attribute;
}
export interface PrintSource {
  part: number;
  matrix?: ArrayLike<number>;
  print: Omit<FacePrint, "uv">;
}
interface Pose {
  matrix: readonly number[] | Float32Array;
  tint: readonly number[];
}
export interface FlatPicture {
  positions: Float32Array;
  colors: Float32Array;
}
export interface PreviewRequest {
  geometry?: Part[] | FlatPicture;
  frame?: Pose[];
  prints?: readonly PrintSource[];
  turns: number;
  pixels?: Uint8ClampedArray<ArrayBuffer>;
}

export function transformCorners(
  positions: Float32Array,
  offset: number,
  p: ArrayLike<number>,
  indices: ArrayLike<number>,
  m: ArrayLike<number>,
) {
  for (let i = 0; i < indices.length; i++) {
    const src = indices[i] * 3,
      dst = offset + i * 3;
    for (let axis = 0; axis < 3; axis++)
      positions[dst + axis] =
        p[src] * m[axis] +
        p[src + 1] * m[4 + axis] +
        p[src + 2] * m[8 + axis] +
        m[12 + axis];
  }
}

/** One selection per raster. Keep the geometry, prints and scratch space there. */
export function componentRaster(geometry: Part[] | FlatPicture) {
  const size = Array.isArray(geometry)
    ? geometry.reduce((n, p) => n + p.indices.length, 0)
    : geometry.colors.length;
  const { positions, colors } = Array.isArray(geometry)
    ? { positions: new Float32Array(size * 3), colors: new Float32Array(size) }
    : geometry;
  const projected = new Float32Array(positions.length),
    depth = new Float32Array(width * height);
  const paints = Array.isArray(geometry)
    ? geometry.map((p) => unpack(p.paint))
    : [];
  const prints: PrintedFaces[] = [];
  function setPrints(parts: Part[], updated: readonly PrintSource[]) {
    for (const [i, { part, print, matrix: m }] of updated.entries()) {
      if (prints[i]) {
        Object.assign(prints[i].print, print);
        continue;
      }
      const { indices } = parts[part],
        from = unpack(parts[part].uv);
      const uv = new Float32Array(indices.length * 2);
      if (from)
        for (let k = 0; k < indices.length; k++) {
          const u = from[indices[k] * 2],
            v = from[indices[k] * 2 + 1];
          uv[k * 2] = m ? u * m[0] + v * m[4] + m[8] : u;
          uv[k * 2 + 1] = m ? u * m[1] + v * m[5] + m[9] : v;
        }
      const first =
        parts.slice(0, part).reduce((at, p) => at + p.indices.length, 0) / 3;
      prints.push({
        first,
        count: indices.length / 3,
        print: { ...print, uv },
        shine: [],
      });
    }
  }
  const cover = new Float32Array(size / 3).fill(1);
  let last: Pose[] | undefined;
  return ({
    frame,
    turns,
    pixels = new Uint8ClampedArray(width * height * 4),
    prints: updated,
  }: PreviewRequest) => {
    if (Array.isArray(geometry) && frame) {
      if (updated) setPrints(geometry, updated);
      let at = 0,
        printed = 0;
      for (let j = 0; j < geometry.length; j++) {
        const { indices, points } = geometry[j],
          paint = paints[j],
          { matrix, tint } = frame[j],
          before = last?.[j];
        if (!before || matrix.some((v, i) => v !== before.matrix[i]))
          transformCorners(positions, at * 3, points, indices, matrix);
        if (!before || tint.some((v, i) => v !== before.tint[i])) {
          cover.fill(tint[6], at / 3, (at + indices.length) / 3);
          for (let i = 0; i < indices.length; i += 3) {
            const src = indices[i] * 4;
            for (let axis = 0; axis < 3; axis++)
              colors[at + i + axis] =
                (paint?.[src + axis] ?? 1) * tint[axis] + tint[axis + 3];
          }
        }
        if (prints[printed]?.first === at / 3) prints[printed++].shine = tint;
        at += indices.length;
      }
      last = frame;
    }
    drawComponent(
      positions,
      colors,
      projected,
      pixels,
      depth,
      turns,
      cover,
      prints,
    );
    return pixels;
  };
}
