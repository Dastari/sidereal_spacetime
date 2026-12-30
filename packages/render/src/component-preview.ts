import type { Scene } from "@babylonjs/core/scene";
import type { IndicesArray } from "@babylonjs/core/types";
import {
  width,
  height,
  transformCorners,
  type PreviewRequest,
  type PrintSource,
} from "./component-preview-raster";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import { facePrint } from "./component-print";
import { surfaceOf } from "./surface/open-surfaces";

export interface SelectedPiece {
  mesh: Mesh;
  // Source vertex indices, in triangle order, for just the selected placement.
  vertices: IndicesArray;
  instance?: Matrix;
  /** Colour of each source vertex, four numbers, where the mesh has a picture. */
  paint?: Float32Array;
  /** Colour of this one copy, where copies of one mesh have their own. */
  colour?: readonly number[];
}

/** Converting compact colours to floats can take longer than a frame.
 * Leave the engine's buffer intact and unpack the copy in the worker. */
function copyAttribute(mesh: Mesh, kind: string) {
  const buffer = mesh.getVertexBuffer(kind),
    raw = buffer?.getData();
  if (!raw || !buffer) return;
  if (Array.isArray(raw))
    return { data: new Float32Array(mesh.getVerticesData(kind)!) };
  const { type, byteOffset, byteStride, normalized } = buffer;
  const data = ArrayBuffer.isView(raw)
    ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice()
    : new Uint8Array(raw.slice(0));
  return {
    data,
    format: [
      buffer.getSize(),
      type,
      byteOffset,
      byteStride,
      normalized,
      mesh.getTotalVertices(),
    ] as const,
  };
}

/** One pose for the mask and inspection portrait. Work in ship coordinates
 * so neither a flying hull nor an origin shift invalidates a stationary part. */
export function selectionPose(
  parts: SelectedPiece[],
  root: TransformNode,
  mask = true,
) {
  let size = 0;
  let printRevision = 0,
    lastPrint = 0;
  const prints: PrintSource[] = [];
  const sources = parts.map(
    ({ mesh, vertices, instance, paint, colour }, part) => {
      const offset = size;
      size += vertices.length * 3;
      const print =
        paint || colour ? undefined : facePrint(mesh, () => printRevision++);
      const tint = [NaN, 0, 0, 0, 0, 0, 1];
      if (print)
        prints.push({ part, print: print.print, matrix: print.matrix });
      return {
        mesh,
        instance,
        vertices,
        offset,
        local: Matrix.Zero(),
        p: mesh.getVerticesData("position")!,
        paint,
        uv: print?.kind,
        load: print?.load,
        whole: !!paint,
        colour,
        tint,
      };
    },
  );
  const positions = new Float32Array(mask ? size : 0);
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
      whole,
      colour,
      tint,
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
      }
      if (pose && mask)
        transformCorners(positions, offset, p, vertices, local.m);
    }
    if (changed || moved || lastPrint !== printRevision) revision++;
    lastPrint = printRevision;
    return moved && mask;
  }
  update();
  return {
    positions,
    update,
    get revision() {
      return revision;
    },
    get printRevision() {
      return printRevision;
    },
    prints,
    *geometry() {
      // Selection and hover alone need no readbacks, including on phones
      // where the window may not show a picture.
      // Babylon still owns the source buffers. Transfer only private copies.
      for (const { mesh, p, vertices, paint, uv, load } of sources) {
        load?.();
        const surface = surfaceOf(mesh),
          own = paint?.slice() ?? surface?.ship.paintOf(surface);
        yield {
          points: new Float32Array(p),
          indices: new Uint32Array(vertices),
          paint: own ? { data: own } : copyAttribute(mesh, "color"),
          uv: uv ? copyAttribute(mesh, uv) : undefined,
        };
      }
    },
    frame() {
      return sources.map(({ local, tint }) => ({ matrix: local.m, tint }));
    },
  };
}

type Picture =
  | ReturnType<typeof selectionPose>
  | { positions: Float32Array; colors: Float32Array; revision: number };

// Worker construction returns quickly, but the browser can spend a long
// main-thread task starting its host later. Keep one for the scene. If two
// previews ever overlap they must not share a raster or transferred buffers.
const prepared = new WeakMap<Scene, Worker>();
let sequence = 0;
function newWorker() {
  return new Worker(new URL("./component-preview.worker.ts", import.meta.url), {
    type: "module",
  });
}
function rest(scene: Scene, worker: Worker) {
  worker.onmessage = null;
  worker.onerror = worker.onmessageerror = () => {
    prepared.delete(scene);
    worker.terminate();
  };
}

/** Nothing to await on entry. Touch layouts with no picture start no worker. */
export function prepareComponentPreview(scene: Scene) {
  if (
    prepared.has(scene) ||
    typeof Worker === "undefined" ||
    globalThis.matchMedia?.("(pointer: coarse)").matches
  )
    return;
  try {
    const worker = newWorker();
    prepared.set(scene, worker);
    rest(scene, worker);
    scene.onDisposeObservable.addOnce(() => {
      prepared.delete(scene);
      worker.terminate();
    });
  } catch {
    // The window can still try on demand, or use its ordinary fallback.
  }
}

/** One job at a time, so a slow worker skips intermediate poses. */
export function createComponentPreview(scene: Scene, pose: Picture, turns = 0) {
  const selection = ++sequence;
  let surface: HTMLCanvasElement | undefined,
    context: CanvasRenderingContext2D | null;
  let worker: Worker | undefined,
    refresh: (() => void) | undefined,
    pixels: Uint8ClampedArray<ArrayBuffer> | undefined;
  let collecting: number | undefined;
  let geometry: Extract<PreviewRequest["geometry"], unknown[]> | undefined;
  let sent = -1,
    prints = -1,
    next = -Infinity,
    busy = false,
    painted = false,
    unread = false,
    disposed = false;
  function dispose() {
    disposed = true;
    if (collecting !== undefined) cancelAnimationFrame(collecting);
    if (worker && worker === prepared.get(scene)) {
      worker.postMessage(null); // Release the last model and its scratch space.
      rest(scene, worker);
    } else worker?.terminate();
    worker = undefined;
    refresh = undefined;
    pixels = undefined;
    surface = undefined;
    context = null;
  }
  function changed() {
    if (
      collecting !== undefined ||
      !refresh ||
      busy ||
      sent === pose.revision ||
      performance.now() < next ||
      !worker
    )
      return;
    const request: PreviewRequest = { turns, pixels };
    const transfer: Transferable[] = pixels ? [pixels.buffer] : [];
    if ("geometry" in pose) {
      if (sent === -1) {
        request.geometry = geometry!;
        geometry = undefined;
        for (const { points, indices, paint, uv } of request.geometry) {
          transfer.push(points.buffer, indices.buffer);
          if (paint) transfer.push(paint.data.buffer);
          if (uv) transfer.push(uv.data.buffer);
        }
      }
      if (prints !== pose.printRevision) {
        prints = pose.printRevision;
        request.prints = pose.prints;
      }
      request.frame = pose.frame();
    } else {
      request.geometry = { positions: pose.positions, colors: pose.colors };
      transfer.push(pose.positions.buffer, pose.colors.buffer);
    }
    busy = true;
    sent = pose.revision;
    // At 60 Hz the next pose is due two frames later, with room for jitter.
    next = performance.now() + 25;
    worker.postMessage({ ...request, selection }, transfer);
    pixels = undefined;
  }
  return {
    changed,
    dispose,
    read(invalidate: () => void) {
      if (disposed || typeof document === "undefined") return;
      if (!surface) {
        surface = document.createElement("canvas");
        surface.width = width;
        surface.height = height;
        context = surface.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        try {
          const spare = prepared.get(scene);
          worker = spare && !spare.onmessage ? spare : newWorker();
        } catch {
          dispose();
          return;
        }
        if ("geometry" in pose) {
          // Let the window paint first. Copy between pieces so even a
          // detailed machine does not consume one long opening frame.
          const parts = pose.geometry();
          geometry = [];
          const collect = () => {
            const until = performance.now() + 1;
            do {
              const part = parts.next();
              if (part.done) {
                collecting = undefined;
                changed();
                return;
              }
              geometry!.push(part.value);
            } while (performance.now() < until);
            collecting = requestAnimationFrame(collect);
          };
          collecting = requestAnimationFrame(collect);
        }
        worker.onerror = worker.onmessageerror = () => {
          if (worker === prepared.get(scene)) prepared.delete(scene);
          const wake = refresh;
          dispose();
          wake?.();
        };
        worker.onmessage = ({
          data: { selection: reply, pixels: data },
        }: MessageEvent<{
          selection: number;
          pixels: Uint8ClampedArray<ArrayBuffer>;
        }>) => {
          if (!context || reply !== selection) return;
          pixels = data;
          context.putImageData(new ImageData(data, width, height), 0, 0);
          painted = true;
          busy = false;
          const wake = refresh;
          // While the window is reading, start the newest pose straight
          // away. Stop after one unread reply if it scrolled out of view.
          if (unread) refresh = undefined;
          unread = true;
          changed();
          wake?.();
        };
      }
      unread = false;
      refresh = invalidate;
      changed();
      // Keep the kit icon visible while the first portrait is in flight.
      return painted ? surface : undefined;
    },
  };
}
