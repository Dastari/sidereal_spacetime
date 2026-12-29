/**
 * A station from far off. Its roofs are measured once from the near version, in
 * squares of about two metres seen from straight above, and drawn as flat
 * plates of the same mean colour. So both versions have the same colour fields,
 * stripes, glass halls and lamps, whatever pieces stand on the roof, and the
 * change between them does not show.
 */
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import {
  createStationGeometryCore,
  STATION_PALETTE_COLUMNS,
  STATION_PALETTE_ROWS,
  STATION_SLOTS,
  STATION_TABLE_ROWS,
  type PackedStationMesh,
  type StationGeometryBase,
  type StationGeometryCore,
  type StationSink,
  type StationSlot,
} from "./geometry-core";
import { unpackLight } from "./packed-light-math";
import { ROOF_DROP_M } from "./layout";
import { STATION_OUTSIDE_ROW, stationWingRow } from "./paint-tables-core";

/** WebGL / Babylon `VertexBuffer.UNSIGNED_BYTE` constant (avoids importing `@babylonjs/core` into workers). */
const UNSIGNED_BYTE = 5121;
function readMeshLight(mesh: Mesh) {
  const colors = mesh.getVerticesData("color");
  return colors && mesh.getVertexBuffer("color")?.type === UNSIGNED_BYTE
    ? unpackLight(colors)
    : colors;
}

/** Samples of the roof stand this far apart, metres. */
const SAMPLE_M = 0.5;
/** Side of a square of the roof, metres. */
const CELL_M = 2;
/** Plates of one mean colour for all roofs. Squares that look alike are joined
 * until no more are left. */
export const FAR_ROOF_PLATES = 1900;
/** Lamps lie this much above the plates, and their light fills no more than
 * this part of a square. */
const LAMP_UP_M = 0.2,
  LAMP_FILL = 0.85;
/** Light of a square, as a part of one that shines all over. Less is not drawn. */
const LAMP_LEAST = 0.02;
/** The paint of a plate is made this much lighter at most. */
const MOST_TINT = 4;
/** Joined squares look the same way, within this cosine. */
const ALIKE_TURN = 0.985;
/** A thin bright lamp is cut off at white on the screen, a wide faint one is not:
 * this much of its light is left. */
const LAMP_GAIN = 0.55;
/** How bright the three strengths of a lamp are, the faintest first. */
const LEVELS = [
  ["_low", 0.13],
  ["_mid", 0.4],
  ["", 1],
] as const;
/** How far the edge of a roof stands out over the outer wall. */
const EDGE_M = 1,
  /** It lies within this of the roof. */
  EDGE_UP_M = 1.5;
/** Bands of the outer walls, metres over the floor of the deck. */
const WALL_BANDS = [0, 1.2, 2.6, 4] as const;

type Rgb = [number, number, number];
interface Lamp {
  /** Row of its paint, twice, and one more for `emit_b`. */
  key: number;
  /** Area that would shine as much at full strength. */
  area: number;
}
/** Looks up from above; `x` and `y` are in the station frame. */
export interface FarRoof {
  /** Wing frame. */
  rect: StationRect;
  origin: StationPoint;
  angle: number;
  /** Top of the roof. */
  z: number;
  /** Beside a roof: only what stands out about as high as it. */
  edge?: boolean;
}
/** Pre-packed near mesh input for measuring the far view in a worker (no Babylon Mesh needed). */
export interface PackedFarMesh {
  positions: Float32Array;
  uvs2: Uint16Array;
  packedLight: Uint8Array;
  indices: Uint16Array | Uint32Array;
  /** Column-major 4x4 matrix, or omit for identity. */
  matrix?: ArrayLike<number>;
}
export interface FarViewSource {
  station: CompiledStation;
  /** What the near version draws, each with its place in the station. */
  meshes: readonly { mesh: Mesh; at: Matrix }[];
  /** Optional pre-packed meshes (used by the exterior worker in place of `meshes`). */
  packed?: readonly PackedFarMesh[];
  roofs: readonly FarRoof[];
  /** How a paint looks in plain light, linear. */
  paint(slot: number, row: number): readonly number[];
}

const IDENTITY_MATRIX = [
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
] as const;

/** How strongly a slot shines, 0 for paint, and which lamp it belongs to. */
const lampOf = STATION_SLOTS.map((slot) => {
  const lamp = slot.startsWith("emit_a")
      ? "emit_a"
      : slot.startsWith("emit_b")
        ? "emit_b"
        : undefined,
    level = LEVELS.find(([end]) => slot.endsWith(end))?.[1] ?? 1;
  return lamp && { lamp, level };
});
const seen = (v: number) => Math.max(0, v) ** (1 / 2.2);

/** What lies on top at each sample, and the light of the lamps there. */
function measure({ station, meshes, paint }: FarViewSource) {
  const all = [...station.rooms.values()].flatMap(({ polygon }) => polygon),
    x0 = Math.min(...all.map((p) => p[0])) - 2,
    y0 = Math.min(...all.map((p) => p[1])) - 2,
    columns = Math.ceil(
      (Math.max(...all.map((p) => p[0])) + 2 - x0) / SAMPLE_M,
    ),
    rows = Math.ceil((Math.max(...all.map((p) => p[1])) + 2 - y0) / SAMPLE_M),
    height = new Float32Array(columns * rows).fill(-Infinity),
    slots = new Uint8Array(columns * rows),
    colors = new Float32Array(columns * rows * 3),
    normals = new Float32Array(columns * rows * 3);
  /** What shines at a sample. */
  const light = new Map<number, Lamp[]>(),
    walls = WALL_BANDS.slice(1).map(() => ({
      color: [0, 0, 0] as Rgb,
      area: 0,
      light: [0, 0],
    }));
  const known = new Map<number, readonly number[]>();
  const lamps: (Lamp & { x: number; y: number; z: number })[] = [];
  const at = (x: number, y: number) => {
    const i = Math.floor((x - x0) / SAMPLE_M),
      j = Math.floor((y - y0) / SAMPLE_M);
    return i < 0 || j < 0 || i >= columns || j >= rows ? -1 : j * columns + i;
  };
  const elevations = [...station.decks.values()]
    .map((d) => d.elevationM)
    .sort((a, b) => b - a);
  // The reader finishes one mesh before starting the next, including across yields.
  // Keep up to 768 KiB per measurement. Larger meshes use temporary storage.
  let scratch: Float32Array | undefined;
  function* readRaw(
    positions: ArrayLike<number>,
    paints: ArrayLike<number>,
    tints: ArrayLike<number>,
    indices: ArrayLike<number>,
    m: ArrayLike<number>,
  ) {
    // The renderer's (x, up, -y).
    const n = positions.length / 3;
    let work = scratch;
    if (!work || work.length < positions.length) {
      work = new Float32Array(positions.length);
      if (n <= 65536) scratch = work;
    }
    const px = work.subarray(0, n),
      py = work.subarray(n, 2 * n),
      pz = work.subarray(2 * n, 3 * n),
      normal: Rgb = [0, 0, 0],
      tint: Rgb = [0, 0, 0];
    for (let v = 0; v < n; v++) {
      const x = positions[v * 3]!,
        y = positions[v * 3 + 1]!,
        z = positions[v * 3 + 2]!;
      px[v] = x * m[0]! + y * m[4]! + z * m[8]! + m[12]!;
      pz[v] = x * m[1]! + y * m[5]! + z * m[9]! + m[13]!;
      py[v] = -(x * m[2]! + y * m[6]! + z * m[10]! + m[14]!);
    }
    for (let k = 0; k < indices.length; k += 3) {
      if (k % 1500 === 1497) yield;
      const a = indices[k]!,
        // The front of a face is on the other side in this order.
        b = indices[k + 2]!,
        c = indices[k + 1]!,
        ax = px[a]!,
        ay = py[a]!,
        bx = px[b]!,
        by = py[b]!,
        cx = px[c]!,
        cy = py[c]!,
        flat = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax),
        slot = Math.floor(paints[a * 2]! * STATION_PALETTE_COLUMNS),
        lamp = lampOf[slot];
      if (flat < 1e-4) {
        // A wall, or nearly one.
        const up = Math.hypot(...across(a, b, c)),
          middle = (pz[a]! + pz[b]! + pz[c]!) / 3;
        if (up < 1e-3 || Math.abs(flat) > up * 0.5) continue;
        const floor = elevations.find((e) => e <= middle);
        if (floor === undefined) continue;
        const band = walls.find((_, i) => middle - floor < WALL_BANDS[i + 1]!);
        if (!band) continue;
        band.area += up / 2;
        if (lamp)
          band.light[lamp.lamp === "emit_a" ? 0 : 1]! += (up / 2) * lamp.level;
        else add(band.color, colorOf(a, b, c), up / 2);
        continue;
      }
      if (lamp) {
        lamps.push({
          key: rowOf(a) * 2 + (lamp.lamp === "emit_a" ? 0 : 1),
          x: (ax + bx + cx) / 3,
          y: (ay + by + cy) / 3,
          z: (pz[a]! + pz[b]! + pz[c]!) / 3,
          area: (flat / 2) * lamp.level,
        });
      }
      // Every sample inside takes the highest face over it.
      const i0 = Math.max(
          0,
          Math.ceil((Math.min(ax, bx, cx) - x0) / SAMPLE_M - 0.5),
        ),
        i1 = Math.min(
          columns - 1,
          Math.floor((Math.max(ax, bx, cx) - x0) / SAMPLE_M - 0.5),
        ),
        j0 = Math.max(
          0,
          Math.ceil((Math.min(ay, by, cy) - y0) / SAMPLE_M - 0.5),
        ),
        j1 = Math.min(
          rows - 1,
          Math.floor((Math.max(ay, by, cy) - y0) / SAMPLE_M - 0.5),
        );
      let sampled = false;
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = x0 + (i + 0.5) * SAMPLE_M,
            y = y0 + (j + 0.5) * SAMPLE_M,
            u = (cx - bx) * (y - by) - (cy - by) * (x - bx),
            v = (ax - cx) * (y - cy) - (ay - cy) * (x - cx),
            w = flat - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const z = (u * pz[a]! + v * pz[b]! + w * pz[c]!) / flat,
            to = j * columns + i;
          if (z <= height[to]!) continue;
          height[to] = z;
          slots[to] = slot;
          if (!sampled) {
            colorOf(a, b, c);
            const size = Math.hypot(...across(a, b, c));
            for (let k = 0; k < 3; k++) normal[k]! /= size;
            sampled = true;
          }
          normals.set(normal, to * 3);
          colors.set(tint, to * 3);
        }
    }
    /** Square to a triangle, and twice as long as its area. */
    function across(a: number, b: number, c: number): Rgb {
      const ux = px[b]! - px[a]!,
        uy = py[b]! - py[a]!,
        uz = pz[b]! - pz[a]!,
        vx = px[c]! - px[a]!,
        vy = py[c]! - py[a]!,
        vz = pz[c]! - pz[a]!;
      normal[0] = uy * vz - uz * vy;
      normal[1] = uz * vx - ux * vz;
      normal[2] = ux * vy - uy * vx;
      return normal;
    }
    function rowOf(a: number) {
      return Math.floor(paints[a * 2 + 1]! * STATION_TABLE_ROWS);
    }
    function colorOf(a: number, b: number, c: number): Rgb {
      const slot = Math.floor(paints[a * 2]! * STATION_PALETTE_COLUMNS),
        row = rowOf(a),
        key = row * STATION_PALETTE_COLUMNS + slot;
      let own = known.get(key);
      if (!own) known.set(key, (own = paint(slot, row % STATION_PALETTE_ROWS)));
      for (let i = 0; i < 3; i++)
        tint[i] =
          (own[i]! *
            (tints[a * 4 + i]! + tints[b * 4 + i]! + tints[c * 4 + i]!)) /
          3;
      return tint;
    }
  }
  function* read({ mesh, at }: FarViewSource["meshes"][number]) {
    const positions = mesh.getVerticesData("position"),
      paints = mesh.getVerticesData("uv2"),
      tints = readMeshLight(mesh),
      indices = mesh.getIndices();
    if (!positions || !paints || !tints || !indices) return;
    yield* readRaw(positions, paints, tints, indices, at.m);
  }
  function* readPacked(entry: PackedFarMesh) {
    const paints = new Float32Array(entry.uvs2.length);
    for (let i = 0; i < entry.uvs2.length; i++)
      paints[i] = entry.uvs2[i]! / 65535;
    const norm = new Float32Array(entry.packedLight.length);
    for (let i = 0; i < entry.packedLight.length; i++)
      norm[i] = entry.packedLight[i]! / 255;
    const tints = unpackLight(norm);
    yield* readRaw(
      entry.positions,
      paints,
      tints,
      entry.indices,
      entry.matrix ?? IDENTITY_MATRIX,
    );
  }
  return {
    read,
    readPacked,
    /** After the last mesh: lamps that something stands over do not count. */
    lamps() {
      for (const { x, y, z, area, key } of lamps) {
        const to = at(x, y);
        if (to < 0 || z < height[to]! - 0.4) continue;
        const here = light.get(to);
        if (here) here.push({ key, area });
        else light.set(to, [{ key, area }]);
      }
    },
    at,
    slots,
    colors,
    normals,
    light,
    height,
    walls,
  };
}
const add = (to: Rgb, color: readonly number[], part: number) => {
  for (let i = 0; i < 3; i++) to[i]! += color[i]! * part;
};

/** Seen from outside each runs along +X and looks to -Y. */
const outerWalls = (station: CompiledStation) =>
  [...station.decks.values()].flatMap((deck) =>
    deck.walls
      .filter(({ kind }) => kind === "hull" || kind === "curtain")
      .map(({ a, b, rooms }) => {
        const [from, to] = rooms[0] === undefined ? [b, a] : [a, b];
        return {
          deck,
          from,
          length: Math.hypot(to[0] - from[0], to[1] - from[1]),
          angle: Math.atan2(to[1] - from[1], to[0] - from[0]),
        };
      }),
  );

interface Cell {
  /** Mean colour, linear, and what most of it is. */
  color: Rgb;
  slot: StationSlot;
  /** Where its faces look on average, in the frame of the roof. */
  normal: Rgb;
  /** Mean light, 0 to 1, of the strongest lamp, and its middle in the square. */
  light: number;
  lamp: number;
  middle: [number, number];
}
interface Field extends FarRoof {
  columns: number;
  rows: number;
  cells: (Cell | undefined)[];
}
type Plate = [i: number, j: number, i1: number, j1: number, cell: Cell];

/** Joins squares that look alike, from the south-west. */
function joined(field: Field, unlike: number): Plate[] {
  const { columns, rows, cells } = field,
    used = new Uint8Array(columns * rows),
    out: Plate[] = [];
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const first = cells[j * columns + i];
      if (!first || used[j * columns + i]) continue;
      const fits = (a: number, b: number) => {
        const cell = cells[b * columns + a];
        return (
          !!cell &&
          !used[b * columns + a] &&
          cell.slot === first.slot &&
          cell.normal.reduce((n, v, k) => n + v * first.normal[k]!, 0) >
            ALIKE_TURN &&
          cell.color.every(
            (v, k) => Math.abs(seen(v) - seen(first.color[k]!)) <= unlike,
          )
        );
      };
      let i1 = i + 1,
        j1 = j + 1;
      while (i1 < columns && fits(i1, j)) i1++;
      const all = (b: number) => {
        for (let a = i; a < i1; a++) if (!fits(a, b)) return false;
        return true;
      };
      while (j1 < rows && all(j1)) j1++;
      const color: Rgb = [0, 0, 0],
        part = 1 / ((i1 - i) * (j1 - j));
      for (let b = j; b < j1; b++)
        for (let a = i; a < i1; a++) {
          used[b * columns + a] = 1;
          add(color, cells[b * columns + a]!.color, part);
        }
      out.push([i, j, i1, j1, { ...first, color }]);
    }
  return out;
}

/** Lamps in a row become one strip. */
function strips({ columns, rows, cells }: Field) {
  const used = new Uint8Array(columns * rows),
    out: { cells: Cell[]; i: number; j: number; along: 0 | 1 }[] = [];
  const run = (i: number, j: number, along: 0 | 1) => {
    const own: Cell[] = [];
    for (let a = i, b = j; a < columns && b < rows; along ? b++ : a++) {
      const cell = cells[b * columns + a],
        first = own[0] ?? cell;
      if (
        !cell ||
        used[b * columns + a] ||
        cell.light < LAMP_LEAST ||
        cell.lamp !== first!.lamp ||
        cell.light > first!.light * 2.5 ||
        cell.light < first!.light / 2.5
      )
        break;
      own.push(cell);
    }
    return own;
  };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const [x, y] = [run(i, j, 0), run(i, j, 1)],
        along = y.length > x.length ? 1 : 0,
        own = along ? y : x;
      if (!own.length) continue;
      own.forEach((_, k) => {
        used[(j + (along ? k : 0)) * columns + i + (along ? 0 : k)] = 1;
      });
      out.push({ cells: own, i, j, along });
    }
  return out;
}

/** Hands back control between its parts, so it can be spread over frames. */
export function* stationFarView<
  T extends StationGeometryBase = StationGeometryCore,
>(
  source: FarViewSource,
  /** Simple stand-ins for what stands on the outside as a mesh of its own. */
  standIns?: (sink: T, plan: StationPlan) => void | Generator<unknown, void>,
  makeGeometry: (
    palette: number,
  ) => T = createStationGeometryCore as unknown as (palette: number) => T,
) {
  const { station, meshes, packed, roofs, paint } = source,
    seenFromAbove = measure(source);
  for (const mesh of meshes) {
    yield* seenFromAbove.read(mesh);
    yield;
  }
  for (const entry of packed ?? []) {
    yield* seenFromAbove.readPacked(entry);
    yield;
  }
  seenFromAbove.lamps();
  const { slots, colors, normals, light, height, walls } = seenFromAbove;
  const tintOf = (slot: StationSlot, color: Rgb) => {
    const base = paint(STATION_SLOTS.indexOf(slot), STATION_OUTSIDE_ROW);
    return color.map((v, i) => v / Math.max(1e-3, base[i]!));
  };
  /** The edge of the roof stands out over the wall. */
  const edges = outerWalls(station).map(
    ({ from, length, angle, deck }): FarRoof => ({
      rect: [0, -EDGE_M, length, 0],
      origin: from,
      angle,
      z: deck.elevationM + station.plan.deckPitchM - ROOF_DROP_M,
      edge: true,
    }),
  );
  function* fieldOf(roof: FarRoof): Generator<undefined, Field> {
    const { rect, origin, angle, z, edge } = roof,
      [w, d] = [rect[2] - rect[0], rect[3] - rect[1]],
      columns = Math.max(1, Math.round(w / CELL_M)),
      rows = Math.max(1, Math.round(d / CELL_M)),
      [c, s] = [Math.cos(angle), Math.sin(angle)],
      [cw, cd] = [w / columns, d / rows],
      nx = Math.max(1, Math.round(cw / SAMPLE_M)),
      ny = Math.max(1, Math.round(cd / SAMPLE_M));
    const totalCells = columns * rows;
    const cells: (Cell | undefined)[] = new Array(totalCells);
    for (let k = 0; k < totalCells; k++) {
      if (k && k % 64 === 0) yield;
      const color: Rgb = [0, 0, 0],
        // Light of each lamp, and its middle.
        shine = new Map<number, Rgb>();
      let hit = 0,
        most = 0;
      const count = new Map<number, number>(),
        normal: Rgb = [0, 0, 0];
      for (let a = 0; a < nx; a++)
        for (let b = 0; b < ny; b++) {
          const u = ((a + 0.5) / nx) * cw,
            v = ((b + 0.5) / ny) * cd,
            x = rect[0] + (k % columns) * cw + u,
            y = rect[1] + Math.floor(k / columns) * cd + v,
            to = seenFromAbove.at(
              origin[0] + x * c - y * s,
              origin[1] + x * s + y * c,
            );
          if (to < 0 || height[to] === -Infinity) continue;
          if (edge && Math.abs(height[to]! - z) > EDGE_UP_M) continue;
          for (const { key, area } of light.get(to) ?? []) {
            let own = shine.get(key);
            if (!own) shine.set(key, (own = [0, 0, 0]));
            add(own, [1, u, v], area);
          }
          if (lampOf[slots[to]!]) continue;
          hit++;
          count.set(slots[to]!, (count.get(slots[to]!) ?? 0) + 1);
          const [p, q] = [normals[to * 3]!, normals[to * 3 + 1]!];
          add(normal, [p * c + q * s, q * c - p * s, normals[to * 3 + 2]!], 1);
          add(
            color,
            [colors[to * 3]!, colors[to * 3 + 1]!, colors[to * 3 + 2]!],
            1,
          );
        }
      const [lamp, [sum, u, v]] = [...shine].sort(
        (a, b) => b[1][0] - a[1][0],
      )[0] ?? [0, [0, 0, 0]];
      if (edge ? hit < (nx * ny) / 2 : !hit && !sum) {
        cells[k] = undefined;
        continue;
      }
      const mean = color.map((v) => v / Math.max(1, hit)) as Rgb,
        size = Math.hypot(...normal);
      let slot: StationSlot = "primary";
      for (const [own, n] of count)
        if (n > most) [most, slot] = [n, STATION_SLOTS[own]!];
      // A strong tint would show how coarse the paint table is.
      if (tintOf(slot, mean).some((v) => v > MOST_TINT)) slot = "primary";
      cells[k] = {
        color: mean,
        slot,
        normal: size ? (normal.map((v) => v / size) as Rgb) : [0, 0, 1],
        light: sum / (cw * cd),
        lamp,
        middle: sum ? [u / sum, v / sum] : [cw / 2, cd / 2],
      } satisfies Cell;
    }
    return { ...roof, columns, rows, cells };
  }
  const fields: Field[] = [];
  for (const roof of [...roofs, ...edges]) {
    fields.push(yield* fieldOf(roof));
    yield;
  }
  let unlike = 0.02,
    plates: Plate[][];
  for (;;) {
    plates = [];
    let count = 0;
    for (const field of fields) {
      const own = joined(field, unlike);
      plates.push(own);
      count += own.length;
      yield;
    }
    if (unlike > 1 || count <= FAR_ROOF_PLATES) break;
    unlike *= 1.15;
    yield;
  }
  yield;

  const far = makeGeometry(STATION_OUTSIDE_ROW);
  // They come first and get their light alone: the colours of the plates are measured with the light on them.
  const standWork = standIns?.(far, station.plan);
  if (standWork) yield* standWork;
  yield;
  const quad = (
    sink: StationSink,
    slot: StationSlot,
    corners: readonly (readonly [number, number, number])[],
    normal: readonly [number, number, number],
    color?: Rgb,
    palette?: number,
  ) => {
    const tint = color ? tintOf(slot, color) : [1, 1, 1];
    sink.mesh({
      slot,
      positions: corners.flat(),
      normals: corners.flatMap(() => [...normal]),
      tints: corners.flatMap(() => tint),
      palette,
      indices: [0, 1, 2, 0, 2, 3],
    });
  };
  const flat = (
    sink: StationSink,
    slot: StationSlot,
    [x0, y0, x1, y1]: StationRect,
    z: number,
    {
      color,
      normal = [0, 0, 1],
      row,
    }: { color?: Rgb; normal?: Rgb; row?: number },
  ) =>
    quad(
      sink,
      slot,
      [
        [x0, y0, z],
        [x1, y0, z],
        [x1, y1, z],
        [x0, y1, z],
      ],
      normal,
      color,
      row,
    );
  /** The faintest lamp that is strong enough, so that its strip is wide. */
  const shining = (light: number) =>
    LEVELS.find(([, level]) => light <= level * LAMP_FILL) ?? LEVELS[2];
  for (let f = 0; f < fields.length; f++) {
    const field = fields[f]!;
    const { rect, origin, angle, z, columns, rows } = field,
      cw = (rect[2] - rect[0]) / columns,
      cd = (rect[3] - rect[1]) / rows,
      sink = far.at(origin[0], origin[1], z, angle).at(rect[0], rect[1]);
    for (const [i, j, i1, j1, { slot, color, normal }] of plates[f]!)
      flat(sink, slot, [i * cw, j * cd, i1 * cw, j1 * cd], 0, {
        color,
        normal,
      });
    for (const { cells, i, j, along } of strips(field)) {
      const n = cells.length,
        mean = cells.reduce((sum, cell) => sum + cell.light, 0) / n,
        light = mean * LAMP_GAIN,
        [end, level] = shining(light),
        part = Math.min(1, light / level),
        // A lamp on its own is a square, a row of them a strip.
        [pw, pd] =
          n === 1
            ? [Math.sqrt(part), Math.sqrt(part)]
            : along
              ? [part, 1]
              : [1, part],
        [w, d] = [pw * cw * (along ? 1 : n), pd * cd * (along ? n : 1)],
        mid = (k: 0 | 1) =>
          cells.reduce((sum, { middle, light }) => sum + middle[k] * light, 0) /
          (mean * n),
        x =
          along || n === 1
            ? i * cw + Math.min(cw - w / 2, Math.max(w / 2, mid(0)))
            : i * cw + w / 2,
        y =
          !along || n === 1
            ? j * cd + Math.min(cd - d / 2, Math.max(d / 2, mid(1)))
            : j * cd + d / 2;
      flat(
        sink,
        `emit_${cells[0]!.lamp % 2 ? "b" : "a"}${end}` as StationSlot,
        [x - w / 2, y - d / 2, x + w / 2, y + d / 2],
        LAMP_UP_M,
        { row: cells[0]!.lamp >> 1 },
      );
    }
    yield;
  }
  yield;
  // Outer walls: bands in the mean colour of all of them, and one lit strip.
  const total = walls.reduce((sum, { area }) => sum + area, 0),
    lit = [0, 1].map(
      (k) => walls.reduce((sum, own) => sum + own.light[k]!, 0) / (total || 1),
    ),
    lamp = lit[0]! > lit[1]! ? 0 : 1;
  for (const { from, length, angle, deck } of outerWalls(station)) {
    const sink = far.at(from[0], from[1], deck.elevationM, angle);
    const band = (
      slot: StationSlot,
      z0: number,
      z1: number,
      out: number,
      color?: Rgb,
    ) =>
      quad(
        sink,
        slot,
        [
          [0, -out, z0],
          [length, -out, z0],
          [length, -out, z1],
          [0, -out, z1],
        ],
        [0, -1, 0],
        color,
      );
    walls.forEach(({ color, area }, i) => {
      if (area)
        band(
          "primary",
          WALL_BANDS[i]!,
          WALL_BANDS[i + 1]!,
          0,
          color.map((v) => v / area) as Rgb,
        );
    });
    if (lit[lamp]! < 0.002) continue;
    const [end, level] = shining(lit[lamp]!),
      high = (lit[lamp]! / level) * station.plan.deckPitchM;
    band(
      `${lamp ? "emit_b" : "emit_a"}${end}` as StationSlot,
      2 - high / 2,
      2 + high / 2,
      0.1,
    );
  }
  yield;
  return far;
}

/**
 * Lightweight plan-derived far silhouette built before the kit GLBs are stamped.
 * Gives an arriving player something light to see at once (fading in with stipple)
 * until the full near version and exact measured far view are ready.
 */
export function buildQuickStationFar(
  station: CompiledStation,
  roofs: readonly {
    wing: string;
    rect: StationRect;
    z: number;
    glass: boolean;
    bay: boolean;
  }[],
  ambient: number,
  dirty = false,
): PackedStationMesh | undefined {
  const { plan } = station;
  const far = createStationGeometryCore(STATION_OUTSIDE_ROW);
  const turn = (wing: string) => {
    const found = plan.wings.find(({ id }) => id === wing)!;
    return { origin: found.origin, angle: (found.angleDeg * Math.PI) / 180 };
  };
  for (const { wing, rect, z, glass, bay } of roofs) {
    const { origin, angle } = turn(wing),
      [x0, y0, x1, y1] = rect,
      w = x1 - x0,
      d = y1 - y0,
      row = stationWingRow(plan, wing),
      sink = far.at(origin[0], origin[1], z, angle).at(x0, y0);
    const slot: StationSlot = glass ? "emit_b_low" : bay ? "metal" : "primary";
    const shade = glass ? 1 : bay ? 0.58 : 0.78;
    sink.mesh({
      slot,
      palette: row,
      positions: [0, 0, 0, w, 0, 0, w, d, 0, 0, d, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      shades: [shade, shade, shade, shade],
      indices: [0, 1, 2, 0, 2, 3],
    });
  }
  const top = plan.deckPitchM - ROOF_DROP_M;
  for (const { from, length, angle, deck } of outerWalls(station)) {
    const sink = far.at(from[0], from[1], deck.elevationM, angle);
    sink.box("primary", [0, -0.25, -0.4], [length, 0, top], {
      skip: "udb",
      shade: 0.72,
    });
    sink.box("secondary", [0, -0.32, 1.2], [length, -0.25, 1.85], {
      skip: "b",
      shade: 0.8,
    });
  }
  far.light([], ambient, false, dirty);
  return far.packCompact(true);
}
