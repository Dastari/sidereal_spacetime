/**
 * What a ship stands on: struts that fold away behind doors in the lower hull, and
 * stairs that slide out from under a person hatch (owner, 2026-12-26). The shapes are
 * layers like the hull, so they wear its paint, skins and lamps. A moving piece is
 * drawn in a frame of its own; `strutPose` and `stairsPose` say where each piece is.
 *
 * Frame of a place: along the hull line, across (minus is away from the ship), up.
 * Everything here is in texels.
 */
import {
  type StructureFrame,
  type StructureLayer,
  type StructureSlot,
} from "./layers";
import { type BuiltStructure, type Range, type StructureInput } from "./input";
import { insetOutline } from "./outline";
import { type Look, octagon, Pen } from "./pen";

type P2 = readonly [number, number];
export type P3 = readonly [number, number, number];
export type StrutSize = "S" | "M" | "L";
export interface StructureStrut {
  id: string;
  size: StrutSize;
  frame: StructureFrame;
  /** Under an engine pod, which ends higher than the hull: its underside. */
  pod?: number;
}
export interface StructureStairs {
  /** The door that they belong to. */
  door: string;
  /** Short and steep, for a hull of three or four metres. */
  steep: boolean;
  /** Middle of the door on the hull line. */
  frame: StructureFrame;
}
/** Origin and directions of a moving piece, in the frame of its place. */
export interface PiecePose {
  at: P3;
  x: P3;
  y: P3;
  z: P3;
}
export interface MovingPiece {
  name: string;
  layers: StructureLayer[];
}

/** Height of the ground under the deck datum when a ship stands, texels. */
export const GROUND = { large: -38, small: -24 } as const;
export const groundUnder = (small: boolean) =>
  small ? GROUND.small : GROUND.large;

interface Strut {
  ground: number;
  /** Half width of the housing, and its outline (across, up): down the outer side,
   * along the bottom, up the inner side. The doors lie on its second and third side. It
   * ends no lower than the hull: in flight all of it passes the sill of a hangar. */
  half: number;
  house: readonly [P2, P2, P2, P2, P2, P2];
  hinge: P2;
  /** Across, where the ankle stands. */
  out: number;
  /** How far the weight of the ship presses it in. */
  travel: number;
  sleeve: { r: number; long: number };
  rod: { r: number; long: number };
  /** Middles of its legs along the hull. */
  legs: readonly number[];
  /** Half sizes along and across, height, and how long its toes are. */
  foot: { u: number; v: number; high: number; toe: number };
  /** Where its two rams start: along, across, up. */
  ram: P3;
}
export const STRUTS: Record<StrutSize, Strut> = {
  S: {
    ground: GROUND.small,
    half: 10.5,
    house: [
      [-8.6, -3],
      [-8.6, -6.8],
      [-2.8, -12],
      [5.6, -12],
      [7.6, -10],
      [7.6, -3],
    ],
    hinge: [0.5, -6],
    out: -12,
    travel: 2,
    sleeve: { r: 3.2, long: 9 },
    rod: { r: 2.1, long: 11 },
    legs: [0],
    foot: { u: 4.8, v: 5.8, high: 3.6, toe: 4.4 },
    ram: [6, -1, -10.8],
  },
  M: {
    ground: GROUND.large,
    half: 17,
    house: [
      [-13.4, -6],
      [-13.4, -10.2],
      [-4.4, -16],
      [8, -16],
      [11.4, -13.4],
      [11.4, -6],
    ],
    hinge: [1, -10.5],
    out: -20,
    travel: 3.4,
    sleeve: { r: 5.4, long: 14.5 },
    rod: { r: 3.6, long: 17 },
    legs: [0],
    foot: { u: 7.8, v: 9.6, high: 6, toe: 7 },
    ram: [10.4, -1.5, -14.6],
  },
  L: {
    ground: GROUND.large,
    half: 25,
    house: [
      [-14, -6],
      [-14, -10.2],
      [-4.4, -16],
      [10, -16],
      [14, -13.4],
      [14, -6],
    ],
    hinge: [1.4, -10.5],
    out: -21.5,
    travel: 3.8,
    sleeve: { r: 5.8, long: 14.5 },
    rod: { r: 4, long: 17 },
    legs: [-8, 8],
    foot: { u: 14.6, v: 11, high: 6.6, toe: 7.4 },
    ram: [18.6, -1.5, -14.6],
  },
};

interface Stairs {
  ground: number;
  /** Half width over the rails. */
  half: number;
  /** How far the flat part stands out of the hull, and its height. */
  landing: number;
  top: number;
  steps: number;
  /** Slope, radians. */
  tilt: number;
  rail: number;
}
/** The flat part comes out under the sill; it is the first step down from the deck. */
export const stairsOf = (steep: boolean): Stairs =>
  steep
    ? {
        ground: GROUND.small,
        half: 11.4,
        landing: 9,
        top: -1,
        steps: 5,
        tilt: 0.99,
        rail: 12,
      }
    : {
        ground: GROUND.large,
        half: 12,
        landing: 13.5,
        top: -1,
        steps: 8,
        tilt: 0.82,
        rail: 14.5,
      };
/** Length of a step along the slope. */
const pitchOf = ({ top, ground, steps, tilt }: Stairs) =>
  (top - ground) / steps / Math.sin(tilt);
/** From the hull line to the foot of the stairs, texels. */
export const stairsReach = (steep: boolean) => {
  const s = stairsOf(steep);
  return s.landing + s.steps * pitchOf(s) * Math.cos(s.tilt);
};

const SOFT: [number, number] = [0.42, 0.45],
  FINE: [number, number] = [0.22, 0.24],
  AXIS: [P3, P3, P3] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
const empty = (): BuiltStructure => ({
  layers: [],
  lamps: [],
  runs: new Map(),
  walls: [],
  equipment: new Map(),
  signs: [],
  names: [],
});
/** Draws one moving piece in its own frame. */
class Draft {
  readonly out = empty();
  private readonly pen = new Pen(this.out, "outside", { x: 0, y: 0, turn: 0 });
  constructor(readonly fine: boolean) {}
  box(
    part: string,
    slot: StructureSlot,
    u: Range,
    v: Range,
    z: Range,
    look: Look & { cut?: number; axis?: "up" | "across" | "along" } = {},
  ) {
    const { axis = "up", ...rest } = look;
    this.pen.box(
      `gear.${part}`,
      slot.startsWith("emit") ? "light" : "leaf",
      slot,
      axis,
      u,
      v,
      z,
      this.fine ? rest : { ...rest, soft: undefined },
    );
  }
  /** Profile (across, up) along the hull. */
  strip(
    part: string,
    slot: StructureSlot,
    points: readonly P2[],
    u: Range,
    look: Look = {},
  ) {
    this.pen.prism(
      `gear.${part}`,
      slot.startsWith("emit") ? "light" : "leaf",
      slot,
      "along",
      points,
      u,
      this.fine ? look : { ...look, soft: undefined },
    );
  }
  /** A round bar along `z`. */
  bar(
    part: string,
    slot: StructureSlot,
    [u, v]: P2,
    r: number,
    z: Range,
    look: Look = {},
  ) {
    this.box(part, slot, [u - r, u + r], [v - r, v + r], z, {
      cut: r * 0.62,
      ...look,
    });
  }
}
/** A slab on the side p to q of a profile, from `a` to `b` before it. */
const slab = (
  [px, py]: P2,
  [qx, qy]: P2,
  a: number,
  b: number,
  from = 0,
  to = 1,
): P2[] => {
  const [dx, dy] = [qx - px, qy - py],
    l = Math.hypot(dx, dy),
    // The profile turns left, so its outside is on the right.
    [nx, ny] = [dy / l, -dx / l],
    at = (t: number, by: number): P2 => [
      px + dx * t + nx * by,
      py + dy * t + ny * by,
    ];
  return [at(from, b), at(to, b), at(to, a), at(from, a)];
};
const CHEEK = 2.6,
  /** How far the closed doors and what covers them stand out. */
  SHUT = 0.7,
  WELL = 0.85;

/** What is fixed to the hull: the housing with its doors shut. */
export function strutHousing(
  out: BuiltStructure,
  { size, frame, id, pod }: StructureStrut,
) {
  const { house, half } = STRUTS[size],
    pen = new Pen(out, "outside", frame, `gear:${id}`),
    [p0, p1, p2, p3, p4, p5] = house,
    inner = half - CHEEK,
    shape = [p0, p1, p2, p3, p4, p5];
  pen.prism(
    "gear.house",
    "plate",
    "secondary",
    "along",
    shape,
    [-inner, inner],
    {
      skip: "<>",
      skin: "plain",
    },
  );
  if (pod !== undefined) {
    // A pylon joins it to the pod.
    const [front, back] = [p0[0] + 1.6, p5[0] - 1];
    pen.box(
      "gear.pylon",
      "plate",
      "secondary",
      "along",
      [-half + 1.4, half - 1.4],
      [front, back],
      [p0[1] - 1, pod + 2.3],
      { soft: SOFT, cut: 2, skin: "plain" },
    );
    for (const s of [-1, 1])
      pen.box(
        "gear.pylon",
        "plate",
        "primary",
        "across",
        [s * half * 0.56 - half * 0.2, s * half * 0.56 + half * 0.2],
        [Math.round(front) - 2, Math.round(front) + 2],
        [Math.round(p0[1]) + 1, pod + 1],
        { soft: SOFT, cut: 1.5, skip: ">", skin: "plain" },
      );
  }
  // Two strong cheeks carry it.
  const low = size === "S" ? 1.5 : 0.8,
    wide = (by: number): P2[] => [
      [p0[0] - by, p0[1]],
      [p1[0] - by, p1[1] - by * 0.4],
      [p2[0] - by * 0.4, p2[1] - low],
      [p3[0] + by * 0.4, p3[1] - low],
      [p4[0] + by, p4[1] - by * 0.4],
      [p5[0] + by, p5[1]],
    ];
  for (const s of [-1, 1] as const) {
    // A hair wider than whole steps: the blocks beside it end on those.
    const u: Range = s < 0 ? [-half - 0.07, -inner] : [inner, half + 0.07];
    pen.prism("gear.cheek", "plate", "primary", "along", wide(1.5), u, {
      soft: SOFT,
      skin: "plain",
    });
    // A lamp in each, on the slope: it shows from the side and from below.
    pen.prism(
      "gear.line",
      "light",
      "emit_a",
      "along",
      slab(wide(1.5)[1]!, wide(1.5)[2]!, 0, 0.25, 0.3, 0.7),
      [(u[0] + u[1]) / 2 - 0.5, (u[0] + u[1]) / 2 + 0.5],
      { skip: "<>", hide: [1, 2, 3] },
    );
  }
  for (const s of [-1, 1] as const)
    doorLayers(pen, STRUTS[size], s, 0, SHUT, "service");
  lowerDoor(pen, STRUTS[size], 0, SHUT, "service");
}
/** One leaf of the door in the slope. `s`: the side of its hinge. */
function doorLayers(
  pen: Pen,
  { house, half }: Strut,
  s: -1 | 1,
  a: number,
  b: number,
  role: "service" | "leaf" = "leaf",
) {
  const w = half - CHEEK,
    u: Range = s < 0 ? [-w + 0.15, -0.12] : [0.12, w - 0.15],
    [p, q] = [house[1], house[2]];
  pen.prism(
    "gear.door",
    role,
    "primary",
    "along",
    slab(p, q, a, b, 0.02, 0.98),
    u,
    {
      soft: FINE,
      skin: "lid",
    },
  );
  // The faction's colour at the edge where the leaves meet.
  const edge: Range = s < 0 ? [-w * 0.3, -0.5] : [0.5, w * 0.3];
  pen.prism(
    "gear.mark",
    "paint",
    "accent",
    "along",
    slab(p, q, b, b + 0.05, 0.12, 0.88),
    edge,
    {
      skip: "<>",
      hide: [1, 2, 3],
      skin: "plain",
    },
  );
}
function lowerDoor(
  pen: Pen,
  { house, half }: Strut,
  a: number,
  b: number,
  role: "service" | "leaf" = "leaf",
) {
  const w = half - CHEEK;
  pen.prism(
    "gear.door",
    role,
    "primary",
    "along",
    slab(house[2], house[3], a, b, 0.02, 0.62),
    [-w + 0.15, w - 0.15],
    { soft: FINE, skin: "panel" },
  );
}
/** The moving pieces of a strut. */
export function strutPieces(size: StrutSize, fine = true): MovingPiece[] {
  const spec = STRUTS[size],
    { house, half, sleeve, rod, legs, foot, travel } = spec,
    w = half - CHEEK,
    pieces: MovingPiece[] = [],
    piece = (name: string, draw: (d: Draft) => void) => {
      const d = new Draft(fine);
      draw(d);
      pieces.push({ name, layers: d.out.layers });
    };
  piece("well", (d) => {
    // It lies over the shut doors of the hull: one looks into the dark.
    for (const [p, q, to] of [
      [house[1], house[2], 0.98],
      [house[2], house[3], 0.62],
    ] as const) {
      d.strip(
        "well",
        "dark",
        slab(p, q, WELL - 0.1, WELL, 0.02, to),
        [-w + 0.1, w - 0.1],
        { shade: 0.35, skin: "plain" },
      );
      if (!fine) continue;
      for (const k of [-0.62, -0.2, 0.2, 0.62])
        d.strip(
          "rib",
          "metal",
          slab(p, q, WELL, WELL + 0.3, 0.06, to - 0.04),
          [k * w - 0.4, k * w + 0.4],
          { shade: 0.45, skin: "plain" },
        );
    }
    for (const s of [-1, 1])
      d.strip(
        "line",
        "emit_b",
        slab(house[1], house[2], WELL, WELL + 0.35, 0.1, 0.16),
        [
          Math.min(s * w * 0.25, s * w * 0.8),
          Math.max(s * w * 0.25, s * w * 0.8),
        ],
      );
  });
  for (const s of [-1, 1] as const)
    piece(s < 0 ? "doorA" : "doorB", (d) => {
      const pen = new Pen(d.out, "outside", { x: 0, y: 0, turn: 0 });
      doorLayers(pen, spec, s, WELL + 0.4, WELL + 1.5);
      if (!fine) return;
      d.strip(
        "well",
        "secondary",
        slab(house[1], house[2], WELL + 0.3, WELL + 0.4, 0.05, 0.95),
        s < 0 ? [-w + 0.5, -0.5] : [0.5, w - 0.5],
        { skin: "plain" },
      );
      // Stiff ribs and a lamp on its inside.
      const [u0, u1] = s < 0 ? [-w + 1.2, -1.2] : [1.2, w - 1.2];
      for (const t of [0.24, 0.7])
        d.strip(
          "rib",
          "metal",
          slab(house[1], house[2], WELL - 0.1, WELL + 0.4, t, t + 0.1),
          [u0, u1],
          { shade: 0.8, skin: "plain" },
        );
      d.strip(
        "line",
        "emit_b",
        slab(house[1], house[2], WELL + 0.2, WELL + 0.4, 0.46, 0.56),
        [u0 + (u1 - u0) * 0.3, u0 + (u1 - u0) * 0.7],
      );
    });
  piece("doorC", (d) => {
    lowerDoor(
      new Pen(d.out, "outside", { x: 0, y: 0, turn: 0 }),
      spec,
      WELL + 0.4,
      WELL + 1.5,
    );
    d.strip(
      "well",
      "secondary",
      slab(house[2], house[3], WELL + 0.3, WELL + 0.4, 0.04, 0.6),
      [-w + 0.5, w - 0.5],
      { skin: "plain" },
    );
    if (fine)
      for (const k of [-0.5, 0, 0.5])
        d.strip(
          "rib",
          "metal",
          slab(house[2], house[3], WELL - 0.1, WELL + 0.4, 0.08, 0.56),
          [k * w - 0.5, k * w + 0.5],
          { shade: 0.8, skin: "plain" },
        );
  });
  // The sleeve: its root at 0, its mouth at `long`, its upper side towards +across.
  piece("sleeve", (d) => {
    const { r, long } = sleeve;
    for (const u of legs) {
      d.bar("sleeve", "secondary", [u, 0], r, [-1, long - r * 0.5], {
        soft: SOFT,
        skin: "plain",
      });
      d.bar(
        "collar",
        "metal",
        [u, 0],
        r * 1.16,
        [long - r * 0.55, long + 0.2],
        { soft: SOFT, skin: "plain" },
      );
      if (fine)
        d.bar(
          "collar",
          "metal",
          [u, 0],
          r * 1.1,
          [long * 0.3, long * 0.3 + r * 0.3],
          { soft: FINE, skin: "plain", shade: 0.8 },
        );
      // A shield of armour on the side that one sees.
      d.box(
        "shield",
        "primary",
        [u - r * 0.98, u + r * 0.98],
        [r * 0.86, r * 1.42],
        [long * 0.12, long * 0.84],
        { axis: "across", cut: r * 0.45, soft: SOFT, skin: "plain" },
      );
      d.box(
        "mark",
        "accent",
        [u - r * 0.99, u + r * 0.99],
        [r * 1.38, r * 1.46],
        [long * 0.6, long * 0.74],
        { axis: "across", skin: "plain" },
      );
      d.box(
        "line",
        "emit_a",
        [u - r * 0.16, u + r * 0.16],
        [r * 1.4, r * 1.52],
        [long * 0.2, long * 0.52],
        { axis: "across" },
      );
      if (fine)
        for (const s of [-1, 1])
          d.bar(
            "hose",
            "dark",
            [u + s * r * 0.92, r * 0.62],
            r * 0.17,
            [0, long * 0.92],
            { skin: "plain" },
          );
    }
    if (legs.length > 1) {
      const [a, b] = [legs[0]! + r * 0.9, legs[1]! - r * 0.9];
      d.box(
        "bridge",
        "metal",
        [a, b],
        [-r * 0.6, r * 0.6],
        [long * 0.34, long * 0.5],
        { soft: FINE, skin: "plain", shade: 0.75 },
      );
      d.box(
        "bridge",
        "accent",
        [a, b],
        [-r * 0.5, r * 0.8],
        [long * 0.7, long * 0.92],
        { soft: FINE, skin: "plain" },
      );
    }
  });
  // The rod: the ankle at 0, up into the sleeve.
  piece("rod", (d) => {
    const { r, long } = rod;
    for (const u of legs) {
      d.bar("rod", "metal", [u, 0], r, [0, long], {
        shade: 1.75,
        skin: "plain",
      });
      // A bellows where the weight goes in, and the yoke of the foot.
      if (fine)
        for (let k = 0; k < 3; k++)
          d.bar(
            "bellows",
            "dark",
            [u, 0],
            r * 1.34,
            [
              r * 1.7 + k * travel * 0.42,
              r * 1.7 + k * travel * 0.42 + travel * 0.28,
            ],
            { skin: "plain", shade: 1.5 },
          );
      d.bar("yoke", "secondary", [u, 0], r * 1.62, [-r * 0.35, r * 1.55], {
        soft: FINE,
        skin: "plain",
      });
      d.box(
        "yoke",
        "accent",
        [u - r * 1.05, u + r * 1.05],
        [r * 1.56, r * 1.68],
        [-r * 0.3, r * 1.1],
        { axis: "across", skin: "plain" },
      );
    }
  });
  // The foot: the ankle at 0, its sole at -`high`.
  piece("foot", (d) => {
    const { u, v, high } = foot;
    d.box("sole", "dark", [-u, u], [-v, v], [-high, -high * 0.68], {
      cut: u * 0.3,
      skin: "plain",
      shade: 1.3,
    });
    d.box(
      "foot",
      "primary",
      [-u * 0.92, u * 0.92],
      [-v * 0.92, v * 0.92],
      [-high * 0.68, -high * 0.18],
      { cut: u * 0.36, soft: [0.7, 0.75], skin: "plain" },
    );
    d.box(
      "toe",
      "secondary",
      [-u * 0.66, u * 0.66],
      [-v * 0.56, v * 0.56],
      [-high * 0.18, high * 0.12],
      { cut: u * 0.24, soft: SOFT, skin: "plain" },
    );
    d.box(
      "line",
      "emit_b",
      [-u * 0.5, u * 0.5],
      [-v * 0.95, -v * 0.9],
      [-high * 0.56, -high * 0.36],
      { axis: "across" },
    );
    if (fine)
      for (const s of [-1, 1])
        d.box(
          "mark",
          "accent",
          [-u * 0.62, u * 0.62],
          [
            Math.min(s * v * 0.64, s * v * 0.8),
            Math.max(s * v * 0.64, s * v * 0.8),
          ],
          [-high * 0.18, -high * 0.12],
          { skin: "plain" },
        );
  });
  for (const s of [-1, 1] as const)
    // A toe turns on the edge of the sole.
    piece(s < 0 ? "toeA" : "toeB", (d) => {
      const { v, high, toe } = foot,
        span = (a: number, b: number): Range => (s < 0 ? [-b, -a] : [a, b]);
      d.box(
        "sole",
        "dark",
        span(0.3, toe),
        [-v * 0.7, v * 0.7],
        [0, high * 0.26],
        { skin: "plain", shade: 1.3 },
      );
      d.box(
        "toe",
        "secondary",
        span(0.2, toe * 0.9),
        [-v * 0.64, v * 0.64],
        [high * 0.26, high * 0.56],
        { soft: SOFT, skin: "plain" },
      );
      d.box(
        "mark",
        "accent",
        span(toe * 0.55, toe * 0.78),
        [-v * 0.5, v * 0.5],
        [high * 0.56, high * 0.6],
        { skin: "plain" },
      );
    });
  const thin = sleeve.r * 0.42;
  piece("ram", (d) => {
    d.bar("ram", "secondary", [0, 0], thin, [0, sleeve.long * 0.72], {
      soft: FINE,
      skin: "plain",
    });
    d.bar(
      "collar",
      "metal",
      [0, 0],
      thin * 1.25,
      [sleeve.long * 0.64, sleeve.long * 0.74],
      { skin: "plain" },
    );
  });
  piece("ramRod", (d) => {
    d.bar("rod", "metal", [0, 0], thin * 0.58, [0, sleeve.long * 0.8], {
      shade: 1.75,
      skin: "plain",
    });
    d.box(
      "yoke",
      "dark",
      [-thin, thin],
      [-thin * 0.8, thin * 0.8],
      [-thin * 0.8, thin * 0.9],
      { skin: "plain" },
    );
  });
  return pieces;
}

/** Pieces of the stairs, all drawn as they lie flat under the deck. */
export function stairsPieces(steep: boolean, fine = true): MovingPiece[] {
  const s = stairsOf(steep),
    { half, landing, steps, rail } = s,
    pitch = pitchOf(s),
    long = steps * pitch,
    pieces: MovingPiece[] = [],
    piece = (name: string, draw: (d: Draft) => void) => {
      const d = new Draft(fine);
      draw(d);
      pieces.push({ name, layers: d.out.layers });
    },
    walk = half - 2.2;
  piece("slot", (d) => {
    d.box(
      "well",
      "dark",
      [-half - 0.4, half + 0.4],
      [-7.75, -7.6],
      [s.top - 4.6, s.top + 0.5],
      { axis: "across", shade: 0.35, skip: ">", skin: "plain" },
    );
  });
  // The flat part: its outer edge, where the stairs hang, at 0.
  piece("landing", (d) => {
    d.box("deck", "metal", [-walk, walk], [0.4, landing + 4], [-1.1, 0], {
      soft: FINE,
      skin: "tread",
    });
    d.box(
      "beam",
      "secondary",
      [-walk + 1, walk - 1],
      [1, landing + 4],
      [-3.4, -1.1],
      { skin: "plain" },
    );
    for (const k of [-1, 1] as const) {
      const u: Range = k < 0 ? [-half, -walk] : [walk, half];
      d.box("beam", "primary", u, [-1.2, landing + 4], [-3.8, 0.5], {
        soft: SOFT,
        axis: "along",
        cut: 0.8,
        skin: "plain",
      });
      d.box(
        "line",
        "emit_a",
        [(u[0] + u[1]) / 2 - 0.3, (u[0] + u[1]) / 2 + 0.3],
        [1, landing - 1],
        [0.5, 0.75],
      );
      d.bar("collar", "metal", [(u[0] + u[1]) / 2, -0.4], 0.9, [0.4, 1.6], {
        skin: "plain",
      });
    }
    d.box("mark", "accent", [-walk + 0.5, walk - 0.5], [0.5, 1.6], [0, 0.06], {
      skin: "plain",
    });
  });
  // Both side beams: the hinge at 0, down the slope along -across.
  piece("beams", (d) => {
    for (const k of [-1, 1] as const) {
      const u: Range = k < 0 ? [-half, -walk] : [walk, half];
      d.box("beam", "primary", u, [-long, -0.6], [-3.6, 0.6], {
        soft: SOFT,
        axis: "along",
        cut: 1,
        skin: "plain",
      });
      d.box(
        "mark",
        "accent",
        k < 0 ? [-half - 0.05, -half] : [half, half + 0.05],
        [-long * 0.92, -long * 0.6],
        [-2.4, -0.6],
        { axis: "along", skin: "plain" },
      );
      if (fine)
        d.box(
          "line",
          "emit_a",
          k < 0 ? [-half - 0.2, -half] : [half, half + 0.2],
          [-long * 0.54, -long * 0.08],
          [-1.8, -1.2],
          { axis: "along" },
        );
      // Rubber pads where it stands.
      d.box(
        "sole",
        "dark",
        [u[0] - 0.4, u[1] + 0.4],
        [-long - 0.9, -long + 1.4],
        [-3.4, 0.2],
        { skin: "plain", shade: 1.3 },
      );
    }
  });
  for (let k = 1; k < steps; k++)
    piece(`step${k}`, (d) => {
      // Its front edge at 0: level at any slope.
      d.box(
        "deck",
        "metal",
        [-walk + 0.1, walk - 0.1],
        [0, pitch * 1.02],
        [-1, 0],
        { soft: FINE, skin: "tread" },
      );
      d.box(
        "mark",
        "accent",
        [-walk + 0.6, walk - 0.6],
        [0.1, 0.8],
        [0, 0.06],
        { skin: "plain" },
      );
      d.box(
        "line",
        "emit_b",
        [-walk * 0.8, walk * 0.8],
        [-0.14, 0],
        [-0.75, -0.3],
        { axis: "across" },
      );
    });
  // A handrail with a light under it; three posts carry it.
  piece("rails", (d) => {
    for (const k of [-1, 1]) {
      const u = k * (half - 1.1);
      d.box(
        "rail",
        "metal",
        [u - 0.75, u + 0.75],
        [-long * 0.98, 1.4],
        [-0.6, 0.6],
        { soft: FINE, axis: "along", cut: 0.4, shade: 1.5, skin: "plain" },
      );
      d.box(
        "line",
        "emit_a",
        [u - 0.3, u + 0.3],
        [-long * 0.92, 0.6],
        [-0.85, -0.6],
      );
    }
  });
  for (let k = 0; k < 3; k++)
    piece(`posts${k}`, (d) => {
      for (const side of [-1, 1]) {
        d.bar("post", "secondary", [side * (half - 1.1), 0], 0.55, [0, rail], {
          skin: "plain",
        });
        if (fine)
          d.bar("collar", "metal", [side * (half - 1.1), 0], 0.95, [0, 1.6], {
            skin: "plain",
          });
      }
    });
  return pieces;
}
/** What is fixed under the door: the shut end of the stairs, between two lamps. */
export function stairsHousing(
  out: BuiltStructure,
  { steep, frame, door }: StructureStairs,
) {
  const { half, top } = stairsOf(steep),
    pen = new Pen(out, "outside", frame, `gear:${door}`),
    z: Range = [top - 4.6, top + 0.5];
  pen.box(
    "gear.cheek",
    "service",
    "secondary",
    "across",
    [-half - 3, half + 3],
    [-6.9, -3],
    [z[0] - 1, z[1] + 0.6],
    { soft: SOFT, cut: 1, skip: ">", skin: "plain" },
  );
  pen.box(
    "gear.door",
    "service",
    "primary",
    "across",
    [-half, half],
    [-7.4, -6],
    z,
    { soft: FINE, skip: ">", skin: "rail" },
  );
  pen.box(
    "gear.mark",
    "paint",
    "accent",
    "across",
    [-half * 0.4, half * 0.4],
    [-7.46, -7.4],
    [z[0] + 1.6, z[1] - 1.6],
    { skip: ">", skin: "plain" },
  );
  for (const s of [-1, 1])
    pen.box(
      "gear.line",
      "light",
      "emit_a",
      "across",
      [s * (half + 1.5) - 0.4, s * (half + 1.5) + 0.4],
      [-7.2, -6.9],
      [z[0] + 1, z[1] - 1],
      { skip: ">" },
    );
}

const add = (a: P3, b: P3, by = 1): P3 => [
    a[0] + b[0] * by,
    a[1] + b[1] * by,
    a[2] + b[2] * by,
  ],
  unit = (a: P3): P3 => {
    const l = Math.hypot(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  cross = (a: P3, b: P3): P3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  mix = (a: number, b: number, t: number) => a + (b - a) * t,
  /** 0 before `from`, 1 after `to`, soft at both ends. */
  step = (from: number, to: number, t: number) => {
    const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
    return x * x * (3 - 2 * x);
  };
const still = (at: P3): PiecePose => ({
  at,
  x: AXIS[0],
  y: AXIS[1],
  z: AXIS[2],
});
/** `v` turned about `axis`. */
function turned(v: P3, axis: P3, by: number): P3 {
  const [c, s] = [Math.cos(by), Math.sin(by)],
    dot = axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2];
  return add(
    add([v[0] * c, v[1] * c, v[2] * c], cross(axis, v), s),
    axis,
    dot * (1 - c),
  );
}
/** Turned about the line through `at` along `axis`. */
function hinged(at: P3, axis: P3, by: number): PiecePose {
  const a = unit(axis);
  return {
    at: add(at, turned([-at[0], -at[1], -at[2]], a, by)),
    x: turned(AXIS[0], a, by),
    y: turned(AXIS[1], a, by),
    z: turned(AXIS[2], a, by),
  };
}
/** A bar whose length runs along `z`. */
function pointing(at: P3, dir: P3): PiecePose {
  const z = unit(dir),
    x = unit(add(AXIS[0], z, -z[0]));
  return { at, x, y: cross(z, x), z };
}

/** Seconds that struts and stairs need to come out. */
export const STRUT_SECONDS = 2.4,
  STAIRS_SECONDS = 1.5;
/** How far the struts give way under the ship, seconds after they touch the ground: 0
 * without weight, 1 at rest; it swings a little. */
export const settle = (seconds: number) =>
  seconds <= 0
    ? 0
    : 1 -
      Math.exp(-3.4 * seconds) *
        (Math.cos(7.5 * seconds) + 0.45 * Math.sin(7.5 * seconds));

/** `out`: 0 behind its doors, 1 out. `load`: see `settle`. */
export function strutPose(
  size: StrutSize,
  out: number,
  load: number,
): Record<string, PiecePose> {
  const {
      house,
      half,
      hinge,
      out: away,
      ground,
      travel,
      sleeve,
      foot,
      ram,
    } = STRUTS[size],
    w = half - CHEEK,
    open = step(0, 0.32, out),
    push = step(0.2, 0.88, out),
    level = step(0.45, 0.74, out),
    toes = step(0.7, 0.97, out),
    root: P3 = [0, hinge[0], hinge[1]],
    // The ankle stays where it stands; the hull comes down to it.
    stood: P3 = [0, away, ground + foot.high - travel * (1 - load)],
    dir = unit(add(stood, root, -1)),
    far = Math.hypot(...add(stood, root, -1)),
    reach = mix(sleeve.r * 0.4, far, push),
    ankle = add(root, dir, reach),
    slope = unit([0, house[2][0] - house[1][0], house[2][1] - house[1][1]]),
    normal: P3 = [0, slope[2], -slope[1]],
    corner = add([0, house[1][0], house[1][1]], normal, WELL + 1),
    poses: Record<string, PiecePose> = {
      well: still([0, 0, 0]),
      doorA: hinged([-w, corner[1], corner[2]], slope, open * 2.6),
      doorB: hinged([w, corner[1], corner[2]], slope, -open * 2.6),
      // The lower door hangs on its inner edge.
      doorC: hinged(
        [0, mix(house[2][0], house[3][0], 0.62), house[2][1] - WELL - 1],
        AXIS[0],
        open * 1.25,
      ),
      sleeve: pointing(
        add(root, dir, Math.min(reach - 1.2, sleeve.long) - sleeve.long),
        dir,
      ),
      rod: pointing(ankle, [-dir[0], -dir[1], -dir[2]]),
    };
  // The rod runs upwards from the foot; its upper side is that of the sleeve.
  poses.rod = { ...poses.rod!, y: poses.sleeve!.y, x: [-1, 0, 0] };
  // Folded, the sole looks along the leg; then it turns flat.
  const lean = (1 - level) * (Math.atan2(dir[1], -dir[2]) || 0),
    base = hinged([0, 0, 0], AXIS[0], lean);
  poses.foot = { ...base, at: ankle };
  for (const s of [-1, 1] as const) {
    poses[s < 0 ? "toeA" : "toeB"] = {
      at: add(add(ankle, base.x, s * foot.u), base.z, -foot.high),
      x: turned(base.x, base.y, -s * (1 - toes) * 1.45),
      y: base.y,
      z: turned(base.z, base.y, -s * (1 - toes) * 1.45),
    };
    const from: P3 = [s * ram[0], ram[1], ram[2]],
      to = add(add(ankle, dir, -foot.high * 0.9), AXIS[0], s * foot.u * 0.5);
    poses[s < 0 ? "ramA" : "ramB"] = pointing(from, add(to, from, -1));
    poses[s < 0 ? "ramRodA" : "ramRodB"] = pointing(to, add(from, to, -1));
  }
  return poses;
}
/** `out`: 0 under the deck, 1 down. It leaves as a flat gangway, then its end sinks and it
 * is a flight of stairs; every step stays level all the time. `sink`: how far the hull still
 * stands above its place, texels. */
export function stairsPose(
  steep: boolean,
  out: number,
): Record<string, PiecePose> {
  const s = stairsOf(steep),
    pitch = pitchOf(s),
    long = s.steps * pitch,
    slid = step(0, 0.48, out),
    tilt = s.tilt * step(0.42, 0.86, out),
    up = step(0.62, 1, out),
    // The end of the flat stairs lies behind the shut lid.
    y = mix(-6 + long, -s.landing, slid),
    hinge: P3 = [0, y, s.top],
    down: P3 = [0, -Math.cos(tilt), -Math.sin(tilt)],
    above: P3 = [0, -Math.sin(tilt), Math.cos(tilt)],
    slope: PiecePose = {
      at: hinge,
      x: AXIS[0],
      y: [0, -down[1], -down[2]],
      z: above,
    },
    // A post lies along the beam, back towards the hinge, and stands up.
    lying = Math.PI - tilt,
    angle = mix(lying, Math.PI / 2, up),
    post: P3 = [0, -Math.cos(angle), Math.sin(angle)],
    poses: Record<string, PiecePose> = {
      slot: still([0, 0, 0]),
      landing: still(hinge),
      beams: slope,
    };
  poses.rails = {
    ...slope,
    at: add(add(hinge, post, s.rail), above, (1 - up) * 1.2),
  };
  for (let k = 1; k < s.steps; k++)
    poses[`step${k}`] = still(add(hinge, down, k * pitch));
  for (let k = 0; k < 3; k++)
    poses[`posts${k}`] = {
      at: add(hinge, down, long * [0.04, 0.48, 0.92][k]!),
      x: AXIS[0],
      y: cross(post, AXIS[0]),
      z: post,
    };
  return poses;
}
/** Which piece a pose belongs to: both rams are one shape. */
export const pieceOf = (name: string) =>
  name.replace(/^(ram|ramRod)[AB]$/, "$1");

/** The underside of the hull, closed between its keels. Only a ship that stands high
 * shows it. */
export function underside(
  out: BuiltStructure,
  { volumes, belly = 0 }: Pick<StructureInput, "volumes" | "belly">,
) {
  const main = volumes.find(({ rooms }) => rooms);
  if (!main || !belly) return;
  const [bottom] = main.z,
    foot = Math.round(bottom - belly * 0.82);
  const pen = new Pen(out, "outside", { x: 0, y: 0, turn: 0 });
  for (const loop of insetOutline(main.outline, 10))
    // It stands a little lower than the lower hull round it. Flush with it, its edge
    // was a dotted line of light: one saw through the crack.
    pen.prism(
      "hull.keel",
      "plate",
      "secondary",
      "up",
      loop,
      [foot - 0.4, foot + 2],
      { skip: ">", skin: "deck" },
    );
}
