/**
 * A ship seen straight from above, drawn from its own triangles and without a graphics card, for the
 * ship window. Every point also knows which part it belongs to, so that a part can be lit by
 * itself and a line can end on it. Runs in a worker (`worker.ts`).
 */
import { GetFloatData } from "@babylonjs/core/Buffers/bufferUtils";

/** The picture has the bow at the right and port at the top. */
export interface MapFrame {
  /** Metres in the frame of the ship: the stern end and the port side of the picture. */
  aft: number;
  port: number;
  /** Points of the picture to a metre. */
  k: number;
  width: number;
  height: number;
}
export interface MapAttribute {
  data: Uint8Array | Float32Array;
  /** Number of values, type, offset, stride, normalized, points: as in the buffer it was copied from. */
  format?: readonly [number, number, number, number, boolean, number];
}
export interface MapMesh {
  points: MapAttribute;
  colors?: MapAttribute;
  indices: Uint32Array | Uint16Array;
  /** One for each copy, into the frame of the ship (X to starboard, Y up, Z aft). */
  matrices: readonly (readonly number[] | Float32Array)[];
  /** Paint and own light, linear. */
  tint: readonly [number, number, number];
  glow: readonly [number, number, number];
  /** Below 1 for glass. */
  solid: number;
  /** Whose triangles these are: first index, how many, number of the part. In order. */
  ranges: readonly (readonly [number, number, number])[];
}
export interface MapLayer {
  width: number;
  height: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
  /** Number of the part at each point; 0 is the ship itself. */
  parts: Uint16Array;
}

/** Points that are drawn for one point of the picture, along each side. */
const FINER = 2;
/** The lamp stands to port at the stern: light falls in from the upper left. */
const LAMP = [-0.42, 0.5, 0.757] as const;
const shade = (light: number) =>
  Math.min(255, Math.round(255 * Math.min(1, Math.max(0, light)) ** (1 / 2.2)));
const SHADES = Uint8Array.from({ length: 2049 }, (_, i) => shade(i / 2048));
const stored = (light: number) =>
  SHADES[light >= 1 ? 2048 : light > 0 ? (light * 2048) | 0 : 0]!;

const unpack = ({ data, format }: MapAttribute) =>
  format ? GetFloatData(data, ...format) : data;

/** Triangles that lie nearest to the eye. Each step is one mesh. */
export function* drawMap(
  meshes: Iterable<MapMesh>,
  { aft, port, k, width, height }: MapFrame,
): Generator<void, MapLayer> {
  const w = width * FINER,
    h = height * FINER,
    s = k * FINER,
    paint = new Uint32Array(w * h),
    top = new Float32Array(w * h).fill(-Infinity),
    owner = new Uint16Array(w * h);
  /** Panes over what lies below them, which is drawn first. */
  const glass: (() => void)[] = [];
  for (const mesh of meshes) {
    const draw = () => triangles(mesh);
    if (mesh.solid < 1) glass.push(draw);
    else draw();
    yield;
  }
  for (const draw of glass) draw();
  yield;
  return finish();

  function triangles(mesh: MapMesh) {
    const { indices, tint, glow, solid, ranges, matrices } = mesh,
      from = unpack(mesh.points),
      colors = mesh.colors && unpack(mesh.colors),
      count = from.length / 3,
      at = new Float32Array(from.length);
    for (const m of matrices) {
      for (let i = 0; i < count * 3; i += 3) {
        const x = from[i]!,
          y = from[i + 1]!,
          z = from[i + 2]!;
        // Bow to the right (-Z), port up (-X), height towards the eye.
        at[i] = (-(x * m[2]! + y * m[6]! + z * m[10]! + m[14]!) - aft) * s;
        at[i + 1] = (port + (x * m[0]! + y * m[4]! + z * m[8]! + m[12]!)) * s;
        at[i + 2] = x * m[1]! + y * m[5]! + z * m[9]! + m[13]!;
      }
      let range = 0;
      for (let i = 0; i + 2 < indices.length; i += 3) {
        while (
          range < ranges.length &&
          i >= ranges[range]![0] + ranges[range]![1]
        )
          range++;
        const own = ranges[range],
          part = own && i >= own[0] ? own[2] : 0;
        const a = indices[i]! * 3,
          b = indices[i + 1]! * 3,
          c = indices[i + 2]! * 3;
        const x = at[a]!,
          y = at[a + 1]!,
          z = at[a + 2]!,
          bx = at[b]! - x,
          by = at[b + 1]! - y,
          bz = at[b + 2]! - z,
          cx = at[c]! - x,
          cy = at[c + 1]! - y,
          cz = at[c + 2]! - z,
          det = bx * cy - by * cx;
        if (Math.abs(det) < 1e-6) continue;
        const left = Math.max(0, Math.ceil(x + Math.min(0, bx, cx) - 0.5)),
          right = Math.min(w - 1, Math.floor(x + Math.max(0, bx, cx) - 0.5)),
          upper = Math.max(0, Math.ceil(y + Math.min(0, by, cy) - 0.5)),
          lower = Math.min(h - 1, Math.floor(y + Math.max(0, by, cy) - 0.5));
        if (left > right || upper > lower) continue;
        // Slope in metres for a metre along the picture.
        const sx = ((bz * cy - by * cz) / det) * s,
          sy = ((bx * cz - bz * cx) / det) * s,
          long = Math.sqrt(sx * sx + sy * sy + 1),
          light =
            0.4 +
            0.8 * Math.max(0, (-sx * LAMP[0] + sy * LAMP[1] + LAMP[2]) / long);
        const [ia, ib, ic] = [
          indices[i]! * 4,
          indices[i + 1]! * 4,
          indices[i + 2]! * 4,
        ];
        const channel = (n: 0 | 1 | 2) =>
          (colors
            ? ((colors[ia + n]! + colors[ib + n]! + colors[ic + n]!) / 3) *
              tint[n]
            : tint[n]) *
            light +
          glow[n];
        const red = channel(0),
          green = channel(1),
          blue = channel(2);
        const color =
          stored(red) |
          (stored(green) << 8) |
          (stored(blue) << 16) |
          (255 << 24);
        const du = cy / det,
          dv = -by / det;
        for (let row = upper; row <= lower; row++) {
          const py = row + 0.5 - y;
          let u = ((left + 0.5 - x) * cy - py * cx) / det,
            v = (py * bx - (left + 0.5 - x) * by) / det;
          for (
            let col = left, p = row * w + left;
            col <= right;
            col++, p++, u += du, v += dv
          ) {
            if (u < -1e-5 || v < -1e-5 || u + v > 1.00001) continue;
            const high = z + u * bz + v * cz;
            if (high <= top[p]!) continue;
            if (solid < 1) {
              paint[p] = mixed(paint[p]!, color, solid);
              continue;
            }
            top[p] = high;
            paint[p] = color;
            owner[p] = part;
          }
        }
      }
    }
  }

  /** Smaller, with soft edges, the shade in corners and the shadow of what stands higher. */
  function finish(): MapLayer {
    const pixels = new Uint8ClampedArray(width * height * 4),
      parts = new Uint16Array(width * height),
      high = new Float32Array(width * height).fill(-Infinity);
    for (let y = 0, p = 0; y < height; y++)
      for (let x = 0; x < width; x++, p++) {
        let red = 0,
          green = 0,
          blue = 0,
          n = 0,
          sum = 0;
        const first = (y * w + x) * FINER;
        for (let j = 0; j < FINER; j++)
          for (let i = 0; i < FINER; i++) {
            const from = first + j * w + i,
              color = paint[from]!;
            if (!(color >>> 24)) continue;
            // Light is added up, not its stored number.
            red += (color & 255) ** 2;
            green += ((color >> 8) & 255) ** 2;
            blue += ((color >> 16) & 255) ** 2;
            sum += top[from]!;
            n++;
            if (owner[from]) parts[p] = owner[from]!;
          }
        if (!n) continue;
        high[p] = sum / n;
        pixels[p * 4] = Math.sqrt(red / n);
        pixels[p * 4 + 1] = Math.sqrt(green / n);
        pixels[p * 4 + 2] = Math.sqrt(blue / n);
        pixels[p * 4 + 3] = (255 * n) / (FINER * FINER);
      }
    const reach = AROUND.map(([x, y, m]) => {
      const dx = Math.round(x * m * k),
        dy = Math.round(y * m * k);
      return { dx, dy, m };
    });
    const cast = SHADOW_M.map((m) => ({
      dx: Math.round(LAMP[0] * m * k),
      dy: Math.round(-LAMP[1] * m * k),
      // So high must it stand there to keep the lamp off.
      rise: m * LAMP[2],
    }));
    const level = (x: number, y: number) =>
      x < 0 || y < 0 || x >= width || y >= height
        ? -Infinity
        : high[y * width + x]!;
    const light = new Float32Array(width * height).fill(1);
    for (let y = 0, p = 0; y < height; y++)
      for (let x = 0; x < width; x++, p++) {
        const here = high[p]!;
        if (here === -Infinity) continue;
        let hidden = 0;
        for (const { dx, dy, m } of reach) {
          const rise = level(x + dx, y + dy) - here;
          if (rise > 0.03) hidden += Math.min(1, rise / (m * 1.4));
        }
        let dark = 0;
        for (const { dx, dy, rise } of cast) {
          const over = level(x + dx, y + dy) - here - rise;
          if (over > dark) dark = over;
        }
        light[p] =
          (1 - 0.62 * (hidden / reach.length)) *
          (1 - 0.42 * Math.min(1, dark * 5));
      }
    soften(light, width, height, Math.max(1, Math.round(k * 0.045)));
    for (let p = 0; p < light.length; p++) {
      const f = Math.sqrt(light[p]!);
      if (f > 0.997 || !pixels[p * 4 + 3]) continue;
      for (let c = p * 4; c < p * 4 + 3; c++) pixels[c] = pixels[c]! * f;
    }
    return { width, height, pixels, parts };
  }
}
/** Ways to look for something higher, and how far (m). */
const AROUND = [0.14, 0.34, 0.8].flatMap((m, ring) =>
  Array.from({ length: 8 }, (_, i) => {
    const a = ((i + ring / 3) * Math.PI) / 4;
    return [Math.cos(a), Math.sin(a), m] as const;
  }),
);
const SHADOW_M = Array.from({ length: 16 }, (_, i) => 0.08 + i * 0.13);
/** The mean of what lies about each point, first along the rows, then down. */
function soften(light: Float32Array, w: number, h: number, r: number) {
  const line = new Float32Array(Math.max(w, h));
  const run = (from: number, step: number, n: number) => {
    let sum = 0;
    for (let i = 0; i < n; i++) line[i] = light[from + i * step]!;
    for (let i = -r; i <= r; i++) sum += line[Math.max(0, Math.min(n - 1, i))]!;
    for (let i = 0; i < n; i++) {
      light[from + i * step] = sum / (2 * r + 1);
      sum += line[Math.min(n - 1, i + r + 1)]! - line[Math.max(0, i - r)]!;
    }
  };
  for (let y = 0; y < h; y++) run(y * w, 1, w);
  for (let x = 0; x < w; x++) run(x, w, h);
}
function mixed(below: number, above: number, share: number) {
  if (!(below >>> 24)) return above;
  let out = 255 << 24;
  for (let bit = 0; bit < 24; bit += 8)
    out |=
      Math.round(
        ((below >>> bit) & 255) * (1 - share) + ((above >>> bit) & 255) * share,
      ) << bit;
  return out;
}

export interface MapCut {
  /** In points of the picture. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The place on it that is farthest from its edge: here a line ends. */
  at: readonly [number, number];
  /** How much of each point is the part, 0 to 255. */
  mask: Uint8Array;
}
/** The outline of each part that can be seen in this picture. */
export function cutParts({ width, height, pixels, parts }: MapLayer) {
  const boxes = new Map<number, [number, number, number, number]>();
  for (let y = 0, p = 0; y < height; y++)
    for (let x = 0; x < width; x++, p++) {
      const part = parts[p]!;
      if (!part) continue;
      const box = boxes.get(part);
      if (!box) boxes.set(part, [x, y, x, y]);
      else {
        if (x < box[0]) box[0] = x;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      }
    }
  const cuts = new Map<number, MapCut>();
  for (const [part, [x0, y0, x1, y1]] of boxes) {
    const w = x1 - x0 + 1,
      h = y1 - y0 + 1,
      mask = new Uint8Array(w * h);
    let seen = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = (y0 + y) * width + x0 + x;
        if (parts[p] !== part) continue;
        mask[y * w + x] = pixels[p * 4 + 3]!;
        seen++;
      }
    // A few points between two plates are no picture of a part.
    if (seen < 12) continue;
    cuts.set(part, { x: x0, y: y0, w, h, at: middle(mask, w, h), mask });
  }
  return cuts;
}
/** The point of a shape that lies deepest in it. Of equals the one nearest to its middle. */
export function middle(
  mask: ArrayLike<number>,
  w: number,
  h: number,
): readonly [number, number] {
  const deep = new Uint16Array(w * h),
    value = (x: number, y: number) =>
      x < 0 || y < 0 || x >= w || y >= h ? 0 : deep[y * w + x]!;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x])
        deep[y * w + x] =
          3 +
          Math.min(
            value(x - 1, y),
            value(x, y - 1),
            value(x - 1, y - 1) + 1,
            value(x + 1, y - 1) + 1,
          );
  let best = 0,
    off = Infinity,
    at: readonly [number, number] = [w / 2, h / 2];
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const p = y * w + x;
      if (!deep[p]) continue;
      deep[p] = Math.min(
        deep[p]!,
        3 + value(x + 1, y),
        3 + value(x, y + 1),
        4 + value(x + 1, y + 1),
        4 + value(x - 1, y + 1),
      );
      const away = Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2);
      if (deep[p]! > best || (deep[p] === best && away < off)) {
        best = deep[p]!;
        off = away;
        at = [x + 0.5, y + 0.5];
      }
    }
  return at;
}

/** A frame that holds these meshes, with `long` points along its longer side. */
export function frameOf(meshes: readonly MapMesh[], long: number): MapFrame {
  let west = Infinity,
    east = -Infinity,
    north = Infinity,
    south = -Infinity;
  for (const { points, matrices } of meshes) {
    const from = unpack(points);
    for (const m of matrices)
      for (let i = 0; i < from.length; i += 3) {
        const x = from[i]!,
          y = from[i + 1]!,
          z = from[i + 2]!,
          side = x * m[0]! + y * m[4]! + z * m[8]! + m[12]!,
          fore = -(x * m[2]! + y * m[6]! + z * m[10]! + m[14]!);
        if (fore < west) west = fore;
        if (fore > east) east = fore;
        if (side < north) north = side;
        if (side > south) south = side;
      }
  }
  if (!(east > west && south > north)) throw Error("There is no ship to draw");
  const edge = 0.01 * Math.max(east - west, south - north),
    w = east - west + 2 * edge,
    h = south - north + 2 * edge,
    k = long / Math.max(w, h);
  return {
    aft: west - edge,
    port: edge - north,
    k,
    width: Math.ceil(w * k),
    height: Math.ceil(h * k),
  };
}
/** White light round a shape: a firm line that is `line` wide, then a glow that ends after `glow`. */
export function rimOf(
  mask: Uint8Array,
  w: number,
  h: number,
  line: number,
  glow: number,
) {
  const pad = Math.ceil(line + glow) + 1,
    W = w + 2 * pad,
    H = h + 2 * pad,
    // Way to the shape in thirds of a point.
    far = new Uint16Array(W * H).fill(60000),
    value = (x: number, y: number) =>
      x < 0 || y < 0 || x >= W || y >= H ? 60000 : far[y * W + x]!;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x]) far[(y + pad) * W + x + pad] = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      far[y * W + x] = Math.min(
        value(x, y),
        value(x - 1, y) + 3,
        value(x, y - 1) + 3,
        value(x - 1, y - 1) + 4,
        value(x + 1, y - 1) + 4,
      );
  const pixels = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const p = y * W + x,
        way = (far[p] = Math.min(
          far[p]!,
          value(x + 1, y) + 3,
          value(x, y + 1) + 3,
          value(x + 1, y + 1) + 4,
          value(x - 1, y + 1) + 4,
        )),
        beyond = way / 3 - line,
        soft = Math.max(0, 1 - beyond / glow);
      pixels[p * 4 + 3] =
        beyond <= 0
          ? 255
          : Math.max(255 * Math.max(0, 1 - beyond), 120 * soft * soft);
    }
  return { pixels, w: W, h: H, pad };
}
