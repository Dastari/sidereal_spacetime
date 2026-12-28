import {
  flatOverlaps,
  type FlatFaces,
} from "../packages/render/src/station/flat-overlaps";

export type Vec = [number, number, number];
export type Box = { lo: Vec; hi: Vec };
export type Part = Box & { name: string; faces?: FlatFaces };
export interface Finding {
  place: string;
  kind: string;
  a: string;
  b: string;
  at: Vec;
  depth: number;
}
const axes = [0, 1, 2] as const;
export function around(name: string, faces: FlatFaces): Part {
  const lo: Vec = [Infinity, Infinity, Infinity],
    hi: Vec = [-Infinity, -Infinity, -Infinity];
  const p = faces.positions;
  for (let i = 0; i < p.length; i += 3) {
    const v = [p[i], -p[i + 2], p[i + 1]];
    for (const k of axes) {
      lo[k] = Math.min(lo[k], v[k]);
      hi[k] = Math.max(hi[k], v[k]);
    }
  }
  return { name, lo, hi, faces };
}
export function box(
  name: string,
  x: number,
  y: number,
  bottom: number,
  w: number,
  d: number,
  top: number,
  swap = false,
): Part {
  if (swap) [w, d] = [d, w];
  return {
    name,
    lo: [x - w / 2, y - d / 2, bottom],
    hi: [x + w / 2, y + d / 2, top],
  };
}
export function contact(a: Box, b: Box) {
  const lo = axes.map((k) => Math.max(a.lo[k], b.lo[k])),
    hi = axes.map((k) => Math.min(a.hi[k], b.hi[k]));
  return {
    depth: Math.min(...axes.map((k) => hi[k] - lo[k])),
    at: axes.map((k) => (lo[k] + hi[k]) / 2) as Vec,
  };
}
// Cast vertical rays at the same points through both meshes. A rack surrounding
// a crate is not a collision. Only count an interval bounded by a bottom and
// a top. Thin trim and open surfaces still need the camera review.
const samples = 7;
function columns(
  { positions: p, indices, normals }: FlatFaces,
  lo: number[],
  hi: number[],
) {
  const n = samples,
    dx = (hi[0] - lo[0]) / n,
    dy = (hi[1] - lo[1]) / n;
  const hits = Array.from({ length: n * n }, () => [] as number[]);
  for (let t = 0; t < indices.length; t += 3) {
    const i = 3 * indices[t],
      j = 3 * indices[t + 1],
      k = 3 * indices[t + 2];
    const x = p[i],
      y = -p[i + 2],
      u = p[j] - x,
      v = -p[j + 2] - y,
      w = p[k] - x,
      h = -p[k + 2] - y,
      det = u * h - w * v;
    if (Math.abs(det) < 1e-10) continue;
    const r0 = Math.max(0, Math.floor((x + Math.min(0, u, w) - lo[0]) / dx)),
      r1 = Math.min(n - 1, Math.floor((x + Math.max(0, u, w) - lo[0]) / dx));
    const s0 = Math.max(0, Math.floor((y + Math.min(0, v, h) - lo[1]) / dy)),
      s1 = Math.min(n - 1, Math.floor((y + Math.max(0, v, h) - lo[1]) / dy));
    for (let r = r0; r <= r1; r++)
      for (let s = s0; s <= s1; s++) {
        const a = lo[0] + (r + 0.51) * dx - x,
          b = lo[1] + (s + 0.49) * dy - y;
        const m = (a * h - b * w) / det,
          q = (u * b - v * a) / det;
        if (m < 0 || q < 0 || m + q > 1) continue;
        const z =
          p[i + 1] + m * (p[j + 1] - p[i + 1]) + q * (p[k + 1] - p[i + 1]);
        hits[r * n + s].push(
          z,
          normals[i + 1] + normals[j + 1] + normals[k + 1],
        );
      }
  }
  return hits.map((row) => {
    const sorted = Array.from({ length: row.length / 2 }, (_, i) => i * 2).sort(
      (a, b) => row[a] - row[b],
    );
    const spans: [number, number][] = [];
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1],
        b = sorted[i];
      if (row[a + 1] < 0 && row[b + 1] > 0) spans.push([row[a], row[b]]);
    }
    return spans;
  });
}
function inside(a: FlatFaces, b: FlatFaces, lo: number[], hi: number[]) {
  const left = columns(a, lo, hi),
    right = columns(b, lo, hi);
  let depth = 0,
    at: Vec = [0, 0, 0];
  for (const [i, line] of left.entries())
    for (const [x, y] of line)
      for (const [u, v] of right[i]) {
        const bottom = Math.max(x, u),
          top = Math.min(y, v);
        if (top - bottom <= depth) continue;
        depth = top - bottom;
        at = [
          lo[0] +
            ((Math.floor(i / samples) + 0.51) * (hi[0] - lo[0])) / samples,
          lo[1] + (((i % samples) + 0.49) * (hi[1] - lo[1])) / samples,
          (bottom + top) / 2,
        ];
      }
  return { at, depth };
}
// Mechanical joints or contents deliberately inserted into a socket.
const joints = [
  [/^riser\./, /^rack\.(pipe|end)/], // headers take vertical feeds
  [/^pump-\d+$/, /^riser\.pump/], // coolant outlet inside the pump
  [/^board\.main/, /^(tray\.cable|rack\.end)/], // switchboard glands
  [/^cell\.side/, /^cell\.(front|open)/], // shared jamb on a cell corner
  [/^plant\.hang/, /^(slats|shelf\.office)/], // hook fastened to the slats or shelf
  [/^range\.lane/, /^range\.table/], // bench fits between lane dividers
  [/^bar\./, /^stool\.bar/], // a customer sits here
  [/^till\./, /^(east|west|north|south)$/], // counter opens in the wall

  [/^rail\.target/, /^frame\.target/], // the moving target rides its rail
  [/^gantry\.cabin#/, /^gantry\.plate#/], // cabin walls seat into their nine floor plates below walking level
  [
    /^gantry\.(grate|edge|post|leg|sill|bracket|stair)/,
    /^gantry\.(grate|edge|post|leg|sill|bracket|stair)/,
  ], // bolted walkways
  [/^(plant\.|tree\.)/, /^(plant\.|tree\.|planter\.)/], // branches and soil
] as const;
export function joint(a: Part, b: Part) {
  return joints.some(
    ([x, y]) =>
      (x.test(a.name) && y.test(b.name)) || (y.test(a.name) && x.test(b.name)),
  );
}
export function compare(place: string, a: Part, b: Part, found: Finding[]) {
  const { depth } = contact(a, b);
  if (depth < -0.0004 || !a.faces || !b.faces) return;
  if (joint(a, b)) return;
  const lo = axes.map((k) => Math.max(a.lo[k], b.lo[k])),
    hi = axes.map((k) => Math.min(a.hi[k], b.hi[k]));
  if (depth > 0.03) {
    const hit = inside(a.faces, b.faces, lo, hi);
    if (hit.depth > 0.03)
      found.push({
        place,
        kind: "solid",
        a: a.name,
        b: b.name,
        at: hit.at,
        depth: Math.min(depth, hit.depth),
      });
  }
  const faces = [a.faces, b.faces];
  for (const f of flatOverlaps(faces, {
    gapM: 0.0004,
    leastM2: 0.003,
    within: [
      lo[0] - 0.002,
      Math.max(0.001, lo[2] - 0.002),
      -hi[1] - 0.002,
      hi[0] + 0.002,
      hi[2] + 0.002,
      -lo[1] + 0.002,
    ],
  })) {
    if (f.a === f.b || f.normal[1] < -0.9 || f.at[1] < 0.001) continue;
    found.push({
      place,
      kind: "plane",
      a: a.name,
      b: b.name,
      depth: f.gapM,
      at: [f.at[0], -f.at[2], f.at[1]],
    });
  }
}
export function report(hits: Finding[]) {
  const priority: Record<string, number> = {
    door: 6,
    pad: 6,
    sign: 5,
    access: 4,
    end: 3,
    floating: 3,
    outside: 3,
    solid: 2,
    plane: 1,
  };
  // Hull sockets often conceal part of an engine. Keep them in the
  // report, below collisions between two exposed items of equipment.
  const rank = (h: Finding) =>
    priority[h.kind] -
    (h.kind === "solid" && /^(hull:|structure:|native\.|pod-[ps]:)/.test(h.b)
      ? 0.5
      : 0);
  for (const h of hits.sort((a, b) => rank(b) - rank(a) || b.depth - a.depth))
    console.log(
      h.kind,
      h.place,
      h.at.map((v) => v.toFixed(2)).join(","),
      h.depth.toFixed(4),
      h.a,
      "/",
      h.b,
    );
}
