/** Roofs: thick armour along the sides, a sunk deck in the middle, a broken rim.
 * Only what makes an outline or a real step is a layer here; seams, bolts, hatches
 * and louvres are in the detail maps (`skin`). */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2, type StructureSlot } from "./layers";
import {
  type StructureMount,
  POD_HEIGHT,
  type StructureVolume,
  type StructureInput,
  type StructureBoard,
  type BuiltStructure,
  type Range,
} from "./input";
import { Pen, depthOf, octagon, EDGE, lengthOf, frameOf, pointAt } from "./pen";
import {
  areaOf,
  curveAt,
  fillTiles,
  divideAt,
  insetOutline,
  mitreOf,
  holds,
  partsIn,
  sideNumbers,
} from "./outline";
import { bowField, deckOf, signField, sunkDeck } from "./roof-deck";
import { cargoRoof } from "./roof-cargo";
import { isHorn } from "./jaws";
import { RIM, browOf, rimOf } from "./rim";
import { glazingOf } from "./cockpit";
import { skylights, underGlass } from "./skylight";

/** Heights over the roof, texels. */
const PLATE = 5,
  HIGH = 8,
  /** Edges of thick plates: a wide chamfer that catches the light. */
  HEAVY: [number, number] = [0.9, 0.95];

/** Greys of the plates of a mended ship. */
const GREYS = [0.55, 0.75, 1, 1.05, 1.35, 1.7];

type Rect = [x: number, y: number, w: number, d: number];
export interface RoofShape {
  pen: Pen;
  top: number;
  /** Its plates come from many ships. */
  mended?: boolean;
  /** A short ship has few plates: every large one carries something. */
  full?: boolean;
  /** Beside glowing crystals the lamps round a name have their colour. */
  crystals?: boolean;
  /** The parts of a rectangle of tiles that lie inside the rim. */
  shapeOf(rect: Rect, inset?: number, cut?: number): Pt2[][];
}

export function roof(
  out: BuiltStructure,
  input: StructureInput,
  volume: StructureVolume,
) {
  const pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 }),
    outline = volume.nose?.roof ?? volume.outline,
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
    // Keep the base prefab's main-hull box when hull tiles are edited so existing roof plates,
    // red accent panels, sunk deck, and ship name boards stay untouched.
    // Clamp to the cockpit roof's x-span when a slanted nose shortens the roof.
    refBox: [number, number, number, number] =
      tall && input.baseBox
        ? [
            input.baseBox[0],
            input.baseBox[1],
            volume.nose ? Math.min(x1, input.baseBox[2]) : input.baseBox[2],
            input.baseBox[3],
          ]
        : [x0, y0, x1, y1],
    // As high as the hull itself: an engine block or a cargo bin, not a wing.
    pod = !tall && top - volume.z[0] >= POD_HEIGHT,
    // What stands on this roof, not on a wing or on the hull above it.
    seats = input.mounts.filter(({ on, at: [x, y], cells: [w, d] }) => {
      if (on !== "roof") return false;
      const under = input.volumes.filter((v) =>
        holds(v.outline, x + w / 2 + 1e-4, y + d / 2 + 1e-4),
      );
      return volume === under.sort((a, b) => b.z[1] - a.z[1])[0];
    }),
    middle = (refBox[1] + refBox[3]) / 2,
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
      mended: input.patched,
      full: tall && input.front && x1 - x0 < 16,
      crystals: !!input.crystals,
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
  // Behind slanted glass the edge of the roof lies between two tile lines.
  for (let x = x0; x < Math.max(...xs) - 0.01; x++)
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
    tiles.filter(
      (k) => !underGlass(seats, k.split(",").map(Number) as [number, number]),
    ),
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
      ? deckOf(
          // Beside slanted glass only tiles that the edge of the roof leaves whole.
          volume.nose
            ? new Set([...free].filter((k) => isWhole(k, loops.get(1)!)))
            : free,
          refBox,
          input.front ?? false,
        )
      : new Set<string>();
  const field =
    tall && input.front && input.crystals && deckWidth(deck) < 4
      ? bowField(
          new Set([...free].filter((k) => isWhole(k, loops.get(1)!))),
          refBox,
        )
      : undefined;
  if (field)
    for (let i = 0; i < field[2] * field[3]; i++) {
      const k = `${field[0] + (i % field[2])},${field[1] + Math.floor(i / field[2])}`;
      deck.delete(k);
      free.delete(k);
    }
  sunkDeck(shape, deck, middle, input);
  if (field) signField(shape, field);
  const armoured = new Set([...free].filter((k) => !deck.has(k)));
  if (tall && input.front)
    for (const k of cargoRoof(pen, input, {
      // The rim of the roof needs its own tile.
      free: new Set([...armoured].filter((k) => isWhole(k, loops.get(1)!))),
      top,
      middle,
      seats,
      signs: out.signs,
    }))
      armoured.delete(k);
  armour(shape, input, volume, {
    free: armoured,
    box: refBox,
    outline,
    seed: `${input.id}:${volume.id}`,
    tall,
    pod,
    deck,
    field,
  });
  seatFrames(pen, seats, top);
  skylights(out, input, volume, seats);
  if (tall && input.checks) checks(out, outline, seats, top, input.checks);
  const n = outline.length,
    numbers = sideNumbers(
      outline,
      tall ? (input.baseRoof ?? input.baseOutline) : undefined,
    ),
    /** A higher part of the ship stands right behind this side. */
    covered = outline.map((a, i) => {
      const b = outline[(i + 1) % n]!,
        [mx, my] = toPlan(frameOf(a, b), (lengthOf(a, b) * TEXELS) / 2, -2);
      return (
        volume.nose?.steps.includes(i) ||
        input.volumes.some(
          (v) =>
            v !== volume &&
            holds(v.outline, mx, my) &&
            Math.min(v.z[1], v.rooms ? (input.cut ?? Infinity) : Infinity) >=
              top,
        )
      );
    });
  outline.forEach((a, i) => {
    if (covered[i]) return;
    if (volume.nose?.brows.includes(i)) {
      const b = outline[(i + 1) % n]!,
        curve = curveAt(outline, i);
      browOf(new Pen(out, "outside", frameOf(a, b)), {
        length: lengthOf(a, b) * TEXELS,
        // The short sides of a curve make one edge, without a step between them.
        own: curve ? 0 : 0.1 * (numbers[i]!.nr % 3),
        ends: mitreOf(outline, i).map((by, k) =>
          volume.nose!.steps.includes((i + (k ? 1 : n - 1)) % n) ? 0 : by,
        ) as Range,
        top,
        curve,
        clamps: shape.full && shape.mended,
      });
      return;
    }
    const b = outline[(i + 1) % n]!,
      // It ends a hair before a part that is higher.
      [start, stop] = [covered[(i + n - 1) % n], covered[(i + 1) % n]].map(
        (by) => (by ? 0.4 : 0),
      ) as Range,
      frame = frameOf(a, b),
      curve = curveAt(outline, i),
      { nr, seed: rimKey } = numbers[i]!;
    rimOf(
      new Pen(
        out,
        "outside",
        { ...frame, ...pointAt(frame, start, 0) },
        undefined,
        depthOf(input),
      ),
      {
        small: input.small,
        length: lengthOf(a, b) * TEXELS - start - stop,
        own: 0.1 * (nr % 3) + 0.03 * input.volumes.indexOf(volume),
        // Beside a covered side the rim ends square, before the other part.
        ends: mitreOf(outline, i).map((by, k) =>
          covered[(i + (k ? 1 : n - 1)) % n] ? 0 : by,
        ) as Range,
        top,
        tall,
        seed: `${input.id}:${volume.id}:rim:${rimKey}`,
        curve,
        flat: !!glazingOf(volume.nose, i)?.upright,
        ...(volume.rooms && { clampShort: true }),
        ...(input.belly &&
          volume.rooms &&
          !volume.glass.includes(i) &&
          !input.crystals &&
          curve &&
          curve.plates <= 3 && { tightSeam: true }),
      },
    );
  });
}

const deckWidth = (deck: ReadonlySet<string>) =>
  new Set([...deck].map((k) => k.split(",")[1])).size;
/** The whole tile lies inside of these outlines. */
function isWhole(tile: string, loops: Pt2[][]) {
  const [x, y] = tile.split(",").map((v) => Number(v) * 16) as [number, number];
  return (
    partsIn(octagon([x, x + 16], [y, y + 16], 0), loops).reduce(
      (sum, part) => sum + Math.abs(areaOf(part)),
      0,
    ) > 255
  );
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
  /** Where the sign lies before the bow. */
  field?: Rect;
}
type Kind = "plate" | "vent" | "block" | "well" | "plain";
interface Plate {
  rect: Rect;
  kind: Kind;
  slot: StructureSlot;
  high: number;
}
/** Thick plates in rows. Both sides of a ship are the same. */
function armour(
  shape: RoofShape,
  input: StructureInput,
  volume: StructureVolume,
  a: Armour,
) {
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
      // An odd ship without a deck keeps one row in its middle for the end.
      left = a.deck.size
        ? Math.round((y1 - y0) / 2 - inner)
        : Math.floor((y1 - y0) / 2),
      bands =
        BANDS[left] ??
        Array.from({ length: Math.ceil(left / 3) }, (_, i) =>
          Math.min(3, left - i * 3),
        );
    let low = middle - inner;
    // Where a part stands on one side only, its twin on the other side is laid alone.
    const hasBase = !!input.baseBox,
      inBox = (k: string) => {
        if (!hasBase) return true;
        const [x, y] = k.split(",").map(Number) as [number, number];
        return x >= x0 && x < x1 && y >= y0 && y < y1;
      },
      twin = (k: string) => {
        const [x, y] = k.split(",").map(Number) as [number, number];
        return `${x},${y0 + y1 - 1 - y}`;
      },
      even = new Set([...free].filter((k) => inBox(k) && free.has(twin(k)))),
      odd = [...free].filter(
        (k) =>
          inBox(k) &&
          !even.has(k) &&
          Math.abs(Number(k.split(",")[1]) + 0.5 - middle) > inner,
      ),
      extra = [...free].filter((k) => !inBox(k));
    if (odd.length) rects.set("odd", fill(odd, seed));
    if (extra.length) rects.set("extra", fill(extra, `${seed}:extra`));
    // Where no deck reaches, the rows meet in the middle.
    if (!a.deck.size && (y1 - y0) % 2) low = Math.floor(low);
    bands.forEach((d, band) => {
      const y = low - d;
      rects.set(
        `${band}`,
        rowRects(even, [x0, y, x1 - x0, d], `${seed}:${band}`),
      );
      low = y;
    });
    if (a.deck.size) {
      // What the deck leaves free at both ends.
      const rest = [...free].filter(
        (k) =>
          inBox(k) && Math.abs(Number(k.split(",")[1]) + 0.5 - middle) < inner,
      );
      rects.set("end", fill(rest, seed));
    } else if ((y1 - y0) % 2) {
      const row = Math.floor(middle);
      rects.set(
        "end",
        fill(
          [...free].filter((k) => inBox(k) && Number(k.split(",")[1]) === row),
          seed,
        ),
      );
    }
  } else rects.set("ring", fill(free, seed));
  const plates: Plate[] = [];
  const extraPlates: Plate[] = [];
  for (const [band, list] of rects) {
    const both = /^\d/.test(band);
    list.forEach((rect, i) => {
      const at = (rect[0] + rect[2] / 2 - x0) / (x1 - x0),
        plate = paintOf(input, a, band, rect, at, i);
      if (band === "extra") {
        extraPlates.push({ rect, ...plate });
        return;
      }
      plates.push({ rect, ...plate });
      if (both)
        plates.push({
          rect: [rect[0], y0 + y1 - rect[1] - rect[3], rect[2], rect[3]],
          ...plate,
        });
    });
  }
  if (tall) accents(plates, input, box);
  // Beside the sign the bow breathes.
  if (a.field)
    for (const plate of plates) {
      const [x, , w, d] = plate.rect;
      if (x < a.field[0] + a.field[2] && x + w > a.field[0] && w * d >= 4)
        Object.assign(plate, { kind: "vent", high: PLATE });
    }
  if (tall && input.front && input.name)
    nameOn(shape, plates, input.name, middle);
  if (tall && input.front && !shape.pen.out.signs.length)
    sunOn(shape, plates, input, a.outline);
  if (!tall && !pod && input.front && !input.crystals && !isHorn(input, volume))
    wingOn(shape, plates, input);
  for (const plate of [...plates, ...extraPlates])
    for (const rect of divideAt(a.outline, plate.rect))
      lay(shape, { ...plate, rect }, tall || pod, middle);
}
/** The name on the roof: on the largest pair of plates near the bow. One reads it
 * from the side of the ship that it is nearer to. */
function nameOn(
  { pen, top, shapeOf, full, crystals }: RoofShape,
  plates: Plate[],
  letters: number,
  middle: number,
) {
  const twin = ({ rect: [x, y, w, d] }: Plate) =>
      plates.find(
        ({ rect: r }) =>
          r[0] === x &&
          r[2] === w &&
          Math.abs(r[1] + r[3] + y - 2 * middle) < 0.01,
      ),
    // As large as the plate allows, and never over an edge cut at a slant.
    written = ({ rect: [, , w, d] }: Plate): [w: number, h: number] => {
      const size = Math.min(w - 0.5, letters * 0.7);
      return [size, Math.min(d * 0.6, (size / letters) * 1.9)];
    },
    whole = (plate: Plate) => {
      const [x, y, w, d] = plate.rect,
        [a, b] = written(plate),
        parts = shapeOf([x + (w - a) / 2, y + (d - b) / 2, a, b], 0);
      return (
        shapeOf(plate.rect).length === 1 &&
        parts.reduce((sum, part) => sum + Math.abs(areaOf(part)), 0) >
          a * b * 256 * 0.999
      );
    },
    best = plates
      .filter(
        (p) =>
          p.rect[1] + p.rect[3] / 2 < middle &&
          p.kind !== "block" &&
          p.kind !== "well" &&
          p.rect[2] >= 3 &&
          p.rect[3] >= 2 &&
          whole(p) &&
          twin(p),
      )
      .sort(
        (p, q) =>
          Math.min(q.rect[2], 4) * 1.5 +
          q.rect[0] / 6 -
          Math.min(p.rect[2], 4) * 1.5 -
          p.rect[0] / 6,
      )[0];
  if (!best) return;
  for (const plate of [best, twin(best)!]) {
    Object.assign(plate, { kind: "plain", slot: "primary", high: HIGH });
    const [x, y, w, d] = plate.rect,
      [size, high] = written(plate);
    pen.out.names.push({
      what: "name",
      light: true,
      flat: true,
      at: [x + w / 2, y + d / 2],
      turn: y + d / 2 < middle ? 0 : Math.PI,
      z: (top + HIGH) / TEXELS,
      w: size,
      h: high,
    });
    if (full) {
      const vs = shapeOf(plate.rect)[0]!.map((p) => p[1]);
      fitted(
        pen,
        plate.rect,
        [Math.min(...vs), Math.max(...vs)],
        high,
        top + HIGH,
        middle,
        crystals ? "emit_a" : "emit_b",
      );
    }
  }
}
/** What stands round a name, so that its plate is no empty slab: a rail along both
 * edges, a locker with a lamp on the outer side and a hatch on the inner one. */
function fitted(
  pen: Pen,
  [x, y, w, d]: Rect,
  /** Its edges inside the rim. */
  v: Range,
  letters: number,
  top: number,
  middle: number,
  glow: "emit_a" | "emit_b",
) {
  const u: Range = [x * 16, (x + w) * 16],
    m = (y + d / 2) * 16,
    outer = m < middle * 16 ? 0 : 1,
    /** The middle between the letters and the rail on this side, if there is room. */
    beside = (side: number) => {
      const from = m + (side ? 8 : -8) * letters,
        to = v[side]! + (side ? -5 : 5);
      return Math.abs(to - from) < 9 ? undefined : (from + to) / 2;
    },
    on = (
      part: string,
      slot: StructureSlot,
      along: Range,
      wide: Range,
      up: number,
      look: { cut?: number; skin?: string } = {},
    ) =>
      pen.box(part, "service", slot, "up", along, wide, [top, top + up], {
        skip: "<",
        soft: [0.6, 0.7],
        ...look,
      });
  const lamp = (along: Range, at: number, up: number) =>
    pen.box(
      "roof.line",
      "light",
      glow,
      "up",
      along,
      [at - 0.8, at + 0.8],
      [top + up, top + up + 0.3],
      { skip: "<" },
    );
  for (const at of [v[0] + 2.5, v[1] - 5])
    on("roof.bar", "secondary", [u[0] + 6, u[1] - 6], [at, at + 2.5], 2);
  const locker = beside(outer),
    hatch = beside(1 - outer);
  if (locker !== undefined) {
    on(
      "roof.bar",
      "secondary",
      [u[1] - 21, u[1] - 7],
      [locker - 3.5, locker + 3.5],
      4,
    );
    lamp([u[1] - 18, u[1] - 10], locker, 4);
  }
  if (hatch !== undefined) {
    const across: Range = [hatch - 4, hatch + 4];
    on("roof.hatch", "primary", [u[0] + 7, u[0] + 25], across, 3, {
      cut: 2.5,
      skin: "block",
    });
    lamp([u[0] + 11, u[0] + 21], hatch, 3);
    on("roof.clamp", "accent", [u[0] + 28, u[0] + 32], across, 2);
  }
}
/** A ship without room for the great sign wears its emblem on its bright plates. */
function sunOn(
  { pen, top, shapeOf }: RoofShape,
  plates: Plate[],
  { crystals, checks }: StructureInput,
  outline: readonly Pt2[],
) {
  const ys = outline.map((p) => p[1]),
    // The band of checks along both sides stays free.
    band = checks ? (5 + 2 * checks) / TEXELS : 0,
    [left, right] = [Math.min(...ys) + band, Math.max(...ys) - band];
  for (const plate of plates) {
    const [x, y, w, d] = plate.rect,
      from = Math.max(y, left),
      to = Math.min(y + d, right),
      size = Math.min(Math.min(w, d) * 0.68, (to - from) * 0.8);
    if (plate.slot !== "accent" || Math.min(w, d) < 2 || size < 0.8) continue;
    if (shapeOf(plate.rect).length !== 1) continue;
    Object.assign(plate, { kind: "plain", high: HIGH });
    pen.out.names.push({
      what: "emblem",
      // Dark on gold, white on red.
      ...(crystals && { light: true }),
      flat: true,
      accent: true,
      at: [x + w / 2, (from + to) / 2],
      turn: -Math.PI / 2,
      z: (top + HIGH) / TEXELS,
      w: size,
      h: size,
    });
  }
}
/** The wing on the left of a Watch ship carries its number as large as it can, to be
 * read with the bow to the right: that is how the police is known from afar. */
function watchNumber(
  { pen, top, shapeOf }: RoofShape,
  plates: Plate[],
  /** Where the wing leaves the hull. */
  hull: number,
) {
  const far = Math.max(...plates.map(({ rect: [, y, , d] }) => y + d)),
    from = Math.min(...plates.map(({ rect }) => rect[0])),
    to = Math.max(...plates.map(({ rect: [x, , w] }) => x + w)),
    // The side of the hull stands higher and hides what is close to it.
    centre = (hull + 0.5 + far) / 2;
  for (let wide = 4.5; wide >= 2.5; wide -= 0.1) {
    // Letters are about a quarter as high as the word is long.
    const high = wide * 0.24;
    for (const off of [0, -0.1, -0.2, -0.3])
      for (let x = from; x + wide <= to; x += 0.125) {
        const y = centre + off - high / 2;
        if (y < hull + 0.7) continue;
        const under = plates.filter(
            ({ rect: [u, v, w, d] }) =>
              u < x + wide && u + w > x && v < y + high && v + d > y,
          ),
          area = under
            .flatMap(({ rect: [u, v, w, d] }) => {
              const [p, q] = [Math.max(u, x), Math.max(v, y)];
              return shapeOf(
                [
                  p,
                  q,
                  Math.min(u + w, x + wide) - p,
                  Math.min(v + d, y + high) - q,
                ],
                0,
              );
            })
            .reduce((sum, part) => sum + Math.abs(areaOf(part)), 0);
        if (area < wide * high * 256 * 0.999) continue;
        // It runs over the joints of plates of one height.
        for (const plate of under)
          Object.assign(plate, { kind: "plain", high: under[0]!.high });
        pen.out.names.push({
          what: "number",
          flat: true,
          always: true,
          at: [x + wide / 2, y + high / 2],
          turn: 0,
          z: (top + under[0]!.high) / TEXELS,
          // The board of a word is larger than its letters, see `TEXT_FILL`.
          w: wide / 0.92,
          h: wide * 0.42,
        });
        return true;
      }
  }
  return false;
}
/** A wing carries the emblem on one side of the ship and its number on the
 * other, to be read from that side. */
function wingOn(
  { pen, top, shapeOf }: RoofShape,
  plates: Plate[],
  input: StructureInput,
) {
  const ys = input.volumes
      .filter(({ rooms }) => rooms)
      .flatMap(({ outline }) => outline.map((p) => p[1])),
    middle = (Math.min(...ys) + Math.max(...ys)) / 2;
  if (
    input.checks &&
    plates.length &&
    plates.every(({ rect: [, y] }) => y > middle) &&
    watchNumber({ pen, top, shapeOf }, plates, Math.max(...ys))
  )
    return;
  const fits = plates.flatMap((plate) => {
      const [x, y, w, d] = plate.rect,
        // One tile is too narrow for the emblem.
        what: StructureBoard["what"] =
          d < 2 || y + d / 2 > middle ? "number" : "emblem",
        whole = what === "emblem" ? Math.min(w, d) : Math.min(w, d * 2);
      for (const k of [0.8, 0.7, 0.6, 0.5]) {
        const wide = whole * k,
          size: [number, number] =
            what === "emblem" ? [wide, wide] : [wide, wide * 0.32];
        if (wide < 0.9) break;
        const parts = shapeOf(
            [x + (w - size[0]) / 2, y + (d - size[1]) / 2, ...size],
            0,
          ),
          area = parts.reduce((sum, part) => sum + Math.abs(areaOf(part)), 0);
        if (area > size[0] * size[1] * 256 * 0.999)
          return [{ plate, what, size }];
      }
      return [];
    }),
    best = fits.sort((p, q) => q.size[0] - p.size[0])[0];
  if (!best) return;
  const {
    plate,
    what,
    size: [w, h],
  } = best;
  plate.kind = "plain";
  const [x, y, along, across] = plate.rect;
  pen.out.names.push({
    what,
    flat: true,
    always: true,
    at: [x + along / 2, y + across / 2],
    turn: y + across / 2 < middle ? 0 : Math.PI,
    z: (top + plate.high) / TEXELS,
    w,
    h,
  });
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
  { box: [x0, y0, x1, y1], tall, pod, seed }: Armour,
  band: string,
  [x, y, w, d]: Rect,
  at: number,
  i: number,
): Omit<Plate, "rect"> {
  const dice = hash01(seed, band, i),
    vent = w * d >= 4 && dice < 0.3,
    high = dice > 0.62 ? HIGH : PLATE;
  if (pod) {
    // The armour of the hull runs on round its edge; machines lie in the middle.
    const edge = x <= x0 || y <= y0 || x + w >= x1 || y + d >= y1;
    if (!edge && w * d >= 4)
      return { kind: "block", slot: "accent", high: PLATE };
    return {
      kind: vent ? "vent" : "plate",
      slot: edge && dice < 0.75 ? "primary" : "secondary",
      high,
    };
  }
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
  // Light armour nearly everywhere: the dark colour is the ground, the deck, and
  // now and then one plate at an end.
  const dark =
    (band === "end" || at < 0.2 || input.works === "heavy") &&
    dice > 0.3 &&
    dice < 0.55;
  return {
    kind: vent ? "vent" : "plate",
    slot: dark ? "secondary" : "primary",
    high: dark ? PLATE - 1 : high,
  };
}
/** A few red blocks, each beside an open well: the only bright spots. */
function accents(
  plates: Plate[],
  { front, crystals }: StructureInput,
  [x0, y0, x1, y1]: [number, number, number, number],
) {
  const long = x1 - x0,
    middle = (y0 + y1) / 2,
    places = front ? (long >= 16 ? [0.42, 0.74] : [0.5]) : [0.5],
    lower = plates.filter(
      ({ rect: [, y, w, d] }) => y + d / 2 < middle && w >= 2 && d >= 2,
    );
  let laid = 0;
  const lay = (wish: number, i: number) => {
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
        laid++;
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
  };
  places.forEach(lay);
  // Something stands where the twin of the only one would lie.
  if (crystals && laid === 1) lay(0.6, 0);
}
function lay(
  { pen, top, shapeOf, mended, full }: RoofShape,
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
      (1 +
        (hash01("tone", x, y, w) - 0.5) * (slot === "primary" ? 0.24 : 0.3)) *
      // Now and then one that is older.
      (kind === "plate" && hash01("old", x, y) < 0.22 ? 0.74 : 1) *
      // On a mended ship hardly two of them have the same grey.
      (mended && slot === "primary"
        ? GREYS[Math.floor(hash01("grey", x, y) * GREYS.length)]!
        : 1),
    /** Sheets are welded on it: nothing stands there. */
    welded =
      !!mended &&
      kind === "plate" &&
      slot === "primary" &&
      w * d >= 3 &&
      hash01("weld", x, y) < 0.62,
    small = shapes.length > 1 || shapes[0]!.length > 6;
  for (const points of shapes)
    pen.prism("roof.plate", "plate", slot, "up", points, [top, top + high], {
      skip: "<",
      soft: small && !strong ? [0.6, 0.8] : HEAVY,
      skin: welded ? "patched" : kind,
      // Numbers are read from the side of the ship they are nearer to.
      turned: y + d / 2 > middle,
      box,
      shade,
    });
  const often = full ? 1 : 0.5;
  let locker = false;
  if (
    kind === "plate" &&
    !welded &&
    slot === "primary" &&
    !small &&
    w >= 2 &&
    d >= 2 &&
    hash01("box", x, Math.abs(y + d / 2 - middle)) < often
  ) {
    // A locker for tools, with its lamp, away from the middle of the plate.
    const low = Math.min(...shapes[0]!.map((p) => p[1])) + 4,
      far = Math.max(...shapes[0]!.map((p) => p[1])) - 4,
      // Both halves of a ship are the same, seen from its deck.
      v: Range = y + d / 2 < middle ? [low, low + 7] : [far - 7, far],
      u: Range = [(x + w) * 16 - 19, (x + w) * 16 - 5];
    if (
      far - low > 20 &&
      // Beside a slanting bow a plate is narrower at one end: no part of the locker
      // hangs over its edge.
      [u[0] - 1, u[1] + 3].every((x) =>
        [v[0] - 1, v[1] + 1].every((y) => holds(shapes[0]!, x, y)),
      )
    ) {
      locker = true;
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
  if (full && mended && slot === "secondary" && w >= 2 && d >= 2) {
    if (!small) bolted(pen, rect, top + high);
    // The cockpit cuts its other end off.
    else
      for (const [k, paint, up] of [
        [4, "trim", 3],
        [11, "accent", 2],
      ] as const)
        pen.box(
          "roof.bar",
          "service",
          paint,
          "up",
          [x * 16 + k, x * 16 + k + 4],
          [y * 16 + 5, (y + d) * 16 - 5],
          [top + high, top + high + up],
          { skip: "<", soft: [0.6, 0.7] },
        );
  }
  // A second layer of armour on some of the largest plates.
  if (
    kind === "plate" &&
    !welded &&
    !small &&
    w >= 3 &&
    d >= 2 &&
    hash01("lid", x, Math.abs(y + d / 2 - middle)) < often
  ) {
    const u: Range = [
        x * 16 + 7,
        (x + w) * 16 - (w > 3 || (full && locker) ? 22 : 7),
      ],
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
/** A dark plate of a mended ship: a yellow hatch with a lamp is bolted on it. */
function bolted(pen: Pen, [x, y, w, d]: Rect, top: number) {
  const u: Range = [x * 16 + 7, (x + w) * 16 - 7],
    v: Range = [y * 16 + 8, (y + d) * 16 - 8];
  pen.box("roof.hatch", "plate", "trim", "up", u, v, [top, top + 4], {
    skip: "<",
    soft: HEAVY,
    cut: 4,
    skin: "block",
  });
  pen.box(
    "roof.line",
    "light",
    "emit_a",
    "up",
    [u[1] - 6, u[1] - 3.5],
    [v[0] + 6, v[1] - 6],
    [top + 4, top + 4.3],
    { skip: "<" },
  );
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
    if (w >= CAPITAL && d >= CAPITAL)
      capitalMount(pen, [(x + w / 2) * 16, (y + d / 2) * 16], w * 8, top);
  }
}
/** Tiles from which on a mount has a bed of its own (#1047). */
const CAPITAL = 6;
/** The bed of a capital gun, whose foot fills only the middle of its mount: four pale
 * shoes with a dark one between each two, a lamp in each, marks on the side it looks to. */
function capitalMount(pen: Pen, [cx, cy]: Pt2, half: number, top: number) {
  const inner = 33,
    outer = half - 2.6,
    at =
      (quarter: number) =>
      ([out, along]: Pt2): Pt2 => {
        const c = [1, 0, -1, 0][quarter]!,
          s = [0, 1, 0, -1][quarter]!;
        return [cx + c * out - s * along, cy + s * out + c * along];
      };
  for (let k = 0; k < 4; k++) {
    const to = at(k),
      put = (
        part: string,
        slot: StructureSlot,
        points: Pt2[],
        up: Range,
        role: "frame" | "light" | "paint" = "frame",
      ) =>
        pen.prism(part, role, slot, "up", points.map(to), up, {
          skip: "<",
          ...(role === "frame" && { soft: HEAVY, skin: "plain" }),
        });
    put(
      "mount.shoe",
      "primary",
      [
        [inner, -17],
        [outer, -25],
        [outer, 25],
        [inner, 17],
      ],
      [top, top + 9],
    );
    // A dark block with a lamp stands on the middle of the shoe.
    put(
      "mount.lock",
      "secondary",
      [
        [inner + 2, -8],
        [outer - 1.5, -8],
        [outer - 1.5, 8],
        [inner + 2, 8],
      ],
      [top + 9, top + 12],
    );
    put(
      "mount.lamp",
      "emit_a",
      [
        [outer - 5, -5],
        [outer - 3, -5],
        [outer - 3, 5],
        [outer - 5, 5],
      ],
      [top + 12, top + 12.6],
      "light",
    );
    if (!k)
      for (const m of [-17, 11])
        put(
          "mount.mark",
          "accent",
          [
            [inner + 3, m],
            [outer - 2, m],
            [outer - 2, m + 6],
            [inner + 3, m + 6],
          ],
          [top + 9, top + 10],
        );
    // The corner between two shoes: a painted block, lower than they are.
    put(
      "mount.corner",
      "trim",
      [
        [inner - 3, inner - 3],
        [outer, 29],
        [outer, outer - 6],
        [outer - 6, outer],
        [29, outer],
      ],
      [top, top + 6],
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
          // The beam of the rim ends on it.
          [top, top + 1.9],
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
            [top + 1.9, top + 2.06],
            { skip: "<|" },
          );
        }
      }
      k = end;
    }
  });
}
