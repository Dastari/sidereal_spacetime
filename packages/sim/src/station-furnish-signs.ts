import type { StationFurnish } from "@sidereal/content/station-furnish";
import type { StationPlan } from "@sidereal/content/station-plan";

/** A small plate with a number or a name on a piece of furniture. */
export interface FurnishTag {
  room: string;
  /** Middle of the plate in metres of the wing, height above the floor. */
  at: readonly [x: number, y: number, z: number];
  /** Way the text runs, radians anticlockwise from +X. */
  turn: number;
  /** Lies on top of the piece, not on its front. */
  flat: boolean;
  text: string;
  width: number;
  height: number;
}

/**
 * Where the plates sit on each piece, which looks to its own -Y. `turn` is for a
 * plate on another side. Heights and places are those of
 * scripts/art_library/station_furnish; station-furnish-signs.test.ts compares them.
 */
interface Place {
  at: readonly [number, number, number];
  size: readonly [number, number];
  turn?: number;
  flat?: boolean;
}
const LOCKER = 0.49;
/** Numbers run on through a room: one for each of these plates. */
const NUMBERED: Readonly<Record<string, readonly Place[]>> = {
  "locker.row.2": [0, 1, 2, 3].map((i) => ({
    at: [-0.745 + i * LOCKER, -0.305, 1.44],
    size: [0.36, 0.34],
  })),
  "desk.office": [{ at: [0.3, -0.28, 0.585], size: [0.5, 0.32], flat: true }],
  "tank.2": [{ at: [-0.1, -0.925, 1.4], size: [0.38, 0.36] }],
  "tank.4": [{ at: [-0.1, -1.885, 1.4], size: [0.38, 0.36] }],
  "cell.front.3": [{ at: [0, -0.16, 2.48], size: [1.1, 0.19] }],
};
/** These carry the name of their room. */
const NAMED: Readonly<Record<string, readonly Place[]>> = {
  "booth.guard": [{ at: [0, -1.03, 2.449], size: [1.6, 0.22] }],
  "gate.scan.wide": [
    { at: [0, -0.5, 2.94], size: [1.5, 0.22] },
    { at: [0, 0.5, 2.94], size: [1.5, 0.22], turn: Math.PI },
  ],
};
const LANE: readonly Place[] = [
  { at: [-0.075, 0, 1.65], size: [0.5, 0.4], turn: -Math.PI / 2 },
  { at: [0.075, 0, 1.65], size: [0.5, 0.4], turn: Math.PI / 2 },
];
/** Every place, for the test. */
export const FURNISH_TAG_PLACES = {
  ...NUMBERED,
  ...NAMED,
  "range.lane": LANE,
};

/** Numbers on lockers, desks, tanks, cells and firing lanes; names on booths. */
export function stationFurnishTags(
  plan: StationPlan,
  furnish: StationFurnish,
): FurnishTag[] {
  const out: FurnishTag[] = [];
  for (const room of plan.rooms) {
    const counts = new Map<string, number>();
    const next = (piece: string) => {
      // Tanks of both sizes are one row of numbers.
      const kind = piece.split(".")[0]!,
        n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      return n;
    };
    const rows = furnish.rooms[room.id] ?? [];
    const lanes = rows.filter(([piece]) => piece === "range.lane").length;
    for (const [piece, x, y, z, turnDeg] of rows) {
      const own = (turnDeg * Math.PI) / 180,
        [c, s] = [Math.cos(own), Math.sin(own)];
      const add = (
        { at: [px, py, pz], size, turn = 0, flat = false }: Place,
        text: string,
      ) =>
        out.push({
          room: room.id,
          at: [x + px * c - py * s, y + px * s + py * c, z + pz],
          turn: own + turn,
          flat,
          text,
          width: size[0],
          height: size[1],
        });
      for (const place of NUMBERED[piece] ?? []) {
        const n = next(piece);
        add(
          place,
          piece === "cell.front.3"
            ? `CELL ${n}`
            : piece === "desk.office"
              ? String(n)
              : String(n).padStart(2, "0"),
        );
      }
      for (const place of NAMED[piece] ?? [])
        add(place, room.name.toUpperCase());
      if (piece === "range.lane") {
        // A divider stands between two lanes; the ends have a lane on one side.
        const n = next(piece);
        if (n > 1) add(LANE[0]!, String(n - 1));
        if (n < lanes) add(LANE[1]!, String(n));
      }
    }
  }
  return out;
}
