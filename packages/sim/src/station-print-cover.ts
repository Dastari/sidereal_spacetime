import type { StationFurnish } from "@sidereal/content/station-furnish";
import type {
  StationPlan,
  StationPoint,
  StationRoom,
} from "@sidereal/content/station-plan";
import type { StationSign } from "@sidereal/content/station-wayfinding";
import type { WallPrint } from "./station-wall-signs";
import { overheadBox, signHalfDepth } from "./station-sign-shadow";
import { stationFixtureSize } from "./station-structure";

/**
 * How much of the large print on a wall something in the room covers, as one
 * sees it on the way in, from the middle of the room and from close by.
 * A guide sign that hangs over the way or a tank hides what stands behind it
 * for the camera, not only what it touches.
 */

/** Something solid: middle, turn, half width, half depth, underside and top. */
export type Cover = readonly [
  x: number,
  y: number,
  turnRad: number,
  halfWidth: number,
  halfDepth: number,
  bottom: number,
  top: number,
];
type Eye = readonly [x: number, y: number];

/** The deck camera at its normal distance looks north and down at 35.26 degrees. */
const FAR = { south: 47 * Math.sqrt(2 / 3), up: 0.8 + 47 / Math.sqrt(3) };
/** Half of what a 16:9 picture shows around the player, in metres on the screen. */
const SCREEN = { x: 19, y: 11 } as const;
/** Lower than this nothing reaches the letters. */
const LOW_M = 1.2;
/** From the middle of the wall to the letters. */
const FACE_M = 0.18;

/** Crowns of small trees, of which the list of solid things has only the stem,
 * and the large screens on the walls, which stop nobody. */
const NOT_SOLID: Readonly<
  Record<
    string,
    readonly [
      halfWidth: number,
      halfDepth: number,
      out: number,
      bottom: number,
      top: number,
    ]
  >
> = {
  "tree.small": [0.85, 0.85, 0, 1.2, 2.9],
  "chart.orbit": [2.01, 0.12, -0.17, 0.36, 3.17],
  "screen.wall.4": [2.01, 0.08, -0.17, 0.36, 3.17],
  "screen.wall.2": [1.21, 0.08, -0.17, 0.36, 2.77],
};

/** Everything in a room that can stand before a print. */
export function printCovers(
  plan: StationPlan,
  signs: readonly StationSign[],
  room: StationRoom,
  furnish?: StationFurnish,
): Cover[] {
  const out: Cover[] = [];
  const box = (rect: readonly number[], bottom: number, top: number) =>
    out.push([
      (rect[0]! + rect[2]!) / 2,
      (rect[1]! + rect[3]!) / 2,
      0,
      (rect[2]! - rect[0]!) / 2,
      (rect[3]! - rect[1]!) / 2,
      bottom,
      top,
    ]);
  for (const [x0, y0, x1, y1, top] of furnish?.high[room.id] ?? [])
    box([x0, y0, x1, y1], 0, top);
  for (const [x, y, w, d, top, turn = 0] of furnish?.blockers[room.id] ?? [])
    if (top > LOW_M)
      out.push([x, y, (turn * Math.PI) / 180, w / 2, d / 2, 0, top]);
  for (const [piece, x, y, z, turnDeg] of furnish?.rooms[room.id] ?? [])
    if (Object.hasOwn(NOT_SOLID, piece)) {
      const [hw, hd, to, bottom, top] = NOT_SOLID[piece]!,
        turn = (turnDeg * Math.PI) / 180;
      out.push([
        x - Math.sin(turn) * to,
        y + Math.cos(turn) * to,
        turn,
        hw,
        hd,
        z + bottom,
        z + top,
      ]);
    }
  for (const f of plan.fixtures) {
    const size = f.room === room.id ? stationFixtureSize(f) : undefined,
      up = f.raisedM ?? 0;
    if (size && size[2] + up > LOW_M)
      out.push([
        f.at[0],
        f.at[1],
        ((f.rotationDeg ?? 0) * Math.PI) / 180,
        size[0] / 2,
        size[1] / 2,
        up,
        up + size[2],
      ]);
  }
  for (const sign of signs.flatMap((s) => (s.second ? [s, s.second] : [s]))) {
    if (sign.room !== room.id) continue;
    const { at, width, height, bottom } = overheadBox(sign, room.rect, true),
      deep = signHalfDepth(height);
    out.push([
      ...at,
      ((sign.across[0] % 2) * Math.PI) / 2,
      width / 2,
      deep,
      bottom,
      bottom + height,
    ]);
  }
  return out;
}

/** Where people stand when they look for the name of a room. */
export function printEyes(plan: StationPlan, room: StationRoom): Eye[] {
  const [x0, y0, x1, y1] = room.rect;
  const inside = ([x, y]: StationPoint): Eye => [
    Math.min(x1 - 1.2, Math.max(x0 + 1.2, x)),
    Math.min(y1 - 1.2, Math.max(y0 + 1.2, y)),
  ];
  return [
    [(x0 + x1) / 2, (y0 + y1) / 2],
    ...plan.doors
      .filter((d) => d.a === room.id || d.b === room.id)
      .map(({ at }) => inside(at)),
  ];
}

/** Precomputed trig & bounds per Cover array: 8 f64s per cover `[x, y, cos, sin, hw, hd, bottom, top]`. */
const packedCovers = new WeakMap<readonly Cover[], Float64Array>();
function packCovers(covers: readonly Cover[]): Float64Array {
  let packed = packedCovers.get(covers);
  if (packed) return packed;
  packed = new Float64Array(covers.length * 8);
  for (let i = 0, o = 0; i < covers.length; i++, o += 8) {
    const c = covers[i]!;
    packed[o] = c[0];
    packed[o + 1] = c[1];
    packed[o + 2] = Math.cos(c[2]);
    packed[o + 3] = Math.sin(c[2]);
    packed[o + 4] = c[3];
    packed[o + 5] = c[4];
    packed[o + 6] = c[5];
    packed[o + 7] = c[6];
  }
  packedCovers.set(covers, packed);
  return packed;
}

function crossesPacked(
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  toX: number,
  toY: number,
  toZ: number,
  packed: Float64Array,
  o: number,
): boolean {
  let lo = 0,
    hi = 0.9995;
  const bottom = packed[o + 6]!,
    top = packed[o + 7]!;
  const dz = toZ - eyeZ;
  if (Math.abs(dz) < 1e-9) {
    if (!(eyeZ > bottom && eyeZ < top)) return false;
  } else {
    const p = (bottom - eyeZ) / dz,
      q = (top - eyeZ) / dz;
    const min = p < q ? p : q,
      max = p < q ? q : p;
    if (min > lo) lo = min;
    if (max < hi) hi = max;
    if (!(hi > lo)) return false;
  }
  const cx = packed[o]!,
    cy = packed[o + 1]!,
    cos = packed[o + 2]!,
    sin = packed[o + 3]!;
  const ex = eyeX - cx,
    ey = eyeY - cy,
    tx = toX - cx,
    ty = toY - cy;
  const u0 = ex * cos + ey * sin,
    u1 = tx * cos + ty * sin,
    hw = packed[o + 4]!,
    du = u1 - u0;
  if (Math.abs(du) < 1e-9) {
    if (!(u0 > -hw && u0 < hw)) return false;
  } else {
    const p = (-hw - u0) / du,
      q = (hw - u0) / du;
    const min = p < q ? p : q,
      max = p < q ? q : p;
    if (min > lo) lo = min;
    if (max < hi) hi = max;
    if (!(hi > lo)) return false;
  }
  const v0 = ey * cos - ex * sin,
    v1 = ty * cos - tx * sin,
    hd = packed[o + 5]!,
    dv = v1 - v0;
  if (Math.abs(dv) < 1e-9) {
    return v0 > -hd && v0 < hd;
  }
  const p = (-hd - v0) / dv,
    q = (hd - v0) / dv;
  const min = p < q ? p : q,
    max = p < q ? q : p;
  if (min > lo) lo = min;
  if (max < hi) hi = max;
  return hi > lo;
}

/** Part of a print that is covered, 0 to 1: of its code or name, whichever is
 * worse, on average over the places it is read from. The rows are heights above
 * the floor. A south wall shows its back and has nothing to cover. */
export function printCovered(
  { at, facing, width }: Pick<WallPrint, "at" | "facing" | "width">,
  rows: readonly number[],
  covers: readonly Cover[],
  eyes: readonly Eye[],
) {
  if (facing === 2) return 0;
  if (!covers.length || !rows.length) return 0;
  const u = facing % 2;
  const packed = packCovers(covers);
  const packedLen = packed.length;
  const faceOff = facing === 3 ? FACE_M : -FACE_M;
  const nearX = u === 0 ? at[0] : at[0] + (facing === 3 ? 4 : -4);
  const nearY = u === 0 ? at[1] + (facing === 3 ? 4 : -4) : at[1];
  const baseX = u === 0 ? at[0] : at[0] + faceOff;
  const baseY = u === 0 ? at[1] + faceOff : at[1];
  let sum = 0,
    seen = 0;
  const totalEyes = 2 + eyes.length;
  for (let ei = 0; ei < totalEyes; ei++) {
    const x = ei < 2 ? nearX : eyes[ei - 2]![0]!;
    const y = ei < 2 ? nearY : eyes[ei - 2]![1]!;
    if (
      Math.abs(at[0] - x) > SCREEN.x ||
      Math.abs((at[1] - y) * 0.577 + 1.4) > SCREEN.y
    )
      continue;
    const eyeX = x,
      eyeY = y - FAR.south,
      eyeZ = FAR.up;
    seen++;
    let worstRow = 0;
    for (let ri = 0; ri < rows.length; ri++) {
      const z = rows[ri]!;
      let hidden = 0;
      for (let i = 0; i < 16; i++) {
        const off = ((i + 0.5) / 16 - 0.5) * width;
        const toX = u === 0 ? baseX + off : baseX;
        const toY = u === 0 ? baseY : baseY + off;
        for (let o = 0; o < packedLen; o += 8) {
          if (crossesPacked(eyeX, eyeY, eyeZ, toX, toY, z, packed, o)) {
            hidden++;
            break;
          }
        }
      }
      const frac = hidden / 16;
      if (frac > worstRow) worstRow = frac;
    }
    sum += worstRow;
  }
  return seen ? sum / seen : 0;
}
