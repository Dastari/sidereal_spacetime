/**
 * The floor of a hangar that a landing pad comes down to, and the paint on the
 * hatch above it: the place of the plate, corner marks for each size of ship,
 * the number of the pad, and lit glass and gratings round it. An empty hangar
 * is 50 to 70 m of plates, so the floor has to say what it is for.
 */
import {
  landingPadSize,
  LANDING_PAD_CLASSES,
} from "@sidereal/content/landing-pads";
import type { StationSink } from "../station/geometry";
import { arrayNumber, keptFor } from "./kept";
import type { StationKit } from "./kit-file";
import { plainRun } from "./runs";

export type FloorRect = readonly [
  x0: number,
  y0: number,
  x1: number,
  y1: number,
];
export interface LandingFloor {
  mark?: import("../station/floor-contact").MarkFloor;
  /** Where the plate lies, in metres of the floor. */
  rect: FloorRect;
  /** What the pad is called, such as P2. */
  name: string;
  /** The largest class that lands on it. */
  size: string;
}
/** Paint lies this far over the plates, clear of their tie-down rings, and
 * under the plate of the pad when that lies on them. */
const PAINT_M = 0.004,
  /** The marks of the kit lie this high over their own floor. */
  MARK_M = 0.005,
  /** The ring round the plate is one cell wide. */
  RING_M = 1,
  /** Width of the band on the edge of the plate. */
  BAND_M = 0.76,
  /** Of the lamps in the corners of the ring. */
  LAMP_WATTS = 9;

type Lay = (
  id: string,
  x: number,
  y: number,
  z: number,
  stretch: readonly [number, number, number],
  turn: number,
) => void;
type Spot = readonly [number, number];
/** One painted bar from a to b. The line mark of the kit is 9 cm wide. */
function bar(
  lay: Lay,
  [ax, ay]: Spot,
  [bx, by]: Spot,
  thick: number,
  z: number,
) {
  lay(
    "floor.mark.line.1",
    ax,
    ay,
    z - MARK_M,
    [Math.hypot(bx - ax, by - ay), thick / 0.09, 1],
    Math.atan2(by - ay, bx - ax),
  );
}
/** Stencil letters: seven bars, top, upper right, lower right, bottom, lower
 * left, upper left, middle. A 1 is drawn on its own: two bars above each other
 * read as two marks and not as a number. Only what pads are called; the letters
 * of the signs come with the outside of a station, which nobody inside has
 * loaded. */
const STENCIL: Record<string, string> = {
  p: "1100111",
  0: "1111110",
  1: "0110000",
  2: "1101101",
  3: "1111001",
  4: "0110011",
  5: "1011011",
  6: "1011111",
  7: "1110000",
  8: "1111111",
  9: "1111011",
};
/** The name of a pad on the floor with its middle at x, y, read from the south. */
export function floorName(
  lay: Lay,
  name: string,
  [x, y]: Spot,
  highM: number,
  z = PAINT_M,
) {
  const letters = [...name.toLowerCase()].flatMap((c) => STENCIL[c] ?? []),
    thick = highM * 0.17,
    wide = highM * 0.6,
    step = wide + highM * 0.2,
    half = highM / 2,
    /** The gap that every stencil has between two bars. */
    gap = highM * 0.03;
  letters.forEach((bars, i) => {
    const x0 = x - (letters.length * step - highM * 0.2) / 2 + i * step,
      x1 = x0 + wide,
      [bottom, top] = [y - half, y + half],
      on = (k: number) => bars[k] === "1",
      flat = (at: number): [Spot, Spot] => [
        [x0, at],
        [x1, at],
      ],
      // An upright begins behind the bar at its end, or at the edge of the letter.
      up = (at: number, from: number, to: number, a: boolean, b: boolean) =>
        [
          [at, from + (a ? gap : 0)],
          [at, to - (b ? gap : 0)],
        ] as [Spot, Spot],
      [left, right] = [x0 + thick / 2, x1 - thick / 2],
      high = [y + thick / 2, on(0) ? top - thick : top] as const,
      low = [on(3) ? bottom + thick : bottom, y - thick / 2] as const;
    if (bars === STENCIL[1]) {
      const mid = (x0 + x1) / 2;
      for (const [a, b] of [
        [
          [mid, bottom + thick + gap],
          [mid, top],
        ],
        [
          [x0, bottom + thick / 2],
          [x1, bottom + thick / 2],
        ],
        [
          [x0 + thick / 2, top - thick / 2],
          [mid - thick / 2 - gap, top - thick / 2],
        ],
      ] as [Spot, Spot][])
        bar(lay, a, b, thick, z);
      return;
    }
    [
      flat(top - thick / 2),
      up(right, ...high, true, on(0)),
      up(right, ...low, on(3), true),
      flat(bottom + thick / 2),
      up(left, ...low, on(3), true),
      up(left, ...high, true, on(0)),
      flat(y),
    ].forEach(([a, b], k) => {
      if (on(k)) bar(lay, a, b, thick, z);
    });
  });
}
/** Arrows on the floor that point along +x, or along -x with `to` = -1. */
export function floorArrows(
  lay: Lay,
  [x, y]: Spot,
  to: 1 | -1,
  highM: number,
  z = PAINT_M,
) {
  const thick = highM * 0.2;
  for (const n of [0, 1])
    for (const side of [-1, 1]) {
      const back = x + to * (n * highM * 0.55 - highM / 2);
      bar(
        lay,
        [back, y + side * highM * 0.5],
        [back + to * highM * 0.4, y + side * thick * 0.75],
        thick,
        z,
      );
    }
}

/** A ring of dashes with a clear gap between them, so that no two overlap. */
export function floorRing(
  lay: Lay,
  [x, y]: Spot,
  radius: number,
  thick: number,
  z = PAINT_M,
  /** How much of the circle: 1, or 0.5 for the half on the side of +y. */
  part = 1,
) {
  const n = 2 * Math.max(4, Math.round(radius * 2.5 * part)),
    half = ((Math.PI * radius * part) / n) * 0.78;
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * part * 2 * Math.PI,
      [c, s] = [Math.cos(a), Math.sin(a)],
      [mx, my] = [x + c * radius, y + s * radius];
    bar(
      lay,
      [mx + s * half, my - c * half],
      [mx - s * half, my + c * half],
      thick,
      z,
    );
  }
}

/** Two bars in each corner of a rectangle: the room that a class of ship takes. */
function corners(
  sink: StationSink,
  [x0, y0, x1, y1]: FloorRect,
  long: number,
  thick: number,
  slot: "accent" | "primary",
) {
  for (const [x, y, dx, dy] of [
    [x0, y0, 1, 1],
    [x1, y0, -1, 1],
    [x1, y1, -1, -1],
    [x0, y1, 1, -1],
  ] as const)
    for (const [w, d] of [
      [long, thick],
      [thick, long],
    ] as const) {
      // The second bar begins where the first ends, or both would lie in one plane.
      const from = w === thick ? thick : 0,
        [a, b] = [x, x + dx * w].sort((p, q) => p - q) as [number, number],
        [c, e] = [y + dy * from, y + dy * d].sort((p, q) => p - q) as [
          number,
          number,
        ];
      sink.plate(
        slot,
        [
          [a, c],
          [b, c],
          [b, e],
          [a, e],
        ],
        PAINT_M + 0.005,
      );
    }
}

const withoutEndFaces = keptFor<number[]>(8);
/** A piece without the faces at its two ends. In a grating two of them lie in one
 * plane, and through the slots of the next grating one sees them flicker. */
const withoutEnds = (sink: StationSink, length: number): StationSink => ({
  ...sink,
  at: (...move) => withoutEnds(sink.at(...move), length),
  mesh(part) {
    const { indices, positions } = part,
      key = `${length}:${arrayNumber(indices)}`,
      kept = withoutEndFaces(positions, key, () => {
        const kept: number[] = [];
        for (let i = 0; i < indices.length; i += 3) {
          const corners = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
          if (
            ![0, length].some((end) =>
              corners.every((c) => Math.abs(positions[c * 3]! - end) < 1e-3),
            )
          )
            kept.push(...corners);
        }
        return kept;
      });
    sink.mesh({ ...part, indices: kept });
  },
});
/** Gratings of 1 m along +x with lit glass between them: every third piece,
 * counted from `first`. */
export function litChannel(
  kit: StationKit,
  sink: StationSink,
  length: number,
  watts: number,
  first = 0,
  lod: 0 | 1 = 0,
  mark?: (at: number, length: number, lit: boolean) => void,
) {
  for (const [i, run] of plainRun("floor.grate.run", length).entries()) {
    const lit = (i + first) % 3 === 1;
    mark?.(run.at, run.length, lit);
    kit.stamp(
      withoutEnds(sink, run.length),
      lit ? run.id.replace("grate", "glass") : run.id,
      run.at,
      0,
      0,
      0,
      { lod, stretch: [run.stretch, 1, 1] },
    );
    if (lit) sink.lamp?.([run.at + run.length / 2, 0.5, 0.5], watts, "emit_b");
  }
}

/** Does this metre of the floor belong to the ring or to the place of the plate? */
export const landingTaken =
  ({ rect: [x0, y0, x1, y1] }: LandingFloor) =>
  (x: number, y: number) =>
    x + 0.99 > x0 - RING_M &&
    x + 0.01 < x1 + RING_M &&
    y + 0.99 > y0 - RING_M &&
    y + 0.01 < y1 + RING_M;

/** The whole place of the plate, ring and paint. */
export function* landingFloor(
  kit: StationKit,
  sink: StationSink,
  { rect, name, size, mark }: LandingFloor,
  far = false,
): Generator<void, void> {
  const lod = far ? 1 : 0,
    [x0, y0, x1, y1] = rect,
    [w, d] = [x1 - x0, y1 - y0],
    [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2],
    [nx, ny] = [Math.round(w / 4), Math.round(d / 4)];
  mark?.("casting", x0, y0, 0, w, d);
  // Heavy plates, darker than the floor for people round them.
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      if ((i * ny + j) % 8 === 0) yield;
      kit.stamp(
        sink,
        "floor.hangar.4",
        x0 + (i * w) / nx,
        y0 + (j * d) / ny,
        0,
        0,
        {
          lod,
          stretch: [w / nx / 4, d / ny / 4, 1],
          shade: (i + j) % 2 ? 0.62 : 0.74,
        },
      );
    }
  // Round it lit glass over the service deck, and gratings between.
  for (const [x, y, turn, length] of [
    [x0, y0 - RING_M, 0, w],
    [x1 + RING_M, y0, Math.PI / 2, d],
    [x1, y1 + RING_M, Math.PI, w],
    [x0 - RING_M, y1, -Math.PI / 2, d],
  ] as const) {
    yield;
    const side = sink.at(x, y, 0, turn);
    litChannel(kit, side, length, LAMP_WATTS, 0, lod, (at, len, lit) =>
      mark?.(
        lit ? "glass" : "grating",
        x + at * Math.cos(turn),
        y + at * Math.sin(turn),
        turn,
        len,
      ),
    );
    yield;
    // The band that keeps feet off the plate, on its own edge. Each begins where
    // the one before it ends, so that no two cross in a corner.
    for (const { id, at, stretch } of plainRun(
      "floor.mark.hazard",
      length - BAND_M,
    ))
      kit.stamp(
        side,
        id,
        BAND_M + at,
        RING_M + BAND_M / 2,
        PAINT_M - MARK_M,
        0,
        {
          lod,
          stretch: [stretch, BAND_M / 0.48, 1],
        },
      );
  }
  for (const [x, y] of [
    [x0 - RING_M, y0 - RING_M],
    [x1, y0 - RING_M],
    [x1, y1],
    [x0 - RING_M, y1],
  ] as const) {
    kit.stamp(sink, "floor.hangar.1", x, y, 0, 0, { lod, shade: 0.6 });
    kit.stamp(sink, "dock.pad.light", x + 0.5, y + 0.5, 0.006, 0, { lod });
    sink.lamp?.([x + 0.5, y + 0.5, 0.7], LAMP_WATTS * 1.5, "emit_b");
  }
  yield;
  // Corners for each class that is smaller than the pad.
  const along = w >= d;
  for (const id of LANDING_PAD_CLASSES) {
    if (id === size) break;
    const [long, wide] = landingPadSize(id)!.padM,
      [hx, hy] = along ? [long / 2, wide / 2] : [wide / 2, long / 2];
    corners(sink, [cx - hx, cy - hy, cx + hx, cy + hy], 3, 0.3, "accent");
  }
  // The middle, with a broken line to both ends.
  const paint: Lay = (id, x, y, z, stretch, turn) =>
      kit.stamp(sink, id, x, y, z, turn, { lod, stretch, slot: "primary" }),
    radius = Math.min(5.4, Math.min(w, d) / 2 - 3),
    half = (along ? w : d) / 2;
  yield;
  floorRing(paint, [cx, cy], radius, 0.42);
  yield;
  for (let at = radius + 2; at + 2 < half - 1; at += 4)
    for (const side of [-1, 1]) {
      const [a, b] = [side * at, side * (at + 2)];
      bar(
        (id, x, y, z, stretch, turn) =>
          kit.stamp(sink, id, x, y, z, turn, { lod, stretch }),
        along ? [cx + a, cy] : [cx, cy + a],
        along ? [cx + b, cy] : [cx, cy + b],
        0.27,
        PAINT_M,
      );
    }
  floorName(paint, name, [cx, cy], radius * 0.85);
}
