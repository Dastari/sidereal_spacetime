/** Draws structure layers (`@sidereal/sim/structure`) into station geometry. */
import {
  TEXELS,
  layerBounds,
  cellKey,
  convexParts,
  corner,
  endAt,
  sampleLayers,
  type CellBox,
  type Pt2,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import type { StationSink, StationSlot } from "../station/geometry";
import { steps, type Pause } from "../steps";
import { skinOf } from "./skin-map";

/** Takes the triangles; lamps with a soft light round them only when it has `at`. */
export type LayerSink = Pick<StationSink, "mesh"> &
  Partial<Pick<StationSink, "at">>;

type P3 = [number, number, number];
/** Which part of a prism a face is: an end, its soft edge, or a side. */
export interface FaceKind {
  kind: "end" | "bevel" | "side";
  /** First corner of its side. */
  side: number;
  /** For an end: the one at `from`. */
  low?: boolean;
}
interface Face extends FaceKind {
  points: P3[];
}
interface Triangles {
  uvs: number[];
  shades: number[];
  positions: number[];
  normals: number[];
  indices: number[];
}
/** The corners moved inwards by `by`, every side by the same amount. */
export function insetPolygon(points: readonly Pt2[], by: number): Pt2[] {
  const n = points.length,
    sides = points.map(([ax, ay], i) => {
      const [bx, by_] = points[(i + 1) % n]!,
        l = Math.hypot(bx - ax, by_ - ay) || 1;
      return { nx: -(by_ - ay) / l, ny: (bx - ax) / l };
    });
  return points.map(([x, y], i) => {
    const a = sides[(i + n - 1) % n]!,
      b = sides[i]!,
      d = 1 + a.nx * b.nx + a.ny * b.ny;
    return [x + ((a.nx + b.nx) * by) / d, y + ((a.ny + b.ny) * by) / d];
  });
}
/** Faces of one prism in texels of its frame. */
function prism(layer: StructureLayer) {
  const { axis, points, soft, skip = "", mitre, hide, proud = [0, 0] } = layer,
    from = layer.from + proud[0],
    to = layer.to + proud[1],
    faces: Face[] = [],
    at = (ring: readonly Pt2[], t: number) =>
      ring.map((p) =>
        corner(axis, p, mitre ? endAt(layer, t - from < to - t ? 0 : 1, p) : t),
      ),
    [inset, deep] = soft ?? [0, 0],
    inner = soft ? insetPolygon(points, inset) : points,
    n = points.length;
  const strip = (a: P3[], b: P3[], kind: "bevel" | "side") => {
    for (let i = 0; i < n; i++) {
      if (hide?.includes(i)) continue;
      const j = (i + 1) % n;
      faces.push({ kind, side: i, points: [a[i]!, a[j]!, b[j]!, b[i]!] });
    }
  };
  const low = !skip.includes("<"),
    high = !skip.includes(">"),
    lowSide = from + (low ? deep : 0),
    highSide = to - (high ? deep : 0);
  if (low || high)
    if (high && layer.sunk && inner.length <= 8) {
      // A ring along the border takes the shade, so the middle stays one face.
      const middle = insetPolygon(inner, layer.sunk);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        faces.push({
          kind: "end",
          side: 0,
          points: at([inner[i]!, inner[j]!, middle[j]!, middle[i]!], to),
        });
      }
      faces.push({ kind: "end", side: 0, points: at(middle, to) });
    } else
      for (const part of convexParts(inner)) {
        if (low)
          faces.push({
            kind: "end",
            side: 0,
            low: true,
            points: [...at(part, from)].reverse(),
          });
        if (high) faces.push({ kind: "end", side: 0, points: at(part, to) });
      }
  if (soft && low) strip(at(inner, from), at(points, lowSide), "bevel");
  if (!skip.includes("|") && highSide > lowSide + 1e-6)
    strip(at(points, lowSide), at(points, highSide), "side");
  if (soft && high) strip(at(points, highSide), at(inner, to), "bevel");
  // (across, up, along) and (along, up, across) turn the other way round.
  return axis === "across"
    ? faces.map((f) => ({ ...f, points: [...f.points].reverse() }))
    : faces;
}
function normalOf([a, b, c]: P3[]): P3 {
  const u = [b![0] - a![0], b![1] - a![1], b![2] - a![2]] as const,
    v = [c![0] - a![0], c![1] - a![1], c![2] - a![2]] as const,
    n: P3 = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ],
    l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}
/** What is left of a flat face outside a box that stands on the floor. */
function outsideBox(face: P3[], box: CellBox): P3[][] {
  const kept: P3[][] = [];
  let rest = face;
  for (const [k, limit, sign] of [
    [0, box[0], -1],
    [0, box[3], 1],
    [1, box[1], -1],
    [1, box[4], 1],
    [2, box[2], -1],
    [2, box[5], 1],
  ] as const) {
    const out: P3[] = [],
      next: P3[] = [],
      side = (p: P3) => (p[k] - limit) * sign;
    rest.forEach((p, i) => {
      const q = rest[(i + 1) % rest.length]!,
        a = side(p),
        b = side(q);
      if (a >= 0) out.push(p);
      if (a <= 0) next.push(p);
      if ((a > 0 && b < 0) || (a < 0 && b > 0)) {
        const t = a / (a - b),
          m = p.map((v, i) => v + (q[i]! - v) * t) as P3;
        out.push(m);
        next.push(m);
      }
    });
    if (out.length > 2) kept.push(out);
    if (next.length < 3) return kept;
    rest = next;
  }
  return kept;
}
/** Long flat parts get a corner every metre, so that lamp light baked into the
 * corners falls off as it should. Every face of a layer is cut at the same
 * places, or gaps would open between them. */
function cutFaces(faces: Face[], { role, zone }: StructureLayer) {
  // Outside there is no lamp light in the corners.
  if (
    zone === "outside" ||
    role === "paint" ||
    role === "light" ||
    role === "leaf"
  )
    return faces;
  let out = faces;
  for (const k of [0, 1] as const) {
    let low = Infinity,
      high = -Infinity;
    for (const f of faces)
      for (const p of f.points) {
        low = Math.min(low, p[k]);
        high = Math.max(high, p[k]);
      }
    const n = Math.round((high - low) / TEXELS);
    for (let i = 1; i < n; i++) {
      const at = low + ((high - low) * i) / n;
      out = out.flatMap((f) =>
        halves(f.points, k, at).map((points) => ({ ...f, points })),
      );
    }
  }
  return out;
}
function halves(face: P3[], k: 0 | 1 | 2, at: number): P3[][] {
  const sides: [P3[], P3[]] = [[], []];
  face.forEach((p, i) => {
    const q = face[(i + 1) % face.length]!,
      a = p[k] - at,
      b = q[k] - at;
    if (a <= 1e-6) sides[0].push(p);
    if (a >= -1e-6) sides[1].push(p);
    if ((a < -1e-6 && b > 1e-6) || (a > 1e-6 && b < -1e-6)) {
      const t = a / (a - b),
        m = p.map((v, j) => v + (q[j]! - v) * t) as P3;
      sides[0].push(m);
      sides[1].push(m);
    }
  });
  const flat = (f: P3[]) => f.every((p) => Math.abs(p[k] - at) <= 1e-6);
  return sides.filter((f) => f.length > 2 && !flat(f));
}
const meets = (face: P3[], box: CellBox) =>
  [0, 1, 2].every(
    (k) =>
      Math.min(...face.map((p) => p[k]!)) < box[k + 3]! - 1e-6 &&
      Math.max(...face.map((p) => p[k]!)) > box[k]! + 1e-6,
  );

export interface StructureHole {
  /** Everything in these is drawn from its cells. */
  boxes: readonly CellBox[];
  /** Cells that are gone. */
  gone: ReadonlySet<string>;
}
export function trianglesOf(
  layer: StructureLayer,
  hit?: Pick<StructureHole, "boxes">,
  far = false,
): Triangles {
  const c = Math.cos(layer.frame.turn),
    s = Math.sin(layer.frame.turn),
    out: Triangles = {
      positions: [],
      normals: [],
      indices: [],
      uvs: [],
      shades: [],
    },
    skin = skinOf(layer),
    shade = layer.shade ?? 1;
  // On an inclined armour sheet the broad face is a prism edge. Project a
  // whole roof panel onto it instead of stretching the trim along that edge.
  let slope: ReturnType<typeof skinOf> | undefined;
  if (layer.part === "hall.armour") {
    const {
      low: [x, y],
      high: [u, v],
    } = layerBounds(layer);
    slope = skinOf({
      ...layer,
      axis: "up",
      points: [
        [x, y],
        [u, y],
        [u, v],
        [x, v],
      ],
    });
  }
  for (const local of far ? prism(layer) : cutFaces(prism(layer), layer)) {
    const face = local.points.map(([a, b, z]): P3 => [
      layer.frame.x * TEXELS + a * c - b * s,
      layer.frame.y * TEXELS + a * s + b * c,
      z,
    ]);
    const normal = normalOf(face),
      // A face belongs to the cell behind it, also on the edge of a box.
      moved = (p: P3, by: number) => p.map((v, k) => v + normal[k]! * by) as P3;
    let pieces = [face];
    if (hit) {
      pieces = [face.map((p) => moved(p, -0.02))];
      // A leaf or paint across the hole goes with the wall behind it.
      for (const box of hit.boxes)
        pieces = pieces.flatMap((p) =>
          meets(p, box) ? outsideBox(p, box) : [p],
        );
      pieces = pieces.map((piece) => piece.map((p) => moved(p, 0.02)));
    }
    for (const piece of pieces) {
      const first = out.positions.length / 3;
      for (const p of piece) {
        out.positions.push(p[0] / TEXELS, p[1] / TEXELS, p[2] / TEXELS);
        out.normals.push(...normal);
        const [dx, dy] = [
            p[0] - layer.frame.x * TEXELS,
            p[1] - layer.frame.y * TEXELS,
          ],
          [u, v, light] =
            slope && normal[2] > 0.38
              ? slope({ kind: "end", side: 0 }, p)
              : skin(local, [dx * c + dy * s, dy * c - dx * s, p[2]]);
        out.uvs.push(u, v);
        out.shades.push(shade * light);
      }
      for (let i = 2; i < piece.length; i++)
        out.indices.push(first, first + i - 1, first + i);
    }
  }
  return out;
}
/** The triangles of layers that were drawn before. */
export type DrawnLayers = ReadonlyMap<StructureLayer, Triangles>;
/** Draws the layers of a whole structure a few at a time. */
export async function drawAhead(
  layers: readonly StructureLayer[],
  pause: Pause,
): Promise<DrawnLayers> {
  const drawn = new Map<StructureLayer, Triangles>(),
    step = steps(pause);
  for (const layer of layers) {
    if (layer.role === "void") continue;
    drawn.set(layer, trianglesOf(layer));
    if (step.due()) await step.rest();
  }
  return drawn;
}
/** Every layer goes to the sink that `sinkOf` names. `far` leaves out what is
 * smaller than a point on the screen from a distance: paint and soft edges. */
export function drawLayers(
  layers: readonly StructureLayer[],
  sinkOf: (layer: StructureLayer) => LayerSink | undefined,
  holes: readonly StructureHole[] = [],
  far = false,
  drawn?: DrawnLayers,
) {
  // Holes that touch are one hole.
  const hit = holes.length
    ? {
        gone: new Set(holes.flatMap(({ gone }) => [...gone])),
        boxes: [
          ...new Map(
            holes.flatMap(({ boxes }) => boxes).map((box) => [box.join(), box]),
          ).values(),
        ],
      }
    : undefined;
  for (const full of layers) {
    if (full.role === "void" || (far && full.role === "paint")) continue;
    const layer = far ? { ...full, soft: undefined } : full;
    const sink = sinkOf(layer);
    if (!sink) continue;
    sink.mesh({
      slot: layer.slot as StationSlot,
      ...((!hit && !far && drawn?.get(full)) || trianglesOf(layer, hit, far)),
    });
    if (layer.role === "light" && layer.glow !== false) glowOf(layer, sink);
  }
  if (hit) drawCells(layers, hit, sinkOf);
}
function glowOf(layer: StructureLayer, sink: LayerSink) {
  if (!sink.at) return;
  // The widest face of the lamp, on the side of the room or of space.
  const { axis, points, from, to, frame } = layer,
    us = points.map((p) => p[0]),
    vs = points.map((p) => p[1]),
    [u0, u1] = [Math.min(...us), Math.max(...us)],
    [v0, v1] = [Math.min(...vs), Math.max(...vs)],
    outward = layer.skip?.includes(">") ? from : to,
    middle = corner(axis, [(u0 + u1) / 2, (v0 + v1) / 2], outward),
    m = (p: readonly number[]) => p.map((v) => v / TEXELS) as P3,
    u = m(corner(axis, [(u1 - u0) / 2, 0], 0)),
    v = m(corner(axis, [0, (v1 - v0) / 2], 0)),
    flip = (axis === "across") === (outward === to);
  sink.at(frame.x, frame.y, 0, frame.turn).glow?.({
    at: m(middle),
    u: flip ? v : u,
    v: flip ? u : v,
    round: false,
    slot: layer.slot as StationSlot,
  });
}

const AXES = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
] as const;
/** What is left in a hole: open faces of its cells, in strips of one shade. */
export function drawCells(
  layers: readonly StructureLayer[],
  { boxes, gone }: StructureHole,
  sinkOf: (layer: StructureLayer) => LayerSink | undefined,
) {
  const reach = (k: number, pick: (...v: number[]) => number) =>
      pick(...boxes.map((box) => box[k]!)),
    cells = sampleLayers(layers, [
      reach(0, Math.min) - 1,
      reach(1, Math.min) - 1,
      reach(2, Math.min) - 1,
      reach(3, Math.max) + 1,
      reach(4, Math.max) + 1,
      reach(5, Math.max) + 1,
    ]);
  for (const key of gone) cells.delete(key);
  const near = (x: number, y: number, z: number) => {
    let burnt = 0;
    for (let a = -2; a <= 2; a++)
      for (let b = -2; b <= 2; b++)
        for (let c = -2; c <= 2; c++)
          if (gone.has(cellKey(x + a, y + b, z + c)))
            burnt = Math.max(burnt, 1 - (Math.hypot(a, b, c) - 1) / 2.5);
    return burnt;
  };
  for (const [x0, y0, z0, x1, y1, z1] of boxes)
    for (const [nx, ny, nz] of AXES) {
      // Rows of open faces with the same look become one strip.
      const step = nx ? [0, 1, 0] : [1, 0, 0],
        done = new Set<string>();
      const look = (x: number, y: number, z: number) => {
        if (x < x0 || x >= x1 || y < y0 || y >= y1 || z < z0 || z >= z1) return;
        const cell = cells.get(cellKey(x, y, z));
        if (!cell || cells.has(cellKey(x + nx, y + ny, z + nz))) return;
        const burnt = Math.round(near(x, y, z) * 3) / 3;
        return {
          layer: cell.layer,
          burnt,
          id: `${cell.layer.slot}${cell.layer.shade ?? 1}:${burnt}`,
        };
      };
      for (let z = z0; z < z1; z++)
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            if (done.has(cellKey(x, y, z))) continue;
            const first = look(x, y, z);
            if (!first) continue;
            let n = 0;
            for (;;) {
              const p = [x + step[0]! * n, y + step[1]! * n, z] as const,
                next = look(...p);
              if (next?.id !== first.id) break;
              done.add(cellKey(...p));
              n++;
            }
            const sink = sinkOf(first.layer);
            if (!sink) continue;
            const a: P3 = [x, y, z],
              b: P3 = [
                x + 1 + step[0]! * (n - 1),
                y + 1 + step[1]! * (n - 1),
                z + 1,
              ],
              lamp = first.layer.slot.startsWith("emit"),
              shade = (first.layer.shade ?? 1) * (1 - 0.72 * first.burnt);
            const side = nx ? 0 : ny ? 1 : 2,
              at = nx + ny + nz > 0 ? b[side]! : a[side]!,
              [i, j] = [(side + 1) % 3, (side + 2) % 3] as const,
              quad = (
                [
                  [a[i]!, a[j]!],
                  [b[i]!, a[j]!],
                  [b[i]!, b[j]!],
                  [a[i]!, b[j]!],
                ] as const
              ).map(([u, v]) => {
                const p: P3 = [0, 0, 0];
                p[side] = at / TEXELS;
                p[i] = u / TEXELS;
                p[j] = v / TEXELS;
                return p;
              });
            if (nx + ny + nz < 0) quad.reverse();
            sink.mesh({
              // A broken lamp is dark.
              slot: (lamp && first.burnt
                ? "dark"
                : first.layer.slot) as StationSlot,
              positions: quad.flat(),
              normals: quad.flatMap(() => [nx, ny, nz]),
              shades: Array(4).fill(shade),
              indices: [0, 1, 2, 0, 2, 3],
            });
          }
    }
}
/** The cells a hit takes away: a ball with a wavy edge, the same every time. */
export function craterCells(
  at: readonly [number, number, number],
  radius: number,
): StructureHole {
  const gone = new Set<string>(),
    blocks = new Map<string, CellBox>(),
    r = Math.ceil(radius) + 5,
    wave = at[0] * 1.7 + at[1] * 2.3 + at[2];
  const [cx, cy, cz] = at.map(Math.round) as P3;
  for (let x = cx - r; x < cx + r; x++)
    for (let y = cy - r; y < cy + r; y++)
      for (let z = Math.max(0, cz - r); z < cz + r; z++) {
        const [u, v, w] = [x + 0.5 - at[0], y + 0.5 - at[1], z + 0.5 - at[2]],
          round = Math.atan2(w, Math.abs(u) > Math.abs(v) ? u : v),
          edge =
            radius *
            (1 +
              0.14 * Math.sin(3 * round + wave) +
              0.1 * Math.sin(7 * round + wave * 1.9)),
          far = Math.hypot(u, v, w) - edge;
        if (far < 0) gone.add(cellKey(x, y, z));
        // Cells that are burnt, or that the hole uncovers, in blocks of four.
        if (far < 3) {
          const b = [x, y, z].map((n) => Math.floor(n / 4) * 4) as P3;
          blocks.set(b.join(), [...b, b[0] + 4, b[1] + 4, b[2] + 4]);
        }
      }
  return { boxes: [...blocks.values()], gone };
}
