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
import type { StationFoot } from "./floor-feet";
import { STATION_LEAF_KINDS, type StationSide } from "./layout";

/** Over the paint on the floor and over mats. */
const OVER_M = 0.03,
  /** Panels of a station wall stand this much further out than those of a ship. */
  FACE_M = 0.06,
  /** One may walk inside of larger things: no shade under those. */
  HOLLOW_M = 2.6,
  SOFT_M = [0.24, 0.45] as const;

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
