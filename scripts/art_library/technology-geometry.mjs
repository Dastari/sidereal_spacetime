/** Check the physical surface, independently of splits for paint, UVs and normals. */
import {
  Matrix,
  Quaternion,
  Vector3,
} from "@babylonjs/core/Maths/math.vector.js";
import { accessorData, readGlb } from "../build-authored-template-lod.mjs";

export function geometry(bytes) {
  const { json, binary } = readGlb(bytes),
    points = [],
    triangles = [];
  const weld = new Map();
  for (const node of json.nodes) {
    // A jump part has an identity parent with one local TRS per moving
    // subassembly. Compare every instance in its authored resting pose.
    const local = node.rotation || node.translation || node.scale;
    if (
      node.matrix ||
      (local && (node.children?.length || !json.animations?.length))
    )
      throw Error("Bake technology meshes in the socket frame before packing");
    if (node.mesh === undefined) continue;
    const transform =
      local &&
      Matrix.Compose(
        Vector3.FromArray(node.scale ?? [1, 1, 1]),
        Quaternion.FromArray(node.rotation ?? [0, 0, 0, 1]),
        Vector3.FromArray(node.translation ?? [0, 0, 0]),
      );
    for (const p of json.meshes[node.mesh].primitives) {
      const positions = accessorData(
        json,
        binary,
        p.attributes.POSITION,
      ).values;
      const remap = [];
      for (let i = 0; i < positions.length; i += 3) {
        const v = transform
            ? Vector3.TransformCoordinates(
                Vector3.FromArray(positions, i),
                transform,
              ).asArray()
            : positions.slice(i, i + 3),
          key = v.join();
        if (!weld.has(key)) {
          weld.set(key, points.length);
          points.push(v);
        }
        remap.push(weld.get(key));
      }
      const indices = accessorData(json, binary, p.indices).values;
      if (indices.length % 3 || (p.mode ?? 4) !== 4)
        throw Error("Expected indexed triangles");
      for (let i = 0; i < indices.length; i += 3)
        triangles.push([
          remap[indices[i]],
          remap[indices[i + 1]],
          remap[indices[i + 2]],
        ]);
    }
  }
  return { points, triangles };
}
export function openEdges({ points, triangles }) {
  const edges = new Map();
  for (const face of triangles) {
    if (new Set(face).size < 3) continue;
    for (let i = 0; i < 3; i++) {
      const a = face[i],
        b = face[(i + 1) % 3];
      const k = Math.min(a, b) * points.length + Math.max(a, b);
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const n of edges.values()) if (n === 1) open++;
  return open;
}

// Orthographic coverage includes the holes between vanes and the open centre
// of a nozzle. A convex hull or a check of the outer bounds misses both.
const size = 128;
export function project(model, [a, b, c], [d, e, f]) {
  const xy = model.points.map(([x, y, z]) => [
    a * x + b * y + c * z,
    d * x + e * y + f * z,
  ]);
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const face of model.triangles)
    for (const i of face) {
      for (let k = 0; k < 2; k++) {
        bounds[k] = Math.min(bounds[k], xy[i][k]);
        bounds[k + 2] = Math.max(bounds[k + 2], xy[i][k]);
      }
    }
  return { xy, bounds };
}
export function screenPoints(xy, [l, t, r, b]) {
  return xy.map(([x, y]) => [
    ((x - l) * (size - 2)) / (r - l) + 0.5,
    ((y - t) * (size - 2)) / (b - t) + 0.5,
  ]);
}
function mask(model, xy, bounds) {
  return coverage(model, screenPoints(xy, bounds));
}
export function coverage(model, coords, visit) {
  const bits = new Uint8Array(size * size);
  for (const [i, j, k] of model.triangles) {
    const [x, y] = coords[i],
      [u, v] = coords[j],
      [w, z] = coords[k];
    const lo = Math.ceil(Math.min(x, u, w)),
      hi = Math.floor(Math.max(x, u, w));
    const bottom = Math.floor(Math.max(y, v, z));
    for (let h = Math.ceil(Math.min(y, v, z)); h <= bottom; h++) {
      for (let a = lo; a <= hi; a++) {
        const at = h * size + a;
        if (bits[at] && !visit) continue;
        const s = (a - x) * (v - y) - (h - y) * (u - x);
        const q = (a - u) * (z - v) - (h - v) * (w - u);
        const p = (a - w) * (y - z) - (h - z) * (x - w);
        if ((s >= 0 && q >= 0 && p >= 0) || (s <= 0 && q <= 0 && p <= 0)) {
          bits[at] = 1;
          if (visit && s + p + q !== 0) visit(at, i, j, k, q, p, s);
        }
      }
    }
  }
  return bits;
}
const x = [1, 0, 0],
  y = [0, 1, 0],
  z = [0, 0, 1];
export const views = [
  [x, y],
  [x, z],
  [y, z],
  [
    [1, 0, 1],
    [1, 2, -1],
  ],
  [
    [1, 0, -1],
    [1, 2, 1],
  ],
];
export function compareShapes(source, result) {
  const before = openEdges(source),
    after = openEdges(result);
  let difference = 0;
  for (const axes of views) {
    const a = project(source, ...axes),
      b = project(result, ...axes);
    const bounds = a.bounds.map((v, i) =>
      i < 2 ? Math.min(v, b.bounds[i]) : Math.max(v, b.bounds[i]),
    );
    if (bounds[2] === bounds[0] || bounds[3] === bounds[1]) continue;
    const cover = mask(source, a.xy, bounds),
      reduced = mask(result, b.xy, bounds);
    let union = 0,
      changed = 0;
    for (let i = 0; i < cover.length; i++) {
      union += cover[i] | reduced[i];
      changed += cover[i] ^ reduced[i];
    }
    if (union) difference = Math.max(difference, changed / union);
  }
  return { before, after, difference };
}
export function verifyReduction(id, source, result) {
  const { before, after, difference } = compareShapes(
    geometry(source),
    geometry(result),
  );
  if (after > before || difference > 0.03)
    throw Error(
      id +
        ": open edges " +
        before +
        " -> " +
        after +
        ", silhouette difference " +
        (100 * difference).toFixed(2) +
        "% (maximum 3%)",
    );
}

// UV seams and hard normals split a single geometric vertex into several
// wedges. Reduce the welded positions, then pick the original wedge best
// aligned to each surviving face. Keep the actual UV and normal streams.
export function weldedIndices(simplifier, indices, streams, policy) {
  const points = Float32Array.from(streams.POSITION.values);
  const normals = streams.NORMAL.values;
  const remap = simplifier.generatePositionRemap(points, 3);
  const welded = indices.map((i) => remap[i]);
  const wedges = new Map();
  for (let i = 0; i < remap.length; i++) {
    if (!wedges.has(remap[i])) wedges.set(remap[i], []);
    wedges.get(remap[i]).push(i);
  }
  const [reduced, error] = simplifier.simplify(
    welded,
    points,
    3,
    Math.max(3, Math.floor((indices.length * policy.targetRatio) / 3) * 3),
    policy.absoluteError,
    ["LockBorder", "PreserveFolds", "ErrorAbsolute", "Sparse"],
  );
  if (!reduced.length || reduced.length === indices.length) return [indices, 0];
  const faces = new Map();
  for (let j = 0; j < welded.length; j += 3)
    faces.set(welded.subarray(j, j + 3).join(), j);
  for (let k = 0; k < reduced.length; k += 3) {
    const source = faces.get(reduced.subarray(k, k + 3).join());
    if (source !== undefined) {
      reduced.set(indices.subarray(source, source + 3), k);
      continue;
    }
    const a = reduced[k] * 3,
      b = reduced[k + 1] * 3,
      c = reduced[k + 2] * 3;
    const u = points[b] - points[a],
      v = points[b + 1] - points[a + 1],
      w = points[b + 2] - points[a + 2];
    const x = points[c] - points[a],
      y = points[c + 1] - points[a + 1],
      z = points[c + 2] - points[a + 2];
    const nx = v * z - w * y,
      ny = w * x - u * z,
      nz = u * y - v * x;
    for (let j = k; j < k + 3; j++) {
      let best = -Infinity;
      for (const i of wedges.get(reduced[j])) {
        const dot =
          nx * normals[3 * i] +
          ny * normals[3 * i + 1] +
          nz * normals[3 * i + 2];
        if (dot > best) {
          best = dot;
          reduced[j] = i;
        }
      }
    }
  }
  return [reduced, error];
}

export async function shelfModel(id, full, derive) {
  // Retry from the original at a smaller error if a thin component vanishes.
  let last;
  for (const [ratio, error] of [
    [0.34, 0.018],
    [0.55, 0.008],
    [0.75, 0.003],
    [0.93, 0.001],
    [0.98, 0.0001],
  ]) {
    const { bytes, metrics } = await derive(full, {
      revision: "technology-far-r002",
      compactIndices: true,
      protectSlot: /^(metal@tip|emit_w@gun)(~|$)/,
      targetRatio: ratio,
      absoluteError: error,
      reduceIndices: weldedIndices,
    });
    if (!metrics.some((p) => p.after < p.before)) continue;
    try {
      verifyReduction(id, full, bytes);
      return bytes;
    } catch (e) {
      last = e;
    }
  }
  throw last ?? Error(id + " needs a hand-built far model");
}
