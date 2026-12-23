/** Roofs: thick armour along the sides, a sunk deck in the middle, a broken rim.
 * Only what makes an outline or a real step is a layer here; seams, bolts, hatches
 * and louvres are in the detail maps (`skin`). */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2, type StructureSlot } from "./layers";
import {
  type StructureMount,
  type StructureVolume,
  type StructureInput,
  type BuiltStructure,
  type Range,
} from "./input";
import { Pen, octagon, EDGE, lengthOf, frameOf, pointAt } from "./pen";
import {
  curveAt,
  fillTiles,
  divideAt,
  insetOutline,
  mitreOf,
  holds,
  partsIn,
} from "./outline";
import { deckOf, sunkDeck } from "./roof-deck";

/** Heights over the roof, texels. */
const PLATE = 5,
  HIGH = 8,
  /** Texels that the rim covers, inside of the hull line. */
  RIM = 9,
  /** Edges of thick plates: a wide chamfer that catches the light. */
  HEAVY: [number, number] = [0.9, 0.95];

type Rect = [x: number, y: number, w: number, d: number];
export interface RoofShape {
  pen: Pen;
  top: number;
  /** The parts of a rectangle of tiles that lie inside the rim. */
  shapeOf(rect: Rect, inset?: number, cut?: number): Pt2[][];
}

export function roof(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    { outline } = volume,
    top = volume.z[1],
    xs = outline.map((p) => p[0]),
    ys = outline.map((p) => p[1]),
    [x0, y0, x1, y1] = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    ].map(Math.round) as [number, number, number, number],
    tall = volume.rooms,
    // As high as the hull itself: an engine block or a cargo bin, not a wing.
    pod = !tall && top - volume.z[0] >= 28,
    // What stands on this roof, not on a wing or on the hull above it.
    seats = input.mounts.filter(({ on, at: [x, y], cells: [w, d] }) => {
      if (on !== "roof") return false;
      const under = input.volumes.filter((v) =>
        holds(v.outline, x + w / 2 + 1e-4, y + d / 2 + 1e-4),
      );
      return volume === under.sort((a, b) => b.z[1] - a.z[1])[0];
    }),
    middle = (y0 + y1) / 2,
    rim = tall ? RIM : 6,
    loops = new Map(
      [0, input.checks && tall ? 17 : rim].map((by, i) => [
        i,
        insetOutline(outline, by),
      ]),
    ),
    shape: RoofShape = {
      pen,
      top,
      shapeOf: ([x, y, w, d], inset = 0.5, cut = 0) =>
        partsIn(
          octagon(
            [x * 16 + inset, (x + w) * 16 - inset],
            [y * 16 + inset, (y + d) * 16 - inset],
            cut,
          ),
          loops.get(1)!,
        ),
    },
    tiles: string[] = [];
  for (let x = x0; x < x1; x++)
    for (let y = y0; y < y1; y++)
      if (
        partsIn(
          octagon([x * 16, x * 16 + 16], [y * 16, y * 16 + 16], 0),
          loops.get(0)!,
        ).length
      )
        tiles.push(`${x},${y}`);
  // The dark ground: it shows in the gaps between the plates.
  for (const { x, y, w, d } of fillTiles(
    tiles,
    [
      [8, 8],
      [8, 4],
      [4, 4],
      [4, 2],
      [2, 2],
    ],
    "base",
  ))
    for (const part of partsIn(
      octagon([x * 16, (x + w) * 16], [y * 16, (y + d) * 16], 0),
      loops.get(0)!,
    ))
      pen.prism("deck.base", "roof", "dark", "up", part, [top - 2, top], {
        skip: "<|",
      });
  // Free of everything that stands on the roof.
  const taken = (x: number, y: number) =>
      seats.some(
        ({ at: [a, b], cells: [w, d] }) =>
          x + 1 > a + 0.01 &&
          x < a + w - 0.01 &&
          y + 1 > b + 0.01 &&
          y < b + d - 0.01,
      ),
    free = new Set(
      tiles.filter((k) => {
        const [x, y] = k.split(",").map(Number) as [number, number];
        return !taken(x, y);
      }),
    ),
    deck = tall
      ? deckOf(free, [x0, y0, x1, y1], input.front ?? false)
      : new Set<string>();
  sunkDeck(shape, deck, middle, input);
  armour(shape, input, {
    free: new Set([...free].filter((k) => !deck.has(k))),
    box: [x0, y0, x1, y1],
    outline,
    seed: `${input.id}:${volume.id}`,
    tall,
    pod,
    deck,
  });
  seatFrames(pen, seats, top);
  if (tall && input.checks) checks(out, outline, seats, top, input.checks);
  const n = outline.length,
    /** A higher part of the ship stands right behind this side. */
    covered = outline.map((a, i) => {
      const b = outline[(i + 1) % n]!,
        [mx, my] = toPlan(frameOf(a, b), (lengthOf(a, b) * TEXELS) / 2, -2);
      return input.volumes.some(
        (v) =>
          v !== volume &&
          holds(v.outline, mx, my) &&
          Math.min(v.z[1], v.rooms ? (input.cut ?? Infinity) : Infinity) >= top,
      );
    });
  outline.forEach((a, i) => {
    if (covered[i]) return;
    const b = outline[(i + 1) % n]!,
      // It ends a hair before a part that is higher.
      [start, stop] = [covered[(i + n - 1) % n], covered[(i + 1) % n]].map(
        (by) => (by ? 0.4 : 0),
      ) as Range,
      frame = frameOf(a, b);
    rimOf(new Pen(out, "outside", { ...frame, ...pointAt(frame, start, 0) }), {
      length: lengthOf(a, b) * TEXELS - start - stop,
      own: 0.1 * (i % 3) + 0.03 * input.volumes.indexOf(volume),
      // Beside a covered side the rim ends square, before the other part.
      ends: mitreOf(outline, i).map((by, k) =>
        covered[(i + (k ? 1 : n - 1)) % n] ? 0 : by,
      ) as Range,
      top,
      tall,
      seed: `${input.id}:${volume.id}:rim:${i}`,
      curve: curveAt(outline, i),
    });
  });
}

/** Lengths of a row of plates: long ones first, never a splinter. */
export function rowOf(length: number, seed: string): number[] {
  const out: number[] = [];
  let left = length,
    i = 0;
  while (left > 0) {
    const wish = left <= 4 ? [left] : [4, 3, 3, 2, 4],
      pick = wish[Math.floor(hash01(seed, i++) * wish.length)]!,
      w = left - pick === 1 ? (pick > 2 ? pick - 1 : pick + 1) : pick;
    out.push(w);
    left -= w;
  }
  return out;
}
/** Rows of plates beside the deck, widths in tiles from the deck outwards. */
const BANDS: Record<number, number[]> = {
  1: [1],
  2: [2],
  3: [3],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
  7: [3, 2, 2],
  8: [3, 3, 2],
};
interface Armour {
  free: ReadonlySet<string>;
  box: [number, number, number, number];
  outline: readonly Pt2[];
  seed: string;
  tall: boolean;
  pod: boolean;
  deck: ReadonlySet<string>;
}
type Kind = "plate" | "vent" | "block" | "well";
interface Plate {
  rect: Rect;
  kind: Kind;
  slot: StructureSlot;
  high: number;
}
/** Thick plates in rows. Both sides of a ship are the same. */
function armour(shape: RoofShape, input: StructureInput, a: Armour) {
  const { free, box, seed, tall, pod } = a,
    [x0, y0, x1, y1] = box,
    middle = (y0 + y1) / 2,
    rects = new Map<string, Rect[]>();
  if (tall && input.front) {
    // Rows run from stern to bow. The lower half is laid, the other mirrors it.
    const reach = Math.max(
        0,
        ...[...a.deck].map((k) =>
          Math.abs(Number(k.split(",")[1]) + 0.5 - middle),
        ),
      ),
      inner = a.deck.size ? reach + 0.5 : 0,
      left = Math.round((y1 - y0) / 2 - inner),
      bands =
        BANDS[left] ??
        Array.from({ length: Math.ceil(left / 3) }, (_, i) =>
          Math.min(3, left - i * 3),
        );
    let low = middle - inner;
    // Where no deck reaches, the rows meet in the middle.
    if (!a.deck.size && (y1 - y0) % 2) low = Math.ceil(low);
    bands.forEach((d, band) => {
      const y = low - d;
      rects.set(
        `${band}`,
        rowRects(free, [x0, y, x1 - x0, d], `${seed}:${band}`),
      );
      low = y;
    });
    if (a.deck.size) {
      // What the deck leaves free at both ends.
      const rest = [...free].filter(
        (k) => Math.abs(Number(k.split(",")[1]) + 0.5 - middle) < inner,
      );
      rects.set("end", fill(rest, seed));
    } else if ((y1 - y0) % 2) {
      const row = Math.floor(middle);
      rects.set(
        "end",
        fill(
          [...free].filter((k) => Number(k.split(",")[1]) === row),
          seed,
        ),
      );
    }
  } else rects.set("ring", fill(free, seed));
  const plates: Plate[] = [];
  for (const [band, list] of rects) {
    const both = /^\d/.test(band);
    list.forEach((rect, i) => {
      const at = (rect[0] + rect[2] / 2 - x0) / (x1 - x0),
        plate = paintOf(input, a, band, rect, at, i);
      plates.push({ rect, ...plate });
      if (both)
        plates.push({
          rect: [rect[0], y0 + y1 - rect[1] - rect[3], rect[2], rect[3]],
          ...plate,
        });
    });
  }
  if (tall) accents(plates, input, box);
  for (const plate of plates)
    for (const rect of divideAt(a.outline, plate.rect))
      lay(shape, { ...plate, rect }, tall || pod, middle);
}
const fill = (tiles: Iterable<string>, seed: string) =>
  fillTiles(
    tiles,
    [
      [4, 2],
      [3, 2],
      [2, 3],
      [2, 2],
      [2, 1],
      [1, 2],
    ],
    seed,
  ).map(({ x, y, w, d }): Rect => [x, y, w, d]);
/** One row of plates, whole as far as nothing stands in it. */
function rowRects(free: ReadonlySet<string>, [x, y, w, d]: Rect, seed: string) {
  const out: Rect[] = [],
    open = (i: number) => {
      let mask = "";
      for (let j = 0; j < d; j++) mask += free.has(`${x + i},${y + j}`) ? 1 : 0;
      return mask;
    };
  for (let i = 0; i < w;) {
    const mask = open(i);
    let n = 1;
    // A corner that the outline cuts off belongs to the plate beside it.
    while (i + n < w && open(i + n) === mask) n++;
    for (const { 0: run, index } of mask.matchAll(/1+/g)) {
      let at = x + i;
      for (const l of rowOf(n, `${seed}:${i}`)) {
        out.push([at, y + index, l, run.length]);
        at += l;
      }
    }
    i += n;
  }
  return out;
}
function paintOf(
  input: StructureInput,
  { box: [x0, y0, x1, y1], tall, seed }: Armour,
  band: string,
  [x, y, w, d]: Rect,
  at: number,
  i: number,
): Omit<Plate, "rect"> {
  const dice = hash01(seed, band, i),
    vent = w * d >= 4 && dice < 0.3,
    high = dice > 0.62 ? HIGH : PLATE;
  if (!tall)
    return { kind: vent ? "vent" : "plate", slot: "secondary", high: 4 };
  if (!input.front) {
    // The colours of a station lie around its middle.
    const out = Math.max(
      Math.abs(x + w / 2 - (x0 + x1) / 2) / (x1 - x0),
      Math.abs(y + d / 2 - (y0 + y1) / 2) / (y1 - y0),
    );
    return {
      kind: vent ? "vent" : "plate",
      slot: out > 0.36 ? "secondary" : "primary",
      high,
    };
  }
  const dark =
    band === "end" || at < 0.2 || at > 0.8 || (band !== "0" && at < 0.34);
  return {
    kind: vent ? "vent" : "plate",
    slot: dark ? "secondary" : "primary",
    high: dark ? PLATE - 1 : high,
  };
}
/** A few red blocks, each beside an open well: the only bright spots. */
function accents(
  plates: Plate[],
  { front }: StructureInput,
  [x0, y0, x1, y1]: [number, number, number, number],
) {
  const long = x1 - x0,
    middle = (y0 + y1) / 2,
    places = front ? (long >= 16 ? [0.42, 0.74] : [0.5]) : [0.5],
    lower = plates.filter(
      ({ rect: [, y, w, d] }) => y + d / 2 < middle && w >= 2 && d >= 2,
    );
  places.forEach((wish, i) => {
    const far = ({ rect: [x, y, w] }: Plate) =>
        Math.abs((x + w / 2 - x0) / long - wish) * long +
        // One beside the deck, one at the edge.
        (i % 2 ? y - y0 : middle - y) * 0.4 +
        (w === 2 ? 0 : 0.8),
      best = [...lower]
        .filter(({ kind }) => kind !== "block")
        .sort((p, q) => far(p) - far(q))[0];
    if (!best) return;
    const [x, y, w, d] = best.rect;
    for (const plate of plates)
      if (
        plate.rect[0] === x &&
        (plate.rect[1] === y || plate.rect[1] === y0 + y1 - y - d) &&
        plate.rect[2] === w
      ) {
        Object.assign(plate, {
          kind: "block",
          slot: "accent",
          high: HIGH + 1,
          rect: [x, plate.rect[1], w > 2 ? 2 : w, d] as Rect,
        });
        if (w > 2)
          plates.push({
            kind: "well",
            slot: "primary",
            high: PLATE,
            rect: [x + 2, plate.rect[1], w - 2, d],
          });
      }
  });
}
function lay(
  { pen, top, shapeOf }: RoofShape,
  { rect, kind, slot, high }: Plate,
  strong: boolean,
  middle: number,
) {
  const [x, y, w, d] = rect,
    box = [x * 16, y * 16, (x + w) * 16, (y + d) * 16] as const,
    shapes = shapeOf(rect);
  if (!shapes.length) return;
  if (kind === "well") {
    well(pen, rect, shapes, top);
    return;
  }
  // Every plate has its own tone: they came from different yards.
  const shade =
      1 + (hash01("tone", x, y, w) - 0.5) * (slot === "primary" ? 0.24 : 0.3),
    small = shapes.length > 1 || shapes[0]!.length > 6;
  for (const points of shapes)
    pen.prism("roof.plate", "plate", slot, "up", points, [top, top + high], {
      skip: "<",
      soft: small && !strong ? [0.6, 0.8] : HEAVY,
      skin: kind,
      box,
      shade,
    });
  if (
    kind === "plate" &&
    slot === "primary" &&
    !small &&
    w >= 2 &&
    d >= 2 &&
    hash01("box", x, Math.abs(y + d / 2 - middle)) < 0.5
  ) {
    // A locker for tools, with its lamp, away from the middle of the plate.
    const low = Math.min(...shapes[0]!.map((p) => p[1])) + 4,
      far = Math.max(...shapes[0]!.map((p) => p[1])) - 4,
      // Both halves of a ship are the same, seen from its deck.
      v: Range = y + d / 2 < middle ? [low, low + 7] : [far - 7, far],
      u: Range = [(x + w) * 16 - 19, (x + w) * 16 - 5];
    if (far - low > 20 && Math.max(...shapes[0]!.map((p) => p[0])) > u[1] + 3) {
      pen.box(
        "roof.bar",
        "service",
        "secondary",
        "up",
        u,
        v,
        [top + high, top + high + 4],
        {
          skip: "<",
          soft: [0.6, 0.7],
        },
      );
      pen.box(
        "roof.line",
        "light",
        "emit_b",
        "up",
        [u[0] + 3, u[1] - 3],
        [(v[0] + v[1]) / 2 - 0.8, (v[0] + v[1]) / 2 + 0.8],
        [top + high + 4, top + high + 4.3],
        { skip: "<" },
      );
    }
  }
  // A second layer of armour on some of the largest plates.
  if (
    kind === "plate" &&
    !small &&
    w >= 3 &&
    d >= 2 &&
    hash01("lid", x, Math.abs(y + d / 2 - middle)) < 0.5
  ) {
    const u: Range = [x * 16 + 7, (x + w) * 16 - (w > 3 ? 22 : 7)],
      v: Range = [y * 16 + 7, (y + d) * 16 - 7],
      us = shapes[0]!.map((p) => p[0]),
      vs = shapes[0]!.map((p) => p[1]);
    if (
      shapes[0]!.length === 4 &&
      Math.min(...us) < u[0] - 5 &&
      Math.max(...us) > u[1] + 5 &&
      Math.min(...vs) < v[0] - 5 &&
      Math.max(...vs) > v[1] + 5
    )
      pen.box(
        "roof.plate",
        "plate",
        slot,
        "up",
        u,
        v,
        [top + high, top + high + 3],
        {
          skip: "<",
          soft: HEAVY,
          cut: 3,
          skin: "plate",
          shade: shade * 1.02,
        },
      );
  }
}
/** An open well with a grating at its bottom and a lamp on its wall. */
function well(pen: Pen, [x, y, w, d]: Rect, shapes: Pt2[][], top: number) {
  for (const points of shapes)
    pen.prism("deck.grate", "service", "metal", "up", points, [top, top + 1], {
      skip: "<|",
      skin: "grate",
      sunk: 6,
      box: [x * 16, y * 16, (x + w) * 16, (y + d) * 16],
    });
  const v = (y + d / 2) * 16,
    u: Range = [x * 16 + 2, x * 16 + 5];
  if (d >= 2)
    pen.box(
      "roof.line",
      "light",
      "emit_a",
      "up",
      u,
      [v - 9, v + 9],
      [top + 1, top + 2],
      { skip: "<" },
    );
}

/** A strong frame round everything that is bolted to the roof. */
function seatFrames(pen: Pen, seats: readonly StructureMount[], top: number) {
  for (const {
    at: [x, y],
    cells: [w, d],
  } of seats) {
    // A hair smaller than its tiles: at the edge of a roof the hull ends there.
    const u: Range = [x * 16 + 0.1, (x + w) * 16 - 0.1],
      v: Range = [y * 16 + 0.1, (y + d) * 16 - 0.1];
    for (const [a, b, c, e] of [
      [u[0], u[1], v[0], v[0] + 2],
      [u[0], u[1], v[1] - 2, v[1]],
      [u[0], u[0] + 2, v[0] + 2, v[1] - 2],
      [u[1] - 2, u[1], v[0] + 2, v[1] - 2],
    ] as const)
      pen.box(
        "mount.frame",
        "frame",
        "trim",
        "up",
        [a, b],
        [c, e],
        [top, top + 3],
        { skip: "<", soft: EDGE },
      );
  }
}

interface Rim {
  length: number;
  ends: Range;
  top: number;
  tall: boolean;
  seed: string;
  curve: ReturnType<typeof curveAt>;
  /** Sides that meet in an inner corner cross: each has its own height. */
  own: number;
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
/** The rim of the roof: heavy blocks of different height with dark gaps, no band. */
function rimOf(pen: Pen, { length, ends, top, tall, seed, curve, own }: Rim) {
  const strip = (
    part: string,
    slot: StructureSlot,
    points: Pt2[],
    u: Range,
    skip: string,
    shade: number,
  ) =>
    pen.strip(
      part,
      "frame",
      slot,
      points,
      u,
      [u[0] < 0.01 ? ends[0] : 0, u[1] > length - 0.01 ? ends[1] : 0],
      { skip, shade, skin: "rail", hide: [0] },
    );
  // A dark beam under all of it closes the gaps.
  strip(
    "roof.edge",
    "secondary",
    rimBlock(top, tall ? 2 : 1, 1.5, tall, 0.35 + own),
    [0, length],
    "<>",
    0.8,
  );
  if (curve) {
    if (curve.plate % 2 === 0)
      strip(
        "roof.rim",
        tall ? "primary" : "secondary",
        rimBlock(
          top,
          (tall ? 6.7 : 3.3) + own,
          (tall ? 4.4 : 3) + own,
          tall,
          own,
        ),
        [curve.first ? 0.6 : 0, length - (curve.last ? 0.6 : 0)],
        `${curve.first ? "" : "<"}${curve.last ? "" : ">"}`,
        1,
      );
    return;
  }
  if (length < 12) return;
  const n = Math.max(1, Math.round(length / 44)),
    first = Math.floor(hash01(seed) * 3);
  for (let k = 0; k < n; k++) {
    const a = Math.round((length * k) / n),
      b = Math.round((length * (k + 1)) / n),
      kind = (k + first) % 3,
      // Between two blocks one sees the beam, a hand wide.
      u: Range = [
        k ? a + 1.3 : ends[0] ? 0 : 0.6,
        k < n - 1 ? b - 1.3 : ends[1] ? length : length - 0.6,
      ];
    if (!tall) {
      strip(
        "roof.rim",
        "secondary",
        rimBlock(top, 3.3 + own, 3 + own, false, own),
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
      kind ? "secondary" : "primary",
      rimBlock(
        top,
        (kind ? 5.3 : 7.5) + own,
        (kind ? 3 : 4.6) + own,
        true,
        own,
      ),
      u,
      "",
      1 + (hash01(seed, k) - 0.5) * 0.1,
    );
  }
}
/** A band of checks along the long sides of the roof, two rows. */
function checks(
  out: BuiltStructure,
  outline: readonly Pt2[],
  seats: readonly StructureMount[],
  top: number,
  /** One square, texels. */
  size: number,
) {
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!,
      frame = frameOf(a, b),
      n = Math.floor((lengthOf(a, b) * TEXELS - 16) / size);
    if (n * size < 80) return;
    const pen = new Pen(out, "outside", frame),
      [c, s] = [Math.cos(frame.turn), Math.sin(frame.turn)],
      // Nothing that stands on the roof is painted over.
      busy = seats.flatMap(({ at: [x, y], cells: [w, d] }): Range[] => {
        const p = [
            [x, y],
            [x + w, y],
            [x, y + d],
            [x + w, y + d],
          ].map(([u, v]) => {
            const [dx, dy] = [u! - a[0], v! - a[1]];
            return [(dx * c + dy * s) * TEXELS, (dy * c - dx * s) * TEXELS];
          }),
          along = p.map((q) => q[0]!);
        return Math.min(...p.map((q) => q[1]!)) < 5 + 2 * size
          ? [[Math.min(...along) - 1, Math.max(...along) + 1]]
          : [];
      }),
      free = (k: number) =>
        !busy.some(([u, v]) => 8 + k * size < v && 8 + (k + 1) * size > u);
    for (let k = 0; k < n; k++) {
      if (!free(k)) continue;
      let end = k;
      while (end + 1 < n && free(end + 1)) end++;
      if (end - k >= 3) {
        const at = (j: number) => 8 + j * size;
        pen.box(
          "roof.checks",
          "frame",
          "secondary",
          "up",
          [at(k), at(end + 1)],
          [5, 5 + 2 * size],
          [top, top + 2],
          { skip: "<" },
        );
        for (let j = k; j <= end; j++) {
          const row = 5 + (j % 2) * size;
          pen.box(
            "roof.check",
            "paint",
            "accent",
            "up",
            [at(j), at(j + 1)],
            [row, row + size],
            [top + 2, top + 2.06],
            { skip: "<|" },
          );
        }
      }
      k = end;
    }
  });
}
