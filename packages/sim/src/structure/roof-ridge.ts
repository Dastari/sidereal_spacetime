/** The raised middle of the roof of a large hull. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, type Pt2 } from "./layers";
import { type Range } from "./input";
import { Pen, octagon, FACE } from "./pen";

/** The raised middle of the roof of a large hull, whole tiles. */
export interface Ridge {
  from: number;
  to: number;
  /** Half its width, and half the width of the body without the wings, metres. */
  half: number;
  body: number;
}
export const onRidge = (
  { from, to, half }: Ridge,
  x: number,
  /** Middle of the tile, from the middle of the hull. */
  off: number,
) => x >= from && x < to && Math.abs(off) < half;

/** The longest strip along the middle on which nothing stands, four tiles wide or
 * two. Only a hull of twenty tiles and more has one. */
export function ridgeOf(
  tiles: readonly string[],
  taken: (x: number, y: number) => boolean,
  [x0, x1]: Range,
  middle: number,
): Ridge | undefined {
  if (x1 - x0 < 20 || middle % 1) return;
  const there = new Set(tiles);
  for (const half of [2, 1]) {
    let best: Range = [0, 0],
      from: number | undefined;
    for (let x = x0; x <= x1; x++) {
      const open =
        x < x1 &&
        Array.from({ length: 2 * half }, (_, k) => middle - half + k).every(
          (y) => there.has(`${x},${y}`) && !taken(x, y),
        );
      if (open) from ??= x;
      else if (from !== undefined) {
        if (x - from > best[1] - best[0]) best = [from, x];
        from = undefined;
      }
    }
    if (best[1] - best[0] < 12) continue;
    // The body is as wide as the hull is at both ends of the strip.
    let body = half;
    while (
      [best[0], best[1] - 1].every((x) => there.has(`${x},${middle + body}`))
    )
      body++;
    return { from: best[0], to: best[1], half, body };
  }
  return;
}

/** A broad blue back, one step up, with a few large service blocks on it: a plant
 * house, an intake, a long armoured lid. No two alike stand side by side. */
export function roofRidge(
  pen: Pen,
  { from, to, half }: Ridge,
  middle: number,
  top: number,
  seed: string,
) {
  const cy = middle * TEXELS,
    side = half * TEXELS - 4,
    inner = half * TEXELS - (half > 1 ? 14 : 7),
    long = to - from,
    count = Math.max(3, Math.round(long / 6) | 1),
    // Short blocks with long lids between them.
    share = Array.from({ length: count }, (_, i) => (i % 2 ? 1.5 : 1)),
    total = share.reduce((a, b) => a + b, 0),
    first = Math.floor(hash01(seed, "ridge") * 2);
  let at = 0;
  for (let i = 0; i < count; i++) {
    const a = from + Math.round((long * at) / total);
    at += share[i]!;
    const b = from + Math.round((long * at) / total),
      u: Range = [
        a * TEXELS + (i ? 0.5 : 6),
        b * TEXELS - (i < count - 1 ? 0.5 : 6),
      ];
    const z = top + 3,
      ends = octagon(u, [cy - side, cy + side], i && i < count - 1 ? 2 : 10);
    pen.prism("ridge.base", "plate", "secondary", "up", ends, [top, z], {
      skip: "<",
      soft: FACE,
    });
    for (const k of [-1, 1]) {
      const v = cy + k * (side - 4);
      pen.box(
        "ridge.stripe",
        "paint",
        "accent",
        "up",
        [u[0] + 10, u[1] - 10],
        [v - 1.5, v + 1.5],
        [z, z + 0.06],
        { skip: "<|" },
      );
      // A line of light in the street on both sides of it.
      for (let x = a + 1; x + 2 <= b; x += 4) {
        const w = cy + k * (side + 2);
        pen.box(
          "roof.line",
          "light",
          "emit_a",
          "up",
          [x * TEXELS, (x + 1.5) * TEXELS],
          [w - 0.4, w + 0.4],
          [top, top + 0.3],
          { skip: "<" },
        );
        pen.lamp((x + 0.75) * TEXELS, w + k * 2, top + 4, 4, "emit_a");
      }
    }
    const box: [Range, Range] = [
      [u[0] + 8, u[1] - 8],
      [cy - inner, cy + inner],
    ];
    if (i % 2) lid(pen, box, z);
    else if (((i / 2) | 0) % 2 === first) house(pen, box, z);
    else intake(pen, box, z);
  }
}
/** Pale armour in two or three parts: rest between the blocks. */
export function lid(pen: Pen, [u, v]: [Range, Range], z: number) {
  const parts = Math.max(2, Math.round((u[1] - u[0]) / 44)),
    step = (u[1] - u[0]) / parts;
  for (let k = 0; k < parts; k++) {
    const part: Range = [
      Math.round(u[0] + k * step) + 0.5,
      Math.round(u[0] + (k + 1) * step) - 0.5,
    ];
    pen.box("ridge.lid", "plate", "primary", "up", part, v, [z, z + 2], {
      skip: "<",
      soft: FACE,
      cut: 4,
    });
    pen.screws("up", part, v, z + 2, 1, 5);
  }
}
/** A plant house: dark foot, pale roof with the faction's hashes, a lit slit. */
function house(pen: Pen, [u, v]: [Range, Range], z: number) {
  const m: Pt2 = [(u[0] + u[1]) / 2, (v[0] + v[1]) / 2],
    h = v[1] - m[1] - 5;
  pen.box("ridge.house", "service", "metal", "up", u, v, [z, z + 4], {
    skip: "<",
    soft: FACE,
    cut: 6,
    shade: 0.8,
  });
  const roof: [Range, Range] = [
    [u[0] + 2, u[1] - 2],
    [v[0] + 2, v[1] - 2],
  ];
  pen.box(
    "ridge.house.roof",
    "plate",
    "primary",
    "up",
    ...roof,
    [z + 4, z + 7],
    {
      skip: "<",
      soft: FACE,
      cut: 6,
    },
  );
  for (let i = 0; i < 3; i++) {
    const x = m[0] - 6 + i * 10 - h;
    pen.prism(
      "ridge.slash",
      "paint",
      "accent",
      "up",
      [
        [x, m[1] - h],
        [x + 6, m[1] - h],
        [x + 6 + h, m[1] + h],
        [x + h, m[1] + h],
      ],
      [z + 7, z + 7.06],
      { skip: "<|" },
    );
  }
  for (const [y, k] of [
    [v[0], -1],
    [v[1], 1],
  ] as const)
    pen.box(
      "ridge.slit",
      "light",
      "emit_a",
      "up",
      [m[0] - 12, m[0] + 12],
      k < 0 ? [y - 0.3, y] : [y, y + 0.3],
      [z + 1.5, z + 2.5],
    );
}
/** A large air intake: a blue frame round two fields of slats. */
function intake(pen: Pen, [u, v]: [Range, Range], z: number) {
  const m = (u[0] + u[1]) / 2;
  pen.box("ridge.intake", "frame", "trim", "up", u, v, [z, z + 4], {
    skip: "<",
    soft: FACE,
    cut: 5,
  });
  for (const [a, b] of [
    [u[0] + 4, m - 2],
    [m + 2, u[1] - 4],
  ] as const) {
    const w: Range = [v[0] + 4, v[1] - 4];
    pen.box(
      "ridge.intake.dark",
      "paint",
      "dark",
      "up",
      [a, b],
      w,
      [z + 4, z + 4.05],
      { skip: "<|" },
    );
    for (let x = a + 1; x + 3 <= b; x += 5)
      pen.box(
        "ridge.slat",
        "service",
        "metal",
        "up",
        [x, x + 3],
        w,
        [z + 4, z + 6],
        { skip: "<", soft: [0.5, 1], shade: 1.35 },
      );
  }
}
