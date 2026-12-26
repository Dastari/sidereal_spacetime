import { MeshoptSimplifier } from "meshoptimizer";
await MeshoptSimplifier.ready;
import {
  openEdges,
  geometry,
  project,
  screenPoints,
  coverage,
  views,
  compareShapes,
} from "./technology-geometry.mjs";
import { readGlb } from "../build-authored-template-lod.mjs";

// Group triangles by physical fitting across hard edges and paint seams.
// Never open a closed solid just to reach a distant budget.
function fittings(source, model) {
  const { json } = readGlb(source);
  const materials = json.meshes.flatMap((m) =>
    m.primitives.flatMap((p) =>
      Array(json.accessors[p.indices].count / 3).fill(
        json.materials[p.material].name,
      ),
    ),
  );
  const parent = model.points.map((_, i) => i);
  const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (const [a, b, c] of model.triangles) {
    parent[root(a)] = root(c);
    parent[root(b)] = root(c);
  }
  const groups = new Map();
  model.triangles.forEach((t, i) => {
    const k = root(t[0]);
    if (!groups.has(k))
      groups.set(k, { triangles: [], ids: [], slots: new Set(), pixels: [] });
    const g = groups.get(k);
    g.triangles.push(t);
    g.ids.push(i);
    g.slots.add(materials[i]);
  });
  return { parts: [...groups.values()], materials };
}
// A fitting may be completely inside the projected outline yet supply
// most of the visible paint. Track the first surface in each view.
function exposed(model, parts, axes, coords, size) {
  const [a, b] = axes;
  const normal = [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const sign = normal[1] < 0 ? -1 : 1;
  const depth = model.points.map(
    (v) => sign * (v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2]),
  );
  const surface = new Float64Array(size).fill(-Infinity);
  const owner = new Array(size);
  for (const part of parts)
    coverage(part, coords, (at, i, j, k, u, v, w) => {
      const d = (depth[i] * u + depth[j] * v + depth[k] * w) / (u + v + w);
      if (d > surface[at]) {
        surface[at] = d;
        owner[at] = part;
      }
    });
  return owner;
}
/** Offline only. Guns may substitute a coarser closed solid for one
 * single-paint fitting. Reactors keep the existing normals and texture
 * coordinates, so they can shed only entire disconnected components.
 * A plate has no cost on a station ring. A side mount supplies its frame. */
export function fit(source, near, limit, mode) {
  const reactor = mode === "reactor",
    side = mode === "side";
  const paintWeight = reactor ? 0.18 : 0.55;
  const model = geometry(source),
    target = geometry(near);
  const { parts, materials } = fittings(source, model);
  const n = 128 * 128;
  const counts = new Uint16Array(n * 5),
    wanted = new Uint8Array(n * 5);
  const areas = [];
  const visible = [];
  const owners = new Map();
  for (const part of parts) {
    part.tags = new Set();
    for (const slot of part.slots) {
      const [paint, joint] = slot.split("~");
      if (reactor) part.tags.add(slot);
      else part.tags.add(paint.split("@")[0]);
      if (joint) part.tags.add(joint);
      if (/^(emit_|gun_mark@round|dark@bore|metal@tip)/.test(paint))
        part.tags.add(slot);
    }
    for (const tag of part.tags) owners.set(tag, (owners.get(tag) ?? 0) + 1);
    part.keep =
      !side && !reactor && [...part.slots].every((slot) => !slot.includes("~"));
    part.cost = part.keep ? 0 : part.ids.length;
    part.weight = [...part.slots].some((s) =>
      /^(emit_|gun_mark|gun_guard|gun_head|trim@feed|metal@tip)/.test(s),
    )
      ? 2
      : 1;
  }
  // Never cross a material seam or add an opening to a solid.
  const pos = Float32Array.from(model.points.flat());
  for (const part of parts) {
    part.variants = [];
    if (
      part.keep ||
      reactor ||
      part.slots.size > 1 ||
      openEdges({ ...part, points: model.points })
    )
      continue;
    const indices = Uint32Array.from(part.triangles.flat());
    const seen = new Set([part.cost]);
    for (let t = part.cost - 2; t >= 4; t -= t > 40 ? 4 : 2) {
      const [ids] = MeshoptSimplifier.simplify(indices, pos, 3, t * 3, 1, [
        "Sparse",
        "LockBorder",
        "PreserveFolds",
      ]);
      const cost = ids.length / 3;
      if (cost < 4 || seen.has(cost)) continue;
      const triangles = [];
      for (let j = 0; j < ids.length; j += 3)
        triangles.push([ids[j], ids[j + 1], ids[j + 2]]);
      if (openEdges({ triangles, points: model.points })) continue;
      seen.add(cost);
      part.variants.push({ triangles, cost, pixels: [] });
    }
  }
  // Rasterize each candidate once. Pixel reference counts make it
  // possible to score a swap without redrawing the whole assembly.
  for (const [view, axes] of views.entries()) {
    const a = project(target, ...axes),
      b = project(model, ...axes),
      bounds = a.bounds.map((x, i) =>
        i < 2 ? Math.min(x, b.bounds[i]) : Math.max(x, b.bounds[i]),
      );
    const cover = coverage(target, screenPoints(a.xy, bounds)),
      coords = screenPoints(b.xy, bounds);
    visible.push(...exposed(model, parts, axes, coords, n));
    wanted.set(cover, view * n);
    areas.push(cover.reduce((x, y) => x + y, 0));
    for (const part of parts)
      for (const alt of [part, ...part.variants]) {
        const bits = coverage(alt, coords);
        for (let i = 0; i < n; i++)
          if (bits[i]) {
            alt.pixels.push(view * n + i);
            if (alt === part) counts[view * n + i]++;
          }
      }
  }
  let total = parts.reduce((s, p) => s + p.cost, 0);
  const error = areas.map(() => 0);
  for (let i = 0; i < counts.length; i++)
    if (!!counts[i] !== !!wanted[i]) error[Math.floor(i / n)]++;
  const empty = { cost: 0, pixels: [], triangles: [] };
  const inside = new Uint8Array(n * 5);
  for (const part of parts) {
    part.current = part;
    part.variants.push(empty, part);
  }
  function choices(part, refine = false) {
    for (const i of part.current.pixels) inside[i] = 1;
    const list = [];
    for (const alt of part.variants)
      if (refine ? alt !== part.current : alt.cost < part.current.cost) {
        const add = alt.pixels.filter((i) => !inside[i]);
        for (const i of alt.pixels) inside[i] = 2;
        const remove = part.current.pixels.filter((i) => inside[i] === 1);
        for (const i of alt.pixels) inside[i] = 1;
        for (const i of add) inside[i] = 0;
        const paint =
          (remove.filter((i) => visible[i] === part).length -
            add.filter((i) => visible[i] === part).length) *
          part.weight;
        list.push({ alt, add, remove, paint });
      }
    inside.fill(0);
    part.choices = list;
  }
  for (const part of parts) choices(part);
  // Spend a small remainder on restoring detail after the first pass.
  const refineSteps = reactor ? 0 : 48;
  let remaining = refineSteps;
  while (total > limit || remaining > 0) {
    const refine = total <= limit;
    if (refine && remaining-- === refineSteps)
      for (const part of parts) choices(part, true);
    let best,
      low = Infinity;
    for (const part of parts) {
      if (part.keep || (!refine && !part.current.cost)) continue;
      for (const option of part.choices) {
        const { alt, remove, add } = option;
        if (refine && alt.cost - part.current.cost > limit - total) continue;
        if (!alt.cost && [...part.tags].some((t) => owners.get(t) === 1))
          continue;
        const loss = [0, 0, 0, 0, 0];
        for (const i of remove)
          if (counts[i] === 1) loss[Math.floor(i / n)] += wanted[i] ? 1 : -1;
        for (const i of add)
          if (!counts[i]) loss[Math.floor(i / n)] += wanted[i] ? -1 : 1;
        // Increase the cost of losing more outline in the worst view
        // before it reaches the hard 3% gate in verifyReduction.
        let score = 0;
        for (let j = 0; j < 5; j++)
          score +=
            loss[j] *
            (1 +
              Math.pow(
                Math.max(0, (error[j] + loss[j]) / (0.018 * areas[j])),
                6,
              ));
        const paint =
          option.paint * paintWeight + (remove.length + add.length) * 0.01;
        if (refine) {
          score += paint;
          if (score >= 0) continue;
        } else {
          score += paint;
          score /= part.current.cost - alt.cost;
        }
        if (score < low) {
          best = { part, option };
          low = score;
        }
      }
    }
    if (!best) break;
    const {
      part,
      option: { alt, remove, add },
    } = best;
    total -= part.current.cost - alt.cost;
    if (!alt.cost)
      for (const tag of part.tags) owners.set(tag, owners.get(tag) - 1);
    for (const i of remove)
      if (--counts[i] === 0) error[Math.floor(i / n)] += wanted[i] ? 1 : -1;
    for (const i of add)
      if (!counts[i]++) error[Math.floor(i / n)] += wanted[i] ? -1 : 1;
    if (!part.current.cost)
      for (const tag of part.tags) owners.set(tag, owners.get(tag) + 1);
    part.current = alt;
    choices(part, refine);
  }

  const selected = parts.filter((p) => p.current !== empty);
  const result = {
    points: model.points,
    triangles: selected.flatMap((p) => p.current.triangles),
  };
  const faces = reactor
    ? []
    : selected.flatMap((p) =>
        p.current.triangles.map((t, i) => [
          materials[p.ids[p === p.current ? i : 0]],
          t.map((k) => model.points[k]),
        ]),
      );
  return {
    total,
    faces,
    ids: new Set(selected.flatMap((p) => p.ids)),
    ...compareShapes(target, result),
  };
}
