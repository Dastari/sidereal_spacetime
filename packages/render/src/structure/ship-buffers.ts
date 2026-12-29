/** Scene-free structure geometry and cabin lighting. Both the worker and the
 * incremental fallback use the same vertex order and per-placement ranges. */
import {
  buildStructure,
  type BuiltStructure,
  type StructureInput,
} from "@sidereal/sim/structure/build";
import type {
  StructureLayer,
  StructureLamp,
  StructureSlot as Slot,
} from "@sidereal/sim/structure/layers";
import {
  inLampShadow,
  lampShadow,
  type LampShadow,
  type LampWall,
} from "../lamp-walls";
import type { MeshRole } from "../mesh-roles";
import { BEVELS, facesOf, plateBorders } from "../surface/piece-faces";
import { drawLayers, type DrawnLayers, type StructureHole } from "./draw";
import { PLAIN_AT } from "./skin-map";
import { structureDecals } from "./marks";
export type Kind = "floor" | "walls" | "hull" | "emit_a" | "emit_b" | "glass";
interface Span {
  /** First vertex. */
  start: number;
  layer: Pick<StructureLayer, "part" | "slot" | "zone">;
  slot: Slot;
  shade: number;
}
interface Part {
  kind: Kind;
  /** It opens with the hood of a fighter. */
  moves: boolean;
  positions: number[];
  normals: number[];
  indices: number[];
  shades: number[];
  /** Places in the detail maps. */
  uvs: number[];
  spans: Span[];
  ranges: { object: string; role: string; from: number; inner: boolean }[];
}
export const ROLE: Record<Kind, MeshRole> = {
  floor: "floor",
  walls: "wall",
  hull: "hull",
  emit_a: "wall",
  emit_b: "wall",
  glass: "hull",
};

/** Light of the lamps in a room, as the cool and the warm share of a vertex. */
const REACH_M = 5,
  LAMP_SHARE = 0.55,
  /** Of the light from the ceiling. */
  CEILING = { floor: 0.72, walls: 0.66 };
type CabinSource = StructureLamp & { shadow?: LampShadow };
export function cabinSources(
  walls: readonly LampWall[],
  [ox, oy]: readonly [number, number],
  lamps: readonly StructureLamp[],
) {
  const sources = new Map<string, CabinSource[]>();
  for (const lamp of lamps) {
    const { zone, at } = lamp;
    let list = sources.get(zone);
    if (!list) sources.set(zone, (list = []));
    list.push({
      ...lamp,
      shadow: lampShadow(walls, oy - at[1], ox - at[0], REACH_M, true),
    });
  }
  return sources;
}

/** Light that a face at this place gets, in the ship's own frame: the cool lamps of its
 * room, the warm ones, screens, and the ceiling. */
export function cabinWeight(
  near: readonly CabinSource[],
  [x, y, z]: readonly [number, number, number],
  [nx, ny, nz]: readonly [number, number, number],
  [ox, oy]: readonly [number, number],
  floor = false,
): [number, number, number, number] {
  const light: [number, number] = [0, 0];
  for (const { at, watts, slot, shadow } of near) {
    const dx = oy - at[1] - x,
      dy = at[2] - y,
      dz = ox - at[0] - z,
      square = dx * dx + dy * dy + dz * dz,
      edge = 1 - square / (REACH_M * REACH_M);
    if (edge <= 0) continue;
    const facing = (dx * nx + dy * ny + dz * nz) / Math.sqrt(square + 1e-6),
      lit = facing * 0.75 + 0.25;
    if (lit > 0 && !(shadow && inLampShadow(shadow, x, z)))
      light[slot === "emit_a" ? 0 : 1] +=
        (LAMP_SHARE * watts * lit * edge * edge) / (square + 1);
  }
  // Undersides and the foot of a wall get less light from above.
  const ambient = floor
    ? CEILING.floor
    : CEILING.walls *
      (0.63 + 0.37 * ny) *
      (0.55 + 0.45 * Math.min(1, Math.max(0, y - 0.19) * 2.5));
  return [light[0], light[1], 0, ambient];
}
function cabinWeights(
  part: Part,
  floor: boolean,
  lamps: ReadonlyMap<string, readonly CabinSource[]>,
  origin: readonly [number, number],
) {
  const { positions, normals, spans } = part,
    out = new Float32Array((positions.length / 3) * 4);
  spans.forEach(({ start, layer }, i) => {
    const near = lamps.get(layer.zone) ?? [],
      end = spans[i + 1]?.start ?? positions.length / 3;
    for (let v = start; v < end; v++) {
      const at = v * 3;
      out.set(
        cabinWeight(
          near,
          [positions[at]!, positions[at + 1]!, positions[at + 2]!],
          [normals[at]!, normals[at + 1]!, normals[at + 2]!],
          origin,
          floor,
        ),
        v * 4,
      );
    }
  });
  return out;
}

/** (#2969) The lists that the one surface material reads: how far a corner is from the borders of its plate, and
 * where the bevels are. A corner between two plates becomes two, triangles keep their place. */
function plated(part: Part) {
  const { positions, normals, indices, spans } = part,
    faces = facesOf(positions, normals, indices),
    { source, plate } = faces,
    n = source.length,
    take = (from: readonly number[], size: number) => {
      const out: number[] = new Array(n * size);
      for (let i = 0; i < n; i++)
        for (let k = 0; k < size; k++)
          out[i * size + k] = from[source[i]! * size + k]!;
      return out;
    },
    borders = new Uint16Array(n * 4),
    edges = new Uint8Array(n);
  let next = 0;
  const own = spans.map((span) => {
    // Layers follow each other and share no corners, so theirs stay together.
    while (next < n && source[next]! < span.start) next++;
    return { ...span, start: next };
  });
  const placed = take(positions, 3);
  plateBorders(faces, placed, [1, 0, 0, 0, 1, 0, 0, 0, 1], borders, 0);
  for (let i = 0; i < n; i++) edges[i] = plate[i] === BEVELS ? 255 : 0;
  return {
    part: {
      ...part,
      positions: placed,
      normals: take(normals, 3),
      uvs: take(part.uvs, 2),
      shades: take(part.shades, 1),
      indices: Array.from(faces.indices),
      spans: own,
    },
    borders,
    edges,
  };
}

export interface ShipTask {
  source: StructureInput | BuiltStructure;
  origin: readonly [number, number];
  inside: boolean;
  walls: readonly LampWall[];
  decals: boolean;
  /** Floors and walls get what the one surface material reads. */
  surfaces?: boolean;
}
export function shipBuffers(
  { source, origin, inside, decals, walls, surfaces }: ShipTask,
  holes?: readonly StructureHole[],
  drawn?: DrawnLayers,
) {
  const built = "layers" in source ? source : buildStructure(source);
  const [ox, oy] = origin;
  const parts = new Map<string, Part>();
  let current: StructureLayer | undefined;
  const kindOf = (layer: StructureLayer, slot: Slot): Kind =>
    slot === "emit_a" || slot === "emit_b"
      ? slot
      : layer.role === "glass"
        ? "glass"
        : layer.zone === "outside"
          ? "hull"
          : layer.part.startsWith("floor.")
            ? "floor"
            : "walls";
  drawLayers(
    built.layers,
    (layer) => {
      // Doors move: `doors.ts` draws them.
      if (layer.role === "leaf") return;
      current = layer;
      return {
        mesh({ slot, positions, normals, shades, uvs, indices }) {
          const kind = kindOf(current!, slot as Slot);
          const moves = !!current!.moves,
            key = moves ? `hood:${kind}` : kind;
          let part = parts.get(key);
          if (!part)
            parts.set(
              key,
              (part = {
                kind,
                moves,
                positions: [],
                normals: [],
                indices: [],
                shades: [],
                uvs: [],
                spans: [],
                ranges: [],
              }),
            );
          const first = part.positions.length / 3,
            { zone, run, part: name } = current!,
            object = `structure:${run ?? zone}`,
            role = ROLE[kind];
          if (part.ranges.at(-1)?.object !== object)
            part.ranges.push({
              object,
              role,
              from: part.indices.length,
              // The lining of the hull belongs to no run.
              inner: !!run && zone !== "outside",
            });
          part.spans.push({
            start: first,
            layer: { part: name, slot: current!.slot, zone },
            slot: slot as Slot,
            shade: 1,
          });
          for (let i = 0; i < positions.length; i += 3) {
            part.positions.push(
              oy - positions[i + 1]!,
              positions[i + 2]!,
              ox - positions[i]!,
            );
            part.normals.push(-normals[i + 1]!, normals[i + 2]!, -normals[i]!);
            part.shades.push(shades?.[i / 3] ?? 1);
            const j = (i / 3) * 2;
            part.uvs.push(uvs?.[j] ?? PLAIN_AT[0], uvs?.[j + 1] ?? PLAIN_AT[1]);
          }
          for (let i = 0; i < indices.length; i++)
            part.indices.push(first + indices[i]!);
        },
      };
    },
    holes,
    false,
    drawn,
  );

  const lamps = inside && cabinSources(walls, origin, built.lamps);

  const packed = new Map(
    [...parts].map(([key, drawnPart]) => {
      const plates =
          surfaces &&
          inside &&
          (drawnPart.kind === "floor" || drawnPart.kind === "walls")
            ? plated(drawnPart)
            : undefined,
        part = plates?.part ?? drawnPart;
      const {
        kind,
        positions,
        normals,
        indices,
        uvs,
        shades,
        moves,
        spans,
        ranges,
      } = part;
      const weights =
        lamps && (kind === "floor" || kind === "walls")
          ? cabinWeights(part, kind === "floor", lamps, origin)
          : undefined;
      return [
        key,
        {
          kind,
          moves,
          spans,
          ranges,
          positions: Float32Array.from(positions),
          normals: Float32Array.from(normals),
          indices:
            positions.length / 3 < 65536
              ? Uint16Array.from(indices)
              : Uint32Array.from(indices),
          shades: Float64Array.from(shades),
          uvs: Float32Array.from(uvs),
          weights,
          borders: plates?.borders,
          edges: plates?.edges,
        },
      ] as const;
    }),
  );
  return {
    parts: packed,
    decals: decals ? structureDecals(built) : [],
    hood: built.hood,
    lamps: built.lamps,
  };
}
export type ShipPart =
  ShipBuffers["parts"] extends Map<string, infer P> ? P : never;
export type ShipBuffers = ReturnType<typeof shipBuffers>;
