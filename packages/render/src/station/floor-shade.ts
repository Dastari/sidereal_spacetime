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

/** Where something stands, in its own direction: middle, turn, half its sides. */
export interface StationFoot {
  at: StationPoint;
  turn: number;
  half: [number, number];
}
/** What is lower is a mat or a print; what hangs higher does not stand. */
const LOWEST_M = 0.35,
  FOOT_M = 0.2,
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
  const [c, s] = [Math.cos(turn), Math.sin(turn)],
    least = [Infinity, Infinity] as [number, number],
    most = [-Infinity, -Infinity] as [number, number];
  let top = 0;
  for (let i = first; i < corners.length; i += 3) {
    const [x, up, y] = [corners[i]!, corners[i + 1]!, -corners[i + 2]!];
    top = Math.max(top, up);
    if (up > FOOT_M) continue;
    for (const [k, v] of [x * c + y * s, y * c - x * s].entries()) {
      least[k] = Math.min(least[k]!, v);
      most[k] = Math.max(most[k]!, v);
    }
  }
  if (top < LOWEST_M || least[0] === Infinity) return;
  const [u, v] = [(least[0] + most[0]) / 2, (least[1] + most[1]) / 2];
  return {
    at: [u * c - v * s, u * s + v * c],
    turn,
    half: [(most[0] - least[0]) / 2, (most[1] - least[1]) / 2],
  };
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

const CORNERS = [
  [-1, -0.72],
  [-0.72, -1],
  [0.72, -1],
  [1, -0.72],
  [1, 0.72],
  [0.72, 1],
  [-0.72, 1],
  [-1, 0.72],
] as const;

export function stationFloorShade(
  sides: readonly StationSide[],
  feet: readonly StationFoot[],
) {
  const { points, alphas, indices } = shadeAlong(wallsOf(sides), FACE_M);
  for (const { at, turn, half } of feet) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)],
      least = Math.min(...half),
      soft = Math.min(SOFT_M[1], Math.max(SOFT_M[0], least * 0.4)),
      first = points.length / 2;
    for (const [pad, alpha] of [
      [0, 0.55],
      [soft, 0],
    ] as const)
      for (const [u, v] of CORNERS) {
        const [x, y] = [u * (half[0] + pad), v * (half[1] + pad)];
        points.push(at[0] + x * c - y * s, at[1] + x * s + y * c);
        alphas.push(alpha);
      }
    for (let i = 0; i < 8; i++) {
      const [j, k] = [first + i, first + ((i + 1) % 8)];
      indices.push(j, j + 8, k + 8, j, k + 8, k);
      if (least * 2 < HOLLOW_M && i && i < 7) indices.push(first, j, k);
    }
  }
  return { points, alphas, indices };
}

export function createStationFloorShade(
  scene: Scene,
  name: string,
  material: StandardMaterial,
  { points, alphas, indices }: ReturnType<typeof stationFloorShade>,
) {
  if (!indices.length) return;
  const data = new VertexData(),
    positions = new Float32Array(alphas.length * 3),
    colors = new Float32Array(alphas.length * 4);
  alphas.forEach((alpha, i) => {
    positions.set([points[i * 2]!, OVER_M, -points[i * 2 + 1]!], i * 3);
    colors[i * 4 + 3] = alpha;
  });
  data.positions = positions;
  data.colors = colors;
  data.indices =
    alphas.length < 65_536
      ? new Uint16Array(indices)
      : new Uint32Array(indices);
  const mesh = new Mesh(name, scene);
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  mesh.isPickable = false;
  mesh.material = material;
  // On the floor: before glass, lamps and all else that is seen through.
  mesh.alphaIndex = 0;
  return mesh;
}
