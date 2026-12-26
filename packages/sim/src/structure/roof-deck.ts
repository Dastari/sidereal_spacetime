/** The sunk deck in the middle of a roof: dark, and full of machinery. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { type StructureInput, type Range } from "./input";
import { EDGE } from "./pen";
import type { RoofShape } from "./roof";

const HEAVY: [number, number] = [0.9, 0.95];

/** Tiles of the deck. A ship has a strip from stern to bow, a station a field in
 * its middle. */
export function deckOf(
  free: ReadonlySet<string>,
  [x0, y0, x1, y1]: [number, number, number, number],
  front: boolean,
) {
  const w = y1 - y0,
    middle = (y0 + y1) / 2,
    even = w % 2 === 0,
    half = even
      ? w >= 16
        ? 3
        : w >= 10
          ? 2
          : w >= 6
            ? 1
            : 0
      : w >= 15
        ? 2.5
        : w >= 7
          ? 1.5
          : 0,
    edge = Math.min(w, x1 - x0) >= 12 ? 3 : 2,
    all = new Set(
      [...free].filter((k) => {
        const [x, y] = k.split(",").map(Number) as [number, number];
        return front
          ? Math.abs(y + 0.5 - middle) < half
          : x >= x0 + edge && x < x1 - edge && y >= y0 + edge && y < y1 - edge;
      }),
    );
  // Only columns that are free over the whole width, and only long runs of them.
  const rows = front
      ? [...new Set([...all].map((k) => Number(k.split(",")[1])))]
      : Array.from(
          { length: Math.max(0, w - 2 * edge) },
          (_, i) => y0 + edge + i,
        ),
    whole = (x: number) => rows.every((y) => all.has(`${x},${y}`)),
    out = new Set<string>();
  for (let x = x0; x < x1; x++) {
    if (!rows.length || !whole(x)) continue;
    let n = 1;
    while (whole(x + n)) n++;
    // The last tile at a bow stays under the armour.
    const to = front && x + n >= x1 - 1 ? n - 1 : n;
    if (to >= 2)
      for (let i = 0; i < to; i++)
        for (const y of rows) out.add(`${x + i},${y}`);
    x += n;
  }
  return out;
}
export type Place = [x: number, y: number, w: number, d: number];
export function sunkDeck(
  shape: RoofShape,
  tiles: ReadonlySet<string>,
  middle: number,
  input: StructureInput,
) {
  if (!tiles.size) return;
  const at = [...tiles].map(
      (k) => k.split(",").map(Number) as [number, number],
    ),
    ys = at.map((p) => p[1]),
    [y0, y1] = [Math.min(...ys), Math.max(...ys) + 1],
    columns = [...new Set(at.map((p) => p[0]))].sort((a, b) => a - b),
    sections: Place[] = [];
  for (let i = 0; i < columns.length;) {
    let n = 1;
    while (columns[i + n] === columns[i]! + n) n++;
    // Sections of about four metres; the last ones share what is left.
    const count = Math.max(1, Math.round(n / 4.2));
    for (let k = 0; k < count; k++) {
      const a = columns[i]! + Math.round((n * k) / count),
        b = columns[i]! + Math.round((n * (k + 1)) / count);
      sections.push([a, y0, b - a, y1 - y0]);
    }
    i += n;
  }
  const widest = sections.reduce((a, b) => (b[2] > a[2] ? b : a), sections[0]!),
    // The emblem lies on the longest piece near the middle of the ship.
    centre = (columns[0]! + columns.at(-1)! + 1) / 2,
    field =
      y1 - y0 >= 4 && input.front
        ? sections
            .filter((s) => s[2] >= Math.min(4, widest[2]))
            .sort(
              (a, b) =>
                Math.abs(a[0] + a[2] / 2 - centre) -
                Math.abs(b[0] + b[2] / 2 - centre),
            )[0]
        : undefined;
  let last = "";
  const kinds = ["pods", "well", "bars", "pipes"],
    first = Math.floor(hash01(input.id, "deck") * kinds.length);
  sections.forEach((place, i) => {
    ground(shape, place, 1 + (hash01(input.id, i) - 0.5) * 0.16);
    if (place === field) {
      emblem(shape, place);
      last = "emblem";
      return;
    }
    let kind = kinds[(i + first) % kinds.length]!;
    if (kind === last) kind = kinds[(i + first + 1) % kinds.length]!;
    last = kind;
    PARTS[kind]!.call(PARTS, shape, place, middle);
  });
}
/** The deck itself. */
function ground({ pen, top }: RoofShape, [x, y, w, d]: Place, shade: number) {
  pen.box(
    "deck.plate",
    "plate",
    "metal",
    "up",
    [x * 16 + 0.4, (x + w) * 16 - 0.4],
    [y * 16 + 0.4, (y + d) * 16 - 0.4],
    [top, top + 1],
    { skip: "<", soft: EDGE, skin: "deck", sunk: 7, shade },
  );
}
/** The deck of a small Aurelian ship is too narrow for the great sign, so the sign lies
 * in a field of its own before the bow. Tiles of it, or nothing. */
export function bowField(
  free: ReadonlySet<string>,
  [x0, y0, x1, y1]: [number, number, number, number],
): Place | undefined {
  if ((y1 - y0) % 2 || y1 - y0 < 8) return;
  const y = (y0 + y1) / 2 - 2;
  for (const w of [3])
    for (let x = x1 - w; x > (x0 + x1) / 2; x--)
      if (
        Array.from({ length: w * 4 }, (_, i) =>
          free.has(`${x + (i % w)},${y + Math.floor(i / w)}`),
        ).every(Boolean)
      )
        return [x, y, w, 4];
}
export function signField(shape: RoofShape, place: Place) {
  ground(shape, place, 1);
  emblem(shape, place);
}
/** One large quiet slab for the sign of the ship. */
function emblem({ pen, top }: RoofShape, [x, y, w, d]: Place) {
  const u: Range = [x * 16 + 3, (x + w) * 16 - 3],
    v: Range = [y * 16 + 4, (y + d) * 16 - 4];
  pen.box("roof.field", "plate", "secondary", "up", u, v, [top + 1, top + 3], {
    skip: "<",
    soft: HEAVY,
    cut: 5,
    skin: "deck",
  });
  pen.out.signs.push({
    at: [(u[0] + u[1]) / 32, (v[0] + v[1]) / 32],
    z: (top + 3) / 16,
    w: (u[1] - u[0]) / 16,
    d: (v[1] - v[0]) / 16,
  });
  // Lamps in the gap at both ends.
  for (const k of [u[0] - 2.2, u[1] + 0.6])
    for (const m of [v[0] + 6, v[1] - 22])
      if (v[1] - v[0] > 50)
        pen.box(
          "roof.line",
          "light",
          "emit_a",
          "up",
          [k, k + 1.6],
          [m, m + 16],
          [top + 1, top + 2],
          { skip: "<" },
        );
}
type Part = (
  this: Record<string, Part>,
  shape: RoofShape,
  place: Place,
  middle: number,
) => void;
const PARTS: Record<string, Part> = {
  /** Long armoured housings on both sides of a grating. */
  pods({ pen, top }, [x, y, w, d]) {
    const u: Range = [x * 16 + 5, (x + w) * 16 - 5],
      wide = Math.min(14, d * 16 * 0.3),
      m = (y + d / 2) * 16;
    for (const v of d >= 4
      ? ([
          [y * 16 + 5, y * 16 + 5 + wide + 4],
          [(y + d) * 16 - 9 - wide, (y + d) * 16 - 5],
        ] as Range[])
      : ([[m - wide / 2 - 2, m + wide / 2 + 2]] as Range[])) {
      pen.box("roof.pod", "plate", "primary", "up", u, v, [top + 1, top + 9], {
        skip: "<",
        soft: HEAVY,
        cut: 3,
        skin: "rail",
      });
      // A lamp in a dark collar at one end.
      pen.box(
        "roof.clamp",
        "frame",
        "secondary",
        "up",
        [u[1] - 16, u[1] - 7],
        [v[0] - 0.8, v[1] + 0.8],
        [top + 1, top + 9.8],
        { skip: "<", soft: EDGE },
      );
      pen.box(
        "roof.line",
        "light",
        "emit_a",
        "up",
        [u[1] - 13, u[1] - 10],
        [v[0] + 3, v[1] - 3],
        [top + 9.8, top + 10.1],
        { skip: "<" },
      );
    }
    if (d >= 4)
      pen.box(
        "deck.grate",
        "service",
        "metal",
        "up",
        [u[0] + 4, u[1] - 4],
        [m - 12, m + 12],
        [top + 1, top + 2],
        { skip: "<", soft: EDGE, skin: "grate" },
      );
  },
  /** A deep intake in a thick frame. */
  well(shape, [x, y, w, d]) {
    const { pen, top } = shape;
    // Two of them on a broad deck, with a housing between them.
    if (d >= 6) {
      const wide = 2.4;
      this.well!(shape, [x, y, w, wide], 0);
      this.well!(shape, [x, y + d - wide, w, wide], 0);
      pen.box(
        "roof.box",
        "plate",
        "secondary",
        "up",
        [x * 16 + 6, (x + w) * 16 - 6],
        [(y + wide) * 16 + 1, (y + d - wide) * 16 - 1],
        [top + 1, top + 5],
        { skip: "<", soft: HEAVY, cut: 3, skin: "block" },
      );
      return;
    }
    const u: Range = [x * 16 + 4, (x + w) * 16 - 4],
      v: Range = [y * 16 + 4, (y + d) * 16 - 4],
      f = d >= 4 ? 7 : 5;
    for (const [a, b] of [
      [u, [v[0], v[0] + f]],
      [u, [v[1] - f, v[1]]],
      [
        [u[0], u[0] + f],
        [v[0] + f, v[1] - f],
      ],
      [
        [u[1] - f, u[1]],
        [v[0] + f, v[1] - f],
      ],
    ] as [Range, Range][])
      pen.box(
        "roof.frame",
        "frame",
        "primary",
        "up",
        a,
        b,
        [top + 1, top + 6],
        {
          skip: "<",
          soft: HEAVY,
          skin: "rail",
        },
      );
    pen.box(
      "deck.intake",
      "service",
      "dark",
      "up",
      [u[0] + f, u[1] - f],
      [v[0] + f, v[1] - f],
      [top + 1, top + 2],
      { skip: "<|", skin: "intake" },
    );
    // Strong bars across it.
    const n = Math.max(1, Math.round((u[1] - u[0]) / 32));
    for (let i = 1; i < n; i++) {
      const m = u[0] + ((u[1] - u[0]) * i) / n;
      pen.box(
        "roof.bar",
        "frame",
        "secondary",
        "up",
        [m - 1.5, m + 1.5],
        [v[0] + f, v[1] - f],
        [top + 2, top + 5],
        { skip: "<", soft: EDGE },
      );
    }
  },
  /** A row of thick slabs, and a hatch beside it. On a small mended ship every other
   * slab came from elsewhere and stands higher. */
  bars({ pen, top, full, mended }, [x, y, w, d]) {
    const v: Range = [y * 16 + 7, (y + d) * 16 - 7],
      from = x * 16 + 6,
      odd = (i: number) => !!full && !!mended && i % 2 === 1,
      n = Math.max(3, Math.floor((w * 16 * 0.45) / 8));
    for (let i = 0; i < n; i++)
      pen.box(
        "roof.slab",
        "plate",
        odd(i) ? "trim" : "primary",
        "up",
        [from + i * 8, from + i * 8 + 6],
        v,
        [top + 1, top + (odd(i) ? 7 : 4)],
        { skip: "<", soft: [0.8, 0.8], skin: "rail" },
      );
    const a = from + n * 8 + 4,
      b = (x + w) * 16 - 5;
    if (b - a > 14)
      pen.box(
        "roof.hatch",
        "plate",
        "secondary",
        "up",
        [a, b],
        v,
        [top + 1, top + 5],
        {
          skip: "<",
          soft: HEAVY,
          cut: 3,
          skin: "block",
        },
      );
    if (full && mended && b - a > 14) {
      for (const k of [v[0] - 3, v[1] - 1])
        pen.box(
          "roof.bar",
          "frame",
          "trim",
          "up",
          [a + 3, b - 3],
          [k, k + 4],
          [top + 1, top + 7],
          { skip: "<", soft: EDGE },
        );
      pen.box(
        "roof.plate",
        "plate",
        "accent",
        "up",
        [a + 6, b - 6],
        [v[0] + 8, v[1] - 8],
        [top + 5, top + 8],
        { skip: "<", soft: HEAVY, cut: 3, skin: "block" },
      );
    }
  },
  /** Pipes on stands beside a plant box. */
  pipes({ pen, top }, [x, y, w, d]) {
    const u: Range = [x * 16 + 5, (x + w) * 16 - 5],
      m = (y + d / 2) * 16,
      rows = d >= 4 ? [-26, -20, 20, 26] : [-5, 1];
    for (const [i, k] of rows.entries()) {
      const v: Range = [m + k - 2, m + k + 2];
      pen.box(
        "roof.pipe",
        "service",
        i % 2 ? "trim" : "primary",
        "up",
        u,
        v,
        [top + 2, top + 5],
        { skip: "<", soft: [0.95, 1] },
      );
    }
    for (const s of [0.18, 0.55, 0.88])
      for (const k of d >= 4 ? [-23, 23] : [-2]) {
        const c = u[0] + (u[1] - u[0]) * s;
        pen.box(
          "roof.clamp",
          "frame",
          s === 0.55 ? "accent" : "secondary",
          "up",
          [c - 2.5, c + 2.5],
          [m + k - 7, m + k + 7],
          [top + 1, top + 5.45],
          { skip: "<", soft: EDGE },
        );
      }
    if (d >= 4)
      pen.box(
        "roof.box",
        "plate",
        "secondary",
        "up",
        [u[0] + 4, u[1] - 4],
        [m - 13, m + 13],
        [top + 1, top + 6],
        { skip: "<", soft: HEAVY, cut: 3, skin: "vent" },
      );
  },
};
