/** Lays out the roof of a room: fields with one large thing each, divided by
 * streets. Pure: the same room always has the same roof. */
import { kitRandom } from "./runs";

export type RoofClear = readonly [
  x0: number,
  y0: number,
  x1: number,
  y1: number,
];
export interface KitRoofTile {
  id: string;
  x: number;
  y: number;
  z: number;
  stretch: [number, number, number];
  /** Lighter or darker than the piece was made. */
  shade?: number;
}
type Cells = readonly [i: number, j: number, columns: number, rows: number];
/** What stands in a field, and the paint of its plates. Radiators, solar panels and
 * aerials are not here: those are real, and come from the services of the station. Neighbours differ in
 * both; every other field is calm. */
const FIELDS = [
  { theme: "house", tone: "pale" },
  { theme: "calm", tone: "dark" },
  { theme: "lights", tone: "mid" },
  { theme: "calm", tone: "steel" },
  { theme: "tanks", tone: "pale" },
  { theme: "calm", tone: "mid" },
  { theme: "mark", tone: "steel" },
] as const;
type Field = {
  theme: (typeof FIELDS)[number]["theme"];
  tone: keyof typeof SHADE;
};
const SHADE = { pale: 1.2, mid: 0.88, dark: 1, steel: 1 } as const;
/** One on each very large roof: cells it needs. */
const LANDMARKS = [
  ["roof.landmark.turbine", 4, 3],
  ["roof.landmark.garden", 4, 3],
] as const;
const LANDMARK_ROOF_M2 = 900;

/** Wide and narrow fields in turn, with a street of one cell between them. */
function divide(cells: number, wideFirst: boolean) {
  const fields = cells < 8 ? 1 : Math.max(2, Math.round((cells + 1) / 7)),
    free = cells - (fields - 1),
    share = Array.from({ length: fields }, (_, i) =>
      i % 2 === (wideFirst ? 0 : 1) ? 1.9 : 1,
    ),
    total = share.reduce((a, b) => a + b, 0);
  let at = 0,
    sum = 0;
  return share.map((part) => {
    const before = Math.round((sum / total) * free);
    sum += part;
    const count = Math.round((sum / total) * free) - before,
      field = [at, count] as const;
    at += count + 1;
    return field;
  });
}

/** The cells of a roof, for one plate of 4 m each: how many, the size of one,
 * and where the first begins. */
export function roofCells(w: number, d: number, bay = false) {
  // Room for the lip of the outer wall on every side.
  const edge = Math.min(w, d) >= 6 ? 1 : 0,
    columns = Math.floor((w - 2 * edge) / 4),
    rows = Math.floor((d - 2 * edge) / 4),
    // The plates of a hangar are stretched a little to fill it from lip to lip.
    cw = bay && columns ? (w - 2 * edge) / columns : 4,
    cd = bay && rows ? (d - 2 * edge) / rows : 4;
  return {
    columns,
    rows,
    cw,
    cd,
    x0: (w - columns * cw) / 2,
    y0: (d - rows * cd) / 2,
  };
}
export type RoofCells = ReturnType<typeof roofCells>;
/** The cells that a place on the roof touches: the first, and how many. */
export function cellsUnder(
  { columns, rows, cw, cd, x0, y0 }: RoofCells,
  [a, b, c, e]: RoofClear,
): Cells {
  const from = (at: number, cell: number) =>
      Math.max(0, Math.floor(at / cell + 1e-6)),
    to = (at: number, cell: number, most: number) =>
      Math.min(most, Math.ceil(at / cell - 1e-6)),
    [i, j] = [from(a - x0, cw), from(b - y0, cd)];
  return [i, j, to(c - x0, cw, columns) - i, to(e - y0, cd, rows) - j];
}

/** What lies flat enough to be looked over. */
const FLAT = /^(vents$|roof\.(armour|street|bay)\.)/;

/**
 * A roof of w by d metres, deck at 0. What is left over at the far edges is
 * bare deck. `bay` gives the broad low plates of a hangar, clear for a number.
 */
export function roofTiles(
  w: number,
  d: number,
  seed: number,
  bay = false,
  /** Where letters are to be read from space: dark plates, no machines. */
  clear: readonly RoofClear[] = [],
  /** Where something else stands: the bare deck, without plates. */
  taken: readonly RoofClear[] = [],
): KitRoofTile[] {
  const random = kitRandom(seed),
    out: KitRoofTile[] = [],
    cells = roofCells(w, d, bay),
    { columns, rows, cw, cd, x0, y0 } = cells;
  // The kit already lays continuous deck sheets at z = 0, including under
  // vents and on strips too narrow for a whole cell.
  if (!columns || !rows) return [];
  const used = new Set<number>(),
    // The camera looks from the south: a machine there would hide the letters.
    low = new Set<number>(),
    free = (i: number, j: number, n: number, m: number) => {
      for (let a = 0; a < n; a++)
        for (let b = 0; b < m; b++)
          if (used.has((j + b) * columns + i + a)) return false;
      return true;
    },
    put = (id: string, i: number, j: number, n = 1, m = 1, shade = 1) => {
      if (i + n > columns || j + m > rows || !free(i, j, n, m)) return false;
      if (!FLAT.test(id))
        for (let a = 0; a < n; a++)
          for (let b = 0; b < m; b++)
            if (low.has((j + b) * columns + i + a)) return false;
      for (let a = 0; a < n; a++)
        for (let b = 0; b < m; b++) used.add((j + b) * columns + i + a);
      if (id === "vents") {
        const at = (piece: string, x: number, y: number, z: number) =>
          out.push({
            id: piece,
            x: x0 + i * cw + x,
            y: y0 + j * cd + y,
            z,
            stretch: [1, 1, 1],
          });
        at("roof.vent.2", 0, 1.8, 0.02);
        at("roof.vent.2", 2, 1.8, 0.02);
        at("roof.hatch.2", 2, 0, 0.02);
      } else
        out.push({
          id,
          x: x0 + i * cw,
          y: y0 + j * cd,
          z: 0,
          stretch: [cw / 4, cd / 4, 1],
          ...(shade !== 1 && { shade }),
        });
      return true;
    };
  for (const place of taken) {
    const [i, j, n, m] = cellsUnder(cells, place);
    for (let a = 0; a < n; a++)
      for (let b = 0; b < m; b++) used.add((j + b) * columns + i + a);
  }
  // Behind something large, one piece of a street would lead nowhere.
  const built = new Set(used),
    isStump = (i: number, j: number, alongX: boolean) => {
      const at = alongX ? i : j,
        last = (alongX ? columns : rows) - 1,
        next = [at - 1, at + 1].filter((n) => n >= 0 && n <= last),
        isBuilt = (n: number) =>
          built.has(alongX ? j * columns + n : n * columns + i);
      return next.some(isBuilt) && next.every(isBuilt);
    };
  for (const place of clear) {
    const [i, j, n, m] = cellsUnder(cells, place);
    if (n <= 0 || m <= 0) continue;
    if (j) for (let a = 0; a < n; a++) low.add((j - 1) * columns + i + a);
    // One dark pad under the letters, whatever the field round it is.
    fill([i, j, n, m], { theme: "calm", tone: "dark" });
  }
  if (bay) {
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < columns; i++) put("roof.bay.4x4", i, j);
    return out;
  }
  const across = divide(columns, random() < 0.5),
    up = divide(rows, random() < 0.5),
    isStreet = (fields: typeof across, at: number) =>
      !fields.some(([from, count]) => at >= from && at < from + count);
  // Along a strip of one row a street would only be a gap.
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const [alongY, alongX] = [isStreet(across, i), isStreet(up, j)];
      if (alongY && alongX) put("roof.street.cross", i, j);
      else if ((alongX || alongY) && isStump(i, j, alongX)) continue;
      else if (alongX) put("roof.street.x.4", i, j);
      else if (alongY) put(rows > 1 ? "roof.street.y.4" : "vents", i, j);
    }
  const start = Math.floor(random() * FIELDS.length),
    fields = up.flatMap(([j, m], fj) =>
      across.map(([i, n], fi) => ({
        cells: [i, j, n, m] as Cells,
        look: FIELDS[(start + fi + 3 * fj) % FIELDS.length]!,
      })),
    );
  if (w * d >= LANDMARK_ROOF_M2) landmark();
  for (const { cells, look } of fields) {
    feature(look, cells);
    fill(cells, look);
  }
  return out;

  /** In the largest field that has room for it. */
  function landmark() {
    const first = (seed >>> 5) % LANDMARKS.length;
    for (const { cells } of [...fields].sort(
      (a, b) => b.cells[2] * b.cells[3] - a.cells[2] * a.cells[3],
    ))
      for (let k = 0; k < LANDMARKS.length; k++) {
        const [id, a, b] = LANDMARKS[(first + k) % LANDMARKS.length]!,
          [i, j, n, m] = cells;
        if (n < a || m < b) continue;
        // In pairs off the edge, so that large plates fit beside it.
        const x = i + 2 * Math.floor((n - a) / 4),
          y = j + 2 * Math.floor((m - b) / 4);
        if (put(id, x, y, a, b)) return;
      }
  }
  function feature({ theme }: Field, [i, j, n, m]: Cells) {
    if (n * m < 2) return;
    // Off the middle by whole pairs, so that large plates fit beside it.
    const wide = n >= 2,
      large = wide && m >= 2,
      a = i + 2 * Math.floor(random() * Math.floor(n / 2)),
      b = j + (m >= 4 ? 1 : 0);
    if (theme === "house") {
      if (n >= 3 && m >= 3) put("roof.house.8x8", a, b, 2, 2);
      else if (wide) put("roof.house.8x4", a, j, 2, 1);
    } else if (theme === "lights") {
      if (!wide) put("roof.skylight.4x4", i, j);
      // Roof windows in rows, a plate wide apart.
      else
        for (let y = j; y < j + m && y < j + 3; y += 2)
          for (let x = i; x + 1 < i + n && x < i + 4; x += 2)
            put("roof.ridge.8x4", x, y, 2, 1);
    } else if (theme === "tanks") {
      // Only where they have room; a small roof stays calm.
      if (wide && n * m >= 9) put("roof.tanks.8x4", a, b, 2, 1);
    } else if (theme === "mark") {
      if (large) put("roof.armour.mark.8x8", a, b, 2, 2);
      else put(`roof.armour.dark.${wide ? "8x4" : "4x4"}`, a, j, wide ? 2 : 1);
    }
  }
  /** The largest plates first, small ones only where nothing else fits. */
  function fill([i0, j0, n, m]: Cells, { tone }: Field) {
    const paint = tone === "dark" || tone === "steel" ? `${tone}.` : "";
    for (const [size, a, b] of [
      ["16x16", 4, 4],
      ["16x8", 4, 2],
      ["8x16", 2, 4],
      ["8x8", 2, 2],
      ["8x4", 2, 1],
      ["4x8", 1, 2],
      ["4x4", 1, 1],
    ] as const) {
      if (paint && size === "16x16") continue;
      for (let j = j0; j + b <= j0 + m; j++)
        for (let i = i0; i + a <= i0 + n; i++)
          put(`roof.armour.${paint}${size}`, i, j, a, b, SHADE[tone]);
    }
  }
}
