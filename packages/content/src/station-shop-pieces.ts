import { type StationFurnish, stationFurnishWalls } from "./station-furnish";
import type { StationPoint } from "./station-plan";

/**
 * The furniture of a shop and the places on it where goods stand (#490). A
 * furnished station has the pieces in its furniture list; this file says which
 * of those are for goods. A station without that list gets plain ones.
 */
export type ShopPieceKind =
  | "counter"
  | "wall-case"
  | "rack"
  | "island"
  | "gondola"
  | "plinth"
  | "shelf"
  | "stand"
  | "mannequin"
  | "food-case"
  | "kiosk"
  | "keeper";
/** A free box on a piece where one good stands: the kit's `goods.<n>` socket. */
export interface ShopSlot {
  /** Bottom centre of the box from the middle of the piece, metres. */
  at: StationPoint;
  heightM: number;
  /** 180 on the far side of an island. */
  turnDeg: 0 | 90 | 180 | 270;
  /** Along the piece, up, and out towards the customer. */
  box: readonly [number, number, number];
  /** Long guns stand on end in a case, clothes hang on a figure, everything
   * else lies or stands flat. */
  hold: "upright" | "flat" | "worn";
}
const tidy = (n: number) => Math.round(n * 1000) / 1000;
const slot = (
  x: number,
  y: number,
  heightM: number,
  box: ShopSlot["box"],
  more: Partial<ShopSlot> = {},
): ShopSlot => ({
  at: [x, y],
  heightM,
  box,
  turnDeg: 0,
  hold: "flat",
  ...more,
});
const BAY = [0.85, 0.36, 0.42] as const,
  SHELF = [0.58, 0.55, 0.42] as const;
/**
 * The furniture that carries goods: width, depth, height and slots. Slots count
 * from 1, left to right as the customer sees them, top row first. This table is
 * what the station kit's models are built to.
 */
export const SHOP_PIECE_SLOTS: Readonly<
  Partial<
    Record<
      ShopPieceKind,
      { size: [number, number, number]; slots: readonly ShopSlot[] }
    >
  >
> = {
  "wall-case": {
    size: [1, 0.6, 2.4],
    slots: [slot(0, -0.05, 0.55, [0.86, 1.45, 0.35], { hold: "upright" })],
  },
  // Four bays a side, two shelves a bay; the near side comes first.
  island: {
    size: [4.8, 1.4, 1.25],
    slots: ([0, 180] as const).flatMap((turnDeg) =>
      [0.68, 0.2].flatMap((height) =>
        [-1.65, -0.55, 0.55, 1.65].map((x) =>
          slot(turnDeg ? -x : x, turnDeg ? 0.45 : -0.45, height, BAY, {
            turnDeg,
          }),
        ),
      ),
    ),
  },
  shelf: {
    size: [2, 0.6, 2.4],
    slots: [1.65, 1, 0.35].flatMap((height) =>
      [-0.62, 0, 0.62].map((x) => slot(x, -0.05, height, SHELF)),
    ),
  },
  // A low floor plate for one engine, reactor or ship gun at its real size.
  plinth: {
    size: [3, 2.2, 0.25],
    slots: [slot(0, 0, 0.25, [2.8, 2, 2])],
  },
  stand: {
    size: [0.9, 0.9, 0.9],
    slots: [slot(0, 0, 0.9, [0.8, 0.8, 0.8])],
  },
};
export interface ShopPiece {
  id: string;
  kind: ShopPieceKind;
  at: StationPoint;
  /** Turn of the piece; 0 means its customer side looks to -Y. */
  rotationDeg: number;
  /** Width along the front, depth, height. */
  size: [number, number, number];
  /** Stands there as furniture of the station plan, which draws it and makes it
   * solid. Without this the shop has to. */
  placed?: true;
  /** On a wall that is cut low when it stands in the way: it goes with it, and so do its goods. */
  hung?: boolean;
}

type Placed = Omit<
  ShopPiece,
  "id" | "at" | "rotationDeg" | "placed" | "hung"
> & {
  slots?: readonly ShopSlot[];
};
const stock = (kind: ShopPieceKind): Placed => ({
  kind,
  ...SHOP_PIECE_SLOTS[kind]!,
});
/** A good's place in the wing frame. */
export interface ShopPlace extends Omit<ShopSlot, "at" | "turnDeg"> {
  piece: string;
  kind: ShopPieceKind;
  /** Slot on that piece, matching the kit's `goods.<n>` sockets. */
  slot: number;
  at: StationPoint;
  rotationDeg: number;
  /** How close a customer has to stand to take the good. */
  reachM: number;
}
export const DISPLAY_REACH_M = 2;
export const turned = ([x, y]: StationPoint, deg: number): StationPoint => {
  const a = (deg * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
/** `liftM`: the piece stands on a counter. */
export const placesOn = (
  piece: ShopPiece,
  slots = SHOP_PIECE_SLOTS[piece.kind]?.slots ?? [],
  liftM = 0,
): ShopPlace[] =>
  slots.map((s, i) => {
    const [x, y] = turned(s.at, piece.rotationDeg);
    return {
      piece: piece.id,
      kind: piece.kind,
      slot: i + 1,
      at: [tidy(piece.at[0] + x), tidy(piece.at[1] + y)],
      heightM: tidy(s.heightM + liftM),
      rotationDeg: piece.rotationDeg + s.turnDeg,
      box: s.box,
      hold: s.hold,
      // A big stand is reached from its edge; one with several parts from
      // beside the part.
      reachM: Math.max(
        DISPLAY_REACH_M,
        (slots.length > 1 && piece.kind === "plinth"
          ? Math.max(s.box[0], piece.size[1])
          : Math.max(piece.size[0], piece.size[1])) /
          2 +
          1.2,
      ),
    };
  });

/** One row of parts, `at` metres to the left and right of the middle. */
const partStand = (
  [width, depth]: readonly [number, number],
  box: ShopSlot["box"],
  ...at: number[]
): Placed => ({
  kind: "plinth",
  size: [width, depth, 0.25],
  slots: [...at.map((x) => -x), ...at.filter((x) => x).reverse()].map((x) =>
    slot(x || 0, 0.03, 0.25, box),
  ),
});
/** Furniture that carries goods, by its name in the furniture list. Sockets are
 * the kit's `goods.<n>`; station-shop-pieces.test.ts compares the two. */
export const PLACED_SHOP_PIECES: Readonly<Record<string, Placed>> = {
  "case.wall": stock("wall-case"),
  island: stock("island"),
  shelf: stock("shelf"),
  "stand.plinth": stock("stand"),
  "rack.gun": {
    kind: "rack",
    size: [2, 0.4, 2.4],
    slots: [-0.608, 0, 0.608].map((x) =>
      slot(x, -0.1, 0.7, [0.58, 1.5, 0.22], { hold: "upright" }),
    ),
  },
  "shelf.gondola": {
    kind: "gondola",
    size: [2, 1, 1.5],
    slots: ([0, 180] as const).flatMap((turnDeg) =>
      (
        [
          [0.86, -0.19],
          [0.3, -0.27],
        ] as const
      ).flatMap(([height, y]) =>
        [-0.62, 0, 0.62].map((x) =>
          slot(turnDeg ? -x : x, turnDeg ? -y : y, height, [0.58, 0.46, 0.38], {
            turnDeg,
          }),
        ),
      ),
    ),
  },
  "stand.armour": {
    kind: "mannequin",
    size: [1, 1, 2.2],
    slots: [slot(0, 0, 0.285, [0.8, 1.75, 0.7], { hold: "worn" })],
  },
  "stand.part.2": {
    kind: "plinth",
    size: [2, 2, 0.6],
    slots: [slot(0, 0, 0.6, [1.4, 1.8, 1.4])],
  },
  "stand.part.4": {
    kind: "plinth",
    size: [4, 4, 0.6],
    slots: [slot(0, 0, 0.6, [3.4, 3, 3.4])],
  },
  // Low stands for ship parts at their real size (#917).
  "stand.show.4": partStand([5, 1.5], [1.1, 2.2, 1.15], 1.725, 0.575),
  "stand.show.2": partStand([5, 1.5], [2.25, 2.2, 1.15], 1.175),
  "stand.show.1": partStand([3.5, 1.5], [3.1, 2.4, 1.15], 0),
  "stand.show.pair": partStand([5, 2.5], [2.2, 2.3, 2.1], 1.175),
  "stand.show.big": partStand([3.5, 3.5], [3.1, 2.9, 3], 0),
  "stand.show.long": partStand([5.5, 2.5], [5.1, 2.9, 2.1], 0),
  // The shelf with two wide places on a board, for crates and covers of ships.
  "shelf.wide": {
    kind: "shelf",
    size: [2, 0.6, 2.4],
    slots: [1.65, 1, 0.35].flatMap((height) =>
      [-0.46, 0.46].map((x) => slot(x, 0, height, [0.88, 0.55, 0.48])),
    ),
  },
  "bar.case.1": {
    kind: "food-case",
    size: [1, 0.66, 0.46],
    slots: [
      slot(-0.22, -0.02, 0.075, [0.4, 0.14, 0.4]),
      slot(0.22, -0.02, 0.075, [0.4, 0.14, 0.4]),
      slot(-0.22, 0.05, 0.255, [0.4, 0.12, 0.3]),
      slot(0.22, 0.05, 0.255, [0.4, 0.12, 0.3]),
    ],
  },
};
/** Places on the shell a kiosk stands in: two in front, one on either side. */
export const KIOSK_SLOTS: readonly ShopSlot[] = [
  slot(-0.72, -1.18, 0.905, [0.6, 0.5, 0.42]),
  slot(0.72, -1.18, 0.905, [0.6, 0.5, 0.42]),
  slot(1.18, -0.2, 0.905, [0.6, 0.5, 0.42], { turnDeg: 90 }),
  slot(-1.18, -0.2, 0.905, [0.6, 0.5, 0.42], { turnDeg: 270 }),
];

/** The shop furniture the station's list has in a room: what carries goods, the
 * free places on it, and the counter people are served at. */
export function placedShopPieces(furnish: StationFurnish, room: string) {
  const rows = furnish.rooms[room] ?? [];
  const pieces: ShopPiece[] = [];
  const places: ShopPlace[] = [];
  const count = new Map<string, number>();
  const walls = stationFurnishWalls(furnish, room);
  const dressing = rows.filter(([name]) => /^(fill|good)\./.test(name));
  for (const [row, [name, x, y, z, turnDeg]] of rows.entries()) {
    const known = PLACED_SHOP_PIECES[name];
    if (!known) continue;
    const n = (count.get(name) ?? 0) + 1;
    count.set(name, n);
    const piece: ShopPiece = {
      id: `${room}/${name}-${n}`,
      kind: known.kind,
      at: [x, y],
      rotationDeg: turnDeg,
      size: known.size,
      placed: true,
      hung: walls.has(row),
    };
    pieces.push(piece);
    // A board that is dressed with boxes or bottles has no room for goods.
    places.push(
      ...placesOn(piece, known.slots, z).filter(
        (place) =>
          !dressing.some(
            ([, a, b, height]) =>
              Math.abs(height - place.heightM) < 0.15 &&
              Math.hypot(a - x, b - y) < 0.3,
          ),
      ),
    );
  }
  // A counter is a row of parts: an end, middles of one or two metres, an end. Or panes over one.
  const counters = new Map<string, { at: StationPoint; long: number }[]>();
  for (const [name, x, y, z, turnDeg] of rows) {
    const part =
      /^(till|hero|bar|den\.glass)\.(?:end\.[lr]|(?:mid\.)?(\d))$/.exec(name);
    if (!part || z) continue;
    const key = `${part[1]}|${turnDeg}`;
    counters.set(key, [
      ...(counters.get(key) ?? []),
      { at: [x, y], long: Number(part[2] ?? 1) },
    ]);
  }
  const [longest] = [...counters].sort((a, b) => b[1].length - a[1].length);
  let counter: ShopPiece | undefined;
  if (longest) {
    const rotationDeg = Number(longest[0].split("|")[1]);
    const ends = longest[1].map(({ at, long }) => {
      const [u, v] = turned(at, -rotationDeg);
      return { from: u - long / 2, to: u + long / 2, v };
    });
    const from = Math.min(...ends.map((e) => e.from)),
      to = Math.max(...ends.map((e) => e.to));
    const [x, y] = turned([(from + to) / 2, ends[0]!.v], rotationDeg);
    counter = {
      id: `${room}/counter`,
      kind: "counter",
      at: [tidy(x), tidy(y)],
      rotationDeg,
      size: [tidy(to - from), 0.8, 0.9],
      placed: true,
    };
  }
  return { pieces, places, counter };
}
/** Whether a person fits on a spot between the furniture of a room. */
export const roomToStand =
  (furnish: StationFurnish | undefined, room: string, radiusM = 0.35) =>
  ([x, y]: StationPoint) =>
    !(furnish?.blockers[room] ?? []).some(([a, b, w, d, , turnDeg = 0]) => {
      const [u, v] = turned([x - a, y - b], -turnDeg);
      return Math.abs(u) < w / 2 + radiusM && Math.abs(v) < d / 2 + radiusM;
    });
