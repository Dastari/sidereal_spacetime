/** Draws layers into the frame of one wall, floor or roof. */
import {
  TEXELS,
  toPlan,
  type Pt2,
  type StructureFrame,
  type StructureLayer,
  type StructureRole,
  type StructureSlot,
} from "./layers";
import { type BuiltStructure, type Range } from "./input";

export interface Look {
  shade?: number;
  soft?: [number, number];
  skip?: string;
  glow?: false;
  hide?: readonly number[];
  skin?: string;
  sunk?: number;
  box?: readonly [number, number, number, number];
  within?: readonly [number, number, number, number];
  turned?: boolean;
}
/** Draws into one frame. */
export class Pen {
  constructor(
    readonly out: BuiltStructure,
    readonly zone: string,
    readonly frame: StructureFrame,
    readonly run?: string,
    /** Armour before the hull line stands out by this share, on a small hull. */
    readonly depth = 1,
  ) {}
  /** (across) a place before the hull line, as deep as this pen draws it. */
  before(across: number) {
    return across < 0 ? across * this.depth : across;
  }
  prism(
    part: string,
    role: StructureRole,
    slot: StructureSlot,
    axis: StructureLayer["axis"],
    shape: readonly Pt2[],
    [start, end]: Range,
    look: Look = {},
  ) {
    const plain = this.depth === 1,
      points = plain
        ? shape
        : axis === "up"
          ? shape.map(([u, v]): Pt2 => [u, this.before(v)])
          : axis === "along"
            ? shape.map(([v, z]): Pt2 => [this.before(v), z])
            : shape,
      [from, to] =
        plain || axis !== "across"
          ? [start, end]
          : [this.before(start), this.before(end)];
    if (!(from < to)) return;
    // Cells are whole. A hair more or less is only drawn.
    const whole =
        axis === "along" || ["paint", "leaf", "light"].includes(role)
          ? ([from, to] as const)
          : ([Math.round(from), Math.round(to)] as const),
      proud = [from - whole[0], to - whole[1]] as const;
    this.out.layers.push({
      part,
      role,
      slot,
      zone: this.zone,
      ...(this.run && { run: this.run }),
      frame: this.frame,
      axis,
      points,
      from: whole[0],
      to: whole[1],
      ...(proud.some((by) => Math.abs(by) > 1e-6) && { proud }),
      ...look,
    });
  }
  /** A box that shows its face in the direction of `axis`. */
  box(
    part: string,
    role: StructureRole,
    slot: StructureSlot,
    axis: StructureLayer["axis"],
    along: Range,
    across: Range,
    up: Range,
    look: Look & { cut?: number } = {},
  ) {
    const { cut = 0, ...rest } = look,
      [u, v, t] =
        axis === "up"
          ? [along, across, up]
          : axis === "across"
            ? [along, up, across]
            : [across, up, along];
    if (u[0] >= u[1] || v[0] >= v[1]) return;
    this.prism(part, role, slot, axis, octagon(u, v, cut), t, rest);
  }
  /** A strip along the frame. `ends`: how it meets its neighbours, see `mitre`. */
  strip(
    part: string,
    role: StructureRole,
    slot: StructureSlot,
    points: readonly Pt2[],
    along: Range,
    ends: Range,
    look: Look = {},
  ) {
    if (!(along[0] < along[1])) return;
    this.prism(part, role, slot, "along", points, along, {
      skip: "<>",
      ...look,
    });
    if (ends[0] || ends[1]) {
      const layer = this.out.layers.pop()!;
      const len = layer.to - layer.from;
      let [m0, m1] = ends;
      if (len > 0) {
        let maxPos = 0;
        let minNeg = 0;
        for (const [a] of layer.points) {
          if (a > maxPos) maxPos = a;
          if (a < minNeg) minNeg = a;
        }
        const diff = m0 - m1;
        const limit = len * 0.98;
        if (diff > 0 && maxPos * diff > limit) {
          const s = limit / (maxPos * diff);
          m0 *= s;
          m1 *= s;
        } else if (diff < 0 && minNeg * diff > limit) {
          const s = limit / (minNeg * diff);
          m0 *= s;
          m1 *= s;
        }
      }
      this.out.layers.push({ ...layer, mitre: [m0, m1] });
    }
  }
  /** Screws in the corners of a plate. Paint, two triangles each. */
  screws(
    axis: "up" | "across",
    [u0, u1]: Range,
    [v0, v1]: Range,
    /** The face they sit on, and the direction it looks to. */
    at: number,
    out: 1 | -1 = 1,
    inset = 3,
  ) {
    if (u1 - u0 < 14 || v1 - v0 < 9) return;
    for (const u of [u0 + inset, u1 - inset])
      for (const v of [v0 + inset, v1 - inset])
        this.prism(
          "screw",
          "paint",
          "dark",
          axis,
          octagon([u - 0.35, u + 0.35], [v - 0.35, v + 0.35], 0),
          out > 0 ? [at, at + 0.04] : [at - 0.04, at],
          { skip: out > 0 ? "<|" : ">|", shade: 1.6 },
        );
  }
  lamp(
    along: number,
    across: number,
    up: number,
    watts: number,
    slot: "emit_a" | "emit_b",
  ) {
    this.out.lamps.push({
      zone: this.zone,
      at: [...toPlan(this.frame, along, across), up / TEXELS],
      watts,
      slot,
    });
  }
}
/** How far the armour of a hull stands out, as a share of the usual. */
export const depthOf = ({ small }: { small?: boolean }) => (small ? 0.68 : 1);
/** A rectangle, with its corners cut off by `cut` or by a third of its size. */
export const octagon = ([a, b]: Range, [c, d]: Range, most: number): Pt2[] => {
  const cut = Math.min(most, (b - a) / 3, (d - c) / 3);
  return cut > 0
    ? [
        [a + cut, c],
        [b - cut, c],
        [b, c + cut],
        [b, d - cut],
        [b - cut, d],
        [a + cut, d],
        [a, d - cut],
        [a, c + cut],
      ]
    : [
        [a, c],
        [b, c],
        [b, d],
        [a, d],
      ];
};
/** Outlines of strips, (across, up). */
export const rectangle = (across: Range, up: Range) => octagon(across, up, 0),
  bevelled = (across: Range, up: Range) => octagon(across, up, 0.45);
export const turnOf = (a: Pt2, b: Pt2) => Math.atan2(b[1] - a[1], b[0] - a[0]),
  lengthOf = (a: Pt2, b: Pt2) => Math.hypot(b[0] - a[0], b[1] - a[1]),
  frameOf = (a: Pt2, b: Pt2): StructureFrame => ({
    x: a[0],
    y: a[1],
    turn: turnOf(a, b),
  }),
  /** The same wall from its other side. */
  behind = (a: Pt2, b: Pt2) => frameOf(b, a);
export const pointAt = (
  frame: StructureFrame,
  along: number,
  across: number,
) => {
  const [x, y] = toPlan(frame, along, across);
  return { x, y };
};
export const EDGE: [number, number] = [0.42, 0.45],
  FACE: [number, number] = [0.6, 0.8];
