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

/** Where the arms swing at any pace: this far out from the spine from each height up, and up to
 * 10.9 voxels behind it. They give way to a weapon as far as `behind`, see crew-sling-arms. */
const ARMS = {
  beside: [
    [16.5, 9.5],
    [22, 8.5],
    [26, 6.6],
    [34, 7.5],
    [38, 10],
    [41, Infinity],
  ],
  behind: 5.6,
} as const;
/** How far out the arms start at this height, voxels. */
export function besideArms(up: number) {
  let out = Infinity;
  for (const [from, beside] of ARMS.beside) if (up > from) out = beside;
  return out;
}
/** Heels and calves kick up behind, higher the lower the weapon hangs. */
const LEGS = { from: 16, behind: 7.7, rise: 1.1 };
/** Clothes over the hips turn against the chest that carries the weapon. */
const WAIST = 1;
const HEAD = 0.4;
/** Highest point of a slung weapon, beside the neck; a long one rides higher, off the heels. */
const TOP = 44,
  HIGHEST = 48,
  LOWEST = 13;

/** The strap is worn over all of this. */
export const STRAP = "sling-strap";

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
    const bones =
      mesh.isEnabled() && mesh.name !== STRAP
        ? mesh.skeleton?.bones
        : undefined;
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
      const arms = beside > besideArms(up) ? ARMS.behind : EMPTY;
      const k = y * WIDE + x;
      clear[k] = Math.max(clear[k], chest[k], legs, arms);
    }
  }
  return before && same(before.chest, chest) && same(before.clear, clear)
    ? before
    : { chest, clear };
}

export type SlungPose = {
  /** Weapon to rest-pose rig space. */
  frame: Matrix;
  /** How far behind the spine the right and the left arm may swing at each height, voxels. */
  room: readonly [Float32Array, Float32Array];
  /** Lean of the weapon's muzzle across the body, radians. */
  slant: number;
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
const SPREAD = 5,
  STANDS = 20;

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
  let best: { a: number; score: number; slope: number } | undefined;
  for (let i = 0; i + 1 < hull.length; i++) {
    const a = hull[i],
      b = hull[i + 1];
    // Balanced on this pair, or close enough for a sling to hold it there.
    const off = Math.max(a * CELL + from, -(b * CELL + from), 0);
    if (off > 2) continue;
    const slope = (need[b] - need[a]) / ((b - a) * CELL);
    // Steady, but not at the price of standing off the back at one end.
    const score = Math.min(SPREAD, (b - a) * CELL) - STANDS * Math.abs(slope);
    if (!best || score > best.score) best = { a, slope, score };
  }
  if (!best) return;
  const { a, slope } = best;
  return { slope, at: need[a] - slope * (a * CELL + from) };
}

/** Leans tried, flattest across the back first, radians, and what a steeper one costs, voxels. */
const LEANS = [42, 38, 34, 30, 26, 22].map((d) => (d * Math.PI) / 180);
const STEEP = 5;
/** It may hang this much lower than the shoulders, is best with its butt below the ears, and what
 * each voxel away from that costs. */
const LOWER = [0, 2, 4, 6],
  HANGS = 4,
  LOW = 0.25;
/** Or this much to one side. */
const ASIDE = [0, 2.5, -2.5],
  OFF = 0.1;
/** What it costs to lie on two places close together, for each voxel nearer than steady. */
const ROCKY = 0.6,
  STEADY = 7,
  TOUCH = 0.15;
const SPARSE = 0.5;

/** A way to hang a weapon. */
type Hang = {
  /** Which side of it lies on the back. */
  side: 1 | -1;
  slant: number;
  lower: number;
  aside: number;
  /** Price of this way before how it lies counts, and in all as far as can be told from its outline. */
  price: number;
  cost: number;
};
/** Cost of lying this high, this tilted end to end and on places this far apart. */
const lies = (up: number, tilted: number, apart: number) =>
  up + Math.abs(tilted) + ROCKY * Math.max(0, STEADY - apart);
/** Ways worth laying down in earnest. */
const TRIED = 3;

/** The ways that bring a weapon closest to this back, from the side of it that lies there. */
function hangsFor(item: Float32Array, back: WornBack, side: 1 | -1) {
  // Its own outline: along the barrel, across it, and how far it reaches towards the back.
  const cells = new Map<number, number>();
  let u0 = Infinity,
    u1 = -Infinity,
    v0 = Infinity,
    v1 = -Infinity;
  const spot = (a: number, b: number, c: number) => {
    const u = Math.round(c / VOX / SPARSE),
      v = Math.round((side * b) / VOX / SPARSE),
      k = (u + 256) * 512 + v + 256;
    cells.set(k, Math.max(cells.get(k) ?? EMPTY, (-side * a) / VOX));
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  };
  for (let i = 0; i < item.length; i += 9) {
    const long = Math.max(
      Math.abs(item[i + 2] - item[i + 5]),
      Math.abs(item[i + 5] - item[i + 8]),
      Math.abs(item[i + 8] - item[i + 2]),
      Math.abs(item[i + 1] - item[i + 4]),
      Math.abs(item[i + 4] - item[i + 7]),
      Math.abs(item[i + 7] - item[i + 1]),
    );
    const n = Math.max(1, Math.ceil(long / VOX / SPARSE));
    for (let p = 0; p <= n; p++)
      for (let q = 0; p + q <= n; q++) {
        const a = p / n,
          b = q / n,
          c = 1 - a - b;
        spot(
          item[i] * c + item[i + 3] * a + item[i + 6] * b,
          item[i + 1] * c + item[i + 4] * a + item[i + 7] * b,
          item[i + 2] * c + item[i + 5] * a + item[i + 8] * b,
        );
      }
  }
  const half = ((u1 - u0) / 2 + 1) * SPARSE,
    middle = ((u0 + u1) / 2) * SPARSE;
  const need = new Float64Array(Math.ceil((2 * half) / CELL) + 1),
    worn = need.slice();
  const found: Hang[] = [];
  for (const slant of LEANS) {
    const s = Math.sin(slant),
      c = Math.cos(slant);
    // Where its outline ends up, to hang it at the height it will have.
    let left = Infinity,
      right = -Infinity,
      bottom = Infinity,
      top = -Infinity;
    for (const k of cells.keys()) {
      const u = (Math.floor(k / 512) - 256) * SPARSE,
        v = ((k % 512) - 256) * SPARSE;
      const x = u * s + v * c,
        y = u * c - v * s;
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
    for (const lower of LOWER) {
      const dy = highest(top - bottom) - lower - top;
      if (bottom + dy < LOWEST && lower) break;
      for (const aside of ASIDE) {
        const dx = aside - (left + right) / 2;
        need.fill(EMPTY);
        worn.fill(EMPTY);
        for (const [k, reach] of cells) {
          const u = (Math.floor(k / 512) - 256) * SPARSE,
            v = ((k % 512) - 256) * SPARSE;
          const a = Math.floor((u * s + v * c + dx - LEFT) / CELL),
            b = Math.floor((u * c - v * s + dy) / CELL);
          if (a < 0 || b < 0 || a >= WIDE || b >= TALL) continue;
          const z = back.clear[b * WIDE + a];
          if (z <= EMPTY / 2) continue;
          const i = Math.round((u - middle + half) / CELL);
          need[i] = Math.max(need[i], z + reach);
          worn[i] = Math.max(worn[i], back.chest[b * WIDE + a] + reach);
        }
        const line = rest(need, -half);
        if (!line) continue;
        // How far apart the outermost places are where it lies on the back itself.
        let first = Infinity,
          last = -Infinity;
        for (let i = 0; i < worn.length; i++) {
          const at = line.at + line.slope * (i * CELL - half);
          if (at - worn[i] > TOUCH) continue;
          first = Math.min(first, i * CELL);
          last = Math.max(last, i * CELL);
        }
        const apart = Math.max(0, last - first);
        const price =
          STEEP * (LEANS[0] - slant) +
          LOW * Math.abs(lower - HANGS) +
          OFF * Math.abs(aside);
        const cost = price + lies(line.at, line.slope * half, apart);
        found.push({ side, slant, lower, aside, price, cost });
      }
    }
  }
  return found;
}
/** Height of the top of a slung weapon that covers this much height. */
const highest = (tall: number) =>
  Math.min(HIGHEST, Math.max(TOP, LOWEST + tall));

/**
 * Where a weapon hangs on this back, its muzzle down and across the body.
 * Item axes: -Z along the barrel, +Y up.
 */
export function slingWeapon(
  item: Float32Array,
  back: WornBack,
): SlungPose | undefined {
  if (!item.length) return;
  // Either side of it may be the one that lies closer. An outline tells the good ways from the bad;
  // which of those lies best shows once it is laid down.
  const ways = ([1, -1] as const)
    .flatMap((side) => hangsFor(item, back, side))
    .sort((a, b) => a.cost - b.cost)
    .slice(0, TRIED);
  let best: ReturnType<typeof layDown>;
  for (const way of ways) {
    const laid = layDown(item, back, way);
    if (laid && (!best || laid.cost < best.cost)) best = laid;
  }
  return best?.pose;
}

/** Laid on the back this way, its own surface on that of the back. */
function layDown(
  item: Float32Array,
  back: WornBack,
  { side, slant, lower, aside, price }: Hang,
): { pose: SlungPose; cost: number } | undefined {
  const along = new Vector3(Math.sin(slant), Math.cos(slant), 0),
    across = new Vector3(side * Math.cos(slant), -side * Math.sin(slant), 0);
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
    const [l, r] = span(0),
      [bottom, top] = span(1);
    origin.x += aside - (l + r) / 2;
    origin.y += highest(top - bottom) - lower - top;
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
    return [(lo + hi) / 2, (hi - lo) / 2 + CELL];
  };
  for (let round = 0; round < 4; round++) {
    place();
    const [mid, half] = middle();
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
  let first = Infinity,
    last = -Infinity;
  for (let k = 0, v = 0; v < TALL; v++)
    for (let u = 0; u < WIDE; u++, k++) {
      if (under[k] <= EMPTY / 2 || back.chest[k] <= EMPTY / 2) continue;
      if (-under[k] - back.chest[k] > TOUCH) continue;
      const s =
        (LEFT + (u + 0.5) * CELL) * along.x + (v + 0.5) * CELL * along.y;
      first = Math.min(first, s);
      last = Math.max(last, s);
    }
  const [mid, half] = middle(),
    at = mid - origin.x * along.x - origin.y * along.y;
  return {
    pose: { frame, room: roomForArms(under), slant },
    cost:
      price +
      lies(
        origin.z + Math.tan(tilt) * at,
        Math.sin(tilt) * half,
        Math.max(0, last - first),
      ),
  };
}

/** An arm is about this thick around its bones, voxels, with 18 mm of air. */
const ARM = 2.5 + 0.63;
/** Height of one step of the room for the arms, voxels. */
export const LEVEL = 1;

/** How far back each arm can swing before it meets the weapon, by height. */
function roomForArms(under: Heights): SlungPose["room"] {
  return ([1, -1] as const).map((side) => {
    const front = new Float32Array(Math.round((TALL * CELL) / LEVEL)).fill(1e3);
    for (let v = 0; v < TALL; v++) {
      const up = (v + 0.5) * CELL,
        from = Math.min(besideArms(up), 12) - 1.5;
      for (let u = 0; u < WIDE; u++) {
        const beside = side * (LEFT + (u + 0.5) * CELL);
        const reach = under[v * WIDE + u];
        if (beside < from || reach <= EMPTY / 2) continue;
        // An arm is as thick from top to bottom as it is from front to back.
        for (let d = -2; d <= 2; d++) {
          const i = Math.floor(up / LEVEL) + d;
          if (i >= 0 && i < front.length)
            front[i] = Math.min(front[i], -reach - ARM);
        }
      }
    }
    // Eased from one height to the next, so an arm that passes an edge is not jerked.
    const eased = front.slice();
    const far = Math.max(...front.map((z) => (z < 100 ? z : 0))) + 8;
    for (let i = 0; i < front.length; i++) {
      let sum = 0,
        n = 0;
      for (let d = -2; d <= 2; d++) {
        const z = front[Math.min(front.length - 1, Math.max(0, i + d))];
        sum += Math.min(z, far);
        n++;
      }
      eased[i] = front[i] > 100 && sum / n >= far ? 1e3 : sum / n;
    }
    return eased;
  }) as unknown as SlungPose["room"];
}
