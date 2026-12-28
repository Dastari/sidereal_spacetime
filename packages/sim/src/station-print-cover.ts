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

const crosses = (
  eye: readonly number[],
  to: readonly number[],
  [x, y, turn, hw, hd, bottom, top]: Cover,
) => {
  const c = Math.cos(turn),
    s = Math.sin(turn);
  let lo = 0,
    hi = 0.9995;
  const between = (from: number, end: number, a: number, b: number) => {
    const d = end - from;
    if (Math.abs(d) < 1e-9) return from > a && from < b;
    const [p, q] = [(a - from) / d, (b - from) / d];
    lo = Math.max(lo, Math.min(p, q));
    hi = Math.min(hi, Math.max(p, q));
    return hi > lo;
  };
  const [ex, ey, tx, ty] = [eye[0]! - x, eye[1]! - y, to[0]! - x, to[1]! - y];
  return (
    between(eye[2]!, to[2]!, bottom, top) &&
    between(ex * c + ey * s, tx * c + ty * s, -hw, hw) &&
    between(ey * c - ex * s, ty * c - tx * s, -hd, hd)
  );
};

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
  const u = facing % 2;
  // From close by, straight in front.
  const near: [number, number] = [at[0], at[1]];
  near[1 - u]! += facing === 3 ? 4 : -4;
  let sum = 0,
    seen = 0;
  for (const [x, y] of [near, near, ...eyes]) {
    if (
      Math.abs(at[0] - x!) > SCREEN.x ||
      Math.abs((at[1] - y!) * 0.577 + 1.4) > SCREEN.y
    )
      continue;
    const eye = [x!, y! - FAR.south, FAR.up];
    seen++;
    sum += Math.max(
      ...rows.map((z) => {
        let hidden = 0;
        for (let i = 0; i < 16; i++) {
          const to = [at[0], at[1], z];
          to[u]! += ((i + 0.5) / 16 - 0.5) * width;
          to[1 - u]! += facing === 3 ? FACE_M : -FACE_M;
          if (covers.some((c) => crosses(eye, to, c))) hidden++;
        }
        return hidden / 16;
      }),
    );
  }
  return seen ? sum / seen : 0;
}
