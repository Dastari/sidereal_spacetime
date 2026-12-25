import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { facePrint, texelAt, type FacePrint } from "./component-print";

export interface SelectedPiece {
  mesh: Mesh;
  // Source vertex indices, in triangle order, for just the selected placement.
  vertices: number[];
  instance?: Matrix;
  /** Colour of each source vertex, four numbers, where the mesh has a picture. */
  paint?: Float32Array;
  /** Colour of this one copy, where copies of one mesh have their own. */
  colour?: readonly number[];
}

/** Faces with a picture on them, with the paint and the light of their material. */
export interface PrintedFaces {
  first: number;
  count: number;
  print: FacePrint;
  shine: readonly number[];
}
const faces = (offset: number, vertices: readonly number[]) => ({
  first: offset / 9,
  count: vertices.length / 3,
});

/** One pose for the mask and inspection portrait. Work in ship coordinates
 * so neither a flying hull nor an origin shift invalidates a stationary part. */
export function selectionPose(parts: SelectedPiece[], root: TransformNode) {
  let size = 0;
  let printed = false;
  const prints: PrintedFaces[] = [];
  const sources = parts.map(({ mesh, vertices, instance, paint, colour }) => {
    const offset = size;
    size += vertices.length * 3;
    const print =
      paint || colour
        ? undefined
        : facePrint(mesh, vertices, () => (printed = true));
    const shine = [1, 1, 1, 0, 0, 0];
    if (print) prints.push({ ...faces(offset, vertices), shine, print });
    return {
      mesh,
      instance,
      vertices,
      offset,
      local: Matrix.Zero(),
      p: mesh.getVerticesData("position")!,
      colors: paint ?? mesh.getVerticesData("color"),
      whole: !!paint,
      colour,
      tint: [NaN, 0, 0, 0, 0, 0, 1],
      shine,
    };
  });
  const positions = new Float32Array(size);
  // Each authored face belongs to a single paint span.
  const colors = new Float32Array(size / 3);
  // How much of what is behind it each face hides: glass shows its inside.
  const cover = new Float32Array(size / 9).fill(1);
  const relative = Matrix.Identity();
  let revision = 0;
  function update() {
    let moved = false,
      changed = false;
    for (const {
      mesh,
      instance,
      local,
      vertices,
      p,
      offset,
      colors: paint,
      whole,
      colour,
      tint,
      shine,
    } of sources) {
      if (mesh.isDisposed()) continue;
      mesh.computeWorldMatrix(true);
      if (instance) instance.multiplyToRef(mesh._localMatrix, relative);
      else relative.copyFrom(mesh._localMatrix);
      for (
        let n = mesh.parent as TransformNode | null;
        n && n !== root;
        n = n.parent as TransformNode | null
      )
        relative.multiplyToRef(n._localMatrix, relative);
      const pose = !local.equals(relative);
      if (pose) {
        moved = true;
        local.copyFrom(relative);
      }
      const material = mesh.material as {
        albedoColor?: Color3;
        diffuseColor?: Color3;
        emissiveColor?: Color3;
        emissiveIntensity?: number;
        alpha?: number;
      } | null;
      const base = material?.albedoColor ?? material?.diffuseColor;
      const glow = material?.emissiveColor;
      const strength = material?.emissiveIntensity ?? 1;
      // Colours read from a picture are complete: nothing is mixed into them.
      const r = whole ? 1 : (base?.r ?? 0.32) * (colour?.[0] ?? 1),
        g = whole ? 1 : (base?.g ?? 0.42) * (colour?.[1] ?? 1),
        b = whole ? 1 : (base?.b ?? 0.55) * (colour?.[2] ?? 1);
      const lit = whole ? 0 : strength;
      const er = (glow?.r ?? 0) * lit,
        eg = (glow?.g ?? 0) * lit,
        eb = (glow?.b ?? 0) * lit;
      const solid = whole ? 1 : (material?.alpha ?? 1);
      const repaint =
        tint[6] !== solid ||
        tint[0] !== r ||
        tint[1] !== g ||
        tint[2] !== b ||
        tint[3] !== er ||
        tint[4] !== eg ||
        tint[5] !== eb;
      if (!pose && !repaint) continue;
      if (repaint) {
        changed = true;
        tint[0] = r;
        tint[1] = g;
        tint[2] = b;
        tint[3] = er;
        tint[4] = eg;
        tint[5] = eb;
        tint[6] = solid;
        for (let i = 0; i < 6; i++) shine[i] = tint[i]!;
        cover.fill(solid, offset / 9, (offset / 3 + vertices.length) / 3);
      }
      const m = local.m;
      for (let i = 0; i < vertices.length; i++) {
        const idx = vertices[i];
        if (pose) {
          const src = idx * 3,
            dst = offset + i * 3;
          for (let axis = 0; axis < 3; axis++)
            positions[dst + axis] =
              p[src] * m[axis] +
              p[src + 1] * m[4 + axis] +
              p[src + 2] * m[8 + axis] +
              m[12 + axis];
        }
        if (repaint && i % 3 === 0) {
          const dst = offset / 3 + i;
          for (let axis = 0; axis < 3; axis++)
            colors[dst + axis] =
              (paint?.[idx * 4 + axis] ?? 1) * tint[axis] + tint[axis + 3];
        }
      }
    }
    if (changed || moved || printed) revision++;
    printed = false;
    return moved;
  }
  update();
  return {
    positions,
    colors,
    cover,
    prints,
    update,
    get revision() {
      return revision;
    },
  };
}

// Small depth-buffered portrait of the actual selected triangles. Avoid a
// second engine, texture readback stalls, per-frame PNG encoding or a second
// asset load. Only the active portrait owns scratch buffers.
const width = 544,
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
  for (let i = 0; i < positions.length; i += 3) {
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
    // What is not there now, as the boards of a door in the other view, is one point far away.
    const face = i - (i % 9);
    if (
      [0, 1, 2].every(
        (k) =>
          positions[face + k] === positions[face + 3 + k] &&
          positions[face + k] === positions[face + 6 + k],
      )
    )
      continue;
    x0 = Math.min(x0, u);
    x1 = Math.max(x1, u);
    y0 = Math.min(y0, v);
    y1 = Math.max(y1, v);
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
      ink = [0, 0, 0];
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
      const { shine } = printed!;
      // A lit poster that also shines keeps its colours: nothing gets brighter than its print.
      const most = Math.max(
        1,
        shine[0]! + shine[3]!,
        shine[1]! + shine[4]!,
        shine[2]! + shine[5]!,
      );
      for (let c = 0; c < 3; c++) {
        const here =
            from === undefined ? 1 : (paint!.data[from + c]! / 255) ** 2,
          own = shone === undefined ? 1 : (glow!.data[shone + c]! / 255) ** 2;
        ink[c] = (here * shine[c]! + own * shine[c + 3]!) / most;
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

export function createComponentPreview(
  pose: Omit<ReturnType<typeof selectionPose>, "cover" | "prints"> & {
    cover?: Float32Array;
    prints?: readonly PrintedFaces[];
  },
  turns = 0,
) {
  let surface: HTMLCanvasElement | undefined;
  let context: CanvasRenderingContext2D | null | undefined;
  let image: ImageData, depth: Float32Array, projected: Float32Array;
  let rendered = -1,
    at = -Infinity,
    invalidate: (() => void) | undefined;
  return {
    changed() {
      if (
        invalidate &&
        rendered !== pose.revision &&
        performance.now() - at >= 50
      ) {
        const repaint = invalidate;
        invalidate = undefined;
        repaint();
      }
    },
    read(refresh: () => void) {
      if (typeof document === "undefined") return;
      if (!surface) {
        surface = document.createElement("canvas");
        surface.width = width;
        surface.height = height;
        context = surface.getContext("2d");
        if (!context) return;
        image = context.createImageData(width, height);
        depth = new Float32Array(width * height);
        projected = new Float32Array(pose.positions.length);
      }
      if (!context) return;
      invalidate = refresh;
      const now = performance.now();
      if (rendered !== pose.revision && now - at >= 50) {
        drawComponent(
          pose.positions,
          pose.colors,
          projected,
          image.data,
          depth,
          turns,
          pose.cover,
          pose.prints,
        );
        context.putImageData(image, 0, 0);
        rendered = pose.revision;
        at = now;
      }
      return surface;
    },
  };
}
