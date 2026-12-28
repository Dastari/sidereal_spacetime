/** Worker-side experiment. A chunk is a replaceable range of a draw buffer,
 * never a Babylon node. Input is one deck's ordered layers and an already
 * authorised damage snapshot in the same plan frame. No impact simulation. */
import {
  TEXELS,
  layerBounds,
  cellKey,
  type CellBox,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import {
  trianglesOf,
  drawCells,
  type LayerSink,
  type StructureHole,
} from "../../packages/render/src/structure/draw";
import { PLAIN_AT } from "../../packages/render/src/structure/skin-map";

export const EDGE = 4 * TEXELS;
const key = (x: number, y: number) =>
  [Math.floor(x / EDGE), Math.floor(y / EDGE)].join();
type Part = Parameters<LayerSink["mesh"]>[0];

export function chunkIndex(layers: readonly StructureLayer[]) {
  // Keep long plates whole, including their original bevels and UV phase.
  // Every touched bin can find their owner. A texel covers the sampling
  // halo and sub-texel offsets of the visible surface.
  const bins = new Map<string, { owned: number[]; nearby: number[] }>();
  function bin(id: string) {
    if (!bins.has(id)) bins.set(id, { owned: [], nearby: [] });
    return bins.get(id)!;
  }
  const entries = layers.map((layer, i) => {
    const { low, high } = layerBounds(layer);
    const owner = key((low[0] + high[0]) / 2, (low[1] + high[1]) / 2);
    if (layer.role !== "leaf" && layer.role !== "void")
      bin(owner).owned.push(i);
    for (
      let x = Math.floor((low[0] - 1) / EDGE);
      x <= Math.floor((high[0] + 1) / EDGE);
      x++
    )
      for (
        let y = Math.floor((low[1] - 1) / EDGE);
        y <= Math.floor((high[1] + 1) / EDGE);
        y++
      )
        bin([x, y].join()).nearby.push(i);
    return { owner, low, high };
  });
  const ids = new Map(layers.map((layer, i) => [layer, i]));
  function snapshot(
    removed: readonly (readonly [number, number, number])[],
    previous?: ReadonlySet<string>,
  ) {
    // Match the existing wound mesher's four-texel blocks. Blocks never
    // straddle a chunk. Include neighbours that can acquire exposed or
    // scorched faces, also for hits exactly on a boundary.
    const gone = new Set<string>(),
      boxes = new Map<string, CellBox>();
    for (const [x, y, z] of removed) {
      gone.add(cellKey(x, y, z));
      for (const a of [x - 2, x + 2])
        for (const b of [y - 2, y + 2])
          for (const c of [z - 2, z + 2]) {
            const u = Math.floor(a / 4) * 4,
              v = Math.floor(b / 4) * 4,
              w = Math.floor(c / 4) * 4;
            boxes.set(cellKey(u, v, w), [u, v, w, u + 4, v + 4, w + 4]);
          }
    }
    const cuts = new Map<number, CellBox[]>(),
      cells = new Map<string, CellBox[]>(),
      dirty = new Set<string>();
    for (const box of boxes.values()) {
      const id = key(box[0], box[1]),
        area = bins.get(id);
      if (!area) continue;
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id)!.push(box);
      dirty.add(id);
      for (const i of area.nearby) {
        const { low, high, owner } = entries[i];
        if (low.some((a, k) => a - 1 >= box[k + 3] || high[k] + 1 <= box[k]))
          continue;
        if (!cuts.has(i)) cuts.set(i, []);
        cuts.get(i)!.push(box);
        if (bins.get(owner)?.owned.length) dirty.add(owner);
      }
    }
    // A repair needs the previous ranges too. Keep the new footprint separate
    // so repairs do not accumulate stale range IDs over successive snapshots.
    const footprint = new Set(dirty);
    for (const id of previous ?? []) dirty.add(id);
    function* steps(id: string): Generator<void, ChunkPart[]> {
      const area = bins.get(id)!;
      const parts = new Map<
        string,
        { vertices: number[]; indices: number[]; spans: number[] }
      >();
      function append(layer: StructureLayer, part: Part) {
        if (!part.indices.length || layer.role === "leaf") return;
        const slot = part.slot;
        const kind =
          slot === "emit_a" || slot === "emit_b"
            ? slot
            : layer.role === "glass"
              ? "glass"
              : layer.zone === "outside"
                ? "hull"
                : layer.part.startsWith("floor.")
                  ? "floor"
                  : "walls";
        const group = layer.moves ? "hood:" + kind : kind;
        if (!parts.has(group))
          parts.set(group, { vertices: [], indices: [], spans: [] });
        const { vertices, indices, spans } = parts.get(group)!;
        const base = vertices.length / 9;
        // Ranges recover the exact layer, finish, run, room and placement.
        // Burnt lamps are drawn with the dark slot, as in drawCells.
        spans.push(
          base,
          indices.length,
          ids.get(layer)!,
          Number(slot !== layer.slot),
        );
        for (let v = 0; v < part.positions.length / 3; v++) {
          const k = v * 3;
          vertices.push(
            part.positions[k],
            part.positions[k + 1],
            part.positions[k + 2],
            part.normals[k],
            part.normals[k + 1],
            part.normals[k + 2],
            part.uvs?.[2 * v] ?? PLAIN_AT[0],
            part.uvs?.[2 * v + 1] ?? PLAIN_AT[1],
            part.shades?.[v] ?? 1,
          );
        }
        for (let i = 0; i < part.indices.length; i++)
          indices.push(base + part.indices[i]);
      }
      for (const i of area.owned) {
        const layer = layers[i],
          cut = cuts.get(i);
        append(layer, {
          slot: layer.slot,
          ...trianglesOf(layer, cut && { boxes: cut }),
        });
        yield;
      }
      const local = cells.get(id);
      if (local) {
        const nearby = area.nearby.map((i) => layers[i]);
        for (const box of local) {
          drawCells(nearby, { boxes: [box], gone }, (layer) => ({
            mesh: (part) => append(layer, part),
          }));
          yield;
        }
      }
      return [...parts].map(([group, p]) => ({
        id,
        group,
        vertices: Float32Array.from(p.vertices),
        indices: Uint32Array.from(p.indices),
        spans: Uint32Array.from(p.spans),
      }));
    }
    function build(id: string) {
      const work = steps(id);
      let r = work.next();
      while (!r.done) r = work.next();
      return r.value;
    }
    const hole: StructureHole = { boxes: [...boxes.values()], gone };
    return { build, steps, dirty, footprint, hole };
  }
  return { snapshot, all: [...bins.keys()] };
}

export interface ChunkPart {
  id: string;
  group: string;
  vertices: Float32Array;
  indices: Uint32Array;
  spans: Uint32Array;
}

/** Pack the ranges into contiguous buffers per material and moving group.
 * Index offsets are local to a range until this step. The span table is
 * retained on the CPU for recolouring and triangle-to-layer lookups. */
export function packChunks(parts: readonly ChunkPart[]) {
  const groups = new Map<string, ChunkPart[]>();
  for (const part of parts) {
    if (!groups.has(part.group)) groups.set(part.group, []);
    groups.get(part.group)!.push(part);
  }
  return [...groups].map(([group, ranges]) => {
    const vertices = new Float32Array(
      ranges.reduce((n, p) => n + p.vertices.length, 0),
    );
    const indices = new Uint32Array(
      ranges.reduce((n, p) => n + p.indices.length, 0),
    );
    const spans = new Uint32Array(
      ranges.reduce((n, p) => n + p.spans.length, 0),
    );
    let v = 0,
      t = 0,
      s = 0;
    for (const part of ranges) {
      vertices.set(part.vertices, v);
      for (let i = 0; i < part.indices.length; i++)
        indices[t + i] = v / 9 + part.indices[i];
      spans.set(part.spans, s);
      for (let i = 0; i < part.spans.length; i += 4) {
        spans[s + i] += v / 9;
        spans[s + i + 1] += t;
      }
      v += part.vertices.length;
      t += part.indices.length;
      s += part.spans.length;
    }
    return { group, vertices, indices, spans };
  });
}
