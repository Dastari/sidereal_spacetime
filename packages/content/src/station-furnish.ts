/**
 * Loose furniture of a station plan: what stands where in each room, and the
 * boxes nobody can walk through. Written by
 * scripts/art_library/station_furnish/dress.py, which also proves that every
 * door and every seat can be reached.
 */
import { furnishOrePier } from "./station-nelcynda-pier";
import keystone from "./station-keystone-furnish.v1.json";
import tumbe from "./station-tumbe-furnish.v1.json";
import nelcynda from "./station-nelcynda-furnish.v1.json";
import homePad from "./station-home-pad-furnish.v1.json";

/** Piece, x, y, z in metres of the wing, degrees about Z, fixed paint. */
export type StationFurnishRow = [
  piece: string,
  x: number,
  y: number,
  z: number,
  turnDeg: number,
  paint?: string,
];
/** Piece, x, y, z in metres of the station, degrees about Z, size. */
export type StationOutsideRow = [
  piece: string,
  x: number,
  y: number,
  z: number,
  turnDeg: number,
  scale: number,
];
/** Middle, width, depth and height in metres of the wing, degrees about Z. */
export type StationFurnishBlocker = [
  x: number,
  y: number,
  w: number,
  d: number,
  heightM: number,
  turnDeg?: number,
];
/** The wall a piece hangs on, by the side of the room in the frame of the wing. */
export type StationFurnishWall = "n" | "e" | "s" | "w";
/** A free box for one good on a piece, in the frame of the piece: bottom centre,
 * degrees about Z, then along, up and out towards the customer. */
export type StationGoodsSocket = [
  x: number,
  y: number,
  z: number,
  turnDeg: number,
  along: number,
  up: number,
  out: number,
  hold?: "upright" | "worn",
];
export interface StationFurnish {
  schema: "sidereal.station-furnish/1";
  plan: string;
  revision: number;
  /** By room id of the plan. */
  rooms: Record<string, StationFurnishRow[]>;
  /** Cosmetic fitting in the existing bay. The authored rows still determine navigation. */
  drawOffsets?: Record<
    string,
    [index: number, piece: string, dx: number, dy: number, turnDeg?: number][]
  >;
  /** Rooms where unmatched floor pipes return below deck or end in a relief head. */
  pipeReturns?: string[];
  blockers: Record<string, StationFurnishBlocker[]>;
  /** Pieces that hang on a wall, by their place in `rooms`: they go with it when
   * it is cut low. */
  hung: Record<string, Partial<Record<StationFurnishWall, number[]>>>;
  /** What hides large print on a wall: x0, y0, x1, y1 and top, metres. */
  high: Record<
    string,
    [x0: number, y0: number, x1: number, y1: number, topM: number][]
  >;
  /** Where the steel ribs of a rock wall stand, in metres of the wing: never behind what hangs there. */
  ribs?: Record<string, [x: number, y: number][]>;
  /** Places for goods by kind of piece, numbered from 1 as in the kit. */
  goods: Record<string, StationGoodsSocket[]>;
  /** What stands round and on it outside: the stone it was built into, tanks,
   * masts, lamps. Only to look at; no ship can come where it is higher than the
   * dock deck. */
  outside?: StationOutsideRow[];
  /** Loose stone that drifts along with it, below the way of ships. */
  drift?: StationOutsideRow[];
  /** By room, where that lies on its roof: x0, y0, x1, y1 in metres of the wing. */
  roofs?: Record<string, [x0: number, y0: number, x1: number, y1: number][]>;
}

/** Use the same final placements in the game and in the geometry survey. */
export function stationDrawRows(
  furnish: StationFurnish | undefined,
  room: string,
) {
  const rows = furnish?.rooms[room] ?? [];
  const offsets = furnish?.drawOffsets?.[room];
  if (!offsets) return rows;
  const drawn = rows.slice();
  for (const [index, id, dx, dy, turn = 0] of offsets) {
    const row = rows[index];
    if (row?.[0] !== id) continue;
    const fitted: StationFurnishRow = [...row];
    fitted[1] += dx;
    fitted[2] += dy;
    fitted[4] = (row[4] + turn) % 360;
    drawn[index] = fitted;
  }
  return drawn;
}

export const KEYSTONE_FURNISH = keystone as unknown as StationFurnish;
export const TUMBE_FURNISH = tumbe as unknown as StationFurnish;
export const NELCYNDA_FURNISH_V2 = nelcynda as unknown as StationFurnish;
export const NELCYNDA_FURNISH = furnishOrePier(NELCYNDA_FURNISH_V2);
/** The landing pad that a player builds at the bow of their own station. */
export const HOME_PAD_FURNISH = homePad as unknown as StationFurnish;

/**
 * Pieces that nobody may climb over although their size allows it, each with its reason. For
 * everything else the size decides (`findVault`), so keep this list as short as it can be.
 */
export const STATION_FURNISH_NOT_OVER: Readonly<Record<string, string>> = {
  "scan.bag": "The scanner is on it, and it closes the checkpoint.",
  "stand.plinth": "The one special item of a shop stands on it.",
  "stand.part.2": "A ship part for sale stands on it.",
};

/** Pieces that carry goods along: one swings over them and never steps on them. */
export const STATION_FURNISH_RUNS: ReadonlySet<string> = new Set([
  "scan.belt.2",
]);

/** The wall that a piece of a room hangs on, by the place of the piece in the list. */
export function stationFurnishWalls(
  furnish: StationFurnish | undefined,
  room: string,
): ReadonlyMap<number, StationFurnishWall> {
  const walls = Object.entries(furnish?.hung[room] ?? {}) as [
    StationFurnishWall,
    number[],
  ][];
  return new Map(
    walls.flatMap(([wall, rows]) => rows.map((row) => [row, wall] as const)),
  );
}

/** A place where one good of a shop can stand. */
export interface StationGoodsPlace {
  /** `<room>/<furniture>-<n>/<slot>`: the n-th piece of its kind in the room. */
  id: string;
  /** The id without the slot. */
  piece: string;
  slot: number;
  furniture: string;
  /** Bottom centre of the box in metres of the wing. */
  at: [x: number, y: number];
  heightM: number;
  /** 0 when the good looks to -Y. */
  rotationDeg: number;
  /** Along the piece, up, and out towards the customer, metres. */
  box: readonly [along: number, up: number, out: number];
  hold: "flat" | "upright" | "worn";
}

const tidy = (n: number) => Math.round(n * 1000) / 1000;
const turned = (x: number, y: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

/** The free places for goods in a room, on shelves, stands, racks and counters.
 * A place where a box, a till or a plant stands already is left out. */
export function stationGoodsPlaces(
  furnish: StationFurnish,
  room: string,
): StationGoodsPlace[] {
  const rows = furnish.rooms[room] ?? [];
  const count = new Map<string, number>();
  return rows.flatMap((row) => {
    const [furniture, x, y, z, turnDeg] = row;
    const sockets = furnish.goods[furniture];
    if (!sockets) return [];
    const n = (count.get(furniture) ?? 0) + 1;
    count.set(furniture, n);
    const piece = `${room}/${furniture}-${n}`;
    return sockets.flatMap(
      ([sx, sy, sz, turn, along, up, out, hold = "flat" as const], i) => {
        const [dx, dy] = turned(sx, sy, turnDeg);
        const at: [number, number] = [tidy(x + dx), tidy(y + dy)];
        const heightM = tidy(z + sz),
          rotationDeg = (turnDeg + turn) % 360;
        const taken = rows.some((other) => {
          if (other === row || Math.abs(other[3] - heightM) > 0.15)
            return false;
          const [a, b] = turned(
            other[1] - at[0],
            other[2] - at[1],
            -rotationDeg,
          );
          return Math.abs(a) < along / 2 && Math.abs(b) < out / 2 + 0.1;
        });
        return taken
          ? []
          : [
              {
                id: `${piece}/${i + 1}`,
                piece,
                slot: i + 1,
                furniture,
                at,
                heightM,
                rotationDeg,
                box: [along, up, out] as const,
                hold,
              },
            ];
      },
    );
  });
}
