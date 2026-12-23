import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/** A glow mask is drawn into 512 x 512 pixels and then blurred. On a deck one of
 * them covers about 3 cm. */
export const GLOW_MASK_ERROR_M = 0.02;
/** Of one frame. */
const SLICE_MS = 2;
/** A mask that was just built often changes again: doors, views, late parts. */
const CALM_FRAMES = 60;
/** Below this many triangles there is nothing to win. */
const WORTH_IT = 500;

interface Range {
  start: number;
  count: number;
}
type Simplifier =
  (typeof import("meshoptimizer/simplifier"))["MeshoptSimplifier"];
let loading: Promise<Simplifier | undefined> | undefined;
/** Fetched after the first picture. Without it the masks stay as they are. */
const loadSimplifier = () =>
  (loading ??= import("meshoptimizer/simplifier")
    .then(async ({ MeshoptSimplifier }) => {
      if (!MeshoptSimplifier.supported) return undefined;
      await MeshoptSimplifier.ready;
      return MeshoptSimplifier;
    })
    .catch(() => undefined));

/** The frame around a lamp decides how much of its light is seen, so everything
 * this close to one stays exactly as it is. */
const LAMP_REACH_M = 0.05;
/** Wide enough for a point's own small cell with the reach on both sides. */
const CELL_M = 3 * LAMP_REACH_M;
/** One number for a cell; over a kilometre in each direction, exact in a double. */
const cellOf = (x: number, y: number, z: number, size = CELL_M) =>
  ((Math.floor(x / size) + 0x8000) * 0x10000 +
    (Math.floor(y / size) + 0x8000)) *
    0x10000 +
  (Math.floor(z / size) + 0x8000);

/** Adds the cells within reach of the triangles of a lamp. */
export function* addLampCells(
  cells: Set<number>,
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
) {
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0],
    seen = new Set<number>();
  let points = 0;
  const side = (p: number[], q: number[]) =>
    Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
  for (let i = 0; i < indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      a[k] = positions[indices[i]! * 3 + k]!;
      b[k] = positions[indices[i + 1]! * 3 + k]!;
      c[k] = positions[indices[i + 2]! * 3 + k]!;
    }
    // Points on the triangle, no further apart than the reach.
    const steps = Math.ceil(
      Math.max(side(a, b), side(b, c), side(c, a)) / LAMP_REACH_M,
    );
    for (let u = 0; u <= steps; u++)
      for (let v = 0; v <= steps - u; v++) {
        const s = steps ? u / steps : 1,
          t = steps ? v / steps : 0,
          r = 1 - s - t;
        const x = a[0]! * s + b[0]! * t + c[0]! * r,
          y = a[1]! * s + b[1]! * t + c[1]! * r,
          z = a[2]! * s + b[2]! * t + c[2]! * r;
        points++;
        const own = cellOf(x, y, z, LAMP_REACH_M);
        if (seen.has(own)) continue;
        seen.add(own);
        const low = (at: number) =>
            (Math.floor(at / LAMP_REACH_M) - 0.999) * LAMP_REACH_M,
          wide = 2.998 * LAMP_REACH_M;
        for (let n = 0; n < 8; n++)
          cells.add(
            cellOf(
              low(x) + (n & 1 ? wide : 0),
              low(y) + (n & 2 ? wide : 0),
              low(z) + (n & 4 ? wide : 0),
            ),
          );
      }
    if (points > 2000) {
      points = 0;
      yield;
    }
  }
}

/** Works through the ranges of one mesh, handing back control between them.
 * The ranges keep their order and owner, so a hidden object can still be found. */
export function* thinMask(
  simplifier: Pick<Simplifier, "simplify" | "simplifyWithAttributes">,
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  ranges: readonly Range[],
  lamps: ReadonlySet<number> = new Set(),
  error = GLOW_MASK_ERROR_M,
) {
  const vertices = positions.length / 3,
    /** Number of the vertex inside the range at hand, and which range that was. */
    local = new Uint32Array(vertices),
    seenIn = new Uint32Array(vertices),
    kept = new Uint32Array(vertices);
  const points: number[] = [],
    triangles: number[] = [],
    counts: number[] = [];
  for (const [n, { start, count }] of ranges.entries()) {
    const part = new Uint32Array(count * 3),
      own: number[] = [];
    for (let i = 0; i < part.length; i++) {
      const v = indices[start * 3 + i]!;
      if (seenIn[v] !== n + 1) {
        seenIn[v] = n + 1;
        local[v] = own.length;
        own.push(v);
      }
      part[i] = local[v]!;
    }
    const xyz = new Float32Array(own.length * 3);
    for (const [i, v] of own.entries())
      for (let k = 0; k < 3; k++) xyz[i * 3 + k] = positions[v * 3 + k]!;
    const fixed = new Uint8Array(own.length);
    let near = 0;
    if (lamps.size)
      for (let i = 0; i < fixed.length; i++)
        if (lamps.has(cellOf(xyz[i * 3]!, xyz[i * 3 + 1]!, xyz[i * 3 + 2]!)))
          near += fixed[i] = 1;
    const [left] =
      !part.length || near === fixed.length
        ? [part]
        : near
          ? simplifier.simplifyWithAttributes(
              part,
              xyz,
              3,
              new Float32Array(own.length),
              1,
              [0],
              fixed,
              0,
              error,
              ["ErrorAbsolute"],
            )
          : simplifier.simplify(part, xyz, 3, 0, error, ["ErrorAbsolute"]);
    counts.push(left.length / 3);
    for (const i of left) {
      const v = own[i]!;
      if (!kept[v]) {
        points.push(
          positions[v * 3]!,
          positions[v * 3 + 1]!,
          positions[v * 3 + 2]!,
        );
        kept[v] = points.length / 3;
      }
      triangles.push(kept[v]! - 1);
    }
    yield;
  }
  return { positions: points, indices: triangles, counts };
}

/** Takes detail out of finished masks that nobody can see in the blurred halo. */
export function createMaskThinner(
  /** What shines, for the frame of this mask. */
  lampsOf: (mask: Mesh) => readonly AbstractMesh[],
  changed: (mask: Mesh) => void,
) {
  let waiting: Mesh[] = [],
    calm = 0,
    simplifier: Simplifier | undefined,
    asked = false,
    work: { mesh: Mesh; steps: ReturnType<typeof thin> } | undefined;
  /** Masks with the same parent share them. */
  const lampCells = new Map<unknown, Set<number>>();
  function* thin(mesh: Mesh, tool: Simplifier) {
    let cells = lampCells.get(mesh.parent);
    if (!cells) {
      cells = new Set();
      const toMask = Matrix.Invert(mesh.computeWorldMatrix(true));
      for (const lamp of lampsOf(mesh)) {
        const points = lamp.getVerticesData("position"),
          indices = lamp.getIndices();
        if (!points || !indices) continue;
        const data = new VertexData();
        data.positions = new Float32Array(points);
        data.transform(lamp.computeWorldMatrix(true).multiply(toMask));
        yield* addLampCells(cells, data.positions, indices);
      }
      lampCells.set(mesh.parent, cells);
    }
    return yield* thinMask(
      tool,
      mesh.getVerticesData("position")!,
      mesh.getIndices()!,
      mesh.metadata.trianglePlacements,
      cells,
    );
  }
  return {
    /** New masks: what was begun for the old ones is dropped. */
    start(masks: readonly Mesh[]) {
      work = undefined;
      calm = 0;
      lampCells.clear();
      waiting = masks.filter((mesh) => mesh.getTotalIndices() / 3 >= WORTH_IT);
      // The last is taken first: those on screen.
      waiting.sort((a, b) => Number(a.isEnabled()) - Number(b.isEnabled()));
    },
    /** Once a frame. `busy`: parts of the masks are hidden for a moment. */
    step(busy: boolean) {
      if (!work && !waiting.length) return;
      if (busy || ++calm < CALM_FRAMES) return;
      if (!simplifier) {
        if (!asked) void loadSimplifier().then((it) => (simplifier = it));
        asked = true;
        return;
      }
      const until = performance.now() + SLICE_MS;
      do {
        if (!work) {
          const mesh = waiting.pop();
          if (!mesh) return;
          work = { mesh, steps: thin(mesh, simplifier) };
        }
        const { done, value } = work.steps.next();
        if (!done) continue;
        const { mesh } = work,
          data = new VertexData();
        work = undefined;
        data.positions = new Float32Array(value.positions);
        data.indices =
          value.positions.length / 3 < 65536
            ? new Uint16Array(value.indices)
            : new Uint32Array(value.indices);
        data.applyToMesh(mesh);
        let start = 0;
        mesh.metadata.trianglePlacements = (
          mesh.metadata.trianglePlacements as Range[]
        ).map((range, i) => {
          const next = { ...range, start, count: value.counts[i]! };
          start += next.count;
          return next;
        });
        if (!waiting.length) lampCells.clear();
        changed(mesh);
        return; // One new buffer a frame.
      } while (performance.now() < until);
    },
  };
}
