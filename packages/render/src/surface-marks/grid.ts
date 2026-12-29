/**
 * (#3024) All marks of a picture as one small list of numbers for the shader: a grid of half metres says which marks
 * lie near a place. Worked out anew only when a mark comes or goes, never for each frame.
 */
import { ToHalfFloat } from "@babylonjs/core/Misc/textureTools";
import { SURFACE_MATERIALS } from "@sidereal/content/surface-materials";
import {
  MARKED,
  markSet,
  VARIANTS,
  type MarkedMaterial,
  type MarkFace,
} from "./looks";

/** Ships and stations with marks at the same time. */
export const FRAMES = 4;
export const CELL_M = 0.5;
export const HEAD_BITS = 13,
  HEADS = 1 << HEAD_BITS;
/** The most marks that are looked at for one place: three shotgun hits on one spot. */
export const LISTED = 24;
export const WIDE = 256,
  TALL = 160;
/** A surface that lies so far before or behind a mark still carries it: panels stand off the line of their wall. */
export const REACH_M = 0.2;
export const LOOKS_AT = HEADS,
  OWN_AT = HEADS + 160,
  POOL_AT = HEADS + WIDE;
const POOL = (WIDE * TALL - POOL_AT) / 4;
/** The most marks that are drawn; the newest win. */
export const MARKS_DRAWN = 400;

/** One mark in the metres of its ship or station: x, up, and -y of the deck. */
export interface GridMark {
  /** 0 to `FRAMES` - 1. */
  frame: number;
  at: readonly [number, number, number];
  normal: readonly [number, number, number];
  face: MarkFace;
  /** Seconds on the clock of the shader. */
  coldAt: number;
  endsAt: number;
  reachM?: number;
}
export interface MarkGrid {
  texels: Uint16Array;
  /** Around all marks of each frame: low x, y, z and high x, y, z. */
  boxes: (readonly number[] | undefined)[];
  /** Marks that found no place, for a test. */
  left: number;
}
/** Frames share one grid, each a few hundred cells higher than the one before. */
export const frameLift = (frame: number) => frame * 400;

const slots = (x: number, y: number, z: number) => {
  const h =
    Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  return [h & (HEADS - 1), (h >> HEAD_BITS) & (HEADS - 1)] as const;
};

export function lookRows() {
  return MARKED.flatMap((id) => {
    const { under, inside, halo, depth, turn } = markSet(id);
    return [
      ...[...(under.colour ?? [-1, -1, -1]), under.metal],
      ...[...inside.colour, inside.from],
      ...[...halo.colour, halo.strength],
      ...[halo.reach, under.rough, depth, turn === "any" ? 0 : 1],
    ];
  });
}

/** `marks`: the newest last. */
export function markGrid(marks: readonly GridMark[]): MarkGrid {
  const out = new Uint16Array(WIDE * TALL * 4),
    put = (texel: number, values: readonly number[]) => {
      for (let i = 0; i < values.length; i++)
        out[texel * 4 + i] = ToHalfFloat(values[i]!);
    },
    cells = new Map<
      string,
      { key: [number, number, number]; marks: GridMark[] }
    >(),
    boxes: number[][] = [];
  put(LOOKS_AT, lookRows());
  // The one surface material knows for each pixel what it is made of: which set that is.
  SURFACE_MATERIALS.forEach(({ id }, row) =>
    put(OWN_AT + row, [MARKED.indexOf(id as MarkedMaterial)]),
  );
  for (let i = 0; i < HEADS; i++) out[i * 4 + 3] = ToHalfFloat(-1);
  let left = 0;
  const gone = new Set<GridMark>();
  for (const mark of marks.slice(-MARKS_DRAWN)) {
    const { at, normal, frame, reachM = REACH_M } = mark,
      r = mark.face.radiusM,
      box = (boxes[frame] ??= [
        Infinity,
        Infinity,
        Infinity,
        -Infinity,
        -Infinity,
        -Infinity,
      ]),
      from: number[] = [],
      to: number[] = [];
    for (let k = 0; k < 3; k++) {
      // A disc that stands across an axis is thin along it.
      const half =
        r * Math.sqrt(Math.max(0, 1 - normal[k]! ** 2)) +
        Math.abs(normal[k]!) * reachM +
        0.03;
      box[k] = Math.min(box[k]!, at[k]! - half);
      box[k + 3] = Math.max(box[k + 3]!, at[k]! + half);
      from.push(Math.floor((at[k]! - half) / CELL_M));
      to.push(Math.floor((at[k]! + half) / CELL_M));
    }
    for (let x = from[0]!; x <= to[0]!; x++)
      for (let y = from[1]!; y <= to[1]!; y++)
        for (let z = from[2]!; z <= to[2]!; z++) {
          const key: [number, number, number] = [x, y + frameLift(frame), z],
            name = key.join(),
            cell = cells.get(name);
          if (!cell) cells.set(name, { key, marks: [mark] });
          else {
            cell.marks.push(mark);
            const kept = cell.marks.filter((m) => !gone.has(m));
            // The oldest goes as a whole: it would be cut in half at the border of the cell.
            if (kept.length > LISTED) gone.add(kept[0]!);
          }
        }
  }
  // Every cell has two places it may stand in; whoever comes second pushes the first to its other one.
  const heads: (
    { key: [number, number, number]; first: number } | undefined
  )[] = [];
  let first = 0;
  for (const { key, marks: all } of cells.values()) {
    const near = all.filter((m) => !gone.has(m));
    if (!near.length) continue;
    if (first + near.length > POOL) {
      left += near.length;
      continue;
    }
    near.forEach(({ at, normal, face, coldAt, endsAt, reachM }, i) => {
      const middle = [key[0], key[1] - frameLift(near[i]!.frame), key[2]].map(
          (c) => (c + 0.5) * CELL_M,
        ),
        last = i === near.length - 1;
      put(POOL_AT + (first + i) * 4, [
        ...at.map((v, k) => v - middle[k]!),
        last ? -face.radiusM : face.radiusM,
        ...normal,
        face.roll,
        face.set * VARIANTS + face.variant,
        face.depthM,
        reachM ?? REACH_M,
        face.soot,
        coldAt,
        face.coolS ? 1 / face.coolS : 0,
        endsAt,
        0,
      ]);
    });
    let moving: (typeof heads)[number] = { key, first },
      slot = slots(...key)[0]!;
    for (let tries = 0; moving && tries < 64; tries++) {
      const there: (typeof heads)[number] = heads[slot];
      heads[slot] = moving;
      moving = there;
      if (moving) {
        const [a, b]: readonly [number, number] = slots(...moving.key);
        slot = slot === a ? b : a;
      }
    }
    if (moving) left++;
    first += near.length;
    // Half floats know only every second whole number above 2048, and every fourth above 4096.
    const whole = first > 4096 ? 4 : first > 2048 ? 2 : 1;
    first = Math.ceil(first / whole) * whole;
  }
  heads.forEach((head, i) => head && put(i, [...head.key, head.first]));
  return { texels: out, boxes, left: left + gone.size };
}
