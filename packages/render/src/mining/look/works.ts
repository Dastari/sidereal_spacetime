import type {
  StationPlan,
  StationRock,
  StationRockLamp,
} from "@sidereal/content/station-plan";
import { rockDepths } from "@sidereal/sim/station-rock";
import {
  cells3,
  clamp,
  hash3,
  newCell,
  noise3,
  smooth,
  softMin,
} from "@sidereal/sim/rock-noise";
import { netOf, type Field } from "./net";
import { cracksOf, ORES, STONES, type RGB, type RockSkin } from "./rock";

/**
 * The rock that a station was built into: old asteroid stone with hills, a pit with benches, cuts, a place
 * where the ground fell in, and heaps of what was left. As high as ships fly its edge is the outline that
 * stops them (`station-rock.ts`); all else is lower than they hang, or lies inside of that outline.
 */
export interface WorksPlan {
  rock: StationRock;
  /** What stands in it: each room with its walls. Wing frame: x0, y0, x1, y1, then its floor and roof. */
  boxes: readonly {
    x: number;
    y: number;
    /** Turn of its wing, radians. */
    turn: number;
    rect: readonly [number, number, number, number];
    low: number;
    top: number;
  }[];
}
/** Loose stones that move as one: place, turn and size, as `StationFurnish.drift`. */
export type WorksDrift = readonly (readonly [
  x: number,
  y: number,
  z: number,
  size: number,
])[];

/** How far walls and their edges stand out of a room, and how far stone keeps from a roof beside it. */
const WALL_M = 0.75,
  /** So far a seam reaches into both rooms. */
  SEAM_M = 3,
  /** The height up to which stone keeps to the outline, over and under the plane of the ships. */
  SHIP_TOP_M = 7,
  SHIP_LOW_M = -7.5,
  /** Under this nobody looks. */
  BOTTOM_M = -27,
  /** The field tells metres only roughly where walls are steep, and jumps beside roofs: so much more is
   * looked at, or the skin has holes there. */
  SLACK_M = 20,
  STEP_UP_M = 4.4,
  /** Width of a flat face where stone broke. */
  CHIP_M = 6.4;
/** Old stone far from the sun is nearly black: one sees it by the lamps of the works. */
const DARK = 0.5,
  LAMP_GAIN = 9,
  /** What is left of its colour where no lamp of the works reaches: cold, not brown. */
  UNLIT: RGB = [0.24, 0.34, 0.52];
/** The black stone. */
const COAL: RGB = [0.034, 0.031, 0.03];
type Vec = [number, number, number];
const LIGHT: Record<StationRockLamp[3], RGB> = {
  red: [1, 0.09, 0.05],
  green: [0.32, 1, 0.3],
  warm: [1, 0.52, 0.16],
  cold: [0.62, 0.86, 1],
};

const worksPlanCache = new WeakMap<StationPlan, WorksPlan | undefined>();

export function worksPlan(plan: StationPlan): WorksPlan | undefined {
  if (!plan.rock) return;
  if (worksPlanCache.has(plan)) return worksPlanCache.get(plan);
  const wings = new Map(plan.wings.map((wing) => [wing.id, wing]));
  const rooms = plan.rooms.filter(({ kind }) => kind !== "void");
  // Stone keeps from the edge of a roof, but where two roofs meet is no edge: a third lies over the seam.
  const seams = rooms.flatMap((a, i) =>
    rooms.slice(i + 1).flatMap((b) => {
      const level = (room: typeof a) => room.deck + (room.storeys ?? 1);
      if (a.wing !== b.wing || level(a) !== level(b)) return [];
      const [x0, y0, x1, y1] = [
          Math.max(a.rect[0], b.rect[0]),
          Math.max(a.rect[1], b.rect[1]),
          Math.min(a.rect[2], b.rect[2]),
          Math.min(a.rect[3], b.rect[3]),
        ],
        rect =
          x0 === x1 && y1 - y0 > 1
            ? ([x0 - SEAM_M, y0, x1 + SEAM_M, y1] as const)
            : y0 === y1 && x1 - x0 > 1
              ? ([x0, y0 - SEAM_M, x1, y1 + SEAM_M] as const)
              : undefined;
      return rect ? [{ ...a, rect, deck: level(a) - 1, storeys: 1 }] : [];
    }),
  );
  const built: WorksPlan = {
    rock: plan.rock,
    boxes: [...rooms, ...seams].map(({ wing, rect, deck, storeys = 1 }) => {
      const { origin, angleDeg } = wings.get(wing)!;
      return {
        ...{ x: origin[0], y: origin[1], rect },
        turn: (angleDeg * Math.PI) / 180,
        low: (deck - 2) * plan.deckPitchM - 0.8,
        top: (deck - 2 + storeys) * plan.deckPitchM - 0.2,
      };
    }),
  };
  worksPlanCache.set(plan, built);
  return built;
}

/** Metres behind the outline of all masses together, less than 0 before it. A side that a wall of the
 * station closes is no edge: there the stone stands as high as farther in. */
function depthMap(
  { masses }: StationRock,
  walled: (x: number, y: number) => boolean,
  reach: number,
) {
  const all = masses.flatMap(({ outline }) => outline),
    x0 = Math.floor(Math.min(...all.map(([x]) => x)) - reach),
    y0 = Math.floor(Math.min(...all.map(([, y]) => y)) - reach),
    nx = Math.ceil(Math.max(...all.map(([x]) => x)) + reach) - x0 + 2,
    ny = Math.ceil(Math.max(...all.map(([, y]) => y)) + reach) - y0 + 2,
    edge: number[] = [],
    rock = { masses } as StationRock;
  masses.forEach(({ outline }, i) =>
    outline.forEach(([x, y], k) => {
      const [bx, by] = outline[(k + 1) % outline.length]!,
        n = Math.ceil(Math.hypot(bx - x, by - y));
      for (let j = 0; j < n; j++) {
        const at = [x + ((bx - x) * j) / n, y + ((by - y) * j) / n] as const;
        if (
          !walled(...at) &&
          !rockDepths(rock, at).some((deep, o) => o !== i && deep > -0.6)
        )
          edge.push(...at);
      }
    }),
  );
  const map = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const [x, y] = [x0 + i, y0 + j],
        plain = Math.max(...rockDepths(rock, [x, y]));
      let far = Infinity;
      for (let k = 0; k < edge.length; k += 2)
        far = Math.min(far, (edge[k]! - x) ** 2 + (edge[k + 1]! - y) ** 2);
      map[j * nx + i] = plain > 0 ? Math.sqrt(far) : plain;
    }
  return (x: number, y: number) => {
    const u = clamp(x - x0, 0, nx - 1.001),
      v = clamp(y - y0, 0, ny - 1.001),
      i = Math.floor(u),
      j = Math.floor(v),
      [p, q] = [u - i, v - j],
      at = j * nx + i;
    return (
      (map[at]! * (1 - p) + map[at + 1]! * p) * (1 - q) +
      (map[at + nx]! * (1 - p) + map[at + nx + 1]! * p) * q
    );
  };
}

export function worksFields({ rock, boxes }: WorksPlan) {
  const { seed, masses, foot } = rock,
    turned = boxes.map((box) => ({
      ...box,
      c: Math.cos(box.turn),
      s: Math.sin(box.turn),
    }));
  /** Metres from a place to a box from above, less than 0 inside. */
  const beside = (b: (typeof turned)[number], x: number, y: number) => {
    const dx = x - b.x,
      dy = y - b.y,
      u = dx * b.c + dy * b.s,
      v = dy * b.c - dx * b.s,
      [x0, y0, x1, y1] = b.rect,
      a = Math.max(x0 - u, u - x1),
      c = Math.max(y0 - v, v - y1);
    return a > 0 && c > 0 ? Math.hypot(a, c) : Math.max(a, c);
  };
  const depth = depthMap(
      rock,
      (x, y) => turned.some((b) => b.top > 4 && beside(b, x, y) < 2),
      foot.reachM + 14,
    ),
    cell = newCell();
  /** Benches of a pit that wind down: how deep, and how far a place is from the wall over it. */
  const bench = (x: number, y: number) => {
    let deep = 0,
      fresh = 0,
      road = 0;
    for (const { at, r, topM, floorM } of rock.pits ?? []) {
      const dx = x - at[0],
        dy = (y - at[1]) * 1.12,
        wide = r + 3.2 * noise3(seed + 31, x / 19, 0, y / 19),
        d = Math.hypot(dx, dy);
      if (d > wide) continue;
      const count = (topM - floorM) / STEP_UP_M,
        turn = Math.atan2(dy, dx) / (2 * Math.PI) + 0.5,
        // The floor takes a third of it.
        in0 = clamp((wide - d) / (wide * 0.7)) * (count + 1),
        u = in0 + turn,
        i = Math.floor(u),
        t = u - i,
        down = (i + smooth(0, 0.3, t) - turn) * STEP_UP_M;
      deep = Math.max(deep, clamp(down, 0, topM - floorM));
      fresh = Math.max(fresh, smooth(0, 1.5, wide - d));
      if (down < topM - floorM && in0 > 0.4) road = t;
    }
    return { deep, fresh, road };
  };
  /** Height of the ground, `most` metres behind the outline of the masses. */
  const ground = (x: number, y: number, most: number): number => {
    let h = -Infinity;
    if (most > -2) {
      // Each hill has its own top; between two of them it goes over softly.
      let sum = 0,
        share = 0;
      rockDepths(rock, [x, y]).forEach((d, i) => {
        const w = Math.exp(clamp(d, -30, 4) / 3);
        sum += masses[i]!.topM * w;
        share += w;
      });
      // From a low shoulder at the edge it climbs to the top of the hill in ledges.
      const top = sum / share,
        t =
          smooth(-1, 19, most) * 2.6 +
          0.55 * noise3(seed + 21, x / 17, 0, y / 17),
        k = Math.floor(t),
        ledge = (k + smooth(0.5, 0.95, t - k)) / 2.6;
      h =
        SHIP_TOP_M +
        (top - SHIP_TOP_M) * clamp(ledge, 0, 1.15) +
        2.4 * noise3(seed + 22, x / 23, 0, y / 23) +
        0.7 * noise3(seed + 23, x / 7, 0, y / 7);
    }
    const low =
      foot.topM -
      0.55 * Math.max(0, -most) -
      3.4 * Math.abs(noise3(seed + 24, x / 15, 0, y / 15)) +
      0.7 * noise3(seed + 25, x / 5, 0, y / 5);
    // Broken stone at the foot of the walls.
    cells3(seed + 26, x / 3.4, 0.5, y / 3.4, cell);
    const scree =
      cell.id > 0.7
        ? 3.4 * cell.id * Math.sqrt(Math.max(0, 0.36 - cell.first * cell.first))
        : 0;
    if (h === -Infinity) return Math.min(foot.topM + 0.9, low + scree);
    const { deep } = bench(x, y);
    h -= deep;
    for (const [hx, hy, r, z] of rock.heaps ?? []) {
      const d = Math.hypot(x - hx, y - hy) / r;
      if (d < 1.2)
        h = Math.max(
          h,
          z -
            (z - 3) * (d < 0.12 ? d * d * 4 + 0.06 : d) +
            0.4 * noise3(seed + 28, x / 2.2, 0, y / 2.2),
        );
    }
    for (const { a, b, halfM, z, end = z } of rock.cuts ?? []) {
      const dx = b[0] - a[0],
        dy = b[1] - a[1],
        t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)),
        d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
      h = Math.min(
        h,
        z + (end - z) * t + Math.max(0, d - halfM) * (z === end ? 5 : 1.9),
      );
    }
    for (const [fx, fy, r, z] of rock.flats ?? [])
      h += (z - h) * smooth(r + 2.2, r, Math.hypot(x - fx, y - fy));
    for (const [hx, hy, r, z] of rock.holes ?? []) {
      const d =
        Math.hypot(x - hx, y - hy) / r +
        0.14 * noise3(seed + 27, x / 5, 0, y / 5);
      if (d < 1) {
        const t = (1 - d) * 5,
          k = Math.floor(t);
        h += (z - h) * clamp((k + smooth(0.2, 0.7, t - k)) / 2);
      }
    }
    return h + 0.35 * scree * smooth(2, 6, most);
  };
  /** More than 0 in stone. The picture has x, height and z, which is -y of the station. */
  const field: Field = (x, h, z) => {
    const y = -z,
      most = depth(x, y);
    if (most < -foot.reachM - 11) return most + foot.reachM + 9;
    const ragged =
        1.1 * noise3(seed + 1, x / 9, h / 9, z / 9) +
        0.5 * noise3(seed + 2, x / 3.6, h / 3.6, z / 3.6),
      top = ground(x, y, most);
    // The wall of the hills: as high as ships its edge is where they stop. Over them it leans back.
    let wall = most + 0.45 * Math.min(0.4, ragged) - 0.15;
    if (h > SHIP_TOP_M - 3) wall -= 0.35 * (h - SHIP_TOP_M + 3) - 0.6 * ragged;
    if (h < SHIP_LOW_M + 1.5) wall += 1.1 * (SHIP_LOW_M + 1.5 - h);
    // The low foot runs out in blocks, each broken off at another place.
    cells3(seed + 3, x / 19, 0.5, z / 19, cell);
    const under =
      most +
      foot.reachM +
      13 * (cell.id - 0.5) +
      2.4 * noise3(seed + 4, x / 8, h / 8, z / 8);
    let v = Math.min(
      Math.max(wall, Math.min(under, foot.topM + 1.6 - h)),
      (top - h) * 0.8,
    );
    let over = -Infinity,
      dig = Infinity;
    for (const [cx, cy, r, ctop] of rock.covers ?? []) {
      const d = Math.hypot(x - cx, y - cy) / r;
      if (d < 1.5)
        over = Math.max(
          over,
          Math.min(
            (1 - d) * r * 0.8 + ragged,
            (4.7 + (ctop - 4.7) * Math.sqrt(clamp(1 - d * d * 0.8)) - h) * 0.8 +
              1.2 * ragged,
            h + 1,
          ),
        );
    }
    const fars = turned.map((b) => beside(b, x, y));
    // It lies on a roof, and hangs over its edge no farther than a ship would notice.
    if (over > -1) over = Math.min(over, Math.max(most, 1 - Math.min(...fars)));
    v = Math.max(v, over);
    for (const [i, b] of turned.entries()) {
      const far = fars[i]!;
      if (far > 12) continue;
      // Over a roof only what lies on it on purpose; beside it the stone may stand higher.
      const room = Math.max(far - WALL_M, b.low - h, h - b.top),
        sky = far + 1.1 + 0.5 * ragged;
      // Under a room nobody sees any.
      dig = Math.min(
        dig,
        Math.max(room, -9),
        h < b.low ? far + 3 : over > 0 ? Infinity : sky,
      );
    }
    return Math.min(v, dig);
  };
  return { field, bench };
}

/** Large flat faces with sharp edges, as cut stone has: the net alone would make soft hills. */
function chipped(seed: number, field: Field): Field {
  const cell = newCell();
  return (x, h, z) => {
    const v = field(x, h, z);
    if (v > 4 || v < -4) return v;
    cells3(seed + 40, x / CHIP_M, h / CHIP_M, z / CHIP_M, cell);
    const u = cell.id * 6.283,
      t = cell.id * 57 - Math.floor(cell.id * 57),
      // Two faces meet in one line: with a step between them the skin would fold over there.
      own = smooth(0, 0.3, cell.second - cell.first);
    return (
      v +
      own *
        (0.4 * (t - 0.62) +
          0.17 *
            ((x - cell.x * CHIP_M) * Math.cos(u) +
              (z - cell.z * CHIP_M) * Math.sin(u) +
              (h - cell.y * CHIP_M) * (t - 0.5)))
    );
  };
}

export function buildWorks(
  plan: WorksPlan,
  step = 1.15,
  onProgress?: () => void,
): RockSkin {
  const { rock } = plan,
    { seed } = rock,
    { field, bench } = worksFields(plan),
    skin = chipped(seed, field),
    all = rock.masses.flatMap(({ outline }) => outline),
    out = rock.foot.reachM + 12,
    top = Math.max(
      ...rock.masses.map(({ topM }) => topM),
      ...(rock.heaps ?? []).map(([, , , z]) => z),
      ...(rock.covers ?? []).map(([, , , z]) => z),
    ),
    net = netOf(
      skin,
      field,
      SLACK_M,
      [
        Math.min(...all.map(([x]) => x)) - out,
        BOTTOM_M,
        -Math.max(...all.map(([, y]) => y)) - out,
        Math.max(...all.map(([x]) => x)) + out,
        top + 7,
        -Math.min(...all.map(([, y]) => y)) + out,
      ],
      step,
      undefined,
      0.35,
      onProgress,
    ),
    // The camera looks down at 35 degrees at the least: what faces the depth more than that is never seen.
    // Higher up such a face may be one side of a fold, and without it there would be a hole.
    kept: number[] = [];
  onProgress?.();
  // While all faces still look the same way.
  unfold(net);
  onProgress?.();
  const at = (i: number, o: number) => net.positions[3 * i + o]!;
  for (let i = 0; i < net.indices.length; i += 3) {
    const [a, b, c] = [
        net.indices[i]!,
        net.indices[i + 1]!,
        net.indices[i + 2]!,
      ],
      [ux, uy, uz] = [0, 1, 2].map((o) => at(b, o) - at(a, o)) as Vec,
      [vx, vy, vz] = [0, 1, 2].map((o) => at(c, o) - at(a, o)) as Vec,
      [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    // The front of a face is on the other side in this order.
    if (at(a, 1) > SHIP_LOW_M - 2 || ny / (Math.hypot(nx, ny, nz) || 1) < 0.85)
      kept.push(a, b, c);
  }
  return paint(
    { ...net, indices: Uint32Array.from(kept) },
    rock,
    skin,
    bench,
    onProgress,
  );
}

/** Where the skin folded over itself, or runs out into a splinter, its corners go to the middle of their
 * neighbours until it lies open. All else stays as it is. */
function unfold({
  positions: p,
  normals: q,
  indices,
}: Pick<ReturnType<typeof netOf>, "positions" | "normals" | "indices">) {
  // Corners on a sharp edge are there once for each face.
  const known = new Map<string, number>(),
    one = Int32Array.from({ length: p.length / 3 }, (_, i) => {
      const key = `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`,
        first = known.get(key);
      if (first === undefined) known.set(key, i);
      return first ?? i;
    }),
    n = indices.length / 3,
    face = new Float32Array(3 * n),
    size = new Float32Array(n),
    beside = new Map<number, number[]>(),
    edges = new Map<number, number[]>(),
    pairs: number[] = [];
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const a = one[indices[3 * t + k]!]!,
        b = one[indices[3 * t + ((k + 1) % 3)]!]!,
        key = Math.min(a, b) * 2 ** 26 + Math.max(a, b),
        other = edges.get(key);
      if (other) other.push(t);
      else edges.set(key, [t]);
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        const list = beside.get(from);
        if (!list) beside.set(from, [to]);
        else if (!list.includes(to)) list.push(to);
      }
    }
  // Four faces meet where two walls of stone touch: that is no fold.
  for (const own of edges.values()) if (own.length === 2) pairs.push(...own);
  const measure = (t: number) => {
    const [a, b, c] = [0, 1, 2].map(
        (k) => 3 * one[indices[3 * t + k]!]!,
      ) as Vec,
      [ux, uy, uz] = [0, 1, 2].map((o) => p[b + o]! - p[a + o]!) as Vec,
      [vx, vy, vz] = [0, 1, 2].map((o) => p[c + o]! - p[a + o]!) as Vec,
      // The front of a face is on the other side in this order.
      [x, y, z] = [uz * vy - uy * vz, ux * vz - uz * vx, uy * vx - ux * vy],
      l = Math.hypot(x, y, z);
    size[t] = l;
    face.set(l ? [x / l, y / l, z / l] : [0, 0, 0], 3 * t);
  };
  const moved = new Set<number>();
  for (let round = 0; round < 6; round++) {
    for (let t = 0; t < n; t++) measure(t);
    const bad = new Set<number>();
    for (let e = 0; e < pairs.length; e += 2) {
      const [s, t] = [3 * pairs[e]!, 3 * pairs[e + 1]!],
        alike =
          face[s]! * face[t]! +
          face[s + 1]! * face[t + 1]! +
          face[s + 2]! * face[t + 2]!;
      if (alike < -0.25)
        for (const f of [s, t])
          for (let k = 0; k < 3; k++) bad.add(one[indices[f + k]!]!);
    }
    if (!bad.size) break;
    for (let step = 0; step < 4; step++)
      for (const v of bad) {
        const near = beside.get(v)!;
        for (let o = 0; o < 3; o++) {
          let sum = 0;
          for (const w of near) sum += p[3 * w + o]!;
          p[3 * v + o]! += 0.5 * (sum / near.length - p[3 * v + o]!);
        }
      }
    for (const v of bad) moved.add(v);
  }
  for (let t = 0; t < n; t++) measure(t);
  const soft = new Map<number, Vec>();
  for (const v of one) soft.set(v, [0, 0, 0]);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const sum = soft.get(one[indices[3 * t + k]!]!)!;
      for (let o = 0; o < 3; o++) sum[o]! += face[3 * t + o]! * size[t]!;
    }
  for (let i = 0; i < one.length; i++) {
    const v = one[i]!,
      sum = soft.get(v)!;
    // A fold also left some that look into the stone, and those would be black.
    if (
      !moved.has(v) &&
      sum[0] * q[3 * i]! + sum[1] * q[3 * i + 1]! + sum[2] * q[3 * i + 2]! >= 0
    )
      continue;
    const l = Math.hypot(...sum) || 1;
    for (let o = 0; o < 3; o++) {
      p[3 * i + o] = p[3 * v + o]!;
      q[3 * i + o] = sum[o]! / l;
    }
  }
}

function paint(
  net: ReturnType<typeof netOf>,
  rock: StationRock,
  field: Field,
  bench: ReturnType<typeof worksFields>["bench"],
  onProgress?: () => void,
): RockSkin {
  const { seed } = rock,
    { positions: p, normals: q } = net,
    n = p.length / 3,
    colors = new Float32Array(4 * n),
    skin = new Float32Array(4 * n),
    vein = new Float32Array(4 * n),
    veinSkin = new Float32Array(4 * n),
    lines = new Float32Array(2 * n),
    cracks = cracksOf(seed + 60, 46),
    [iron, warm] = [STONES.iron, STONES.silica],
    ore = ORES.copper,
    lamps = (rock.lamps ?? []).map(([x, y, h, color, reach]) => ({
      ...{ x, h, z: -y, reach, color: LIGHT[color] },
    }));
  for (let i = 0; i < n; i++) {
    if (onProgress && (i & 1023) === 0) onProgress();
    const [x, h, z] = [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!],
      [a, b, c] = [q[3 * i]!, q[3 * i + 1]!, q[3 * i + 2]!],
      layer =
        (0.16 * x + h + 0.1 * z) / 4.2 +
        0.8 * noise3(seed + 51, x / 33, h / 33, z / 33) +
        100,
      k = Math.floor(layer),
      tone = clamp(
        (k & 1 ? 0.5 : 0.12) +
          0.4 * hash3(seed + 52, k, 0, 0) +
          0.3 * noise3(seed + 53, x / 9, h / 9, z / 9),
      ),
      /** Patches of black stone and of old yellow. */
      black = smooth(0.12, 0.42, noise3(seed + 54, x / 34, h / 34, z / 34)),
      yellow = smooth(0.16, 0.45, noise3(seed + 55, x / 27, h / 27, z / 27)),
      { deep, fresh, road } = bench(x, -z),
      flat = smooth(0.55, 0.9, b);
    const colour = [0, 1, 2].map((o) => {
      let v = iron.a[o]! + (iron.b[o]! - iron.a[o]!) * tone;
      v += (COAL[o]! * (0.7 + 0.8 * tone) - v) * 0.75 * black;
      v += (warm.a[o]! * (0.6 + 0.9 * tone) - v) * 0.4 * yellow;
      return v;
    }) as [number, number, number];
    const mix = ([r, g, l]: RGB, t: number) => {
      colour[0] += (r - colour[0]) * t;
      colour[1] += (g - colour[1]) * t;
      colour[2] += (l - colour[2]) * t;
    };
    // Low stone lies in the shadow of the works.
    const far = DARK * (0.5 + 0.5 * smooth(-15, -4, h));
    for (let o = 0; o < 3; o++) colour[o]! *= far;
    // Dust lies where nothing slides off.
    const dust = noise3(seed + 56, x / 8, 0, z / 8);
    mix([0.105 * far, 0.078 * far, 0.06 * far], flat * clamp(0.3 + 0.5 * dust));
    if (deep > 0.4) {
      const [r, g, l] = iron.fresh;
      // What was cut last is pale, and the trucks have worn two dark lines into the way down.
      mix(
        [r * DARK, g * DARK, l * DARK],
        fresh * (1 - flat) * (0.45 + 0.35 * tone),
      );
      mix([0.15 * DARK, 0.108 * DARK, 0.078 * DARK], fresh * flat * 0.6);
      const rut = Math.min(Math.abs(road - 0.55), Math.abs(road - 0.78));
      mix([0.012, 0.01, 0.009], flat * 0.75 * smooth(0.075, 0.02, rut));
    }
    for (const [hx, hy, r, top] of rock.heaps ?? []) {
      const d = Math.hypot(x - hx, -z - hy) / r;
      if (d < 1 && h > 2 && h < top + 2)
        mix(
          [0.21 * DARK, 0.165 * DARK, 0.12 * DARK],
          smooth(1, 0.8, d) *
            (0.5 + 0.35 * noise3(seed + 57, x / 1.8, h / 1.8, z / 1.8)),
        );
    }
    let open = 0;
    for (const [far, share] of [
      [1, 0.25],
      [3.2, 0.35],
      [8, 0.4],
    ] as const)
      open +=
        share *
        clamp((1.25 * -field(x + a * far, h + b * far, z + c * far)) / far);
    const e = 0.9,
      worn = clamp(1 - field(x - a * e, h - b * e, z - c * e) / (e * 0.8)),
      shade = (0.2 + 0.8 * open) * (1 + 0.8 * worn);
    // Lamps of the works lie on the stone; the shader lets them sag with the power.
    let lit: RGB = [0, 0, 0];
    for (const lamp of lamps) {
      const [dx, dy, dz] = [lamp.x - x, lamp.h - h, lamp.z - z],
        d = Math.hypot(dx, dy, dz);
      if (d > lamp.reach * 1.6) continue;
      const facing = clamp(
          0.25 + 0.75 * ((a * dx + b * dy + c * dz) / (d || 1)),
        ),
        w =
          (LAMP_GAIN * facing * smooth(1.6, 0.1, d / lamp.reach)) /
          (1 + (2.2 * d) / lamp.reach) ** 2;
      lit = [0, 1, 2].map(
        (o) => lit[o]! + w * lamp.color[o]!,
      ) as unknown as RGB;
    }
    const glow = Math.max(...lit),
      part = glow / (glow + 1);
    for (let o = 0; o < 3; o++)
      colors[4 * i + o] =
        colour[o]! *
        shade *
        (UNLIT[o]! + (1 - UNLIT[o]!) * part) *
        (1 + ((glow ? lit[o]! / glow : 1) - 1) * part * 0.9);
    colors[4 * i + 3] = glow * (0.45 + 0.55 * open);
    const [main, side] = cracks.lines(x, h, z),
      // Copper shows where they dug for it, and in a few places they had not come to.
      rich =
        deep > 0.4
          ? 0.8 * smooth(0, 0.45, noise3(seed + 58, x / 16, h / 16, z / 16))
          : 0.55 * smooth(0.4, 0.62, noise3(seed + 59, x / 23, h / 23, z / 23));
    lines.set([main, side], 2 * i);
    skin.set([iron.metal, iron.rough, cracks.side(main), 0.55], 4 * i);
    vein.set(
      [...ore.colour.map((v) => v * (0.15 + 0.25 * shade)), rich] as number[],
      4 * i,
    );
    veinSkin.set([ore.metal, ore.rough, 0, ore.out], 4 * i);
  }
  return {
    ...net,
    ...{ colors, skin, vein, veinSkin, lines },
    heat: new Float32Array(n),
  };
}

/** Loose stones of the same rock, about the middle of the group. */
export function buildWorksDrift(
  rock: StationRock,
  stones: WorksDrift,
  [mx, my, mz]: readonly [number, number, number],
): RockSkin {
  const { seed } = rock,
    field: Field = (x, h, z) => {
      let most = -9;
      for (let i = 0; i < stones.length; i++) {
        const [sx, sy, sz, r] = stones[i]!,
          [dx, dy, dz] = [x + mx - sx, h + mz - sz, z - my + sy],
          d = Math.hypot(dx, dy, dz);
        if (d > r * 1.6) {
          most = Math.max(most, r - d);
          continue;
        }
        let inside = r - d;
        for (let k = 0; k < 11; k++) {
          const up = 1 - (2 * (k + 0.5)) / 11,
            w = Math.sqrt(1 - up * up),
            t = k * 2.4 + 6 * hash3(seed + 70, i, k, 0);
          inside = softMin(
            inside,
            r * (0.5 + 0.4 * hash3(seed + 71, i, k, 1)) -
              (Math.cos(t) * w * dx + up * dy + Math.sin(t) * w * dz),
            0.12,
          );
        }
        most = Math.max(most, inside);
      }
      return most;
    };
  const parts = stones.map(([sx, sy, sz, r]) => {
    const [x, h, z] = [sx - mx, sz - mz, my - sy],
      e = r * 1.1;
    return netOf(
      field,
      field,
      0.35,
      [x - e, h - e, z - e, x + e, h + e, z + e],
      Math.max(0.28, r * 0.3),
    );
  });
  let from = 0;
  const indices = parts.flatMap((part) => {
    const own = Array.from(part.indices, (i) => i + from);
    from += part.positions.length / 3;
    return own;
  });
  const join = (key: "positions" | "normals") =>
    Float32Array.from(parts.flatMap((part) => Array.from(part[key])));
  return paint(
    {
      positions: join("positions"),
      normals: join("normals"),
      indices: Uint32Array.from(indices),
      asked: 0,
    },
    { ...rock, lamps: [], heaps: [] },
    field,
    () => ({ deep: 0, fresh: 0, road: 0 }),
  );
}
