/**
 * Where a face of a structure layer lies in the shared detail maps (issue #509).
 * The maps are drawn at one scale, so a plate of two metres shows the picture of a
 * plate of two metres, on every ship and station.
 */
import { hash01 } from "@sidereal/content/construction-grammar";
import {
  TEXELS,
  type Pt2,
  type StructureLayer,
} from "@sidereal/sim/structure/layers";
import type { FaceKind } from "./draw";
import table from "./skin-atlas.json";

interface Tile {
  /** Place in the maps, and size there. */
  at: readonly [number, number, number, number];
  /** Size in metres. */
  w: number;
  h: number;
  /** It carries letters: it is never turned. */
  letters: boolean;
}
const TILES = new Map<string, Tile[]>();
for (const [name, [x, y, w, h, wide, high, letters]] of Object.entries(table)) {
  const family = name.slice(0, name.indexOf(".")),
    tile: Tile = {
      at: [x!, y!, w!, h!],
      w: wide!,
      h: high!,
      letters: !!letters,
    },
    list = TILES.get(family);
  if (list) list.push(tile);
  else TILES.set(family, [tile]);
}
export const SKINS: ReadonlySet<string> = new Set(TILES.keys());
const PLAIN = TILES.get("plain")![0]!,
  EDGE = TILES.get("edge")![0]!,
  /** Strips that are cut from a long picture. */
  LONG = new Set(["rail", "foot", "edge", "low"]),
  /** How far from the edge of its tile a face without a picture stays. */
  INSET = 0.2,
  /** The share of a strip's picture that its sloping border takes, on each side. */
  KEEL_IN = 0.06;

/** Place of a tile in the maps. */
export const tileOf = (name: string) =>
  (table as unknown as Record<string, [number, number, number, number]>)[name]!;
/** Middle of the plain tile, for a face without a place of its own. */
export const PLAIN_AT: readonly [number, number] = [
  PLAIN.at[0] + PLAIN.at[2] / 2,
  PLAIN.at[1] + PLAIN.at[3] / 2,
];

/** Tile and turn for a plate of this size: the one that has to change least. */
function choose(
  family: string,
  w: number,
  h: number,
  seed: string,
  up: boolean,
) {
  let best: { tile: Tile; quarter: boolean }[] = [],
    least = Infinity;
  for (const tile of TILES.get(family) ?? [PLAIN])
    for (const quarter of up ? [false, true] : [false]) {
      const [a, b] = quarter ? [tile.h, tile.w] : [tile.w, tile.h],
        by =
          Math.abs(Math.log(w / a)) +
          Math.abs(Math.log(h / b)) +
          (quarter && tile.letters ? 9 : 0);
      if (by < least - 0.02) {
        least = by;
        best = [];
      }
      if (by < least + 0.02) best.push({ tile, quarter });
    }
  return best[Math.floor(hash01(seed) * best.length)]!;
}
/** From a place on a plate, 0 to its length, to the place in its picture. A plate
 * that is much shorter than its picture shows a part of it. */
const along = (at: number, length: number, picture: number, from: number) =>
  length < picture * 0.7
    ? (from * (picture - length) + at) / picture
    : at / length;

/** Corner in the frame of the layer, texels, to a place in the maps, and how much
 * of the light reaches it. */
export type Skin = (
  face: FaceKind,
  p: readonly [number, number, number],
) => [number, number, number];

export function skinOf(layer: StructureLayer): Skin {
  const { axis, points, from, to, frame, skip = "", skin } = layer,
    // (along, across, up) of the plane in which the corners lie, and of the prism.
    [i, j, k] = (
      axis === "up" ? [0, 1, 2] : axis === "across" ? [0, 2, 1] : [1, 2, 0]
    ) as [number, number, number],
    us = points.map((p) => p[0]),
    vs = points.map((p) => p[1]),
    [u0, v0, u1, v1] = layer.box ?? [
      Math.min(...us),
      Math.min(...vs),
      Math.max(...us),
      Math.max(...vs),
    ],
    [w, h] = [(u1 - u0) / TEXELS, (v1 - v0) / TEXELS],
    seed = `${frame.x},${frame.y},${frame.turn.toFixed(3)}:${u0},${v0},${from}`,
    from01 = hash01(seed, "from"),
    into = ({ at }: Tile, u: number, v: number): [number, number] => [
      at[0] + at[2] * u,
      at[1] + at[3] * v,
    ],
    // A wall shows its face to the room: seen from there it runs the other way.
    mirrored = axis === "across" && skip.includes("<"),
    { tile, quarter } = skin
      ? choose(skin, w, h, seed, axis === "up")
      : { tile: PLAIN, quarter: false },
    /** How much light reaches a place of a sunk plate. */
    lit = (a: number, b: number) => {
      if (layer.within) {
        // Where a floor meets a wall it is darker; a narrow hall is not dark.
        const [x0, y0, x1, y1] = layer.within,
          far = Math.min(
            1,
            Math.max(0, (Math.min(x1 - x0, y1 - y0) - 12) / 52),
          ),
          near = Math.min(a - x0, x1 - a, b - y0, y1 - b) / 20;
        return 1 - (0.12 + 0.4 * far) * (1 - Math.min(1, Math.max(0, near)));
      }
      if (!layer.sunk) return 1;
      let near = Infinity;
      points.forEach(([x, y], i) => {
        const [u, v] = points[(i + 1) % points.length]!,
          l = Math.hypot(u - x, v - y) || 1;
        near = Math.min(near, ((u - x) * (b - y) - (v - y) * (a - x)) / l);
      });
      return 0.38 + 0.62 * Math.min(1, Math.max(0, (near - 0.6) / layer.sunk));
    },
    half =
      axis === "up" &&
      (tile.letters ? !!layer.turned : hash01(seed, "turn") < 0.5);
  const edge = (u: number, below: number, light: number) =>
    [
      ...into(
        EDGE,
        Math.min(0.995, Math.max(0.005, u / EDGE.w)),
        Math.min(0.98, Math.max(0.02, 1 - below / EDGE.h)),
      ),
      light,
    ] as [number, number, number];
  return ({ kind, side, low }, p) => {
    const [a, b, t] = [p[i]!, p[j]!, p[k]!];
    if (axis === "along" && kind !== "end") {
      // The faces of a strip are its sides.
      const q0 = points[side]!,
        q1 = points[(side + 1) % points.length]!,
        wide = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]),
        at =
          ((a - q0[0]) * (q1[0] - q0[0]) + (b - q0[1]) * (q1[1] - q0[1])) /
          wide,
        long = (to - from) / TEXELS,
        run = (t - from) / TEXELS;
      if (skin && LONG.has(skin) && wide >= 4)
        return [
          ...into(
            tile,
            long < tile.w
              ? (from01 * (tile.w - long) * 0.98 + run) / tile.w
              : run / long,
            // The border of the picture slopes like the edge of a plate. On the keel,
            // which has none, the sun made a thin bright line of it.
            layer.part === "hull.keel"
              ? 1 - KEEL_IN - (1 - 2 * KEEL_IN) * (at / wide)
              : 1 - at / wide,
          ),
          1,
        ];
      if (skin && !LONG.has(skin) && wide >= 12) {
        const { tile: face } = choose(skin, long, wide / TEXELS, seed, false);
        return [
          ...into(
            face,
            1 - along(run, long, face.w, 0),
            along((at / wide) * (wide / TEXELS), wide / TEXELS, face.h, 0),
          ),
          1,
        ];
      }
      return edge(
        long < EDGE.w ? from01 * (EDGE.w - long) + run : (run / long) * EDGE.w,
        0.005 + (at / wide) * Math.min(0.07, wide / TEXELS),
        1,
      );
    }
    if (kind === "end") {
      if (!skin)
        return [
          ...into(
            PLAIN,
            (INSET + (((((a - u0) / TEXELS) % 1.6) + 1.6) % 1.6)) / 2,
            (INSET + (((((b - v0) / TEXELS) % 1.6) + 1.6) % 1.6)) / 2,
          ),
          lit(a, b),
        ];
      let [x, y] = [(a - u0) / TEXELS, (b - v0) / TEXELS],
        [l, m] = [w, h];
      if (mirrored !== !!(low && axis === "up")) x = l - x;
      if (half) [x, y] = [l - x, m - y];
      if (quarter) [x, y, l, m] = [y, l - x, m, l];
      return [
        ...into(
          tile,
          LONG.has(skin)
            ? l < tile.w
              ? (from01 * (tile.w - l) + x) / tile.w
              : x / l
            : along(x, l, tile.w, 0.5),
          along(y, m, tile.h, 0),
        ),
        lit(a, b),
      ];
    }
    // Sides and soft edges of a plate: worn at the top, dark at the foot.
    const q0: Pt2 = points[side]!,
      q1: Pt2 = points[(side + 1) % points.length]!,
      l = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) || 1,
      run =
        ((a - q0[0]) * (q1[0] - q0[0]) + (b - q0[1]) * (q1[1] - q0[1])) /
        l /
        TEXELS,
      long = l / TEXELS,
      // Its face looks away from what it stands on.
      down = skip.includes("<") || !skip.includes(">") ? to - t : t - from,
      deep = Math.max(1, to - from),
      foot =
        kind === "side" && skip && deep >= 2 ? Math.min(1, down / deep) : 0;
    // The side of a high post is a plate of its own.
    if (axis === "up" && kind === "side" && skin && deep >= 14) {
      const { tile: wall } = choose("panel", long, deep / TEXELS, seed, false);
      return [
        ...into(
          wall,
          along(run, long, wall.w, 0),
          along((deep - down) / TEXELS, deep / TEXELS, wall.h, 0),
        ),
        1 - 0.2 * foot,
      ];
    }
    return edge(
      long < EDGE.w ? from01 * (EDGE.w - long) + run : (run / long) * EDGE.w,
      down / TEXELS,
      1 - 0.5 * foot,
    );
  };
}
