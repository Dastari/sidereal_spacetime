import "./placed-geometry-assets";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  FED_SENTINEL,
  STATION_PLANS,
  WREN_PLAN,
} from "@sidereal/content/prefabs";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { createPrefabShipView } from "../packages/render/src/prefab-ship/ship-view";
import {
  AIRLOCK_FLIGHT_HEIGHT_M,
  DOOR_FLOOR_M,
  prefabDoorSpecs,
} from "../packages/render/src/prefab-ship/doors";
import { articulateParts } from "../packages/render/src/orbital-parts";
import { playback } from "../packages/render/src/orbital-motion";
import { createShipLanding } from "../packages/render/src/structure/landing";
import type { AuthoredRange } from "../packages/render/src/prefab-ship/wayfarer-authored-study";

/** npx tsx scripts/placed-geometry-moving.ts [plan id ...]
 * What the moving parts outside of a ship pass through: guns and dishes in every
 * direction they turn, struts and stairs on their way out, airlock leaves and the
 * tube and clamps of a station. `placed-geometry-ships.ts` measures the same ships at
 * rest, and with it the shutters: they lie on their panes, 2 cm in front of them.
 * With ALL=1 it also lists what only grazes.
 *
 * Space around a moving part is cut into cells. The inside of every thing that rests
 * is filled, so that a hit has a depth: cells from its nearest surface. */
const CELL = 0.025,
  /** A gun turns by at most this much between two poses at its tip, metres. */
  STEP = 0.035,
  LEAST = 0.05,
  /** Between two that turn, larger cells do. */
  COARSE = 0.05,
  UP = { lo: -3, hi: 6 };
type Vec = [number, number, number];
type Triangles = number[];
type Box = { lo: Vec; hi: Vec };
interface Thing {
  name: string;
  still: Triangles;
  /** The meshes that move, each with its share of the thing. */
  moving: { mesh: Mesh; tag: string; points: Triangles }[];
  structure: boolean;
}
interface Hit {
  a: string;
  b: string;
  at: Vec;
  depth: number;
  cells: number;
  when: string;
}
const catalog = defaultPrefabComponentCatalog();
const STRUCTURE =
  /^(wall|post|bulkhead|hull|roof(-skin|-shoulder|-plinth|-joint)?|hull-(bay|corner|upper)|structure|nose|canopy|glass|dressing)$/;

/** Points of a triangle no further apart than a cell. */
function eachPoint(
  t: Triangles,
  visit: (x: number, y: number, z: number, p: number, q: number) => void,
) {
  for (let i = 0; i < t.length; i += 9) {
    const ax = t[i],
      ay = t[i + 1],
      az = t[i + 2],
      ux = t[i + 3] - ax,
      uy = t[i + 4] - ay,
      uz = t[i + 5] - az,
      vx = t[i + 6] - ax,
      vy = t[i + 7] - ay,
      vz = t[i + 8] - az,
      n = Math.max(
        1,
        Math.ceil(
          Math.max(
            Math.hypot(ux, uy, uz),
            Math.hypot(vx, vy, vz),
            Math.hypot(ux - vx, uy - vy, uz - vz),
          ) /
            (CELL * 0.9),
        ),
      );
    for (let r = 0; r <= n; r++)
      for (let s = 0; s <= n - r; s++) {
        const p = r / n,
          q = s / n;
        visit(
          ax + ux * p + vx * q,
          ay + uy * p + vy * q,
          az + uz * p + vz * q,
          p,
          q,
        );
      }
  }
}
/** One point for each cell that a thing touches: the same surface, much less to turn. */
function pointsOf(t: Triangles, cell?: number): Triangles {
  const out: Triangles = [],
    seen = new Set<number>(),
    size = cell ?? CELL,
    visit = (x: number, y: number, z: number) => {
      const key =
        Math.floor(x / size) +
        4000 +
        8000 *
          (Math.floor(y / size) + 1000 + 2000 * (Math.floor(z / size) + 4000));
      if (seen.has(key)) return;
      seen.add(key);
      out.push(x, y, z);
    };
  // Points that were sampled once only become fewer.
  if (cell)
    for (let i = 0; i < t.length; i += 3) visit(t[i], t[i + 1], t[i + 2]);
  else eachPoint(t, visit);
  return out;
}
function bounds(t: Triangles, into?: Box) {
  const box = into ?? {
    lo: [Infinity, Infinity, Infinity] as Vec,
    hi: [-Infinity, -Infinity, -Infinity] as Vec,
  };
  for (let i = 0; i < t.length; i += 3)
    for (let k = 0; k < 3; k++) {
      box.lo[k] = Math.min(box.lo[k], t[i + k]);
      box.hi[k] = Math.max(box.hi[k], t[i + k]);
    }
  return box;
}
const cross = (a: Box, b: Box, by = 0): boolean =>
  [0, 1, 2].every((k) => a.lo[k] - by < b.hi[k] && b.lo[k] - by < a.hi[k]);

/** The cells around one moving part, with what rests in them. */
class Cells {
  readonly n: Vec;
  readonly owner: Uint16Array;
  readonly deep: Uint8Array;
  constructor(
    readonly lo: Vec,
    hi: Vec,
    readonly size = CELL,
  ) {
    this.n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / size) + 1) as Vec;
    const all = this.n[0] * this.n[1] * this.n[2];
    this.owner = new Uint16Array(all);
    this.deep = new Uint8Array(all);
  }
  index(x: number, y: number, z: number) {
    const i = Math.floor((x - this.lo[0]) / this.size),
      j = Math.floor((y - this.lo[1]) / this.size),
      k = Math.floor((z - this.lo[2]) / this.size);
    return i < 0 ||
      j < 0 ||
      k < 0 ||
      i >= this.n[0] ||
      j >= this.n[1] ||
      k >= this.n[2]
      ? -1
      : i + this.n[0] * (j + this.n[1] * k);
  }
  place(at: number): Vec {
    const [a, b] = this.n;
    return [
      this.lo[0] + ((at % a) + 0.5) * this.size,
      this.lo[1] + ((Math.floor(at / a) % b) + 0.5) * this.size,
      this.lo[2] + (Math.floor(at / (a * b)) + 0.5) * this.size,
    ];
  }
  /** Fills the inside of a closed thing: between a face that looks down and the next
   * one above it that looks up. An open surface only fills the cells it lies in. */
  fill(id: number, t: Triangles) {
    const [nx, , nz] = this.n,
      hits = new Map<number, [number, number][]>();
    for (let i = 0; i < t.length; i += 9) {
      const x = t[i] - this.lo[0],
        z = t[i + 2] - this.lo[2],
        ux = t[i + 3] - t[i],
        uz = t[i + 5] - t[i + 2],
        vx = t[i + 6] - t[i],
        vz = t[i + 8] - t[i + 2],
        det = ux * vz - uz * vx;
      if (Math.abs(det) < 1e-9) continue;
      const i0 = Math.max(0, Math.ceil((x + Math.min(0, ux, vx)) / CELL - 0.5)),
        i1 = Math.min(
          nx - 1,
          Math.floor((x + Math.max(0, ux, vx)) / CELL - 0.5),
        ),
        k0 = Math.max(0, Math.ceil((z + Math.min(0, uz, vz)) / CELL - 0.5)),
        k1 = Math.min(
          nz - 1,
          Math.floor((z + Math.max(0, uz, vz)) / CELL - 0.5),
        );
      for (let c = i0; c <= i1; c++)
        for (let k = k0; k <= k1; k++) {
          // A hair off the middle: nothing is built there.
          const a = (c + 0.5003) * CELL - x,
            b = (k + 0.4996) * CELL - z,
            p = (a * vz - b * vx) / det,
            q = (ux * b - uz * a) / det;
          if (p < 0 || q < 0 || p + q > 1) continue;
          const y =
              t[i + 1] + p * (t[i + 4] - t[i + 1]) + q * (t[i + 7] - t[i + 1]),
            key = c + nx * k,
            row = hits.get(key);
          // The turn of the corners tells the side in the plan: up is negative.
          const side = det < 0 ? 1 : -1;
          if (row) row.push([y, side]);
          else hits.set(key, [[y, side]]);
        }
    }
    for (const [key, row] of hits) {
      row.sort((a, b) => a[0] - b[0]);
      let inside = 0;
      for (let i = 0; i < row.length - 1; i++) {
        inside -= row[i][1];
        if (inside <= 0) continue;
        const from = Math.max(
            0,
            Math.ceil((row[i][0] - this.lo[1]) / CELL - 0.5),
          ),
          to = Math.min(
            this.n[1] - 1,
            Math.floor((row[i + 1][0] - this.lo[1]) / CELL - 0.5),
          );
        for (let j = from; j <= to; j++) {
          const at = (key % nx) + nx * (j + this.n[1] * Math.floor(key / nx));
          this.owner[at] ||= id;
        }
      }
    }
    this.skin(id, t);
  }
  skin(id: number, t: Triangles) {
    const low = this.lo[1],
      high = low + this.n[1] * this.size,
      beside: Triangles = [];
    for (let i = 0; i < t.length; i += 9)
      if (
        Math.max(t[i + 1], t[i + 4], t[i + 7]) >= low &&
        Math.min(t[i + 1], t[i + 4], t[i + 7]) <= high
      )
        for (let j = i; j < i + 9; j++) beside.push(t[j]);
    eachPoint(beside, (x, y, z) => {
      const at = this.index(x, y, z);
      if (at >= 0) this.owner[at] ||= id;
    });
  }
  /** Cells from the nearest free cell, the same way in all directions. */
  measure() {
    const { owner, deep, n } = this,
      steps = [1, n[0], n[0] * n[1]];
    let edge: number[] = [];
    for (let at = 0; at < owner.length; at++)
      if (owner[at]) {
        const c = [
          at % n[0],
          Math.floor(at / n[0]) % n[1],
          Math.floor(at / steps[2]),
        ];
        if (
          steps.some(
            (s, k) =>
              (c[k] > 0 && !owner[at - s]) ||
              (c[k] < n[k] - 1 && !owner[at + s]),
          )
        ) {
          deep[at] = 1;
          edge.push(at);
        }
      }
    for (let d = 2; edge.length && d < 40; d++) {
      const next: number[] = [];
      for (const at of edge)
        for (const s of steps)
          for (const to of [at - s, at + s])
            if (owner[to] && !deep[to]) {
              deep[to] = d;
              next.push(to);
            }
      edge = next;
    }
  }
}

/** Triangles of everything drawn, in the frame of the ship. A mesh that moves keeps
 * its own corners apart. */
function thingsOf(meshes: Iterable<unknown>) {
  const things = new Map<string, Thing>();
  for (const mesh of meshes) {
    if (
      !(mesh instanceof Mesh) ||
      !mesh.isEnabled() ||
      !mesh.getTotalIndices() ||
      mesh.metadata?.role === "effect"
    )
      continue;
    const p = mesh.getVerticesData("position"),
      indices = mesh.getIndices()!;
    if (!p) continue;
    const ranges: AuthoredRange[] = mesh.metadata?.authoredStudy
      ?.placementRanges ?? [
      {
        object: mesh.name,
        role: mesh.metadata?.role,
        indexStart: 0,
        indexCount: indices.length,
      },
    ];
    const world = mesh.computeWorldMatrix(true),
      places = mesh.thinInstanceCount
        ? mesh
            .thinInstanceGetWorldMatrices()
            .slice(0, mesh.thinInstanceCount)
            .map((own) => own.multiply(world))
        : [world],
      tag: string | undefined = mesh.metadata?.orbitalJoint;
    for (const r of ranges) {
      const name = r.object
          .replace(/(\.glb):.*/, "$1")
          .replace(/^propulsion:/, "mount:")
          .replace(/^authored-study:.*,"([^"]+)"\]:out$/, "$1"),
        structure = STRUCTURE.test(r.role ?? "");
      let thing = things.get(name);
      if (!thing)
        things.set(name, (thing = { name, still: [], moving: [], structure }));
      const out: Triangles = [],
        v = Vector3.Zero();
      for (const place of places) {
        const flip = place.determinant() < 0;
        for (let j = r.indexStart; j < r.indexStart + r.indexCount; j += 3)
          for (const k of flip ? [0, 2, 1] : [0, 1, 2]) {
            const i = indices[j + k] * 3;
            Vector3.TransformCoordinatesFromFloatsToRef(
              p[i],
              p[i + 1],
              p[i + 2],
              place,
              v,
            );
            out.push(v.x, v.y, v.z);
          }
      }
      if (tag) thing.moving.push({ mesh, tag, points: pointsOf(out) });
      else for (const x of out) thing.still.push(x);
    }
  }
  return things;
}
function turned(t: Triangles, by: Matrix) {
  const out: Triangles = new Array(t.length),
    v = Vector3.Zero();
  for (let i = 0; i < t.length; i += 3) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      t[i],
      t[i + 1],
      t[i + 2],
      by,
      v,
    );
    out[i] = v.x;
    out[i + 1] = v.y;
    out[i + 2] = v.z;
  }
  return out;
}
function slab(
  centre: readonly number[],
  along: readonly number[],
  out: readonly number[],
  half: number,
  from: number,
  to: number,
  low: number,
  high: number,
): Triangles {
  const corner = (a: number, o: number, y: number) => [
      centre[0] + along[0] * a + out[0] * o,
      y,
      -(centre[1] + along[1] * a + out[1] * o),
    ],
    q = [low, high].flatMap((y) => [
      corner(-half, from, y),
      corner(half, from, y),
      corner(half, to, y),
      corner(-half, to, y),
    ]),
    faces = [
      [0, 1, 2, 3],
      [7, 6, 5, 4],
      [1, 0, 4, 5],
      [2, 1, 5, 6],
      [3, 2, 6, 7],
      [0, 3, 7, 4],
    ],
    mirrored = along[0] * out[1] - along[1] * out[0] < 0;
  return faces.flatMap((f) => {
    const [a, b, c, d] = mirrored ? [...f].reverse() : f;
    return [a, b, c, a, c, d].flatMap((i) => q[i]);
  });
}

/** Something that turns about an upright axis, up to `end` degrees to each side. */
interface Turning {
  name: string;
  points: Triangles;
  x: number;
  z: number;
  /** How far out it is, metres. */
  tip: number;
  end: number;
  reach: Box;
}
/** Only those between the heights of what they could meet. */
function within(points: Triangles, { lo, hi }: Box) {
  const out: Triangles = [];
  for (let i = 0; i < points.length; i += 3)
    if (points[i + 1] >= lo[1] && points[i + 1] <= hi[1])
      out.push(points[i], points[i + 1], points[i + 2]);
  return out;
}
function* turnedAbout(
  { x: ax, z: az, tip, end }: Turning,
  rest: Triangles,
  step: number,
) {
  const n = Math.ceil((((end * 2) / 180) * Math.PI * tip) / step);
  for (let i = 0; i <= n; i++) {
    const degrees = -end + (2 * end * i) / n,
      a = (degrees * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a),
      points = new Float64Array(rest.length) as unknown as Triangles;
    for (let j = 0; j < rest.length; j += 3) {
      const x = rest[j] - ax,
        z = rest[j + 2] - az;
      points[j] = ax + x * c + z * s;
      points[j + 1] = rest[j + 1];
      points[j + 2] = az - x * s + z * c;
    }
    yield { when: String(Math.round(degrees)), points };
  }
}
/** How far out it reaches at every height. */
function profile({ points, x, z }: Turning, up: number) {
  const out = new Map<number, number>();
  for (let i = 0; i < points.length; i += 3) {
    const row = Math.floor((points[i + 1] + up) / CELL),
      far = Math.hypot(points[i] - x, points[i + 2] - z);
    if (far > (out.get(row) ?? 0)) out.set(row, far);
  }
  return out;
}
const meets = (a: Map<number, number>, b: Map<number, number>, apart: number) =>
  [...a].some(([row, far]) => far + (b.get(row) ?? -Infinity) > apart);

/** Only the triangles over or in the cells. */
function clipped(t: Triangles, { lo, n, size }: Cells) {
  const out: Triangles = [];
  for (let i = 0; i < t.length; i += 9) {
    let far = false;
    for (let k = 0; k < 3 && !far; k++) {
      const a = t[i + k],
        b = t[i + 3 + k],
        c = t[i + 6 + k];
      far =
        Math.max(a, b, c) < lo[k] || Math.min(a, b, c) > lo[k] + n[k] * size;
      // Above and below, a face still tells what is inside.
      if (k === 1) far = false;
    }
    if (!far) for (let j = i; j < i + 9; j++) out.push(t[j]);
  }
  return out;
}

interface Move {
  name: string;
  /** Its points (`pointsOf`) in every pose. */
  poses: (within: Box) => Iterable<{ when: string; points: Triangles }>;
  /** What it may touch: its own foot, its own bay. */
  own: (thing: string) => boolean;
  reach: Box;
}
function follow(
  move: Move,
  still: { name: string; triangles: Triangles; box: Box }[],
  found: Hit[],
) {
  const near = still.filter(
    (s) => !move.own(s.name) && cross(s.box, move.reach),
  );
  if (!near.length) return;
  // Cells only where something rests, and one thing at a time when they lie far apart.
  const reach = near.reduce(
    (box, s) => {
      for (let k = 0; k < 3; k++) {
        box.lo[k] = Math.min(
          box.lo[k],
          Math.max(s.box.lo[k], move.reach.lo[k]),
        );
        box.hi[k] = Math.max(
          box.hi[k],
          Math.min(s.box.hi[k], move.reach.hi[k]),
        );
      }
      return box;
    },
    { lo: [...move.reach.hi] as Vec, hi: [...move.reach.lo] as Vec },
  );
  if (
    near.length > 1 &&
    reach.lo.reduce((v, lo, k) => (v * (reach.hi[k] - lo)) / CELL, 1) > 2e7
  ) {
    for (const s of near) follow(move, [s], found);
    return;
  }
  const cells = new Cells(
    reach.lo.map((v) => v - CELL * 8) as Vec,
    reach.hi.map((v) => v + CELL * 8) as Vec,
  );
  near.forEach((s, i) => cells.fill(i + 1, clipped(s.triangles, cells)));
  cells.measure();
  const hits = new Map<
    number,
    { depth: number; at: number; cells: Set<number>; when: string[] }
  >();
  for (const { when, points } of move.poses(reach))
    for (let i = 0; i < points.length; i += 3) {
      const at = cells.index(points[i], points[i + 1], points[i + 2]);
      if (at < 0 || !cells.owner[at]) continue;
      const id = cells.owner[at];
      let hit = hits.get(id);
      if (!hit)
        hits.set(id, (hit = { depth: 0, at, cells: new Set(), when: [] }));
      hit.cells.add(at);
      if (cells.deep[at] > hit.depth) {
        hit.depth = cells.deep[at];
        hit.at = at;
      }
      if (cells.deep[at] > 1 && hit.when.at(-1) !== when) hit.when.push(when);
    }
  for (const [id, { depth, at, cells: count, when }] of hits)
    found.push({
      a: move.name,
      b: near[id - 1].name,
      at: cells.place(at),
      depth: depth * CELL,
      cells: count.size,
      when: spans(when),
    });
}
/** "10 11 12 40" as "10..12 40". */
function spans(when: string[]) {
  const n = when.map(Number);
  if (n.some(Number.isNaN)) return when.slice(0, 4).join(" ");
  n.sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < n.length;) {
    let j = i;
    while (j + 1 < n.length && n[j + 1] - n[j] < 6) j++;
    out.push(i === j ? `${n[i]}` : `${n[i]}..${n[j]}`);
    i = j + 1;
  }
  return out.join(" ");
}

let bad = 0;
const only = process.argv.slice(2);
for (const doc of [
  ...SHIP_PLANS,
  ...STATION_PLANS,
  FED_SENTINEL,
  // Older designs that still fly, only when they are named.
  ...(only.length ? PREFAB_SHIPS : [WREN_PLAN]),
]) {
  if (only.length && !only.includes(doc.id)) continue;
  const start = performance.now(),
    engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const view = await createPrefabShipView(scene, doc, {
    catalog,
    view: "flight",
    batch: false,
    exteriorOnly: true,
  });
  const things = thingsOf(view.root.getChildMeshes()),
    still = [...things.values()]
      .filter((t) => t.still.length)
      .map((t) => ({
        name: t.name,
        triangles: t.still,
        box: bounds(t.still),
        structure: t.structure,
      })),
    solid = still.filter((s) => s.box.hi[1] > UP.lo && s.box.lo[1] < UP.hi),
    found: Hit[] = [];

  // Guns, scanners and every other joint that a mount drives.
  const meshes = view.root
      .getChildMeshes()
      .filter((m) => m.isEnabled() && m.metadata?.orbitalJoint),
    headings = new Map<string, number>(),
    controls = { ...playback(), mountHeadings: headings },
    drive = articulateParts(meshes, controls),
    arcs = new Map(
      prefabMountArcs(doc, catalog).map((a) => ["mount:" + a.mount, a]),
    ),
    pose = (points: Triangles, mesh: Mesh, rest: Matrix) =>
      turned(points, rest.multiply(mesh.computeWorldMatrix(true)));
  const rests = new Map(
    meshes.map((m) => [m, Matrix.Invert(m.computeWorldMatrix(true))]),
  );
  const moves: Move[] = [],
    turning: Turning[] = [];
  for (const thing of things.values()) {
    if (!thing.moving.length) continue;
    const arc = arcs.get(thing.name);
    const turn = (degrees: number) => {
      headings.clear();
      headings.set(thing.name, (degrees * Math.PI) / 180);
      drive?.(0);
      return thing.moving.flatMap(({ mesh, points }) =>
        pose(points, mesh, rests.get(mesh)!),
      );
    };
    const samples: { when: string; points: Triangles }[] = [];
    // Which corners turn with the heading, and how far out they are.
    const rest = turn(0),
      half = turn(180);
    let tip = 0;
    for (let i = 0; i < rest.length; i += 3)
      tip = Math.max(
        tip,
        Math.hypot(half[i] - rest[i], half[i + 2] - rest[i + 2]) / 2,
      );
    if (tip > 0.02) {
      const all = (arc?.arcDeg ?? 360) >= 360,
        end = all ? 180 : arc!.arcDeg / 2;
      // One axis for all of a gun: turned once, then around it by sums.
      const axis = { x: 0, z: 0 };
      for (let i = 0; i < rest.length; i += 3) {
        const x = (rest[i] + half[i]) / 2,
          z = (rest[i + 2] + half[i + 2]) / 2;
        if (Math.hypot(half[i] - rest[i], half[i + 2] - rest[i + 2]) > tip) {
          axis.x = x;
          axis.z = z;
          break;
        }
      }
      const low = bounds(rest),
        turn: Turning = {
          name: thing.name,
          points: rest,
          ...axis,
          tip,
          end,
          reach: {
            lo: [axis.x - tip, low.lo[1], axis.z - tip],
            hi: [axis.x + tip, low.hi[1], axis.z + tip],
          },
        };
      turning.push(turn);
      moves.push({
        name: thing.name,
        own: (name) => name === thing.name,
        reach: turn.reach,
        poses: (box) => turnedAbout(turn, within(rest, box), STEP),
      });
    }
    // The rest of its joints over one long run at work.
    headings.clear();
    headings.set(thing.name, 0);
    for (const state of ["running", "firing"] as const) {
      controls.state = state;
      for (let s = 0; s < 60; s++) {
        drive?.(0.1);
        if (s % 3 === 0)
          samples.push({
            when: state,
            points: thing.moving.flatMap(({ mesh, points }) =>
              pose(points, mesh, rests.get(mesh)!),
            ),
          });
      }
    }
    controls.state = "running";
    const reach = samples.reduce((box, s) => bounds(s.points, box), bounds([]));
    moves.push({
      name: thing.name + " at work",
      own: (name) => name === thing.name,
      reach,
      poses: () => samples,
    });
  }
  // Struts and stairs on their way out.
  const landing = createShipLanding(scene, view.root, doc, catalog);
  const legs: { when: string; points: Triangles }[] = [];
  if (landing) {
    // The corners keep their order in every pose, so the surface is sampled once.
    const parts = landing.meshes.map((mesh) => ({
      mesh: mesh as Mesh,
      samples: [] as number[],
    }));
    landing.setStruts(1, 0);
    landing.setStairs(1);
    const frame = view.root.computeWorldMatrix(true);
    for (const { mesh, samples } of parts) {
      const p = mesh.getVerticesData("position")!,
        indices = mesh.getIndices()!,
        seen = new Set<string>();
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [
            indices[i] * 3,
            indices[i + 1] * 3,
            indices[i + 2] * 3,
          ],
          corners = [a, b, c].flatMap((v) => [p[v], p[v + 1], p[v + 2]]);
        eachPoint(corners, (x, y, z, q, r) => {
          const key = [x, y, z].map((v) => Math.floor(v / CELL)).join();
          if (seen.has(key)) return;
          seen.add(key);
          samples.push(a, b, c, q, r);
        });
      }
    }
    const draw = (when: string) => {
      const points: Triangles = [];
      for (const { mesh, samples } of parts) {
        const p = mesh.getVerticesData("position")!;
        for (let i = 0; i < samples.length; i += 5) {
          const a = samples[i],
            b = samples[i + 1],
            c = samples[i + 2],
            q = samples[i + 3],
            r = samples[i + 4];
          for (let k = 0; k < 3; k++)
            points.push(p[a + k] * (1 - q - r) + p[b + k] * q + p[c + k] * r);
        }
      }
      legs.push({ when, points: turned(points, frame) });
    };
    for (let i = 1; i <= 24; i++) {
      landing.setStruts(i / 24, 0);
      landing.setStairs(i / 24);
      draw(`out ${(i / 24).toFixed(2)}`);
    }
    landing.setStruts(1, 1);
    draw("standing");
    moves.push({
      name: "struts and stairs",
      // They come out of the hull; what matters is what hangs on it.
      own: (name) => !!still.find((s) => s.name === name)?.structure,
      reach: legs.reduce((box, s) => bounds(s.points, box), bounds([])),
      poses: () => legs,
    });
  }
  // Leaves of the airlocks, and the tube of a station in front of them.
  const doors: typeof solid = [];
  for (const door of prefabDoorSpecs(doc, catalog)) {
    if (!door.exterior) continue;
    const wide = Math.min(door.span / 2, 0.82),
      leaf = slab(
        door.center,
        door.along,
        door.normal,
        wide,
        0.02,
        0.16,
        DOOR_FLOOR_M,
        DOOR_FLOOR_M + AIRLOCK_FLIGHT_HEIGHT_M,
      );
    doors.push({
      name: "leaf " + door.id,
      triangles: leaf,
      box: bounds(leaf),
      structure: false,
    });
  }
  const tubes: typeof solid = [];
  for (const lock of prefabEvaModel(doc, catalog).airlocks) {
    const along = [-lock.normal[1], lock.normal[0]],
      tube = slab(lock.hatch, along, lock.normal, 1.88, 0, 5, -0.1, 2.75);
    tubes.push({
      name: "tube at " + lock.id,
      triangles: tube,
      box: bounds(tube),
      structure: false,
    });
    for (const side of [-3, 3]) {
      const hand = slab(
        [lock.hatch[0] + along[0] * side, lock.hatch[1] + along[1] * side],
        along,
        lock.normal,
        0.35,
        0.4,
        5,
        0.4,
        1.6,
      );
      tubes.push({
        name: "clamp at " + lock.id,
        triangles: hand,
        box: bounds(hand),
        structure: false,
      });
    }
  }
  for (const move of moves) {
    follow(move, solid, found);
    if (!move.name.startsWith("struts"))
      follow(move, [...doors, ...tubes], found);
    else follow(move, doors, found);
  }
  // Two that turn: each against all the places of the other, and how much higher one of
  // them must stand so that they pass (`gun-kit/plinths.ts`).
  for (const [i, a] of turning.entries())
    for (const b of turning.slice(i + 1)) {
      if (!cross(a.reach, b.reach)) continue;
      if (a.end < 180 && b.end < 180) {
        // Two with a narrow arc aim at the same place: they turn together.
        const all = bounds(b.points),
          cells = new Cells(all.lo, all.hi),
          worst = { cells: 0, at: -1, wide: 0, when: "" };
        for (let i = 0; i < b.points.length; i += 3) {
          const c = cells.index(b.points[i], b.points[i + 1], b.points[i + 2]);
          if (c >= 0) cells.owner[c] = 1;
        }
        const end = Math.min(a.end, b.end);
        for (let h = -end; h <= end; h += 1) {
          // The same as turning both: `a` goes around `b` the other way.
          const angle = (-h * Math.PI) / 180,
            dx = a.x - b.x,
            dz = a.z - b.z,
            by = [
              dx * Math.cos(angle) + dz * Math.sin(angle) - dx,
              dz * Math.cos(angle) - dx * Math.sin(angle) - dz,
            ],
            hit = new Set<number>();
          for (let i = 0; i < a.points.length; i += 3) {
            const c = cells.index(
              a.points[i] + by[0],
              a.points[i + 1],
              a.points[i + 2] + by[1],
            );
            if (c >= 0 && cells.owner[c]) hit.add(c);
          }
          const box = bounds([...hit].flatMap((c) => cells.place(c))),
            wide = Math.min(...[0, 1, 2].map((k) => box.hi[k] - box.lo[k]));
          if (hit.size && wide >= worst.wide)
            Object.assign(worst, {
              ...{ cells: hit.size, at: [...hit][0], wide },
              when: `both turned ${Math.round(h)}`,
            });
        }
        if (worst.cells)
          found.push({
            ...{ a: a.name, b: b.name, at: cells.place(worst.at) },
            ...{
              depth: worst.wide + CELL,
              cells: worst.cells,
              when: worst.when,
            },
          });
        continue;
      }
      const cells = new Cells(
        a.reach.lo.map((v, k) => Math.max(v, b.reach.lo[k])) as Vec,
        a.reach.hi.map((v, k) => Math.min(v, b.reach.hi[k])) as Vec,
        COARSE,
      );
      const each = (turn: Turning, visit: (at: number) => void) => {
        const points = pointsOf(turn.points, COARSE);
        for (const { points: at } of turnedAbout(turn, points, COARSE * 1.3))
          for (let i = 0; i < at.length; i += 3) {
            const c = cells.index(at[i], at[i + 1], at[i + 2]);
            if (c >= 0) visit(c);
          }
      };
      each(a, (c) => {
        cells.owner[c] = 1;
      });
      let hits = 0,
        at = -1;
      each(b, (c) => {
        if (cells.owner[c] === 1) {
          cells.owner[c] = 2;
          hits++;
          at = c;
        }
      });
      if (!hits) continue;
      const apart = Math.hypot(a.x - b.x, a.z - b.z),
        lift = (up: Turning, low: Turning) => {
          for (let by = 0; by < 5; by += 0.05)
            if (!meets(profile(up, by), profile(low, 0), apart)) return by;
          return 5;
        };
      found.push({
        a: a.name,
        b: b.name,
        at: cells.place(at),
        depth: LEAST,
        cells: hits,
        when: `both turning, ${apart.toFixed(2)} m apart: ${a.name} ${lift(a, b).toFixed(2)} higher or ${b.name} ${lift(b, a).toFixed(2)}`,
      });
    }
  // Mounts at rest that stand in a tube.
  for (const s of solid) {
    if (s.structure) continue;
    for (const t of tubes)
      if (cross(s.box, t.box)) {
        follow(
          {
            name: s.name,
            own: () => false,
            reach: s.box,
            poses: () => [{ when: "", points: pointsOf(s.triangles) }],
          },
          [t],
          found,
        );
      }
  }
  found.sort((a, b) => b.depth - a.depth || b.cells - a.cells);
  for (const h of found)
    if ((h.depth >= LEAST && h.cells >= 20) || process.env.ALL) {
      bad++;
      console.log(
        doc.id,
        h.depth.toFixed(3),
        `${h.cells} cells`,
        `at ${h.at[0].toFixed(2)},${(-h.at[2]).toFixed(2)},${h.at[1].toFixed(2)}`,
        h.a,
        "/",
        h.b,
        h.when,
      );
    }
  console.error(
    doc.id,
    moves.length,
    "moving",
    solid.length,
    "at rest",
    Math.round(performance.now() - start),
    "ms",
  );
  view.dispose();
  landing?.dispose();
  engine.dispose();
}
console.log(bad, "places");
