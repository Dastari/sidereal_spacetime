/**
 * The covers of a hangar floor made of old hull plates (#924): dark bare plates of many sizes, one in
 * five still in the worn paint of the ship it came from, joined by welds or by rows of rivets, and
 * scratched. All of it is laid out by numbers: two shapes, each drawn once, and no pictures.
 *
 * A cover is a row of 1 m that slides by itself, so every piece belongs to one row. A plate that is
 * wider than a row is drawn in as many parts, without a seam between them.
 */
import { kitRandom } from "../station-kit/runs";
import type { StationSink } from "../station/geometry";

type Tone = readonly [r: number, g: number, b: number];
export interface HullPlate {
  /** The first row and how many. */
  row: number;
  rows: number;
  /** Metres behind the front of the covers. */
  from: number;
  to: number;
  tone: Tone;
  painted: boolean;
  riveted: boolean;
}
/** Tops of the covers, as the kit has them. */
const TOP_M = -0.03,
  /** Half of the dark joint between two plates. */
  JOINT_M = 0.015,
  /** From the edge of a plate to its rivets, and from one rivet to the next. */
  RIVET_IN_M = 0.13,
  RIVET_STEP_M = 0.45;
/** Red, amber and blue as years of boots and skids have left them. */
const WORN: readonly Tone[] = [
    [0.4, 0.13, 0.09],
    [0.46, 0.29, 0.1],
    [0.12, 0.19, 0.38],
  ],
  BARE: Tone = [0.23, 0.23, 0.235],
  JOINT: Tone = [0.05, 0.05, 0.055];
const times = (tone: Tone, by: number): Tone => [
  tone[0] * by,
  tone[1] * by,
  tone[2] * by,
];

/** Plates that fill `rows` rows of `length` metres; always the same for the same `seed`. */
export function hullPlates(
  rows: number,
  length: number,
  seed: number,
): HullPlate[] {
  const random = kitRandom(seed),
    plates: HullPlate[] = [];
  let block = 0;
  const add = (row: number, wide: number, from: number, to: number) => {
    // One of every five is painted, never the first after the last one.
    const at = plates.length % 5;
    if (!at) block = 1 + Math.floor(random() * 4);
    const painted = at === block && wide < 4,
      shade = 0.78 + random() * 0.5;
    plates.push({
      row,
      rows: wide,
      from,
      to,
      painted,
      tone: painted
        ? times(
            WORN[Math.floor(plates.length / 5 + seed) % WORN.length]!,
            0.85 + random() * 0.25,
          )
        : times(BARE, shade),
      riveted: random() < 0.45,
    });
  };
  for (let row = 0; row < rows;) {
    let wide = 2 + Math.floor(random() * 3);
    if (rows - row - wide < 2) wide = rows - row;
    for (let from = 0; from < length;) {
      let to = from + 1.4 + random() * 3.2;
      if (length - to < 1.2) to = length;
      const cut =
        wide > 2 && random() < 0.4
          ? 1 + Math.floor(random() * (wide - 1))
          : wide;
      add(row, cut, from, to);
      if (cut < wide) add(row + cut, wide - cut, from, to);
      from = to;
    }
    row += wide;
  }
  return plates;
}

/** One stretched copy of a shape. */
interface Bit {
  row: number;
  /** Middle across the rows, in rows, and behind the front (m). */
  u: number;
  s: number;
  /** Along the cover, across it, and its top; `turn` in radians. */
  long: number;
  wide: number;
  top: number;
  high: number;
  turn: number;
  tone: Tone;
  /** Cut short where it slides under the rim; the others go as a whole. */
  body: boolean;
}

function bitsOf(plates: readonly HullPlate[], rows: number, length: number) {
  const boxes: Bit[] = [],
    rivets: Bit[] = [],
    random = kitRandom(plates.length * 977 + rows);
  const body = (
    row: number,
    u0: number,
    u1: number,
    from: number,
    to: number,
    top: number,
    tone: Tone,
  ) =>
    boxes.push({
      row,
      u: (u0 + u1) / 2,
      s: (from + to) / 2,
      long: to - from,
      wide: u1 - u0,
      top,
      high: 0.06,
      turn: 0,
      tone,
      body: true,
    });
  const mark = (
    row: number,
    u: number,
    s: number,
    long: number,
    wide: number,
    /** Over the plates (m). No two that may touch are alike. */
    over: number,
    tone: Tone,
    turn = 0,
  ) =>
    boxes.push({
      row,
      u,
      s,
      long,
      wide,
      top: TOP_M + over,
      high: over + 0.01,
      turn,
      tone,
      body: false,
    });
  for (let row = 0; row < rows; row++)
    body(row, row, row + 1, 0, length, TOP_M - 0.02, JOINT);
  /** A weld is laid in short runs, none quite like the last. */
  const weld = (long: number, put: (at: number, long: number) => void) => {
    const runs = Math.max(1, Math.round(long / 0.7));
    for (let i = 0; i < runs; i++) put(((i + 0.5) * long) / runs, long / runs);
  };
  for (const { row, rows: wide, from, to, tone, painted, riveted } of plates) {
    const end = row + wide,
      long = to - from;
    for (let r = row; r < end; r++)
      body(
        r,
        r + (r === row ? JOINT_M : 0),
        r + 1 - (r === end - 1 ? JOINT_M : 0),
        from + JOINT_M,
        to - JOINT_M,
        TOP_M,
        tone,
      );
    const steel = () => times(BARE, 1.45 + random() * 0.5);
    if (riveted) {
      const rivet = (r: number, u: number, s: number) =>
        rivets.push({
          row: r,
          u,
          s,
          long: 0.085,
          wide: 0.085,
          top: TOP_M + 0.016,
          high: 0.02,
          turn: 0,
          tone: times(BARE, 2.6),
          body: false,
        });
      const n = Math.max(1, Math.round((long - 2 * RIVET_IN_M) / RIVET_STEP_M));
      for (let i = 0; i <= n; i++) {
        const s = from + RIVET_IN_M + (i * (long - 2 * RIVET_IN_M)) / n;
        rivet(row, row + RIVET_IN_M, s);
        rivet(end - 1, end - RIVET_IN_M, s);
      }
      const across = wide - 2 * RIVET_IN_M,
        m = Math.max(1, Math.round(across / RIVET_STEP_M));
      for (let i = 1; i < m; i++) {
        const u = row + RIVET_IN_M + (i * across) / m;
        for (const s of [from + RIVET_IN_M, to - RIVET_IN_M])
          rivet(Math.floor(u), u, s);
      }
    }
    // Each joint is welded from one side only.
    if (!riveted && row)
      weld(long, (at, run) =>
        mark(row, row, from + at, run, 0.06 + random() * 0.025, 0.012, steel()),
      );
    if (!riveted && from)
      for (let r = row; r < end; r++)
        weld(1, (at, run) =>
          mark(r, r + at, from, 0.06 + random() * 0.025, run, 0.013, steel()),
        );
    // Paint goes first at the edges, down to the plate.
    if (painted)
      for (const [side, at] of [
        [row, 0.5],
        [end, -0.5],
      ] as const)
        for (let s = from + JOINT_M; s < to - 0.2;) {
          const run = Math.min(to - JOINT_M - s, 0.15 + random() * 0.5),
            deep = 0.03 + random() * random() * 0.17;
          if (random() < 0.5)
            mark(
              at > 0 ? side : side - 1,
              side + Math.sign(at) * (JOINT_M + deep / 2),
              s + run / 2,
              run,
              deep,
              0.003,
              BARE,
            );
          s += run;
        }
    // Skids and crates scratch along the way they are dragged.
    const scratches = Math.round(long * wide * (0.35 + random() * 0.5));
    for (let i = 0; i < scratches; i++) {
      const run = Math.min(long * 0.8, 0.25 + random() * random() * 1.6),
        turn = (random() - 0.5) * (run > 0.7 ? 0.5 : 2.4),
        reach = (run / 2) * Math.abs(Math.cos(turn)) + 0.05,
        r = row + Math.floor(random() * wide),
        span = Math.min(0.45, (run / 2) * Math.abs(Math.sin(turn)) + 0.06);
      mark(
        r,
        r + span + random() * (1 - 2 * span),
        from + reach + random() * Math.max(0, long - 2 * reach),
        run,
        0.018 + random() * 0.02,
        // Each a little higher than the last, so that two may cross.
        0.004 + (i % 5) * 0.0012,
        painted ? times(BARE, 1.1) : times(BARE, 1.35 + random() * 0.5),
        turn,
      );
    }
  }
  return { boxes, rivets };
}

/** The two shapes, 1 m each way; both stand on their origin. */
export const HULL_FLOOR_SHAPES = {
  box: (sink: StationSink) =>
    sink.box("metal", [-0.5, -0.5, 0], [0.5, 0.5, 1], { skip: "d" }),
  rivet: (sink: StationSink) =>
    sink.drum("metal", [0, 0, 0], 0.5, 1, { sides: 6, topRadius: 0.3 }),
} as const;

/** Copies of one shape, for one side of a channel. */
export interface HullFloorBits {
  paints: Float32Array;
  /**
   * Writes the places of all copies at `offset`. `start`: where the front of the covers of a row
   * stands, from the middle of the channel; what lies beyond `limit` is gone.
   */
  place(
    out: Float32Array,
    offset: number,
    start: (row: number) => number,
    limit: number,
    /** Of the berth's frame: where the middle is, to which side, and where a row begins. */
    middle: number,
    sign: 1 | -1,
    rowAt: (row: number) => number,
  ): void;
}

const copies = (bits: readonly Bit[]): HullFloorBits => ({
  paints: Float32Array.from(bits.flatMap(({ tone }) => [...tone, 1])),
  place(out, offset, start, limit, middle, sign, rowAt) {
    bits.forEach((bit, i) => {
      const o = offset + i * 16,
        near = start(bit.row) + bit.s;
      let { long } = bit,
        at = near;
      if (bit.body) {
        const from = near - long / 2;
        long = Math.max(0, Math.min(long, limit - from));
        at = from + long / 2;
      }
      out.fill(0, o, o + 16);
      out[o + 15] = 1;
      // Without size it draws nothing.
      if (long < 0.01 || (!bit.body && at > limit)) return;
      const c = Math.cos(bit.turn),
        s = Math.sin(bit.turn);
      out[o] = c * long;
      out[o + 2] = s * long;
      out[o + 5] = bit.high;
      out[o + 8] = -s * bit.wide;
      out[o + 10] = c * bit.wide;
      out[o + 12] = -(middle + sign * at);
      out[o + 13] = bit.top - bit.high;
      out[o + 14] = -(rowAt(bit.row) + bit.u - bit.row);
    });
  },
});

/** One side of the floor: `far` from space, without what nobody sees from there. */
export function hullFloor(
  rows: number,
  length: number,
  seed: number,
  far: boolean,
): Record<keyof typeof HULL_FLOOR_SHAPES, HullFloorBits> {
  const { boxes, rivets } = bitsOf(
    hullPlates(rows, length, seed),
    rows,
    length,
  );
  return {
    box: copies(far ? boxes.filter(({ body }) => body) : boxes),
    rivet: copies(far ? [] : rivets),
  };
}
