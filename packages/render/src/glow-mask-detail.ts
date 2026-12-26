import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

import type { MaskJob, ThinMask } from "./glow-mask-geometry";

/** Closer than this many metres a pixel, a wall whose edge moved would show a
 * visible strip of a lamp behind it, so the exact masks are drawn. */
const THIN_FROM_M = 0.03;
/** Back to the exact masks a little later, so nothing flickers at the limit. */
const EXACT_BELOW_M = 0.027;
/** A mask that was just built often changes again: doors, views, late parts. */
const CALM_FRAMES = 60;
/** Below this many triangles there is nothing to win. */
const WORTH_IT = 500;

interface Range {
  start: number;
  count: number;
}
/** Takes detail out of finished masks that nobody can see in the blurred halo. */
export function createMaskThinner(
  /** What shines, for the frame of this mask. */
  lampsOf: (mask: Mesh) => readonly AbstractMesh[],
  changed: (mask: Mesh) => void,
  /** Metres that one pixel of the glow picture covers at the ship. */
  pixel: () => number,
) {
  interface Look {
    geometry: Geometry;
    ranges: readonly Range[];
  }
  /** Both forms of every finished mask; one of them is on its mesh. */
  const looks = new Map<Mesh, { exact: Look; thin: Look }>();
  let far = false,
    shown = false,
    held = false;
  let waiting: Mesh[] = [],
    calm = 0,
    worker: Worker | undefined,
    work: { mesh: Mesh; exact: Look; result?: ThinMask } | undefined;
  const banks = new Set<number>();
  function stop() {
    worker?.terminate();
    worker = undefined;
    banks.clear();
    work = undefined;
    waiting = [];
  }
  function send(mesh: Mesh) {
    if (!worker) {
      const next = new Worker(
        new URL("./glow-mask-worker.ts", import.meta.url),
        { type: "module" },
      );
      worker = next;
      next.onmessage = ({ data }: MessageEvent<ThinMask | null>) => {
        // A new hull or a changed bank cancels the entire previous queue.
        if (worker !== next || !work) return;
        if (data) work.result = data;
        else stop();
      };
      next.onerror = next.onmessageerror = () => {
        if (worker === next) stop();
      };
    }
    const bank = mesh.parent?.uniqueId ?? -1,
      ranges: Range[] = mesh.metadata.trianglePlacements;
    const job: MaskJob = {
      bank,
      ranges: ranges.map(({ start, count }) => ({ start, count })),
      positions: mesh.getVerticesData("position")!,
      indices: mesh.getIndices()!,
    };
    if (!banks.has(bank)) {
      banks.add(bank);
      job.lamps = [];
      const toMask = Matrix.Invert(mesh.computeWorldMatrix(true));
      for (const lamp of lampsOf(mesh)) {
        const points = lamp.getVerticesData("position"),
          indices = lamp.getIndices();
        if (!points || !indices) continue;
        const data = new VertexData();
        data.positions = new Float32Array(points);
        data.transform(lamp.computeWorldMatrix(true).multiply(toMask));
        job.lamps.push({ positions: data.positions, indices });
      }
    }
    work = { mesh, exact: { geometry: mesh.geometry!, ranges } };
    // Copy input buffers. The original masks are still drawing and may
    // be needed again for a close camera or an edit.
    worker.postMessage(job);
  }
  function show(mesh: Mesh, { geometry, ranges }: Look) {
    if (mesh.geometry === geometry) return;
    geometry.applyToMesh(mesh);
    mesh.metadata.trianglePlacements = ranges;
    changed(mesh);
  }
  /** Before the masks go: what is not on a mesh would stay behind. */
  function clear() {
    for (const [mesh, { exact, thin }] of looks)
      for (const { geometry } of [exact, thin])
        if (mesh.geometry !== geometry) geometry.dispose();
    looks.clear();
    stop();
  }
  function choose(next: boolean) {
    far = next;
    if (far === shown) return;
    shown = far;
    for (const [mesh, { exact, thin }] of looks) show(mesh, far ? thin : exact);
  }
  return {
    clear,
    /** Keep the exact masks at any distance, from now on: somebody else shortens their triangle
     * lists, room by room, and must not find other triangles in them. */
    hold(on: boolean) {
      held = on;
      if (on) choose(false);
    },
    /** New masks: what was begun for the old ones is dropped. */
    start(masks: readonly Mesh[]) {
      clear();
      shown = false;
      calm = 0;
      waiting = masks.filter((mesh) => mesh.getTotalIndices() / 3 >= WORTH_IT);
      // The last is taken first: those on screen.
      waiting.sort((a, b) => Number(a.isEnabled()) - Number(b.isEnabled()));
    },
    /** Once a frame. `busy`: parts of the masks are hidden for a moment. */
    step(busy: boolean) {
      if (busy || (!work && !waiting.length && !looks.size)) return;
      choose(!held && pixel() >= (far ? EXACT_BELOW_M : THIN_FROM_M));
      if (!far || (!work && !waiting.length)) return;
      if (++calm < CALM_FRAMES) return;
      if (!work) {
        const mesh = waiting.pop();
        if (!mesh) return;
        try {
          send(mesh);
        } catch {
          // Workers can be unavailable. Keep the exact geometry.
          stop();
        }
        return;
      }
      if (!work.result) return;
      const { mesh, exact, result } = work;
      work = undefined;
      if (!waiting.length) stop();
      // Install in this frame phase only, never from a worker callback or
      // during a placement preview which temporarily edits the indices.
      if (
        mesh.isDisposed() ||
        mesh.geometry !== exact.geometry ||
        mesh.metadata.trianglePlacements !== exact.ranges
      )
        return;
      const data = new VertexData();
      data.positions = result.positions;
      data.indices = result.indices;
      let start = 0;
      const lighter: Look = {
        geometry: new Geometry(`${mesh.name}:thin`, mesh.getScene(), data),
        ranges: exact.ranges.map((range, i) => {
          const next = { ...range, start, count: result.counts[i]! };
          start += next.count;
          return next;
        }),
      };
      looks.set(mesh, { exact, thin: lighter });
      show(mesh, lighter);
    },
  };
}
