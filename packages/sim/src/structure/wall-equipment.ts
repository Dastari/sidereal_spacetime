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
        { skip: "<", soft: FACE, cut: 1 },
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
/** A dark field with louvres, or with pipes. */
export function service(
  pen: Pen,
  [a, b]: Range,
  [z0, z1]: Range,
  seed: string,
) {
  const { u } = bay(pen, [a, b], [z0, z1], 24),
    m = u[0] - 2,
    w = u[1] - u[0] + 4;
  if (hash01(seed, "bay") < 0.5)
    for (let z = z0 + 3; z < z1 - 2; z += 2)
      pen.box(
        "wall.louvre",
        "service",
        "trim",
        "across",
        [m + 2, m + w - 2],
        [1, 2],
        [z, z + 1],
        { skip: "<", soft: [0.3, 0.8] },
      );
  else
    for (let u = m + 4, k = 0; u < m + w - 4; u += 4, k++)
      pen.box(
        "wall.pipe",
        "service",
        (["accent", "trim", "secondary"] as const)[k % 3]!,
        "across",
        [u, u + 2],
        [1, 2],
        [z0 + 2, z1 - 2],
        { skip: "<", soft: [0.6, 0.6] },
      );
}
/** One piece of equipment for each room, on the plate that is freest of what
 * stands before it. Rooms that follow each other get different ones. */
export function wallEquipment(
  plates: readonly WallPlate[],
  { rooms, stands = [], doors }: StructureInput,
) {
  const out = new Map<string, WallKind>(),
    count = { works: 0, living: 0 };
  for (const { id, works } of rooms) {
    const score = ({ at: [x, y], w, away }: WallPlate) =>
        (away ? 0.5 : 0) +
        Math.min(
          1.6,
          ...stands.map(([x0, y0, x1, y1]) =>
            Math.hypot(
              Math.max(x0 - x, 0, x - x1),
              Math.max(y0 - y, 0, y - y1),
            ),
          ),
        ) +
        Math.min(w, 32) / 80 +
        // Beside a door the eye passes, but not on its edge.
        Math.min(
          0.6,
          ...doors.map(
            ({ a, b }) =>
              Math.hypot(x - (a[0] + b[0]) / 2, y - (a[1] + b[1]) / 2) / 4,
          ),
        ),
      best = plates
        .filter(({ room }) => room === id)
        .map((plate) => ({ plate, rank: score(plate) }))
        .sort(
          (p, q) => q.rank - p.rank || (p.plate.key < q.plate.key ? -1 : 1),
        )[0];
    if (!best) continue;
    const kinds: WallKind[] = works
      ? ["gauge", "red", "switches"]
      : ["screen", "red", "clock"];
    out.set(
      best.plate.key,
      kinds[count[works ? "works" : "living"]++ % kinds.length]!,
    );
  }
  return out;
}
