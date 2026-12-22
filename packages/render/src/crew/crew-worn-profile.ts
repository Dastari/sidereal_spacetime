import type { Bone } from "@babylonjs/core/Bones/bone";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

const VOX = 1 / 32;
/** Front of the bare face, rest-pose rig metres ahead of the head joint. */
const FACE = 7.75 * VOX;
/** Where a stock passes the head: left edge and right edge, then below and around the eyes. */
const LANE = [-3 * VOX, 5 * VOX] as const;
const CHIN = [38 * VOX, 42.5 * VOX] as const;
const BROW = [42.5 * VOX, 47 * VOX] as const;

/** Front of the head is measured in bands of this height, from a little below its joint up. */
const BAND = VOX / 2,
  BELOW = 4 * VOX,
  BANDS = 40;

export type HeadProfile = {
  /** How far worn headgear stands out in front of the bare face, rig metres. */
  chin: number;
  brow: number;
  /** Furthest any of the head reaches ahead of its joint in each band; far behind where there is none. */
  front: Float32Array;
};
const none = (): HeadProfile => ({
  chin: 0,
  brow: 0,
  front: new Float32Array(BANDS).fill(-1),
});

/** Raise every band a triangle passes through to the furthest it gets there. */
function banded(
  bands: Float32Array,
  y: ArrayLike<number>,
  z: ArrayLike<number>,
  from: number,
  height: number,
  far: (z: number) => number,
) {
  for (let k = 0; k < 3; k++) {
    const n = (k + 1) % 3,
      [a, b] = y[k] < y[n] ? [k, n] : [n, k];
    const rise = y[b] - y[a];
    const first = Math.max(0, Math.floor((y[a] - from) / height + 1e-4)),
      last = Math.min(
        bands.length - 1,
        Math.max(first, Math.ceil((y[b] - from) / height - 1e-4) - 1),
      );
    for (let i = first; i <= last; i++) {
      const at = (level: number) =>
        rise > 1e-9
          ? z[a] +
            (z[b] - z[a]) * Math.min(1, Math.max(0, (level - y[a]) / rise))
          : z[a];
      bands[i] = Math.max(
        bands[i],
        far(at(from + i * height)),
        far(at(from + (i + 1) * height)),
        rise > 1e-9 ? -1 : far(z[b]),
      );
    }
  }
}

const measured = new WeakMap<
  object,
  { indices: number; profile: HeadProfile }
>();

function measure(mesh: AbstractMesh): HeadProfile | undefined {
  const geometry = (mesh as { geometry?: object | null }).geometry;
  const bones = mesh.skeleton?.bones;
  if (!geometry || !bones) return;
  const indices = mesh.getTotalIndices();
  const known = measured.get(geometry);
  if (known?.indices === indices) return known.profile;
  const profile = none();
  const at = mesh.getVerticesData(VertexBuffer.PositionKind),
    index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
    weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind),
    corners = mesh.getIndices();
  const head = bones.findIndex((b) => b.name === "head");
  if (at && index && weight && corners && head >= 0) {
    // A visor hangs on a joint of its own below the head's. It counts as closed also while it is
    // open, so the weapon does not move with it.
    const carried = bones.map((bone) => {
      let b: Bone | null = bone;
      while (b && b !== bones[head]) b = b.getParent();
      return !!b;
    });
    const on = (v: number) =>
      [0, 1, 2, 3].some(
        (k) => carried[index[v * 4 + k]] && weight[v * 4 + k] > 0.5,
      );
    const joint = bones[head]
      .getAbsoluteInverseBindMatrix()
      .clone()
      .invert()
      .getTranslation();
    for (let i = 0; i < corners.length; i += 3) {
      const tri = [corners[i], corners[i + 1], corners[i + 2]];
      if (!on(tri[0])) continue;
      const span = (axis: number) => tri.map((v) => at[v * 3 + axis]);
      const meets = (values: number[], [lo, hi]: readonly [number, number]) =>
        Math.min(...values) < hi - 1e-4 && Math.max(...values) > lo + 1e-4;
      if (!meets(span(0), LANE)) continue;
      banded(profile.front, span(1), span(2), joint.y - BELOW, BAND, (z) =>
        Math.max(0, joint.z - z),
      );
      const proud = -Math.min(...span(2)) - FACE;
      if (proud <= 0) continue;
      const y = span(1);
      if (meets(y, CHIN)) profile.chin = Math.max(profile.chin, proud);
      if (meets(y, BROW)) profile.brow = Math.max(profile.brow, proud);
    }
  }
  measured.set(geometry, { indices, profile });
  return profile;
}

/** The room a weapon needs in front of whatever this crew member wears on the head now. */
export function headProfile(meshes: readonly AbstractMesh[]): HeadProfile {
  const all = none();
  for (const mesh of meshes) {
    if (!mesh.isEnabled()) continue;
    const one = measure(mesh);
    if (!one) continue;
    all.chin = Math.max(all.chin, one.chin);
    all.brow = Math.max(all.brow, one.brow);
    one.front.forEach((z, i) => (all.front[i] = Math.max(all.front[i], z)));
  }
  return all;
}

/** What a weapon takes up behind the hand that holds it. */
export type StockProfile = {
  /** Furthest it reaches behind the grip in each band of its height, metres as held. */
  rear: Float32Array;
  longest: number;
  /** Top of the part that reaches back to the shoulder. */
  top: number;
};
/** Anything that reaches back further than this counts as stock. */
const DEEP = 0.17;
/** Lowest part of a weapon that is measured, below its grip. */
const UNDER = 10 * VOX;

/** From its triangles in its own frame, -Z along the barrel and +Y up. */
export function stockProfile(item: Float32Array, scale = 1): StockProfile {
  const rear = new Float32Array(64).fill(-1);
  const y = [0, 0, 0],
    z = [0, 0, 0];
  for (let i = 0; i < item.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      y[k] = item[i + k * 3 + 1] * scale;
      z[k] = item[i + k * 3 + 2] * scale;
    }
    banded(rear, y, z, -UNDER, BAND, (v) => v);
  }
  let longest = 0,
    top = 0;
  rear.forEach((z, i) => {
    longest = Math.max(longest, z);
    if (z > DEEP) top = (i + 1) * BAND - UNDER;
  });
  return { rear, longest, top };
}

/** Air left between a stock and the head, for the sway of a stride. */
const AIR = 0.012;
/** Nearest a weapon is held, and the least left between a stock and the head joint, clear of the chest. */
const NEAR = 0.42,
  CHEST = 0.17;
/** Shoulders swung round to the weapon, from the head joint, and what each arm reaches without
 * locking its elbow: right, up, behind. The left one goes to the support grip. */
const RIGHT = { x: 0.195, y: -0.124, z: -0.035, reach: 0.485 },
  LEFT = { x: 0.114, y: -0.129, z: -0.185, reach: 0.505, ahead: 0.197 },
  /** A heavy gun is held further out to the right with the hand turned over: nearer to the right
   * shoulder, and further from the left one, which stays back out of its way. */
  RIGHT_HEAVY = { ...RIGHT, x: 0.125 },
  LEFT_HEAVY = { ...LEFT, x: 0.13, z: -0.222, reach: 0.447 };
/** Aims this far up and down are measured, and the drop is chosen for the inner ones, radians. */
const STEP = 0.12,
  AIMS = 5,
  USUAL = 1;

export type HeldRoom = {
  /** Height of the grip below the head joint, square to the line of sight. */
  drop: number;
  /** Distance ahead of it for each aim from the highest down. */
  ahead: number[];
};

/** Furthest ahead both hands can hold a weapon this far down, looking this far below the horizon. */
function furthest(down: number, tip: number, bladed: boolean) {
  const left = bladed ? LEFT_HEAVY : LEFT,
    right = bladed ? RIGHT_HEAVY : RIGHT;
  const c = Math.cos(tip),
    s = Math.sin(tip);
  let lo = 0.2,
    hi = 0.65;
  for (let i = 0; i < 10; i++) {
    const at = (lo + hi) / 2;
    const y = -(down * c + at * s),
      z = -(at * c - down * s);
    const inReach =
      Math.hypot(right.x, y - right.y, z - right.z) < right.reach &&
      Math.hypot(
        left.x,
        y - left.ahead * s - left.y,
        z - left.ahead * c - left.z,
      ) < left.reach;
    if (inReach) lo = at;
    else hi = at;
  }
  return lo;
}

/** Least distance ahead of the head joint that keeps a weapon off the head, with its grip this far
 * below the joint, square to the line of sight. */
export function clearAhead(
  stock: StockProfile,
  head: HeadProfile,
  down: number,
) {
  // Bands of the head that lie level with each band of the weapon at this height.
  const whole = Math.floor((BELOW - UNDER - down) / BAND);
  let need = 0;
  for (let i = 0; i < stock.rear.length; i++) {
    if (stock.rear[i] < 0) continue;
    for (const j of [i + whole, i + whole + 1]) {
      const front = head.front[j] ?? -1;
      if (front > 0) need = Math.max(need, stock.rear[i] + front + AIR);
    }
  }
  return need;
}

/**
 * Where a shouldered weapon is held so its stock clears the head, from the two shapes alone:
 * pushed forward as far as the arms go and, if that is not enough, lowered until it passes
 * under the chin or visor.
 */
export function heldRoom(
  stock: StockProfile,
  head: HeadProfile,
  drop: number,
  bladed = false,
): HeldRoom {
  let best: (HeldRoom & { short: number }) | undefined;
  for (let lower = 0; lower <= 0.24; lower += 0.005) {
    const down = drop + lower;
    const need = Math.max(NEAR, clearAhead(stock, head, down));
    let short = 0;
    const ahead: number[] = [];
    for (let i = -AIMS; i <= AIMS; i++) {
      const tip = i * STEP;
      const most = furthest(down, tip, bladed);
      if (Math.abs(i) <= USUAL) short = Math.max(short, need - most);
      const chest =
        CHEST / Math.cos(tip) + stock.longest + down * Math.tan(tip);
      ahead.push(Math.min(most, Math.max(need, chest)));
    }
    if (!best || short < best.short - 1e-6) best = { drop: down, ahead, short };
    // A little of the air may go before it has to come down.
    if (short < AIR) break;
  }
  return best!;
}

/** How much further than usual the shoulders come round for hands this far from them, 0 to 1. */
export function heldTurn(
  x: number,
  y: number,
  z: number,
  tip: number,
  bladed: boolean,
) {
  const [r, l] = bladed ? HEAVY : LIGHT;
  const right = Math.hypot(x - r[0], y - r[1], z - r[2]) / RIGHT.reach,
    left =
      Math.hypot(
        x - l[0],
        y - LEFT.ahead * Math.sin(tip) - l[1],
        z - LEFT.ahead * Math.cos(tip) - l[2],
      ) / LEFT.reach;
  return Math.min(1, Math.max(0, (Math.max(right, left) - 0.92) / 0.12));
}
/** Both shoulders as the clips and the usual turn leave them, from the head joint: the heavy
 * gun is held with one side of the chest forward. */
const LIGHT = [
    [0.28, -0.124, 0.03],
    [-0.159, -0.129, -0.17],
  ],
  HEAVY = [
    [0.269, -0.123, 0.091],
    [-0.1, -0.131, -0.223],
  ];

/** Distance ahead of the head joint for eyes this far below the horizon. */
export function heldAhead(room: HeldRoom, tip: number) {
  const at = Math.min(2 * AIMS - 1e-6, Math.max(0, tip / STEP + AIMS)),
    i = Math.floor(at);
  return room.ahead[i] + (room.ahead[i + 1] - room.ahead[i]) * (at - i);
}
