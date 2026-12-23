/** Lays out the roof of a room: fields with one large thing each, divided by
 * streets. Pure: the same room always has the same roof. */
import { kitRandom } from "./runs";

export interface KitRoofTile {
  id: string;
  x: number;
  y: number;
  z: number;
  stretch: [number, number, number];
}
type Cells = readonly [i: number, j: number, columns: number, rows: number];
/** Neighbouring fields never have the same theme; every other one is calm. */
const THEMES = [
  "house",
  "calm",
  "lights",
  "dark",
  "cooler",
  "calm",
  "mark",
] as const;

/** Fields of three to six cells with a street of one cell between them. */
function divide(cells: number): (readonly [from: number, count: number])[] {
  const fields = cells < 8 ? 1 : Math.max(2, Math.round((cells + 1) / 6)),
    free = cells - (fields - 1);
  let at = 0;
  return Array.from({ length: fields }, (_, i) => {
    const count =
        Math.floor((free * (i + 1)) / fields) - Math.floor((free * i) / fields),
      field = [at, count] as const;
    at += count + 1;
    return field;
  });
}

/**
 * A roof of w by d metres, deck at 0. What is left over at the far edges is
 * bare deck. `bay` gives the broad low plates of a hangar, clear for a number.
 */
export function roofTiles(
  w: number,
  d: number,
  seed: number,
  bay = false,
  /** Fields for a name to be read from space: low plates, no machines. */
  clear: readonly (readonly [number, number, number, number])[] = [],
): KitRoofTile[] {
  const random = kitRandom(seed),
    out: KitRoofTile[] = [],
    // Room for the lip of the outer wall on every side.
    edge = Math.min(w, d) >= 6 ? 1 : 0,
    columns = Math.floor((w - 2 * edge) / 4),
    rows = Math.floor((d - 2 * edge) / 4);
  if (!columns || !rows)
    return [
      { id: "roof.deck.4", x: 0, y: 0, z: 0, stretch: [w / 4, d / 4, 1] },
    ];
  if (bay) {
    const fit: [number, number, number] = [
      (w - 2 * edge) / columns / 4,
      (d - 2 * edge) / rows / 4,
      1,
    ];
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < rows; j++)
        out.push({
          id: "roof.bay.4x4",
          x: edge + i * 4 * fit[0],
          y: edge + j * 4 * fit[1],
          z: 0,
          stretch: fit,
        });
    return out;
  }
  const x0 = (w - columns * 4) / 2,
    y0 = (d - rows * 4) / 2,
    used = new Set<number>(),
    free = (i: number, j: number, n: number, m: number) => {
      for (let a = 0; a < n; a++)
        for (let b = 0; b < m; b++)
          if (used.has((j + b) * columns + i + a)) return false;
      return true;
    },
    put = (id: string, i: number, j: number, n = 1, m = 1) => {
      if (!free(i, j, n, m)) return false;
      for (let a = 0; a < n; a++)
        for (let b = 0; b < m; b++) used.add((j + b) * columns + i + a);
      if (id === "vents") {
        const at = (piece: string, x: number, y: number, z: number) =>
          out.push({
            id: piece,
            x: x0 + i * 4 + x,
            y: y0 + j * 4 + y,
            z,
            stretch: [1, 1, 1],
          });
        at("roof.deck.4", 0, 0, 0);
        at("roof.vent.2", 0, 1.8, 0.02);
        at("roof.vent.2", 2, 1.8, 0.02);
        at("roof.hatch.2", 2, 0, 0.02);
      } else
        out.push({
          id,
          x: x0 + i * 4,
          y: y0 + j * 4,
          z: 0,
          stretch: [1, 1, 1],
        });
      return true;
    };
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const x = x0 + i * 4,
        y = y0 + j * 4;
      if (
        clear.some(([a, b, c, e]) => a < x + 4 && c > x && b < y + 4 && e > y)
      )
        put("roof.bay.4x4", i, j);
    }
  const across = divide(columns),
    up = divide(rows),
    isStreet = (fields: typeof across, at: number) =>
      !fields.some(([from, count]) => at >= from && at < from + count);
  // Along a strip of one row a street would only be a gap.
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const [alongY, alongX] = [isStreet(across, i), isStreet(up, j)];
      if (alongY && alongX) put("roof.street.cross", i, j);
      else if (alongX) put("roof.street.x.4", i, j);
      else if (alongY) put(rows > 1 ? "roof.street.y.4" : "vents", i, j);
    }
  const start = Math.floor(random() * THEMES.length);
  up.forEach(([j, m], fj) =>
    across.forEach(([i, n], fi) => {
      const field: Cells = [i, j, n, m];
      const theme = THEMES[(start + fi + 3 * fj) % THEMES.length]!;
      feature(theme, field);
      fill(field, theme === "dark");
    }),
  );
  return out;

  function feature(theme: (typeof THEMES)[number], [i, j, n, m]: Cells) {
    if (n * m < 2) return;
    // Off the middle by whole pairs, so that large plates fit beside it.
    const wide = n >= 2,
      large = wide && m >= 2,
      a = i + 2 * Math.floor(random() * Math.floor(n / 2)),
      b = j + (m >= 4 ? 1 : 0);
    if (theme === "house") {
      if (n >= 3 && m >= 3) put("roof.house.8x8", a, b, 2, 2);
      else if (wide) put("roof.house.8x4", a, j, 2, 1);
      put("vents", i + n - 1, j + m - 1);
    } else if (theme === "lights") {
      if (!wide) put("roof.skylight.4x4", i, j);
      // Roof windows in rows, a plate wide apart.
      else
        for (let y = j; y < j + m && y < j + 3; y += 2)
          for (let x = i; x + 1 < i + n && x < i + 4; x += 2)
            put("roof.ridge.8x4", x, y, 2, 1);
    } else if (theme === "cooler") {
      if (wide)
        for (let y = b; y < Math.min(b + 2, j + m); y++)
          put("roof.cooler.8x4", a, y, 2, 1);
      else put("roof.radiator.4x4", i, j);
      put(random() < 0.5 ? "roof.tanks.4x4" : "roof.machine.4x4", i + n - 1, j);
    } else if (theme === "dark" || theme === "mark") {
      if (large)
        for (let y = b; y + 1 < j + m && y < b + 4; y += 2)
          put(`roof.armour.${theme}.8x8`, a, y, 2, 2);
      else if (wide) put("roof.armour.dark.8x4", a, j, 2, 1);
      else put("roof.armour.dark.4x8", i, j, 1, 2);
    }
  }
  /** The largest plates first, small ones only where nothing else fits. A dark
   * field is framed by plates in the faction's second colour. */
  function fill([i0, j0, n, m]: Cells, dark: boolean) {
    for (const [id, a, b] of [
      ["roof.armour.8x8", 2, 2],
      [dark ? "roof.armour.dark.8x4" : "roof.armour.8x4", 2, 1],
      [dark ? "roof.armour.dark.4x8" : "roof.armour.4x8", 1, 2],
    ] as const)
      for (let j = j0; j + b <= j0 + m; j++)
        for (let i = i0; i + a <= i0 + n; i++) put(id, i, j, a, b);
    for (let j = j0; j < j0 + m; j++)
      for (let i = i0; i < i0 + n; i++) {
        const roll = random();
        put(
          roll < 0.4 && !dark
            ? "roof.armour.4x4"
            : roll < 0.6 || dark
              ? "roof.armour.dark.4x4"
              : roll < 0.75
                ? "roof.sheet.4x4"
                : roll < 0.9
                  ? "roof.armour.split.4x4"
                  : "roof.repair.4x4",
          i,
          j,
        );
      }
  }
}
