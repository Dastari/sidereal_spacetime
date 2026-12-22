import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

/**
 * Lays a slung weapon against whatever is worn on the back, from the shapes alone.
 * Everything here is in the rig's rest pose, in voxels: +X right, +Y up, +Z behind the spine.
 * Both shapes become height maps seen from behind; the weapon comes to rest like a real one,
 * on one point above its middle and one below.
 */
const VOX = 1 / 32;
const CELL = 0.25;
const LEFT = -22,
  WIDE = Math.round(44 / CELL),
  TALL = Math.round(58 / CELL);
type Heights = Float32Array;
const EMPTY = -1e6;

/** The hands swing up to 10.9 voxels behind the spine at any pace, outside the hips and
 * below the shoulders. A slung weapon stays 15 mm behind that. */
const ARMS = { beside: 6.2, from: 16.5, to: 41, behind: 11.65 };
/** Heels and calves kick up behind, higher the lower the weapon hangs. */
const LEGS = { from: 16, behind: 7.7, rise: 1.1 };
/** Clothes over the hips turn against the chest that carries the weapon. */
const WAIST = 1;
const HEAD = 0.4;
/** Highest point of a slung weapon, beside the neck; a long one rides higher, off the heels. */
const TOP = 44,
  HIGHEST = 48,
  LOWEST = 13;
/** Contact counts within this gap: 5 mm on a crew member shown at 0.9 scale. */
const TOUCH = 0.17;

const heights = () => new Float32Array(WIDE * TALL).fill(EMPTY);

/** Raise the map to a triangle, given as nine rest-pose voxel coordinates. */
function raise(map: Heights, t: ArrayLike<number>, i: number, more = 0) {
  const ax = (t[i] - LEFT) / CELL - 0.5,
    ay = t[i + 1] / CELL - 0.5,
    bx = (t[i + 3] - LEFT) / CELL - 0.5,
    by = t[i + 4] / CELL - 0.5,
    cx = (t[i + 6] - LEFT) / CELL - 0.5,
    cy = t[i + 7] / CELL - 0.5;
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (Math.abs(area) < 1e-6) return;
  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))),
    x1 = Math.min(WIDE - 1, Math.floor(Math.max(ax, bx, cx))),
    y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))),
    y1 = Math.min(TALL - 1, Math.floor(Math.max(ay, by, cy)));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area,
        v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const z = t[i + 2] * (1 - u - v) + t[i + 5] * u + t[i + 8] * v + more,
        k = y * WIDE + x;
      if (z > map[k]) map[k] = z;
    }
}

export type WornBack = {
  /** What moves with the chest: the back itself, or the pack on it. */
  chest: Heights;
  /** That and everything else a weapon has to stay behind. */
  clear: Heights;
};

const same = (a: Heights, b: Heights) => a.every((z, i) => z === b[i]);

/** The back as it is worn now; the one measured before if nothing about it has changed. */
export function wornBack(
  meshes: readonly AbstractMesh[],
  before?: WornBack,
): WornBack {
  const chest = heights(),
    clear = heights();
  const tri = new Float64Array(9);
  for (const mesh of meshes) {
    const bones = mesh.isEnabled() ? mesh.skeleton?.bones : undefined;
    if (!bones) continue;
    const at = mesh.getVerticesData(VertexBuffer.PositionKind),
      index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
      weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind),
      corners = mesh.getIndices();
    if (!at || !index || !weight || !corners) continue;
    for (let i = 0; i < corners.length; i += 3) {
      const v = corners[i];
      let most = 0;
      for (let k = 1; k < 4; k++)
        if (weight[v * 4 + k] > weight[v * 4 + most]) most = k;
      const bone = bones[index[v * 4 + most]]?.name ?? "";
      const more =
        bone === "chest" || bone === "neck"
          ? 0
          : bone === "head"
            ? HEAD
            : bone === "spine" || bone === "pelvis"
              ? WAIST
              : undefined;
      if (more === undefined) continue;
      for (let c = 0; c < 3; c++)
        for (let k = 0; k < 3; k++)
          tri[c * 3 + k] = at[corners[i + c] * 3 + k] / VOX;
      if (bone === "chest") raise(chest, tri, 0);
      else raise(clear, tri, 0, more);
    }
  }
  for (let y = 0; y < TALL; y++) {
    const up = (y + 0.5) * CELL;
    const legs =
      up < LEGS.from ? LEGS.behind + (LEGS.from - up) * LEGS.rise : EMPTY;
    for (let x = 0; x < WIDE; x++) {
      const beside = Math.abs(LEFT + (x + 0.5) * CELL);
      const arms =
        up > ARMS.from && up < ARMS.to && beside > ARMS.beside
          ? ARMS.behind
          : EMPTY;
      const k = y * WIDE + x;
      clear[k] = Math.max(clear[k], chest[k], legs, arms);
    }
  }
  return before && same(before.chest, chest) && same(before.clear, clear)
    ? before
    : { chest, clear };
}

/** A post that holds the weapon off a back it cannot lie on, rest-pose rig metres. */
export type SlingClip = { from: Vector3; to: Vector3 };
export type SlungPose = {
  /** Weapon to rest-pose rig space. */
  frame: Matrix;
  clips: SlingClip[];
};

/** Triangles of an item in its own frame, rig metres. */
export function itemTriangles(
  root: AbstractMesh | { getChildMeshes(): AbstractMesh[] },
  inverse: Matrix,
) {
  const out: number[] = [];
  const p = new Vector3();
  for (const mesh of root.getChildMeshes()) {
    const at = mesh.isEnabled(false)
        ? mesh.getVerticesData(VertexBuffer.PositionKind)
        : undefined,
      corners = mesh.getIndices();
    if (!at || !corners) continue;
    const m = mesh.computeWorldMatrix(true).multiply(inverse);
    for (const v of corners) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        at[v * 3],
        at[v * 3 + 1],
        at[v * 3 + 2],
        m,
        p,
      );
      out.push(p.x, p.y, p.z);
    }
  }
  return new Float32Array(out);
}

/** Two supports this far apart along the weapon hold it steady, voxels. */
const SPREAD = 5;

/** The line that rests on these heights with the middle of the weapon between its two supports. */
function rest(need: Float64Array, from: number) {
  // Upper hull, left to right.
  const hull: number[] = [];
  for (let i = 0; i < need.length; i++) {
    if (need[i] <= EMPTY / 2) continue;
    while (hull.length > 1) {
      const [a, b] = hull.slice(-2);
      if ((need[b] - need[a]) * (i - a) > (need[i] - need[a]) * (b - a)) break;
      hull.pop();
    }
    hull.push(i);
  }
  let best: { a: number; b: number; apart: number; slope: number } | undefined;
  for (let i = 0; i + 1 < hull.length; i++) {
    const a = hull[i],
      b = hull[i + 1];
    // Balanced on this pair, or close enough for a sling to hold it there.
    const off = Math.max(a * CELL + from, -(b * CELL + from), 0);
    if (off > 2) continue;
    const apart = Math.min(SPREAD, (b - a) * CELL),
      slope = (need[b] - need[a]) / ((b - a) * CELL);
    // Steady first, then as flat as it goes.
    if (
      !best ||
      apart > best.apart ||
      (apart === best.apart && Math.abs(slope) < Math.abs(best.slope))
    )
      best = { a, b, apart, slope };
  }
  if (!best) return;
  const { a, slope } = best;
  return { slope, at: need[a] - slope * (a * CELL + from) };
}

/**
 * Where a weapon hangs on this back. `slant` leans its muzzle across the body, radians.
 * Item axes: -Z along the barrel, +Y up, so its left side lies against the back.
 */
export function slingWeapon(
  item: Float32Array,
  back: WornBack,
  slant: number,
): SlungPose | undefined {
  if (!item.length) return;
  const along = new Vector3(Math.sin(slant), Math.cos(slant), 0),
    across = new Vector3(Math.cos(slant), -Math.sin(slant), 0);
  const placed = new Float64Array(item.length);
  let tilt = 0;
  const x = new Vector3(),
    y = across,
    z = new Vector3(),
    origin = new Vector3();
  const lay = () => {
    z.copyFrom(along).scaleInPlace(Math.cos(tilt));
    z.z = Math.sin(tilt);
    Vector3.CrossToRef(y, z, x);
    for (let i = 0; i < item.length; i += 3) {
      const a = item[i] / VOX,
        b = item[i + 1] / VOX,
        c = item[i + 2] / VOX;
      placed[i] = a * x.x + b * y.x + c * z.x + origin.x;
      placed[i + 1] = a * x.y + b * y.y + c * z.y + origin.y;
      placed[i + 2] = a * x.z + b * y.z + c * z.z + origin.z;
    }
  };
  const span = (axis: number) => {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = axis; i < placed.length; i += 3) {
      lo = Math.min(lo, placed[i]);
      hi = Math.max(hi, placed[i]);
    }
    return [lo, hi];
  };
  const under = heights();
  /** Side of the weapon that faces the back, as heights below zero. */
  const face = () => {
    under.fill(EMPTY);
    for (let i = 2; i < placed.length; i += 3) placed[i] = -placed[i];
    for (let i = 0; i < placed.length; i += 9) raise(under, placed, i);
    for (let i = 2; i < placed.length; i += 3) placed[i] = -placed[i];
  };
  const place = () => {
    lay();
    const [left, right] = span(0),
      [bottom, top] = span(1);
    origin.x -= (left + right) / 2;
    origin.y += Math.min(HIGHEST, Math.max(TOP, LOWEST + top - bottom)) - top;
    lay();
    face();
  };
  const middle = () => {
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < placed.length; i += 3) {
      const s = placed[i] * along.x + placed[i + 1] * along.y;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
    }
    return { mid: (lo + hi) / 2, half: (hi - lo) / 2 + CELL };
  };
  for (let round = 0; round < 4; round++) {
    place();
    const { mid, half } = middle();
    const need = new Float64Array(Math.ceil((2 * half) / CELL) + 1).fill(EMPTY);
    for (let k = 0, v = 0; v < TALL; v++)
      for (let u = 0; u < WIDE; u++, k++) {
        if (under[k] <= EMPTY / 2 || back.clear[k] <= EMPTY / 2) continue;
        const s =
          (LEFT + (u + 0.5) * CELL) * along.x +
          (v + 0.5) * CELL * along.y -
          mid;
        const i = Math.round((s + half) / CELL);
        if (i >= 0 && i < need.length)
          need[i] = Math.max(need[i], back.clear[k] + under[k]);
      }
    const line = rest(need, -half);
    if (!line) return;
    tilt += Math.atan(line.slope) * (round < 3 ? 1 : 0);
    origin.z += line.at;
  }
  // The last word goes to a straight push onto whatever is nearest.
  place();
  let push = EMPTY;
  for (let k = 0; k < under.length; k++)
    if (under[k] > EMPTY / 2 && back.clear[k] > EMPTY / 2)
      push = Math.max(push, back.clear[k] + under[k]);
  origin.z += push;
  lay();
  face();
  const frame = Matrix.FromValues(
    ...[x.x, x.y, x.z, 0],
    ...[y.x, y.y, y.z, 0],
    ...[z.x, z.y, z.z, 0],
    ...[origin.x * VOX, origin.y * VOX, origin.z * VOX, 1],
  );
  return { frame, clips: clips(back.chest, under, along) };
}

/** Half the side of a clip, and how far from the spine one may stand, voxels. */
const PAD = 1.25,
  SPINE = 3,
  MEETS = 0.3;
/** Posts longer than this stand on a rail that may reach past the edge of the back. */
export const RAIL = { from: 2, past: 4, thick: 1 };

/** Posts from the back to the weapon at two places along it, or none where it already rests. */
function clips(chest: Heights, under: Heights, along: Vector3): SlingClip[] {
  type Spot = { s: number; gap: number; x: number; y: number; face: number };
  const spots = new Map<number, Spot>();
  const touching: number[] = [];
  const r = Math.round(PAD / CELL);
  // The back beside the spine, which is all a rack can stand on.
  let level = EMPTY,
    bottom = Infinity,
    top = -Infinity;
  const each = (visit: (k: number, x: number, y: number) => void) => {
    for (let v = r; v < TALL - r; v++)
      for (let u = r; u < WIDE - r; u++)
        visit(v * WIDE + u, LEFT + (u + 0.5) * CELL, (v + 0.5) * CELL);
  };
  each((k, x, y) => {
    if (chest[k] <= 0) return;
    if (under[k] > EMPTY / 2 && -under[k] - chest[k] < TOUCH)
      touching.push(x * along.x + y * along.y);
    if (Math.abs(x) > SPINE + PAD) return;
    level = Math.max(level, chest[k]);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  });
  if (
    touching.length &&
    Math.max(...touching) - Math.min(...touching) >= SPREAD
  )
    return [];
  const find = (railed: boolean, meets: number) => {
    spots.clear();
    each((k, x, y) => {
      if (Math.abs(x) > SPINE || under[k] <= EMPTY / 2) return;
      if (y < bottom - (railed ? RAIL.past : 0) || y > top) return;
      // Its whole head has to be under the weapon and its whole foot on the back or the rail.
      let base = Infinity,
        head = EMPTY;
      for (let b = -r; b <= r; b++)
        for (let a = -r; a <= r; a++) {
          const q = k + b * WIDE + a;
          if (under[q] <= EMPTY / 2 || (!railed && chest[q] <= 0)) return;
          base = Math.min(base, chest[q]);
          head = Math.max(head, under[q]);
        }
      // It has to meet the weapon with a fair part of its head, not with one edge.
      let met = 0;
      for (let b = -r; b <= r; b++)
        for (let a = -r; a <= r; a++)
          if (head - under[k + b * WIDE + a] < TOUCH) met++;
      if (met < meets * (2 * r + 1) ** 2) return;
      const s = x * along.x + y * along.y,
        gap = -head - (railed ? level : base),
        known = spots.get(Math.round(s));
      if (!known || gap < known.gap)
        spots.set(Math.round(s), { s, gap, x, y, face: -head });
    });
    return spots.size
      ? Math.min(...[...spots.values()].map((spot) => spot.gap))
      : Infinity;
  };
  const railed = find(false, MEETS) > RAIL.from;
  if (railed) find(true, MEETS);
  const room = () => {
    const at = [...spots.values()].map(({ s }) => s);
    return at.length ? Math.max(...at) - Math.min(...at) : 0;
  };
  // Far enough apart matters more than a full seat on an odd shape.
  for (const meets of [MEETS / 2, 0]) if (room() < SPREAD) find(railed, meets);
  // The shortest posts that stand far enough apart, or as far as there is room.
  const all = [...spots.values()].sort((a, b) => a.gap - b.gap);
  if (!all.length) return [];
  const reach = all.map(({ s }) => s);
  const enough = Math.min(SPREAD + 1, Math.max(...reach) - Math.min(...reach));
  let low = all[0],
    high = all[0];
  for (const spot of all) {
    if (spot.s < low.s) low = spot;
    if (spot.s > high.s) high = spot;
    if (high.s - low.s >= enough) break;
  }
  return [...new Set([low, high])].map(({ x, y, gap, face }) => ({
    from: new Vector3(x, y, face - gap).scaleInPlace(VOX),
    to: new Vector3(x, y, face).scaleInPlace(VOX),
  }));
}
