/** What makes a gun platform out of a plain hull: heavy buttresses on its slanted sides,
 * the hoists under its guns on the others, and a stepped keel with a mast. It has no
 * front, so every side is as strong as the next. */
import { type BuiltStructure, type Range, type StructureInput } from "./input";
import { TEXELS, toPlan, type Pt2, type StructureFrame } from "./layers";
import { EDGE, frameOf, lengthOf, octagon, Pen } from "./pen";

const HEAVY: [number, number] = [0.9, 0.95],
  /** Half widths along the side: the armour, and the cheeks beside it. */
  CORE = 16,
  CHEEK = 21.5,
  HOIST = 20;
/** From the outer side down, along the bottom and up again. */
const profile = (by: number): Pt2[] => [
    [-14 - by, 32],
    [-14 - by, -1],
    [-7 - by, -9 - by],
    [3, -9 - by],
    [9.5, 44],
    [9.5, 56 + by],
    [2, 56 + by],
  ],
  /** What a buttress stands before. The edge of the roof ends beside it. */
  COVERED = /^(hull\.(plate|pod|line|small)|roof\.(rim|line|clamp))$/;
/** A hoist stands under the edge of the roof. */
const SIDE = /^hull\.(plate|pod|line|small|deep|bay|frame|trim|stripe|brow)$/;
/** Takes away what they would stand in. */
function clear(
  out: BuiltStructure,
  frame: StructureFrame,
  [from, to]: Range,
  covered: RegExp,
) {
  out.layers = out.layers.flatMap((layer) => {
    if (
      layer.frame.turn !== frame.turn ||
      layer.frame.x !== frame.x ||
      layer.frame.y !== frame.y ||
      !covered.test(layer.part)
    )
      return [layer];
    const us =
        layer.axis === "along"
          ? [layer.from, layer.to]
          : layer.points.map(([u]) => u),
      [a, b] = [Math.min(...us), Math.max(...us)];
    if (b <= from || a >= to) return [layer];
    if (layer.axis !== "along") return [];
    return [
      ...(a < from - 1 ? [{ ...layer, to: Math.round(from) }] : []),
      ...(b > to + 1 ? [{ ...layer, from: Math.round(to) }] : []),
    ];
  });
}
export function fort(out: BuiltStructure, input: StructureInput) {
  const hull = input.volumes.find(({ rooms }) => rooms);
  if (!hull) return;
  const { outline, z } = hull;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!,
      frame = frameOf(a, b),
      m = Math.round((lengthOf(a, b) * TEXELS) / 2),
      pen = new Pen(out, "outside", frame),
      taken = input.mounts.some(
        ({ on, at }) =>
          on !== "roof" &&
          Math.abs(lengthOf(a, at) + lengthOf(at, b) - lengthOf(a, b)) < 0.05,
      );
    if (Math.abs(Math.sin(frame.turn * 2)) > 0.5) {
      clear(out, frame, [m - CHEEK + 0.5, m + CHEEK - 0.5], COVERED);
      const at = toPlan(frame, m, 0);
      // The board of the side would lie half behind it: a buttress has its own.
      out.names = out.names.filter(
        (board) => board.flat || lengthOf(board.at, at) * TEXELS > CHEEK * 1.5,
      );
      buttress(pen, m);
    } else if (!taken) {
      clear(out, frame, [m - HOIST, m + HOIST], SIDE);
      hoist(pen, m);
    }
  });
  shoes(out);
  keel(out, outline, z[0] - (input.belly ?? 0));
}
/** The posts round the corners end in a foot, not in a bare cut. */
function shoes(out: BuiltStructure) {
  for (const post of [...out.layers]) {
    if (post.part !== "hull.corner" || post.axis !== "up") continue;
    const by = 1 + 1.8 / Math.max(...post.points.map(([, v]) => -v));
    new Pen(out, "outside", post.frame).prism(
      "fort.shoe",
      "plate",
      "secondary",
      "up",
      post.points.map(([u, v]): Pt2 => [u * by, v * by]),
      [post.from - 2, post.from + 8],
      { soft: HEAVY, skin: "plain" },
    );
  }
}
function buttress(pen: Pen, m: number) {
  const face = profile(0),
    [low, high] = [face[0]!, face.at(-1)!],
    /** On the slope that looks up and out: `s` along it, 0 at its lower edge. */
    slope = (from: number, to: number, thick: Range): Pt2[] => {
      const [dx, dz] = [high[0] - low[0], high[1] - low[1]],
        l = Math.hypot(dx, dz),
        at = (s: number, h: number): Pt2 => [
          low[0] + dx * s - (dz / l) * h,
          low[1] + dz * s + (dx / l) * h,
        ];
      return [
        at(to, thick[1]),
        at(from, thick[1]),
        at(from, thick[0]),
        at(to, thick[0]),
      ];
    },
    both = (draw: (s: -1 | 1) => void) => ([-1, 1] as const).forEach(draw),
    span = (s: -1 | 1, from: number, to: number): Range =>
      s < 0 ? [m - to, m - from] : [m + from, m + to];
  pen.prism(
    "fort.core",
    "plate",
    "primary",
    "along",
    face,
    [m - CORE, m + CORE],
    {
      skip: "<>",
      skin: "plain",
    },
  );
  both((s) => {
    pen.prism(
      "fort.cheek",
      "plate",
      "secondary",
      "along",
      profile(1.6),
      span(s, CORE, CHEEK),
      { soft: HEAVY, skin: "plain" },
    );
    // A light in each cheek that one sees from the side and from above.
    pen.box(
      "fort.line",
      "light",
      "emit_b",
      "across",
      span(s, CORE + 2, CORE + 3.5),
      [-16, -15.6],
      [15, 31],
      { skip: ">" },
    );
  });
  // The faction's colour on the slope, in a frame of armour.
  pen.prism(
    "fort.shield",
    "service",
    "accent",
    "along",
    slope(0.14, 0.86, [0, 1.6]),
    [m - 12.5, m + 12.5],
    { soft: HEAVY, skin: "lid", hide: [2] },
  );
  // The name between the cheeks, on every buttress: no side is the front.
  pen.out.names.push({
    what: "name",
    light: true,
    at: toPlan(pen.frame, m, pen.before(-14)),
    turn: pen.frame.turn,
    z: 6 / TEXELS,
    w: (CORE * 2 - 5) / TEXELS,
    h: 9 / TEXELS,
  });
  // A slot with fins: the machines behind it breathe there.
  pen.box(
    "fort.slot",
    "service",
    "dark",
    "across",
    [m - 12, m + 12],
    [-14.4, -13],
    [13, 31],
    { skip: ">", shade: 0.5, skin: "plain" },
  );
  for (const k of [0, 1, 2, 3])
    pen.prism(
      "fort.fin",
      "service",
      "metal",
      "along",
      [
        [-14.4, 16.8 + k * 4],
        [-15.8, 15.4 + k * 4],
        [-15.8, 14 + k * 4],
        [-14.4, 15.4 + k * 4],
      ],
      [m - 11, m + 11],
      { hide: [0], skin: "plain" },
    );
  // A beacon on top, between the cheeks.
  pen.box(
    "fort.ring",
    "service",
    "secondary",
    "up",
    [m - 5, m + 5],
    [2.2, 9.2],
    [55, 58],
    { cut: 2.2, soft: EDGE, skip: "<", skin: "plain" },
  );
  pen.box(
    "fort.beacon",
    "light",
    "emit_a",
    "up",
    [m - 3, m + 3],
    [3.6, 7.8],
    [58, 60.5],
    { cut: 1.4, skip: "<" },
  );
}
/** Shells go up to the gun behind it: a broad trunk with two armoured hatches. */
function hoist(pen: Pen, m: number) {
  pen.box(
    "fort.hoist",
    "plate",
    "secondary",
    "across",
    [m - HOIST, m + HOIST],
    [-9, -1],
    [-6, 41],
    { cut: 5, soft: HEAVY, skip: ">", skin: "rail" },
  );
  for (const s of [-1, 1])
    pen.box(
      "fort.rail",
      "plate",
      "primary",
      "across",
      s < 0 ? [m - 17, m - 12] : [m + 12, m + 17],
      [-14, -8],
      [-3, 38],
      { cut: 2, soft: HEAVY, skip: ">", skin: "plain" },
    );
  for (const k of [0, 1])
    pen.box(
      "fort.hatch",
      "service",
      k ? "accent" : "primary",
      "across",
      [m - 10.5, m + 10.5],
      [-12, -8],
      [0 + k * 19, 16 + k * 19],
      { cut: 2.6, soft: HEAVY, skip: ">", skin: k ? "lid" : "panel" },
    );
  pen.box(
    "fort.line",
    "light",
    "emit_a",
    "across",
    [m - 8, m + 8],
    [-9.4, -9],
    [16.8, 18.2],
    { skip: ">" },
  );
  for (const s of [-1, 1])
    pen.box(
      "fort.line",
      "light",
      "emit_b",
      "across",
      [m + s * 14.5 - 0.7, m + s * 14.5 + 0.7],
      [-14.4, -14],
      [22, 33],
      { skip: ">" },
    );
}
/** Tiers under the hull, each smaller than the one above, and a mast at the end. */
/** Also the middle of a station seen from below. */
export function keel(
  out: BuiltStructure,
  outline: readonly Pt2[],
  under: number,
) {
  const mid = [0, 1].map(
      (k) =>
        (Math.min(...outline.map((p) => p[k]!)) +
          Math.max(...outline.map((p) => p[k]!))) /
        2,
    ) as [number, number],
    pen = new Pen(out, "outside", { x: mid[0], y: mid[1], turn: 0 }),
    around = Math.min(...outline.map((p) => lengthOf(p, mid))) * TEXELS,
    tier = (
      part: string,
      slot: "primary" | "secondary" | "metal" | "accent",
      r: number,
      z: Range,
      skin = "plain",
    ) =>
      pen.box(part, "plate", slot, "up", [-r, r], [-r, r], z, {
        cut: r * 0.6,
        soft: HEAVY,
        skip: ">",
        skin,
      }),
    wide = Math.round(around * 0.66);
  tier("fort.keel", "secondary", wide, [under - 5, under + 9], "plate");
  tier("fort.keel", "primary", wide - 12, [under - 13, under - 5], "panel");
  tier("fort.keel", "accent", wide - 22, [under - 16, under - 13]);
  tier("fort.keel", "secondary", wide - 25, [under - 25, under - 16], "rail");
  tier("fort.mast", "metal", 5, [under - 46, under - 25]);
  tier("fort.mast", "secondary", 8, [under - 36, under - 31]);
  pen.box(
    "fort.beacon",
    "light",
    "emit_a",
    "up",
    [-3.4, 3.4],
    [-3.4, 3.4],
    [under - 49, under - 46],
    { cut: 1.8, skip: ">" },
  );
  // Jets that hold it in its place look down between the tiers.
  for (const [x, y] of [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as const) {
    const r = wide - 5.5;
    pen.box(
      "fort.jet",
      "service",
      "metal",
      "up",
      [x * r - 4, x * r + 4],
      [y * r - 4, y * r + 4],
      [under - 9, under - 5],
      { cut: 2.2, soft: EDGE, skip: ">", skin: "plain" },
    );
    pen.box(
      "fort.line",
      "light",
      "emit_b",
      "up",
      [x * r - 2.2, x * r + 2.2],
      [y * r - 2.2, y * r + 2.2],
      [under - 9.3, under - 9],
      { cut: 1.2, skip: ">" },
    );
  }
}
