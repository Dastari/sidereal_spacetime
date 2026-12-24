/** Openings in a wall plate, and what sits in them. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { type Pt2, type StructureSlot } from "./layers";
import {
  type StructureInput,
  type WallKind,
  type WallPlate,
  type Range,
} from "./input";
import { type Look, Pen, octagon, EDGE, FACE } from "./pen";

/** A framed opening in a wall plate, `wide` texels at most. Returns its inside. */
function bay(
  pen: Pen,
  [a, b]: Range,
  [z0, z1]: Range,
  wide: number,
  slot: StructureSlot = "metal",
): { u: Range; v: Range } {
  const w = Math.min(b - a, wide),
    m = Math.round((a + b - w) / 2);
  for (const [u, v] of [
    [a, m],
    [m + w, b],
  ] as const)
    if (v - u > 2)
      pen.box(
        "wall.plate",
        "plate",
        "primary",
        "across",
        [u, v],
        [1, 2],
        [z0, z1],
        { skip: "<", soft: FACE, skin: "wall" },
      );
  for (const v of [
    [z0, z0 + 2],
    [z1 - 2, z1],
  ] as Range[])
    pen.box("wall.bay", "service", slot, "across", [m, m + w], [1, 2], v, {
      skip: "<",
      soft: EDGE,
    });
  for (const u of [m, m + w - 2])
    pen.box(
      "wall.bay",
      "service",
      slot,
      "across",
      [u, u + 2],
      [1, 2],
      [z0 + 2, z1 - 2],
      { skip: "<", soft: EDGE },
    );
  return { u: [m + 2, m + w - 2], v: [z0 + 2, z1 - 2] };
}
/** One piece of equipment that belongs to the room: a screen, a clock, gauges,
 * switches, or the red fire extinguisher. It stands out by less than a texel. */
export function equipment(pen: Pen, [a, b]: Range, z: Range, kind: WallKind) {
  if (kind === "mirror" || kind === "hooks") return niche(pen, [a, b], z, kind);
  if (kind === "shelf" || kind === "poster" || kind === "monitors")
    return dressing(pen, [a, b], z, kind);
  const {
      u: [u0, u1],
      v: [v0, v1],
    } = bay(
      pen,
      [a, b],
      z,
      { screen: 26, clock: 16, gauge: 24, switches: 20, red: 12 }[kind],
      kind === "red" || kind === "clock" ? "secondary" : "metal",
    ),
    m = (u0 + u1) / 2,
    c = (v0 + v1) / 2,
    face = (
      slot: StructureSlot,
      points: readonly Pt2[],
      depth: Range,
      look: Look = {},
    ) =>
      pen.prism("wall.equipment", "paint", slot, "across", points, depth, {
        skip: "<",
        ...look,
      }),
    flat = { skip: "<|" },
    box = (u: Range, v: Range) => octagon(u, v, 0),
    round = (x: number, y: number, r: number) =>
      octagon([x - r, x + r], [y - r, y + r], r * 0.586);
  if (kind === "screen") {
    face("dark", octagon([u0, u1], [v0, v1], 1), [1, 1.8], {
      soft: [0.4, 0.4],
      shade: 2.4,
    });
    // A curve of bars, a line of text and one warm lamp.
    [3, 5, 4, 7, ...(u1 - u0 > 18 ? [6] : [])].forEach((h, k) =>
      face(
        "emit_a",
        box([u0 + 2 + k * 2, u0 + 3.3 + k * 2], [v0 + 2, v0 + 2 + h]),
        [1.8, 1.9],
        flat,
      ),
    );
    if (u1 - u0 > 18)
      for (const [k, w] of [6, 4, 5].entries())
        face(
          "emit_a",
          box([u1 - 8, u1 - 8 + w], [v1 - 3 - k * 2, v1 - 2 - k * 2]),
          [1.8, 1.9],
          flat,
        );
    face(
      "emit_b",
      box([u1 - 2.3, u1 - 0.8], [v0 + 2, v0 + 3.5]),
      [1.8, 1.9],
      flat,
    );
  } else if (kind === "clock") {
    const r = Math.min(u1 - u0, v1 - v0) / 2 - 0.2;
    face("trim", round(m, c, r), [1, 2.2], { soft: [0.5, 0.5] });
    face("primary", round(m, c, r - 1), [2.2, 2.3], { ...flat, shade: 1.15 });
    for (const [x, y] of [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ] as const)
      face(
        "dark",
        round(m + x * (r - 1.8), c + y * (r - 1.8), 0.4),
        [2.3, 2.4],
        flat,
      );
    // Ten past ten.
    for (const [x, y, w] of [
      [-0.62, 0.48, 0.45],
      [0.7, 0.72, 0.3],
    ] as const) {
      const l = r * 0.8,
        n = Math.hypot(x, y),
        [px, py] = [(-y / n) * w, (x / n) * w];
      face(
        "dark",
        [
          [m - px, c - py],
          [m + x * l - px, c + y * l - py],
          [m + x * l + px, c + y * l + py],
          [m + px, c + py],
        ],
        [2.3, 2.45],
        flat,
      );
    }
    face("accent", round(m, c, 0.6), [2.3, 2.5], flat);
  } else if (kind === "gauge") {
    for (const [k, x] of [u0 + 4.6, u1 - 4.6].entries()) {
      face("trim", round(x, v1 - 4.8, 4.2), [1, 2.2], { soft: [0.5, 0.5] });
      face("primary", round(x, v1 - 4.8, 3.2), [2.2, 2.3], {
        ...flat,
        shade: 1.15,
      });
      const lean = k ? 1.6 : -1.9;
      face(
        "accent",
        [
          [x - 0.45, v1 - 5.6],
          [x + 0.45, v1 - 5.6],
          [x + lean + 0.2, v1 - 2.4],
          [x + lean - 0.2, v1 - 2.4],
        ],
        [2.3, 2.4],
        flat,
      );
    }
    // The pipe they measure.
    face("accent", box([u0, u1], [v0, v0 + 2]), [1, 2.6], { soft: [0.6, 0.8] });
  } else if (kind === "switches") {
    face("primary", octagon([u0, u1], [v0, v1], 1), [1, 1.8], {
      soft: [0.4, 0.4],
      shade: 0.9,
    });
    for (let k = 0; k < 4; k++) {
      const x = u0 + 2 + k * 3.2;
      face("dark", box([x, x + 1.8], [v0 + 1.5, v0 + 6]), [1.8, 1.9], flat);
      face(
        k === 2 ? "accent" : "metal",
        box(
          [x + 0.2, x + 1.6],
          k === 2 ? [v0 + 2, v0 + 3.6] : [v0 + 4, v0 + 5.6],
        ),
        [1.9, 2.6],
        { soft: [0.3, 0.3] },
      );
      face(
        k === 2 ? "emit_b" : "emit_a",
        box([x + 0.2, x + 1.6], [v0 + 8, v0 + 9.4]),
        [1.8, 1.95],
        flat,
      );
    }
  } else {
    // Bottle, valve and hose on a dark back.
    const across = 1.7,
      ring = (r: number) =>
        octagon([m - r, m + r], [across - r, across + r], r * 0.586),
      up = (slot: StructureSlot, r: number, v: Range, look: Look = {}) =>
        pen.prism("wall.equipment", "paint", slot, "up", ring(r), v, {
          skip: "<",
          ...look,
        });
    up("accent", 1.25, [v0 + 0.5, v0 + 8], { soft: [0.45, 0.7], shade: 1.25 });
    up("primary", 1.28, [v0 + 3, v0 + 5]);
    up("metal", 0.5, [v0 + 8, v0 + 9.5]);
    face("dark", box([m - 1.6, m + 2.2], [v0 + 9.3, v0 + 10.4]), [1.2, 2.2], {
      shade: 2,
    });
  }
}
/** Large pieces that make a room one that people live in. */
function dressing(
  pen: Pen,
  along: Range,
  z: Range,
  kind: "shelf" | "poster" | "monitors",
) {
  const seed = `${pen.zone}:${pen.run}:${along[0]}`,
    {
      u: [u0, u1],
      v: [v0, v1],
    } = bay(
      pen,
      along,
      z,
      { shelf: 44, poster: 22, monitors: 60 }[kind],
      kind === "shelf" ? "metal" : "secondary",
    ),
    flat = (
      slot: StructureSlot,
      points: readonly Pt2[],
      at: number,
      look: Look = {},
    ) =>
      pen.prism(
        // What is painted on a thing on a shelf belongs to it.
        at > 3 ? "wall.shelf" : "wall.equipment",
        "paint",
        slot,
        "across",
        points,
        [at, at + 0.1],
        {
          skip: "<|",
          ...look,
        },
      ),
    box = (u: Range, v: Range) => octagon(u, v, 0),
    glow = (slot: "emit_a" | "emit_b", u: Range, v: Range, watts: number) => {
      pen.box("wall.lamp", "light", slot, "across", u, [1.2, 1.7], v, {
        skip: "<",
      });
      pen.lamp((u[0] + u[1]) / 2, 5, v[0], watts, slot);
    };
  if (kind === "shelf") {
    flat("dark", box([u0, u1], [v0, v1]), 1, { shade: 1.5 });
    // A warm lamp under the top, over everything that stands there.
    glow("emit_b", [u0 + 2, u1 - 2], [v1 - 1.6, v1 - 0.6], 4);
    const board = (up: number) =>
      pen.box(
        "wall.shelf",
        "service",
        "metal",
        "up",
        [u0, u1],
        [1, 4.6],
        [up, up + 1],
        {
          skip: "<",
          soft: [0.3, 0.4],
        },
      );
    board(v0);
    let x = u0 + 1;
    for (let k = 0; x < u1 - 4; k++) {
      // Leaves, boxes and books take turns.
      const turn = Math.floor(hash01(seed) * 3) + k,
        pick = ((turn % 3) + hash01(seed, k)) / 3,
        foot = v0 + 1,
        thing = (
          slot: StructureSlot,
          u: Range,
          deep: Range,
          h: Range,
          look: Look & { cut?: number } = {},
        ) =>
          pen.box("wall.shelf", "service", slot, "up", u, deep, h, {
            skip: "<",
            soft: [0.4, 0.5],
            ...look,
          });
      if (pick < 1 / 3) {
        // A pot with leaves.
        thing("accent", [x + 1, x + 4], [1.6, 4.2], [foot, foot + 2]);
        for (const [du, dv, r, h] of [
          [2.5, 2.9, 1.9, 3],
          [1.2, 2.4, 1.1, 2],
          [3.9, 3.3, 1.2, 4],
        ] as const)
          pen.box(
            "wall.leaf",
            "service",
            "primary",
            "up",
            [x + du - r, x + du + r],
            [dv - r * 0.8, dv + r * 0.8],
            [foot + 2, foot + 2 + h],
            { skip: "<", soft: [0.6, 0.9], cut: 0.7, shade: 0.8 + h * 0.12 },
          );
        x += 6.5;
      } else if (pick < 2 / 3) {
        // Two boxes, one on the other.
        thing(
          pick < 0.5 ? "trim" : "primary",
          [x, x + 5],
          [1.2, 4.2],
          [foot, foot + 3],
        );
        flat(
          pick < 0.5 ? "emit_b" : "accent",
          box([x + 1, x + 2.4], [foot + 1, foot + 2]),
          4.2,
        );
        thing("accent", [x + 0.7, x + 3.9], [1.4, 3.9], [foot + 3, foot + 5]);
        x += 6;
      } else {
        // Books.
        for (const [d, h, slot] of [
          [0, 5, "secondary"],
          [1.3, 6, "primary"],
          [2.6, 5, "accent"],
          [3.9, 6, "secondary"],
        ] as const)
          thing(slot, [x + d, x + d + 1.1], [1.2, 3.6], [foot, foot + h], {
            soft: [0.15, 0.2],
          });
        x += 6.2;
      }
    }
    return;
  }
  if (kind === "poster") {
    const m = (u0 + u1) / 2,
      c = (v0 + v1) / 2,
      r = Math.min(u1 - u0, v1 - v0) / 2 - 1;
    flat("secondary", box([u0, u1], [v0, v1]), 1, { shade: 0.8 });
    if (hash01(seed, "what") < 0.5) {
      // A planet over a horizon of lines.
      flat(
        "emit_a",
        octagon(
          [m - r * 0.62, m + r * 0.62],
          [c - r * 0.35, c + r * 0.9],
          r * 0.36,
        ),
        1.1,
        { shade: 0.6 },
      );
      flat(
        "accent",
        box([u0 + 1.5, u1 - 1.5], [c + r * 0.12, c + r * 0.34]),
        1.25,
      );
      flat("primary", box([u0 + 3, u1 - 3], [v0 + 1.4, v0 + 2.3]), 1.1);
    } else {
      // Three arrows that point up, and two lines to read.
      for (const [k, slot] of (
        ["emit_b", "accent", "primary"] as const
      ).entries()) {
        const y = v1 - 4.6 - k * 2.4,
          w = r * 0.8;
        flat(
          slot,
          [
            [m - w, y],
            [m, y + 2],
            [m + w, y],
            [m + w, y + 1.4],
            [m, y + 3.4],
            [m - w, y + 1.4],
          ],
          1.1 + k * 0.05,
        );
      }
      flat("primary", box([m - r, m + r * 0.4], [v0 + 1, v0 + 1.8]), 1.1);
    }
    // Lit from below.
    glow("emit_a", [u0 + 1, u1 - 1], [v0 + 0.1, v0 + 0.8], 1.6);
    return;
  }
  // Screens side by side, each with another picture.
  const n = Math.max(1, Math.round((u1 - u0) / 15)),
    w = (u1 - u0) / n;
  for (let k = 0; k < n; k++) {
    const [p, q] = [u0 + w * k + 0.5, u0 + w * (k + 1) - 0.5],
      m = (p + q) / 2,
      c = (v0 + v1) / 2,
      what = Math.floor(hash01(seed, "screen", k) * 3);
    pen.prism(
      "wall.equipment",
      "paint",
      "dark",
      "across",
      octagon([p, q], [v0 + 0.3, v1 - 0.3], 1),
      [1, 2],
      { skip: "<", soft: [0.4, 0.4], shade: 2.2 },
    );
    const lit = (slot: "emit_a" | "emit_b", u: Range, v: Range) =>
      flat(slot, box(u, v), 2);
    if (what === 0) {
      // A map of the stars: rings and one course.
      const r = Math.min(q - p, v1 - v0) / 2 - 1.6;
      for (const [k, by] of [r, r * 0.55].entries())
        for (let j = 0; j < 8; j++) {
          const at = (t: number, d: number): Pt2 => [
            m + Math.cos((t * Math.PI) / 4) * d,
            c + Math.sin((t * Math.PI) / 4) * d,
          ];
          flat(
            "emit_a",
            [
              at(j, by - 0.5),
              at(j, by),
              at(j + 0.8, by),
              at(j + 0.8, by - 0.5),
            ],
            2 + k * 0.02,
          );
        }
      lit("emit_b", [m + r * 0.2, m + r * 0.2 + 1.2], [c + 0.6, c + 1.8]);
    } else if (what === 1) {
      for (let j = 0; p + 1.5 + j * 2 < q - 1.8; j++)
        lit(
          j % 4 === 2 ? "emit_b" : "emit_a",
          [p + 1.4 + j * 2, p + 2.7 + j * 2],
          [v0 + 1.6, v0 + 3 + hash01(seed, k, j) * (v1 - v0 - 5.5)],
        );
    } else
      for (let j = 0; v0 + 1.8 + j * 2 < v1 - 1.6; j++)
        lit(
          j === 1 ? "emit_b" : "emit_a",
          [p + 1.4, p + 3 + hash01(seed, k, j) * (q - p - 5)],
          [v0 + 1.8 + j * 2, v0 + 2.7 + j * 2],
        );
  }
  pen.lamp((u0 + u1) / 2, 6, v0 + 4, 3, "emit_a");
}
/** What a washroom and a room for suits have on their walls. */
function niche(pen: Pen, along: Range, z: Range, kind: "mirror" | "hooks") {
  const {
      u: [u0, u1],
      v: [v0, v1],
    } = bay(pen, along, z, kind === "mirror" ? 30 : 40, "metal"),
    face = (
      slot: StructureSlot,
      u: Range,
      v: Range,
      depth: Range,
      look: Look = {},
    ) =>
      pen.box("wall.equipment", "paint", slot, "across", u, depth, v, {
        skip: "<",
        ...look,
      });
  if (kind === "mirror") {
    // The glass, a cool lamp over it, and a towel on its rail.
    const rail = u1 - u0 > 16 ? u1 - 6.5 : u1;
    face("secondary", [u0, u1], [v0, v1], [1, 1.05], {
      skip: "<|",
      shade: 0.8,
    });
    face("trim", [u0 + 0.6, rail - 0.6], [v0 + 0.6, v1 - 1.8], [1.05, 1.7], {
      soft: [0.3, 0.3],
    });
    face("emit_a", [u0 + 1.4, rail - 1.4], [v0 + 1.4, v1 - 2.6], [1.7, 1.75], {
      skip: "<|",
      shade: 0.22,
    });
    pen.box(
      "wall.lamp",
      "light",
      "emit_a",
      "across",
      [u0 + 1.5, rail - 1.5],
      [1.2, 2],
      [v1 - 1.4, v1 - 0.4],
      { skip: "<" },
    );
    pen.lamp((u0 + rail) / 2, 5, v1 - 2, 5, "emit_a");
    if (rail < u1) {
      face("metal", [rail, u1], [v1 - 3, v1 - 2.2], [1.05, 2]);
      face("accent", [rail + 0.8, u1 - 0.8], [v0 + 2, v1 - 2], [1.4, 2.4], {
        soft: [0.3, 0.4],
      });
      face(
        "primary",
        [rail + 0.8, u1 - 0.8],
        [v0 + 3.2, v0 + 4.2],
        [2.4, 2.45],
        {
          skip: "<|",
        },
      );
    }
    return;
  }
  face("dark", [u0, u1], [v0, v1], [1, 1.05], { skip: "<|", shade: 1.6 });
  face("metal", [u0 + 0.6, u1 - 0.6], [v1 - 2.2, v1 - 1.2], [1.05, 1.9]);
  // A suit with its helmet over it, an air bottle, a suit ...
  for (let x = u0 + 1.4, k = 0; x + 5.4 <= u1; k++) {
    if (k % 2) {
      face("accent", [x, x + 2.4], [v0 + 0.6, v0 + 9], [1.05, 2.8], {
        soft: [0.6, 0.6],
      });
      face("metal", [x + 0.7, x + 1.7], [v0 + 9, v0 + 10.4], [1.4, 2.2]);
      x += 3.6;
      continue;
    }
    face("trim", [x, x + 5.2], [v0 + 0.6, v1 - 6], [1.05, 2.7], {
      soft: [0.6, 0.7],
    });
    face("secondary", [x + 1.2, x + 4], [v0 + 3.4, v0 + 5.6], [2.7, 2.8], {
      skip: "<|",
    });
    face("primary", [x + 0.8, x + 4.4], [v1 - 5.8, v1 - 2.4], [1.05, 2.8], {
      soft: [0.7, 0.8],
    });
    face("emit_b", [x + 1.4, x + 3.8], [v1 - 4.8, v1 - 3.4], [2.8, 2.85], {
      skip: "<|",
      shade: 0.6,
    });
    x += 6.4;
  }
}
/** A dark field with louvres, or with ducts, in a frame that stands out. */
export function service(pen: Pen, along: Range, z: Range, seed: string) {
  const { u, v } = bay(pen, along, z, 28),
    louvre = hash01(seed, "bay") < 0.5;
  pen.box(
    louvre ? "wall.louvre" : "wall.pipe",
    "paint",
    louvre ? "metal" : "secondary",
    "across",
    u,
    [1, 1.3],
    v,
    { skip: "<|", skin: louvre ? "louvre" : "bay" },
  );
}
/** What people hang on their walls, from the busiest room to the quietest. */
const DRESSED: Record<string, readonly WallKind[]> = {
    bridge: ["monitors", "switches", "monitors", "screen"],
    lounge: ["shelf", "poster", "shelf", "clock", "poster", "screen"],
    galley: ["shelf", "clock", "shelf", "poster", "red"],
    quarters: ["shelf", "poster", "clock", "shelf"],
    medbay: ["monitors", "shelf", "screen"],
    hydro: ["gauge", "shelf", "switches"],
    corridor: ["poster", "red", "screen", "switches", "shelf"],
    airlock: ["red", "switches", "screen"],
    washroom: ["mirror", "poster", "shelf"],
    suits: ["hooks", "gauge", "hooks", "red"],
  },
  WORKS: readonly WallKind[] = ["gauge", "red", "switches", "shelf"];
/** What hangs on the plates of a room: never the same twice in a row, and nothing
 * behind something high that stands against the wall. Every third one stays plain. */
export function wallEquipment(
  plates: readonly WallPlate[],
  { rooms, stands = [], doors }: StructureInput,
) {
  const out = new Map<string, WallKind>();
  rooms.forEach(({ id, use = "", works }, nth) => {
    const hidden = ({ at: [x, y] }: WallPlate) =>
        stands.some(
          ([x0, y0, x1, y1]) =>
            Math.hypot(
              Math.max(x0 - x, 0, x - x1),
              Math.max(y0 - y, 0, y - y1),
            ) < 0.35,
        ),
      nearDoor = ({ at: [x, y] }: WallPlate) =>
        Math.min(
          9,
          ...doors.map(({ a, b }) =>
            Math.hypot(x - (a[0] + b[0]) / 2, y - (a[1] + b[1]) / 2),
          ),
        ),
      own = plates.filter(({ room }) => room === id),
      // The camera sees the walls that look at it; those are dressed first.
      rank = (p: WallPlate) =>
        (hidden(p) ? 4 : 0) +
        (p.away ? 0 : 1) -
        Math.min(p.w, 48) / 60 -
        Math.min(nearDoor(p), 2) / 8,
      order = [...own].sort(
        (p, q) => rank(p) - rank(q) || (p.key < q.key ? -1 : 1),
      ),
      kinds = works ? WORKS : (DRESSED[use] ?? DRESSED["corridor"]!),
      // One piece at least, also where furniture stands everywhere.
      free = order.filter((p) => !hidden(p)),
      n = Math.max(1, Math.ceil(free.length * 0.7));
    // Rooms that follow each other start with different ones.
    const first = works || !(use in DRESSED) || use === "corridor" ? nth : 0;
    order
      .slice(0, n)
      .forEach(({ key }, k) =>
        out.set(key, kinds[(first + k) % kinds.length]!),
      );
  });
  return out;
}
