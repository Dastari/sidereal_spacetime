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
    // One that fills its place ends where that does; others sit on whole texels.
    m = w === b - a ? a : Math.round((a + b - w) / 2);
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
  if (
    kind === "medicine" ||
    kind === "tools" ||
    kind === "arms" ||
    kind === "straps"
  )
    return trade(pen, [a, b], z, kind);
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
    // A curve of bars, a line of text and one warm lamp. On a narrow plate fewer bars.
    [3, 5, 4, 7, 6]
      .slice(0, u1 - u0 > 18 ? 5 : Math.min(4, Math.floor((u1 - u0 - 3.9) / 2)))
      .forEach((h, k) =>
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
    // Two side by side, where there is room for them.
    for (const [k, x] of (u1 - u0 > 17
      ? [u0 + 4.6, u1 - 4.6]
      : [m]
    ).entries()) {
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
    const n = Math.min(4, Math.floor((u1 - u0 - 2) / 3.2));
    for (let k = 0; k < n; k++) {
      const x = m - 1.6 * n + 0.7 + k * 3.2;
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
  // A suit with its helmet over it, an air bottle, a suit ... in the middle of the plate.
  const parts: number[] = [];
  let used = 0;
  for (let k = 0; used + (k % 2 ? 2.4 : 5.2) <= u1 - u0 - 0.8; k++) {
    parts.push(used);
    used += k % 2 ? 3.6 : 6.4;
  }
  const spare = u1 - u0 - (used - 1.2);
  for (const [k, at] of parts.entries()) {
    const x = u0 + spare / 2 + at;
    if (k % 2) {
      face("accent", [x, x + 2.4], [v0 + 0.6, v0 + 9], [1.05, 2.8], {
        soft: [0.6, 0.6],
      });
      face("metal", [x + 0.7, x + 1.7], [v0 + 9, v0 + 10.4], [1.4, 2.2]);
      continue;
    }
    // Legs, body with a chest unit, two sleeves, and the helmet with its lit visor.
    for (const u of [x + 1.1, x + 2.8])
      face("primary", [u, u + 1.3], [v0 + 0.4, v0 + 2.2], [1.05, 2.4], {
        shade: 0.75,
      });
    face("primary", [x + 0.9, x + 4.3], [v0 + 2, v1 - 6], [1.05, 2.6], {
      soft: [0.5, 0.6],
      shade: 0.85,
    });
    for (const u of [x - 0.1, x + 4.2])
      face("primary", [u, u + 1.1], [v0 + 3, v1 - 6.4], [1.05, 2.3], {
        soft: [0.3, 0.4],
        shade: 0.7,
      });
    face("accent", [x + 1.5, x + 3.7], [v0 + 4.2, v0 + 6.4], [2.6, 2.95], {
      soft: [0.2, 0.2],
    });
    face("metal", [x + 1.2, x + 4], [v1 - 6.2, v1 - 5.6], [1.05, 2.7]);
    face("primary", [x + 0.6, x + 4.6], [v1 - 5.6, v1 - 1.6], [1.05, 2.9], {
      soft: [0.7, 0.8],
      shade: 1.1,
    });
    face("emit_b", [x + 1.2, x + 4], [v1 - 4.8, v1 - 2.8], [2.9, 2.95], {
      skip: "<|",
      shade: 0.8,
    });
  }
}
/** The approved medical mark, one unit to each side: a diamond above an open V. It stands instead
 * of any cross; the same numbers as `medmark` of the station furniture. */
const MEDICAL_MARK: readonly (readonly Pt2[])[] = [
  [
    [-1, 0.2],
    [0, -0.9],
    [0, -0.33],
    [-0.48, 0.2],
  ],
  [
    [0, -0.9],
    [1, 0.2],
    [0.48, 0.2],
    [0, -0.33],
  ],
  [
    [0, 0.08],
    [0.42, 0.5],
    [0, 0.92],
    [-0.42, 0.5],
  ],
];
/** What tells at the first look what is done in a room, also from the far side of the ship. */
function trade(
  pen: Pen,
  along: Range,
  z: Range,
  kind: "medicine" | "tools" | "arms" | "straps",
) {
  const {
      u: [u0, u1],
      v: [v0, v1],
    } = bay(
      pen,
      along,
      z,
      { medicine: 44, tools: 48, arms: 40, straps: 40 }[kind],
      "metal",
    ),
    wide = u1 - u0,
    shape = (
      slot: StructureSlot,
      points: readonly Pt2[],
      depth: Range,
      look: Look = {},
    ) =>
      pen.prism(
        // What stands out further is a shelf over the floor.
        depth[1] >= 3 ? "wall.shelf" : "wall.equipment",
        "paint",
        slot,
        "across",
        points,
        depth,
        { skip: "<", soft: [0.25, 0.3], ...look },
      ),
    box = (
      slot: StructureSlot,
      u: Range,
      v: Range,
      depth: Range,
      look: Look = {},
    ) => shape(slot, octagon(u, v, 0), depth, look),
    round = (x: number, y: number, r: number) =>
      octagon([x - r, x + r], [y - r, y + r], r * 0.586),
    flat = { skip: "<|", soft: [0, 0] as [number, number] },
    lamp = (slot: "emit_a" | "emit_b", watts: number) => {
      pen.box(
        "wall.lamp",
        "light",
        slot,
        "across",
        [u0 + 1, u1 - 1],
        [1.2, 2],
        [v1 - 1.3, v1 - 0.3],
        { skip: "<" },
      );
      pen.lamp((u0 + u1) / 2, 5, v1 - 2, watts, slot);
    },
    back = (shade: number) =>
      box("dark", [u0, u1], [v0, v1], [1, 1.05], { ...flat, shade });
  if (kind === "medicine") {
    back(1.5);
    // The lit medical mark on dark glass. On a narrow plate it hangs alone.
    const s = Math.min(wide, v1 - v0 - 1.8, 13),
      m = wide > 24 ? u0 + 0.6 + s / 2 : (u0 + u1) / 2,
      c = v0 + (v1 - v0 - 1.8) / 2,
      r = s / 2;
    shape("primary", octagon([m - r, m + r], [c - r, c + r], 1.2), [1.05, 2]);
    shape(
      "dark",
      octagon([m - r + 1, m + r - 1], [c - r + 1, c + r - 1], 0.8),
      [2, 2.05],
      { ...flat, shade: 1.3 },
    );
    const k = r * 0.74;
    for (const points of MEDICAL_MARK)
      shape(
        "emit_a",
        points.map(([x, y]) => [m + x * k, c + y * k] as const),
        [2.05, 2.5],
        { shade: 1.2, soft: [0, 0] },
      );
    lamp("emit_a", 5);
    if (wide <= 24) return;
    const from = m + r + 1.4,
      middle = v0 + (v1 - v0) * 0.46;
    for (const up of [v0, middle])
      box("metal", [from, u1], [up, up + 0.8], [1, 4]);
    // Bottles with a label, and boxes with a stripe.
    for (const [row, foot] of [v0 + 0.8, middle + 0.8].entries())
      for (let x = from + 0.8, k = 0; x + 3.4 < u1; k++) {
        if ((k + row) % 3 === 2) {
          box("primary", [x, x + 3.6], [foot, foot + 3], [1.1, 3.5]);
          box("accent", [x, x + 3.6], [foot + 1, foot + 1.9], [3.5, 3.55], {
            ...flat,
          });
          x += 4.4;
          continue;
        }
        const h = 3 + ((k * 2 + row) % 3) * 0.7,
          glass = (["emit_a", "accent", "secondary"] as const)[(k + row) % 3]!;
        box(glass, [x, x + 2], [foot, foot + h], [1.4, 3.3], { shade: 0.7 });
        box("primary", [x, x + 2], [foot + 0.8, foot + 2], [3.3, 3.36], flat);
        box("trim", [x + 0.5, x + 1.5], [foot + h, foot + h + 0.9], [1.9, 2.9]);
        x += 2.9;
      }
    return;
  }
  if (kind === "straps") {
    back(1.7);
    box("metal", [u0 + 0.5, u1 - 0.5], [v1 - 3.4, v1 - 2.4], [1.05, 2.4]);
    lamp("emit_b", 3);
    // Coils of webbing, each with its buckle.
    const n = Math.max(1, Math.floor((wide - 1) / 7.4)),
      step = wide / n;
    for (let k = 0; k < n; k++) {
      const m = u0 + step * (k + 0.5),
        r = Math.min(3, step / 2 - 0.3),
        c = v1 - 4.4 - r,
        slot = k % 2 ? "primary" : "accent";
      shape(slot, round(m, c, r), [1.05, 2.2], { soft: [0.4, 0.4] });
      shape("dark", round(m, c, r * 0.5), [2.2, 2.25], { ...flat, shade: 1.6 });
      box(slot, [m - 0.8, m + 0.8], [v0 + 1.6, c - r + 0.6], [1.05, 1.9]);
      box("metal", [m - 1.2, m + 1.2], [v0 + 0.6, v0 + 2.2], [1.05, 2.5]);
      box("metal", [m - 0.4, m + 0.4], [c, v1 - 2.6], [2.2, 2.7]);
    }
    return;
  }
  if (kind === "arms") {
    back(1.4);
    lamp("emit_b", 4);
    // Three lit rounds on dark glass. Real weapons are only where one can take them.
    const high = v1 - v0 - 1.8,
      n = wide > 24 ? 5 : 3,
      step = Math.min(4.2, (wide - 1.6) / n),
      m = (u0 + u1) / 2,
      r = Math.min(wide / 2, (step * n) / 2 + 1);
    shape("primary", octagon([m - r, m + r], [v0, v0 + high], 1.2), [1.05, 2]);
    shape(
      "dark",
      octagon([m - r + 0.9, m + r - 0.9], [v0 + 0.9, v0 + high - 0.9], 0.8),
      [2, 2.05],
      { ...flat, shade: 1.3 },
    );
    for (let k = 0; k < n; k++) {
      const x = m + step * (k - (n - 1) / 2),
        w = step * 0.32,
        at = (share: number) => v0 + 1.6 + (high - 3.2) * share;
      // Rim, case and tip, with a gap between them.
      box("emit_b", [x - w, x + w], [at(0), at(0.1)], [2.05, 2.5]);
      box("emit_b", [x - w, x + w], [at(0.17), at(0.6)], [2.05, 2.6]);
      shape(
        "accent",
        [
          [x - w, at(0.66)],
          [x + w, at(0.66)],
          [x + w, at(0.78)],
          [x + w * 0.35, at(1)],
          [x - w * 0.35, at(1)],
          [x - w, at(0.78)],
        ],
        [2.05, 2.6],
        { shade: 1.4 },
      );
    }
    return;
  }
  // Tools on a board, each over its own place.
  back(1.4);
  lamp("emit_b", 5);
  const low = v0 + 1,
    high = v1 - 2.4,
    tools: { w: number; draw: (x: number) => void }[] = [
      {
        w: 4.4,
        draw: (x) => {
          // An open spanner.
          box(
            "metal",
            [x + 1.5, x + 2.9],
            [low + 0.6, high - 2.4],
            [1.05, 2.2],
          );
          shape("metal", round(x + 2.2, low + 1.5, 1.5), [1.05, 2.3]);
          shape("dark", round(x + 2.2, low + 1.5, 0.7), [2.3, 2.35], flat);
          box("metal", [x + 0.6, x + 3.8], [high - 3, high - 1.7], [1.05, 2.4]);
          for (const u of [x + 0.6, x + 2.7])
            box("metal", [u, u + 1.1], [high - 1.7, high], [1.05, 2.4]);
        },
      },
      {
        w: 5,
        draw: (x) => {
          // A hammer.
          box("accent", [x + 1.7, x + 3.3], [low, low + 5.4], [1.05, 2.4]);
          box("metal", [x + 2.1, x + 2.9], [low + 5.4, high - 2], [1.05, 2.1]);
          box("metal", [x + 0.2, x + 4.8], [high - 3.2, high], [1.05, 2.9], {
            shade: 1.4,
          });
        },
      },
      {
        w: 5,
        draw: (x) => {
          // Three drivers.
          for (const [k, slot] of (
            ["accent", "emit_b", "primary"] as const
          ).entries()) {
            const u = x + 0.4 + k * 1.6;
            box(slot, [u, u + 1.1], [high - 3.6, high - 0.4], [1.05, 2.3], {
              ...(slot === "emit_b" && { shade: 0.6 }),
            });
            box(
              "metal",
              [u + 0.35, u + 0.75],
              [low + 1 + k * 0.9, high - 3.6],
              [1.3, 1.8],
            );
          }
        },
      },
      {
        w: 9.6,
        draw: (x) => {
          // A saw.
          const c = (low + high) / 2;
          shape(
            "metal",
            [
              [x + 3, c - 1.8],
              [x + 9, c - 0.2],
              [x + 9, c + 1.4],
              [x + 3, c + 1.9],
            ],
            [1.05, 1.6],
          );
          box("accent", [x + 0.6, x + 3.2], [c - 2.4, c + 2.4], [1.05, 2.4]);
          box("dark", [x + 1.4, x + 2.4], [c - 1.1, c + 1.1], [2.4, 2.45], {
            ...flat,
            shade: 1.6,
          });
        },
      },
    ];
  for (let x = u0 + 0.2, k = 0, missed = 0; missed < tools.length; k++) {
    const tool = tools[k % tools.length]!;
    if (x + tool.w > u1) {
      missed++;
      continue;
    }
    missed = 0;
    tool.draw(x);
    x += tool.w + 0.2;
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
    medbay: ["medicine", "monitors", "shelf", "screen"],
    hydro: ["gauge", "shelf", "switches"],
    corridor: ["poster", "red", "screen", "switches", "shelf"],
    airlock: ["hooks", "red", "switches", "screen"],
    cell: ["screen", "red"],
    armory: ["arms", "red", "arms", "screen"],
    washroom: ["mirror", "poster", "shelf"],
    suits: ["hooks", "gauge", "hooks", "red"],
  },
  WORKS: readonly WallKind[] = ["gauge", "red", "switches", "shelf"],
  /** What says at the first look what a room is for. It takes the free plate that the
   * camera sees best, and there also a narrow one beside a door. */
  TRADE: Record<string, WallKind> = {
    medbay: "medicine",
    workshop: "tools",
    armory: "arms",
    cargo: "straps",
    airlock: "hooks",
    suits: "hooks",
  };
/** From this width on a plate can wear something, texels: a narrow thing, or any. */
export const NARROW_PLATE = 9;
const WIDE_PLATE = 15;
/** What hangs on the plates of a room: never the same twice in a row, and nothing
 * behind something high that stands against the wall. Every third one stays plain. */
export function wallEquipment(
  plates: readonly WallPlate[],
  { rooms, stands = [], buttons = [], doors }: StructureInput,
) {
  const out = new Map<string, WallKind>();
  rooms.forEach(({ id, use = "", works, rect }, nth) => {
    const hidden = ({ at: [x, y], w }: WallPlate) =>
        buttons.some(
          ({ room, at }) =>
            room === id && Math.hypot(at[0] - x, at[1] - y) < w / 32 + 0.15,
        ) ||
        stands.some(
          ([x0, y0, x1, y1]) =>
            // What stands on the other side of the wall hides nothing here.
            (x0 + x1) / 2 > rect[0] &&
            (x0 + x1) / 2 < rect[2] &&
            (y0 + y1) / 2 > rect[1] &&
            (y0 + y1) / 2 < rect[3] &&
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
      all = plates.filter(({ room }) => room === id),
      own = all.filter(({ w }) => w >= WIDE_PLATE),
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
    const trade = TRADE[use];
    if (!trade) return;
    const [best, second] = all
      .filter((p) => p.away && !hidden(p))
      .sort((p, q) => q.w - p.w || (p.key < q.key ? -1 : 1));
    if (best) out.set(best.key, trade);
    // Two narrow ones on both sides of a door: something else hangs on the other.
    if (second && best && second.w < WIDE_PLATE && best.w < WIDE_PLATE)
      out.set(second.key, trade);
  });
  return out;
}
