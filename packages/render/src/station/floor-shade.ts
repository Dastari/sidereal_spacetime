/**
 * Soft shade on the floor of a station room: along its walls and round the feet
 * of what stands there. One mesh a room, black that is laid over the floor.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StationPoint } from "@sidereal/content/station-plan";
import { shadeAlong, type ShadeWall } from "../structure/floor-shade";
import { STATION_LEAF_KINDS, type StationSide } from "./layout";

/**
 * Where something stands: a point in it and how far it reaches from there to
 * every side, in equal steps from its own direction on. Round things stay round.
 */
export interface StationFoot {
  at: StationPoint;
  turn: number;
  reach: number[];
}
/** What is lower is a mat or a print; what hangs higher does not stand. */
const LOWEST_M = 0.35,
  FOOT_M = 0.2,
  /** Corners nearer to each other than this belong to one leg. */
  LEG_M = 0.5,
  /** Over the paint on the floor and over mats. */
  OVER_M = 0.03,
  /** Panels of a station wall stand this much further out than those of a ship. */
  FACE_M = 0.06,
  /** One may walk inside of larger things: no shade under those. */
  HOLLOW_M = 2.6,
  SOFT_M = [0.24, 0.45] as const;

/** The feet of something from its corners (x, up, -y), from the first one on. */
export function stationFoot(
  corners: readonly number[],
  first: number,
  turn: number,
): StationFoot | undefined {
  const low: StationPoint[] = [];
  let top = 0;
  for (let i = first; i < corners.length; i += 3) {
    top = Math.max(top, corners[i + 1]!);
    if (corners[i + 1]! <= FOOT_M) low.push([corners[i]!, -corners[i + 2]!]);
  }
  if (top < LOWEST_M || !low.length) return;
  return footOf(low, turn);
}

/** The feet of a deck on legs high over the floor: light comes in below it, so
 * each leg has its own shade and not the whole deck. */
export function stationLegs(
  corners: readonly number[],
  first: number,
  turn: number,
): StationFoot[] {
  const legs: StationPoint[][] = [];
  for (let i = first; i < corners.length; i += 3) {
    if (corners[i + 1]! > FOOT_M) continue;
    const point: StationPoint = [corners[i]!, -corners[i + 2]!],
      near = legs.filter((leg) =>
        leg.some(([x, y]) => Math.hypot(x - point[0], y - point[1]) < LEG_M),
      );
    for (const leg of near) legs.splice(legs.indexOf(leg), 1);
    legs.push([...near.flat(), point]);
  }
  return legs.map((leg) => footOf(leg, turn));
}

function footOf(low: readonly StationPoint[], turn: number): StationFoot {
  const at: StationPoint = [
      low.reduce((sum, [x]) => sum + x, 0) / low.length,
      low.reduce((sum, [, y]) => sum + y, 0) / low.length,
    ],
    far = Math.max(...low.map(([x, y]) => Math.hypot(x - at[0], y - at[1]))),
    sides = far > 1 ? 16 : 8,
    reach = Array.from({ length: sides }, (_, i) => {
      const angle = turn + (i / sides) * 2 * Math.PI,
        [c, s] = [Math.cos(angle), Math.sin(angle)];
      let most = -Infinity;
      for (const [x, y] of low)
        most = Math.max(most, (x - at[0]) * c + (y - at[1]) * s);
      return most;
    });
  return { at, turn, reach };
}

const wallsOf = (sides: readonly StationSide[]) =>
  sides.flatMap((side): ShadeWall[] => {
    const [dx, dy] = [Math.cos(side.turn), Math.sin(side.turn)],
      along = ([x, y]: StationPoint, by: number) =>
        [x + dx * by, y + dy * by] as const,
      rooms = [true, false] as const;
    return [
      ...side.walls.map(({ from, length, wall: { kind } }) => ({
        a: from,
        b: along(from, length),
        rooms,
        ...(kind !== "wall" && kind !== "hull" && { open: 0 }),
      })),
      ...side.openings.map(({ at, width, opening: { kind } }) => ({
        a: along(at, -width / 2),
        b: along(at, width / 2),
        rooms,
        open: STATION_LEAF_KINDS.has(kind)
          ? 0.35
          : kind === "window" || kind === "counter"
            ? 1
            : 0,
      })),
    ];
  });

export function stationFloorShade(
  sides: readonly StationSide[],
  feet: readonly StationFoot[],
) {
  const { points, alphas, indices } = shadeAlong(wallsOf(sides), FACE_M);
  for (const { at, turn, reach } of feet) {
    const n = reach.length,
      step = (2 * Math.PI) / n,
      least = Math.min(...reach.map((r, i) => r + reach[(i + n / 2) % n]!)) / 2,
      soft = Math.min(SOFT_M[1], Math.max(SOFT_M[0], least * 0.4)),
      first = points.length / 2;
    for (const [pad, alpha] of [
      [0, 0.55],
      [soft, 0],
    ] as const)
      // Where the lines that bound two neighbouring sides meet.
      for (let i = 0; i < n; i++) {
        const [c, s] = [Math.cos(turn + i * step), Math.sin(turn + i * step)],
          out = reach[i]! + pad,
          on =
            (reach[(i + 1) % n]! + pad - out * Math.cos(step)) / Math.sin(step);
        points.push(at[0] + out * c - on * s, at[1] + out * s + on * c);
        alphas.push(alpha);
      }
    for (let i = 0; i < n; i++) {
      const [j, k] = [first + i, first + ((i + 1) % n)];
      indices.push(j, j + n, k + n, j, k + n, k);
      if (least * 2 < HOLLOW_M && i && i < n - 1) indices.push(first, j, k);
    }
  }
  return { points, alphas, indices };
}

/** The shade of one room, and the height of its floor. */
export type StationFloorShade = ReturnType<typeof stationFloorShade> & {
  upM: number;
};
/** One mesh for the shade of any number of rooms, station frame. */
export function createStationFloorShade(
  scene: Scene,
  name: string,
  material: StandardMaterial,
  rooms: readonly StationFloorShade[],
) {
  const count = rooms.reduce((n, { alphas }) => n + alphas.length, 0),
    indices: number[] = [];
  if (!rooms.some(({ indices }) => indices.length)) return;
  const data = new VertexData(),
    positions = new Float32Array(count * 3),
    colors = new Float32Array(count * 4);
  let from = 0;
  for (const room of rooms) {
    room.alphas.forEach((alpha, i) => {
      positions.set(
        [room.points[i * 2]!, room.upM + OVER_M, -room.points[i * 2 + 1]!],
        (from + i) * 3,
      );
      colors[(from + i) * 4 + 3] = alpha;
    });
    for (const i of room.indices) indices.push(from + i);
    from += room.alphas.length;
  }
  data.positions = positions;
  data.colors = colors;
  data.indices =
    count < 65_536 ? new Uint16Array(indices) : new Uint32Array(indices);
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  mesh.isPickable = false;
  mesh.material = material;
  // On the floor: before glass, lamps and all else that is seen through.
  mesh.alphaIndex = 0;
  return mesh;
}
