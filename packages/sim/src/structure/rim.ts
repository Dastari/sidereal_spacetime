/** The heavy edge of a hull: round its roof, and on its walls when they are cut. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { type Pt2, type StructureSlot } from "./layers";
import { type Range } from "./input";
import { type Pen, EDGE } from "./pen";
import { SMOOTH, type curveAt } from "./outline";

/** Texels that the rim of a roof covers, inside of the hull line. */
export const RIM = 9,
  /** Height of the edge of a cut wall, texels. */
  CUT_RIM = 7,
  /** Height of the edge of a wing. It reaches over the cut wall beside it, never level. */
  LOW_RIM = 3.25;

interface Rim {
  length: number;
  ends: Range;
  top: number;
  tall: boolean;
  seed: string;
  curve: ReturnType<typeof curveAt>;
  small?: boolean;
  /** Over upright glass: a flat edge that hides nothing of it. */
  flat?: boolean;
  /** Sides that meet in an inner corner cross: each has its own height. */
  own: number;
  /** Keep internal convex curved-plate seams parallel instead of opening a wedge (#940). */
  tightSeam?: boolean;
  /** Clamp acute mitres on short 1 m hull edges so slope1 tips do not overhang (#940). */
  clampShort?: boolean;
}
/** Outline of a block of the rim, (across, up): it hangs over the side of the hull.
 * The beam lies `in` texels within the blocks, so that no two faces share a plane. */
const rimBlock = (
  top: number,
  high: number,
  out: number,
  tall: boolean,
  within = 0,
): Pt2[] =>
  tall
    ? [
        [0, top - 6 + within],
        [RIM - 0.5 - within, top],
        [RIM - 0.5 - within, top + high - 0.8],
        [RIM - 1.3 - within, top + high],
        [1.4 - out, top + high],
        [-out, top + high - 1.7],
        [-out, top - 5 + within],
        [-out + 0.8, top - 6 + within],
      ]
    : [
        [0, top - 2 + within],
        [5.5 - within, top],
        [5.5 - within, top + high - 0.5],
        [5 - within, top + high],
        [0.5 - out, top + high],
        [-out, top + high - 1],
        [-out, top - 2 + within],
      ];
/** Which block of a side this is: 0 tall, 1 lower, 2 the low one with a lamp. Two sides
 * that meet in a corner both end in the tall one, or the higher of them would run out
 * in a thin point over its neighbour (#1021). */
export function blockKind(k: number, n: number, first: number, ends: Range) {
  const from = Boolean(ends[0]),
    to = Boolean(ends[1]);
  if ((from && !k) || (to && k === n - 1)) return 0;
  const kind = (k + first) % 3;
  // Beside the tall one of a corner stands no second tall one.
  return kind || !((from && k === 1) || (to && k === n - 2)) ? kind : 1;
}
/** The rim of the roof: heavy blocks of different height with dark gaps, no band. */
export function rimOf(
  pen: Pen,
  {
    length,
    ends: rawEnds,
    top,
    tall,
    seed,
    curve,
    flat,
    own,
    small,
    tightSeam,
    clampShort,
  }: Rim,
) {
  const low = small ? 0.65 : 1;
  const ends: Range =
    clampShort && length <= 24
      ? [
          Math.abs(rawEnds[0]) > 1.2 ? Math.sign(rawEnds[0]) : rawEnds[0],
          Math.abs(rawEnds[1]) > 1.2 ? Math.sign(rawEnds[1]) : rawEnds[1],
        ]
      : rawEnds;
  const strip = (
    part: string,
    slot: StructureSlot,
    points: Pt2[],
    u: Range,
    skip: string,
    shade: number,
    mitre?: Range,
  ) =>
    pen.strip(
      part,
      "frame",
      slot,
      points,
      u,
      mitre ?? [u[0] < 0.01 ? ends[0] : 0, u[1] > length - 0.01 ? ends[1] : 0],
      { skip, shade, skin: "rail", hide: [0] },
    );
  if (flat) {
    // One slim plate from pane to pane, with a dark seam at each.
    strip(
      "roof.rim",
      "primary",
      [
        [0, top - 1.6],
        [RIM - 0.5, top - 1.6],
        [RIM - 0.5, top + 2.6 + own],
        [RIM - 1.4, top + 3.6 + own],
        [-3.6, top + 3.6 + own],
        [-5.4 - own, top + 1.8],
        [-5.4 - own, top - 0.6],
        [-4.4 - own, top - 1.6],
      ],
      [
        !curve || curve.first ? 0.3 : 0,
        length - (!curve || curve.last ? 0.3 : 0),
      ],
      `${!curve || curve.first ? "" : "<"}${!curve || curve.last ? "" : ">"}`,
      1,
    );
    return;
  }
  // A dark beam under all of it closes the gaps.
  strip(
    "roof.edge",
    "secondary",
    rimBlock(top, tall ? 2 : 1, tall ? 3.5 : 1.5, tall, 0.35 + own),
    [0, length],
    "<>",
    0.8,
  );
  if (curve) {
    const smoothM = Math.tan(SMOOTH / 2);
    const smoothFirst = Boolean(
      tightSeam &&
      curve.first &&
      curve.plate > 0 &&
      ends[0] > 0 &&
      ends[0] < smoothM,
    );
    const smoothLast = Boolean(
      tightSeam &&
      curve.last &&
      curve.plate < curve.plates - 1 &&
      ends[1] < 0 &&
      -ends[1] < smoothM,
    );
    const u0 = curve.first ? (smoothFirst ? 0.2 : 0.3) : 0;
    const u1 = length - (curve.last ? (smoothLast ? 0.2 : 0.3) : 0);
    // One armoured corner: every plate as high and as proud as the next.
    strip(
      "roof.rim",
      tall ? "primary" : "secondary",
      rimBlock(
        top,
        (tall ? 6.7 : LOW_RIM) + own,
        (tall ? 8.2 : 3) + own,
        tall,
        own,
      ),
      [u0, u1],
      `${curve.first ? "" : "<"}${curve.last ? "" : ">"}`,
      1,
      smoothFirst || smoothLast
        ? [
            !curve.first || smoothFirst ? ends[0] : 0,
            !curve.last || smoothLast ? ends[1] : 0,
          ]
        : undefined,
    );
    return;
  }
  if (length < 12) return;
  const n = Math.max(1, Math.round(length / 44)),
    first = Math.floor(hash01(seed) * 3);
  for (let k = 0; k < n; k++) {
    const a = Math.round((length * k) / n),
      b = Math.round((length * (k + 1)) / n),
      kind = blockKind(k, n, first, ends),
      // Between two blocks one sees the beam, a hand wide.
      u: Range = [
        k ? a + 1.3 : ends[0] ? 0 : 0.6,
        k < n - 1 ? b - 1.3 : ends[1] ? length : length - 0.6,
      ];
    if (!tall) {
      strip(
        "roof.rim",
        "secondary",
        rimBlock(top, LOW_RIM + own, 3 + own, false, own),
        u,
        "",
        1,
      );
      continue;
    }
    if (kind === 2 && b - a >= 28 && k && k < n - 1) {
      // A low piece with a lamp: the rim opens here.
      pen.box(
        "roof.line",
        "light",
        "emit_a",
        "up",
        [Math.max(a + 8, (a + b) / 2 - 10), Math.min(b - 8, (a + b) / 2 + 10)],
        [-1.2, 0],
        [top + 2, top + 2.6],
        { skip: "<" },
      );
      for (const m of [a + 2.2, b - 6.2])
        pen.box(
          "roof.clamp",
          "frame",
          "secondary",
          "up",
          [m, m + 4],
          [-3, RIM - 1],
          [top - 5, top + 4.35],
          { skip: "<", soft: EDGE },
        );
      continue;
    }
    strip(
      "roof.rim",
      "primary",
      rimBlock(
        top,
        (kind ? 5.3 : 7.5) * low + own,
        (kind ? 6.2 : 8.2) + own,
        true,
        own,
      ),
      u,
      "",
      1 + (hash01(seed, k) - 0.5) * 0.16,
    );
    if (b - a < 30) continue;
    // What stands on it: a heavy cap that reaches over the edge, or a lamp in a
    // dark bracket. No two pieces beside each other look the same.
    const m = (a + b) / 2,
      over = (
        part: string,
        slot: StructureSlot,
        along: Range,
        across: Range,
        up: Range,
        skin?: string,
      ) =>
        pen.box(part, "frame", slot, "up", along, across, up, {
          skip: "<",
          soft: [0.9, 0.95],
          ...(skin && { skin }),
        });
    const look = hash01(seed, "on", k);
    if (look < 0.55) {
      // It stands proud of the block that it holds, a tall one as well.
      const out = (kind ? 8.4 : 10.4) + own;
      over(
        "roof.clamp",
        "secondary",
        [m - 9, m + 9],
        [-out, 3],
        [top - 4, top + (kind ? 6.6 : 8.8) * low + own],
        "plain",
      );
      pen.box(
        "roof.line",
        "light",
        look < 0.22 ? "emit_a" : "emit_b",
        "across",
        [m - 6, m + 6],
        [-out - 0.5, -out],
        [top + 0.4, top + 2.2],
        { skip: ">" },
      );
    } else {
      over(
        "roof.rim",
        "primary",
        [a + 6.15, b - (k % 2 ? 17.15 : 6.15)],
        [-10.6 - own, 5],
        [top - 3, top + 9.6 * low + own],
        "rail",
      );
      // A small warm lamp near one end of its face.
      if (b - a >= 30)
        pen.box(
          "roof.line",
          "light",
          "emit_b",
          "across",
          [a + 9, a + 14],
          [-11 - own, -10.6 - own],
          [top + 1.6, top + 3],
          { skip: ">" },
        );
    }
  }
}
/** The edge of the roof over slanted glass: a flat wedge that goes on from the
 * glass and closes down on the roof behind it, whole from one corner to the next. */
export function browOf(
  pen: Pen,
  {
    length,
    ends,
    top,
    curve,
    own,
    clamps,
  }: Omit<Rim, "tall" | "seed"> & {
    /** Sleeves hold the beam together. */
    clamps?: boolean;
  },
) {
  // Inwards the sides of a curve become shorter, and past its middle they would cross.
  const turn = ends[0] - ends[1],
    middle = curve && turn > 0 ? length / turn : Infinity,
    within = (by: number, most: number) => Math.min(by, middle * most);
  const at = (
    slot: StructureSlot,
    points: Pt2[],
    shade: number,
    /** An open end stands this far within the other's. */
    short = 0,
  ) =>
    pen.strip(
      "roof.brow",
      "frame",
      slot,
      points,
      [ends[0] ? 0 : short, length - (ends[1] ? 0 : short)],
      ends,
      {
        // A curve keeps its ends: no hairline between two sides shows the deck below.
        skip: curve ? "" : `${ends[0] ? "<" : ""}${ends[1] ? ">" : ""}`,
        hide: [0],
        skin: curve ? "plain" : "rail",
        shade,
      },
    );
  at(
    "secondary",
    [
      [0, top - 4],
      [within(RIM - 1, 0.9), top],
      [0, top + 1],
      [-2.6 - own, top - 1.6],
      [-2.6 - own, top - 3.6],
    ],
    0.8,
    0.4,
  );
  at(
    "primary",
    [
      [0, top - 1],
      [within(RIM + 1, 0.99), top],
      [within(RIM + 1, 0.99), top + 0.9 + own],
      [within(2.6, 0.6), top + 4 + own],
      [within(0.6, 0.3), top + 3.6 + own],
      [-3.6 - own, top + 0.3],
      [-3.6 - own, top - 1.2],
    ],
    1,
    0.2,
  );
  if (!clamps || length < 28) return;
  const n = Math.max(1, Math.round(length / 40));
  for (let k = 0; k < n; k++) {
    const m = (length * (k + 0.5)) / n;
    pen.strip(
      "roof.clamp",
      "frame",
      "accent",
      [
        [RIM + 1.7, top],
        [RIM + 1.7, top + 1.8 + own],
        [2.4, top + 5.2 + own],
        [0.2, top + 4.8 + own],
        [-4.6 - own, top + 0.8],
        [-4.6 - own, top - 1.6],
      ],
      [m - 6, m + 6],
      [0, 0],
      { skip: "", skin: "plain" },
    );
  }
}
/** The edge of a wall that is cut while walking. It has the plates of the rim of
 * the roof, in the same places and all outside of the hull line, so the ship stays
 * as thick as it is and a room as open as it was. */
export function cutRim(
  pen: Pen,
  {
    length,
    ends,
    top,
    seed,
    curve,
    own,
    closed,
  }: Omit<Rim, "tall"> & {
    /** The side without its doorways. */
    closed: readonly Range[];
  },
) {
  const strip = (
      part: string,
      slot: StructureSlot,
      [out, foot, high]: [out: number, foot: number, high: number],
      [u, v]: Range,
      skip: string,
      shade = 1,
    ) =>
      pen.strip(
        part,
        "frame",
        slot,
        [
          [0, top - foot],
          [0, top - high],
          [1.5 - out, top - high],
          [-out, top - high - 1.5],
          [-out, top - foot + 0.8],
          [0.8 - out, top - foot],
        ],
        [u, v],
        [u < 0.01 ? ends[0] : 0, v > length - 0.01 ? ends[1] : 0],
        { skip, shade, skin: "rail", hide: [0] },
      ),
    n = curve ? 1 : Math.max(1, Math.round(length / 44)),
    first = Math.floor(hash01(seed) * 3);
  for (const [from, to] of closed) {
    if (to - from < 1) continue;
    // A dark ledge under all of it closes the gaps.
    strip(
      "hull.ledge",
      "secondary",
      [3.6 + own, 6.3 - own, 3 + own],
      [from, to],
      `${from ? "" : "<"}${to < length ? "" : ">"}`,
    );
    if (curve) {
      strip(
        "hull.rim",
        "primary",
        [9 + own, 6.95 - own, 0.72 + own],
        [
          from ? from + 0.6 : curve.first ? 0.3 : 0,
          to < length ? to - 0.6 : length - (curve.last ? 0.3 : 0),
        ],
        `${from || curve.first ? "" : "<"}${to < length || curve.last ? "" : ">"}`,
      );
      continue;
    }
    for (let k = 0; k < n; k++) {
      const a = Math.round((length * k) / n),
        b = Math.round((length * (k + 1)) / n),
        kind = blockKind(k, n, first, ends),
        u = Math.max(from ? from + 0.6 : 0, k ? a + 1.3 : ends[0] ? 0 : 0.6),
        v = Math.min(
          to < length ? to - 0.6 : length,
          k < n - 1 ? b - 1.3 : ends[1] ? length : length - 0.6,
        );
      if (v - u < 6) continue;
      // A clamp holds two plates together, right over the wall.
      if (k && a - 5 > from && a + 5 < to)
        pen.box(
          k % 2 ? "hull.rim" : "hull.clamp",
          "frame",
          k % 2 ? "primary" : "secondary",
          "up",
          [a - 3.65, a + 3.65],
          [-10.2, 1.6],
          [top - 5, top + 0.4],
          { skip: "<", soft: [0.8, 0.9], skin: "edge" },
        );
      if (kind === 2 && v - u >= 26 && k && k < n - 1) {
        // The rim opens: a lamp on the ledge between two clamps.
        const m = (u + v) / 2;
        pen.box(
          "hull.line",
          "light",
          k % 2 ? "emit_a" : "emit_b",
          "up",
          [m - 8, m + 8],
          [-3 - own, -2.5],
          [top - 3 - own, top - 2.4],
          { skip: "<" },
        );
        for (const c of [u + 1, v - 6])
          pen.box(
            "hull.post",
            "frame",
            "secondary",
            "up",
            [c, c + 5],
            [-7, 0],
            [top - 8, top - 0.9],
            { skip: "<", soft: EDGE },
          );
        continue;
      }
      strip(
        "hull.rim",
        kind === 1 && k % 2 ? "secondary" : "primary",
        kind
          ? [7.6 + own, 7 - own, 1.8 + own]
          : [9.1 + own, 7 - own, 0.6 + own],
        [u, v],
        "",
        1 + (hash01(seed, k) - 0.5) * 0.1,
      );
      // A small lamp in its face.
      if (!kind && v - u >= 24)
        pen.box(
          "hull.line",
          "light",
          "emit_b",
          "across",
          [(u + v) / 2 + 4, (u + v) / 2 + 12],
          [-9.45 - own, -9.1 - own],
          [top - 4.8, top - 3.6],
          { skip: ">" },
        );
    }
  }
}
