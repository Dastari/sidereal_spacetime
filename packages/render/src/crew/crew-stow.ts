/**
 * How a load goes into a crate and comes out of it: over the edge or before the open front, and in,
 * turned the way in which it fits. All in render space, for the crate stands still and the body may not.
 */
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Opening } from "../openings";

/** Where the middle of a load is, how it is turned, and how large it is shown. */
export interface LoadPose {
  at: Vector3;
  turn: Quaternion;
  scale: number;
}
export interface WayIn {
  over: LoadPose;
  inside: LoadPose;
  /** Through an open front: it is held so far over its place until it is in. */
  held?: LoadPose;
  /** Height of the edge or of the floor that it goes over, in render space. */
  edgeY: number;
}

const QUARTER = Math.PI / 2;
/** Lying in four turns, and standing on its long end in four. */
const TURNS = [false, true].flatMap((stands) =>
  [0, 1, 2, 3].map((k) => ({ stands, k })),
);
/** Over the edge, or before the front, before it goes in, metres. */
const CLEAR_M = 0.07;
/** Through a front it goes in this much over the floor, and the arms need not go down before that. */
const HELD_M = 0.3,
  /** From the middle of the body to what it holds. */
  CHEST_M = 0.24;
/** So far behind the front it comes to rest. */
const BEHIND_M = 0.12;
/** Off the crate when nothing of it opens: a shelf, a magazine. */
const OPEN_SHELF_M = 0.16;

/** `now`: how the load is turned in the hands, in render space. */
export function wayInto(
  opening: Opening,
  [w, d, h]: readonly [w: number, d: number, h: number],
  body: Vector3,
  now: Quaternion,
): WayIn {
  const frame = opening.frame(),
    home = Matrix.Invert(frame),
    from = Vector3.TransformCoordinates(body, home),
    { min, max } = opening.hollow,
    lid = opening.way === "lid",
    room = [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as const,
    held = Matrix.Identity();
  now.toRotationMatrix(held);
  const inFrame = Quaternion.FromRotationMatrix(
    held.multiply(home).getRotationMatrix(),
  );
  let best:
    | { turn: Quaternion; size: [number, number, number]; scale: number }
    | undefined;
  let least = Infinity;
  for (const { stands, k } of TURNS) {
    const yaw = Matrix.RotationY(k * QUARTER),
      on = !stands
        ? yaw
        : (w >= d
            ? Matrix.RotationZ(QUARTER)
            : Matrix.RotationX(QUARTER)
          ).multiply(yaw),
      // What it takes up: the corners of the box after the turn.
      size = [0, 1, 2].map(
        (axis) =>
          Math.abs(on.m[axis]!) * w +
          Math.abs(on.m[4 + axis]!) * h +
          Math.abs(on.m[8 + axis]!) * d,
      ) as [number, number, number],
      scale = Math.min(
        1,
        room[0] / size[0],
        lid ? room[2] / size[2] : room[1] / size[1],
        // Doors must shut before it. Under a lid it may stand up a little into the edge.
        lid ? 1 : (room[2] - BEHIND_M) / size[2],
      ),
      turn = Quaternion.FromRotationMatrix(on),
      cost =
        (1 - scale) * 100 +
        Math.max(0, (lid ? size[1] - room[1] : size[2] - room[2]) * scale) *
          40 +
        (stands ? 4 : 0) +
        (1 - Math.abs(Quaternion.Dot(turn, inFrame))) * 3;
    if (cost < least) [least, best] = [cost, { turn, size, scale }];
  }
  const { turn, scale } = best!,
    [sx, sy, sz] = best!.size.map((n) => n * scale) as [number, number, number],
    within = (n: number, axis: 0 | 2, size: number) =>
      Math.min(max[axis] - size / 2, Math.max(min[axis] + size / 2, n));
  const inside = lid
      ? new Vector3(
          within(from.x, 0, sx),
          // Longer than the crate is deep: it goes on into its foot, and the lid shuts over it.
          Math.min(min[1] + sy / 2, max[1] - sy / 2 - 0.02),
          within(from.z, 2, sz),
        )
      : new Vector3(
          within(from.x, 0, sx),
          min[1] + sy / 2,
          Math.max(min[2] + sz / 2, max[2] - BEHIND_M - sz / 2),
        ),
    up = lid
      ? 0
      : Math.min(HELD_M, Math.max(0, max[1] - 0.02 - inside.y - sy / 2)),
    over = lid
      ? new Vector3(inside.x, max[1] + CLEAR_M + sy / 2, inside.z)
      : new Vector3(
          inside.x,
          inside.y + up,
          Math.min(max[2] + CLEAR_M, from.z - CHEST_M - sz) + sz / 2,
        );
  const pose = (at: Vector3): LoadPose => {
    const m = Matrix.Compose(Vector3.One(), turn, at).multiply(frame);
    return {
      at: m.getTranslation(),
      turn: Quaternion.FromRotationMatrix(m.getRotationMatrix()),
      scale,
    };
  };
  return {
    over: pose(over),
    inside: pose(inside),
    held: lid ? undefined : pose(inside.add(new Vector3(0, up, 0))),
    edgeY: Vector3.TransformCoordinates(
      new Vector3(0, lid ? max[1] : min[1], 0),
      frame,
    ).y,
  };
}

/** Onto an open shelf or into a rack: nothing there has a lid. */
export function wayOnto(
  at: Vector3,
  height: number,
  body: Vector3,
  now: Quaternion,
): WayIn {
  const away = body.subtract(at);
  away.y = 0;
  away.normalize().scaleInPlace(OPEN_SHELF_M);
  const middle = at.add(new Vector3(0, height / 2, 0));
  return {
    over: { at: middle.add(away), turn: now.clone(), scale: 1 },
    inside: { at: middle.subtract(away), turn: now.clone(), scale: 1 },
    edgeY: at.y,
  };
}

/** Between two poses. */
export function blendPose(a: LoadPose, b: LoadPose, k: number, to: LoadPose) {
  Vector3.LerpToRef(a.at, b.at, k, to.at);
  Quaternion.SlerpToRef(a.turn, b.turn, k, to.turn);
  to.scale = a.scale + (b.scale - a.scale) * k;
  return to;
}
