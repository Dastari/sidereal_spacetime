/** What a freighter shows from above: great hatches over its holds, a crane on rails
 * between them, and tanks over the engine room. */
import { type Pt2, type StructureSlot } from "./layers";
import {
  type BuiltStructure,
  type Range,
  type StructureInput,
  type StructureMount,
  type StructureRoom,
} from "./input";
import { EDGE, octagon, type Pen } from "./pen";

const HEAVY: [number, number] = [0.9, 0.95];
type Rect = [x: number, y: number, w: number, d: number];

/** Smaller holds are loaded through their side door. */
const LARGE = 60;
const isHold = ({ use, rect: [a, b, c, d] }: StructureRoom) =>
  use === "cargo" && (c - a) * (d - b) >= LARGE;
/** The rooms that one can tell from above. */
export const roomsOnRoof = (rooms: readonly StructureRoom[]) =>
  rooms.some(isHold)
    ? rooms.filter((room) => isHold(room) || room.use === "engineering")
    : [];
const key = (x: number, y: number) => `${x},${y}`;

/** The largest rectangle of free tiles in a field. */
function largest(
  free: ReadonlySet<string>,
  [x0, y0, x1, y1]: readonly [number, number, number, number],
  [w0, d0]: [w: number, d: number],
): Rect | undefined {
  let best: Rect | undefined;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      let wide = x1 - x;
      for (let d = 1; y + d <= y1; d++) {
        let w = 0;
        while (w < wide && free.has(key(x + w, y + d - 1))) w++;
        wide = w;
        if (wide < w0) break;
        if (d >= d0 && (!best || wide * d > best[2] * best[3]))
          best = [x, y, wide, d];
      }
    }
  return best;
}
/** Draws them, and says which tiles they take. */
export function cargoRoof(
  pen: Pen,
  input: StructureInput,
  {
    free,
    top,
    middle,
    seats,
    signs,
  }: {
    free: ReadonlySet<string>;
    top: number;
    middle: number;
    seats: readonly StructureMount[];
    signs: BuiltStructure["signs"];
  },
): Set<string> {
  const taken = new Set<string>(),
    take = ([x, y, w, d]: Rect) => {
      for (let i = 0; i < w; i++)
        for (let k = 0; k < d; k++) taken.add(key(x + i, y + k));
    },
    holds = input.rooms.filter(isHold),
    hatches = holds.flatMap(({ rect: [a, b, c, d] }) => {
      const at = largest(free, [a + 1, b, c - 1, d], [8, 3]);
      if (!at) return [];
      take(at);
      hatch(pen, at, top, middle);
      return [at];
    });
  if (!hatches.length) return taken;
  crane(pen, hatches, { top, middle, seats, signs });
  for (const { use, rect } of input.rooms) {
    if (use !== "engineering") continue;
    const [a, b, c, d] = rect,
      m = Math.round(middle);
    for (const half of [
      [a, b, c + 1, m],
      [a, m, c + 1, d],
    ] as const) {
      const at = largest(
        new Set([...free].filter((k) => !taken.has(k))),
        half,
        [2, 4],
      );
      if (!at) continue;
      take(at);
      tanks(pen, at, top, middle);
    }
  }
  return taken;
}

/** Two rows of leaves in a high curb. They open from the line between them. */
function hatch(pen: Pen, [x, y, w, d]: Rect, top: number, middle: number) {
  const u: Range = [x * 16 + 1, (x + w) * 16 - 1],
    v: Range = [y * 16 + 1, (y + d) * 16 - 1],
    m = (v[0] + v[1]) / 2,
    curb = 6,
    n = Math.max(2, Math.round(w / 4.5)),
    box = (
      part: string,
      slot: StructureSlot,
      along: Range,
      across: Range,
      up: Range,
      look: Parameters<Pen["box"]>[7] = {},
    ) =>
      pen.box(part, "plate", slot, "up", along, across, up, {
        skip: "<",
        soft: HEAVY,
        ...look,
      });
  for (const across of [
    [v[0], v[0] + curb],
    [v[1] - curb, v[1]],
  ] as Range[])
    box("roof.curb", "primary", u, across, [top, top + 10], {
      skin: "rail",
      cut: 2,
    });
  for (let i = 0; i <= n; i++) {
    const c = u[0] + 3 + ((u[1] - u[0] - 6) * i) / n;
    box(
      "roof.curb",
      i % n ? "secondary" : "primary",
      [c - 3, c + 3],
      [v[0] + curb, v[1] - curb],
      [top, top + (i % n ? 8 : 10)],
      { skin: "rail" },
    );
    if (i === n) break;
    const a = c + 3,
      b = u[0] + 3 + ((u[1] - u[0] - 6) * (i + 1)) / n - 3;
    for (const [low, high] of [
      [v[0] + curb, m - 0.8],
      [m + 0.8, v[1] - curb],
    ] as Range[]) {
      const lower = high < m;
      box(
        "roof.lid",
        "secondary",
        [a + 0.6, b - 0.6],
        [low + 0.6, high],
        [top, top + 6],
        // The stripes lie along the line where it opens.
        { skin: "cargo", turned: lower },
      );
      // Hinges over the curb.
      for (const k of [0.25, 0.75]) {
        const h = a + (b - a) * k,
          at: Range = lower ? [v[0] + 1.5, low + 7] : [high - 7, v[1] - 1.5];
        box("roof.clamp", "accent", [h - 5, h + 5], at, [top + 6, top + 13], {
          soft: EDGE,
          cut: 1.5,
        });
      }
    }
    // A work lamp on the curb that is nearer to the middle of the ship.
    const inner = Math.abs(v[0] / 16 - middle) < Math.abs(v[1] / 16 - middle),
      at = inner ? v[0] + 1 : v[1] - 3.4;
    pen.box(
      "roof.line",
      "light",
      "emit_b",
      "up",
      [(a + b) / 2 - 9, (a + b) / 2 + 9],
      [at, at + 2.4],
      [top + 10, top + 10.4],
      { skip: "<" },
    );
  }
}

/** Two rails along the hatches and a low bridge that rolls over the middle deck. All of
 * it stays under the beam of a hangar mouth with 0.3 m of air, like the tanks. */
function crane(
  pen: Pen,
  hatches: Rect[],
  {
    top,
    middle,
    seats,
    signs,
  }: {
    top: number;
    middle: number;
    seats: readonly StructureMount[];
    signs: BuiltStructure["signs"];
  },
) {
  const lower = hatches.find(([, y, , d]) => y + d <= middle),
    upper = hatches.find(([, y]) => y >= middle);
  if (!lower || !upper) return;
  const from = Math.max(lower[0], upper[0]) + 0.5,
    to = Math.min(lower[0] + lower[2], upper[0] + upper[2]) - 0.5,
    low = (lower[1] + lower[3]) * 16 - 4,
    high = upper[1] * 16 + 4,
    // It stands where nobody aims and where the emblem stays free.
    busy = [
      ...seats
        .filter(
          ({ at: [, y], cells: [, d] }) => y < high / 16 && y + d > low / 16,
        )
        .map(({ at: [x], cells: [w] }): Range => [x - 0.6, x + w + 0.6]),
      ...signs.map(({ at: [x], w }): Range => [
        x - w / 2 - 0.3,
        x + w / 2 + 0.3,
      ]),
    ],
    wide = 2,
    places = Array.from(
      { length: Math.max(0, Math.floor((to - from - wide) * 2)) },
      (_, i) => from + i / 2,
    ).filter((x) => busy.every(([a, b]) => x + wide < a || x > b)),
    at = places.sort(
      (p, q) =>
        Math.abs(p - from - (to - from) * 0.7) -
        Math.abs(q - from - (to - from) * 0.7),
    )[0];
  if (at === undefined) return;
  const box = (
    part: string,
    slot: StructureSlot,
    along: Range,
    across: Range,
    up: Range,
    look: Parameters<Pen["box"]>[7] = {},
  ) =>
    pen.box(part, "frame", slot, "up", along, across, up, {
      skip: "<",
      soft: EDGE,
      ...look,
    });
  for (const v of [low, high])
    box(
      "roof.rail",
      "dark",
      [from * 16, to * 16],
      [v - 1.4, v + 1.4],
      [top + 10, top + 11],
    );
  const [a, b] = [at * 16, (at + wide) * 16];
  for (const v of [low, high])
    box(
      "roof.crane",
      "secondary",
      [a - 4, b + 4],
      [v - 5, v + 5],
      [top + 11, top + 14],
      { soft: HEAVY, cut: 2 },
    );
  for (const [p, q] of [
    [a, a + 9],
    [b - 9, b],
  ] as Range[])
    box(
      "roof.crane",
      "accent",
      [p, q],
      [low + 5, high - 5],
      [top + 7.4, top + 13.4],
      {
        skin: "rail",
        soft: HEAVY,
        skip: "",
      },
    );
  const m = low + (high - low) * 0.3;
  box(
    "roof.crane",
    "primary",
    [a + 2, b - 2],
    [m - 11, m + 11],
    [top + 13.4, top + 14.4],
    {
      skin: "block",
      soft: HEAVY,
      cut: 2,
      skip: "",
    },
  );
  pen.box(
    "roof.line",
    "light",
    "emit_b",
    "up",
    [a + 7, b - 7],
    [m + 6, m + 9],
    [top + 14.4, top + 14.8],
    { skip: "<" },
  );
}

/** Round tanks in a cradle, with a pipe over them. */
function tanks(pen: Pen, [x, y, w, d]: Rect, top: number, middle: number) {
  const u: Range = [x * 16 + 2, (x + w) * 16 - 2],
    v: Range = [y * 16 + 2, (y + d) * 16 - 2],
    r = Math.min(15, (u[1] - u[0]) / 2 - 3),
    n = Math.max(1, Math.floor((v[1] - v[0] - 4) / (2 * r + 3))),
    c = (u[0] + u[1]) / 2;
  pen.box("roof.box", "plate", "secondary", "up", u, v, [top, top + 4], {
    skip: "<",
    soft: HEAVY,
    cut: 3,
    skin: "deck",
  });
  const round = (m: number, by: number): Pt2[] =>
      octagon([c - by, c + by], [m - by, m + by], by * 0.586),
    at = Array.from(
      { length: n },
      (_, i) => v[0] + ((v[1] - v[0]) * (i + 0.5)) / n,
    );
  at.forEach((m, i) => {
    pen.prism(
      "roof.tank",
      "plate",
      i % 2 ? "accent" : "primary",
      "up",
      round(m, r),
      [top + 4, top + 13],
      { skip: "<", soft: HEAVY },
    );
    pen.prism(
      "roof.clamp",
      "frame",
      "secondary",
      "up",
      round(m, r + 1.2),
      [top + 7, top + 9.4],
      { soft: EDGE },
    );
    pen.prism(
      "roof.tank",
      "plate",
      "metal",
      "up",
      round(m, r * 0.5),
      [top + 13, top + 14.4],
      { skip: "<", soft: EDGE },
    );
  });
  const side = y + d / 2 < middle ? u[0] + 1 : u[1] - 5;
  pen.box(
    "roof.pipe",
    "service",
    "trim",
    "up",
    [side, side + 4],
    [v[0] + 3, v[1] - 3],
    [top + 4, top + 8],
    { skip: "<", soft: EDGE },
  );
}
