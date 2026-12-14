import type { ReviewedComposerInput } from "./reviewed-composer-input";
import type { Vec } from "./native_reference_assembly";

type Island = ReviewedComposerInput["variants"][number];

// Centres of the Blender trunk rings on the local XY plane. A grove can
// straddle the edge of a terrace even if its pivot is inside the polygon.
const roots = {
  "tree-grove": [
    [-0.25, 0.04],
    [-0.1, 0.19],
    [0.09, 0.13],
    [0.25, 0.02],
    [0.09, -0.12],
    [-0.14, -0.15],
    [-0.31, -0.15],
    [0.29, 0.24],
  ],
  "small-grove": [
    [-0.16, 0],
    [0.03, 0.14],
    [0.19, 0.02],
    [0.01, -0.16],
  ],
};
type Grove = {
  name: keyof typeof roots;
  centre: Vec;
  scale: number;
  height: number;
  spin: number;
};

/** Sample only the horizontal green faces of the authored island. Keep
 * overlapping terraces separate, checking the highest face at each trunk. */
function terraces(mesh: Island, green: number) {
  const faces = [];
  for (let t = 0; t < mesh.triangleMaterials.length; t++) {
    if (mesh.triangleMaterials[t] !== green) continue;
    const p = mesh.positions,
      a = mesh.indices[3 * t] * 3,
      b = mesh.indices[3 * t + 1] * 3,
      c = mesh.indices[3 * t + 2] * 3;
    const x = p[a],
      y = p[a + 1],
      z = p[a + 2];
    if (Math.abs(z - p[b + 2]) > 1e-5 || Math.abs(z - p[c + 2]) > 1e-5)
      continue;
    const u = p[b] - x,
      v = p[b + 1] - y,
      r = p[c] - x,
      s = p[c + 1] - y;
    const area = u * s - v * r;
    if (area <= 0) continue;
    faces.push({ x, y, z, u, v, r, s, area, end: 0 });
  }
  faces.sort((a, b) => b.z - a.z);
  // Area sampling avoids biasing the dense rings of triangles at a cliff.
  let total = 0;
  for (const face of faces) {
    total += face.area;
    face.end = total;
  }
  return faces;
}

export function nativeGroves(kit: ReviewedComposerInput) {
  const green = kit.materials.findIndex(
    (m) => m.name === "island-finish-plateau-green",
  );
  const cache = new Map<string, ReturnType<typeof terraces>>();
  return (
    island: string,
    random: () => number,
    count: number,
    forest: boolean,
  ) => {
    let faces = cache.get(island);
    if (!faces) {
      const mesh = kit.variants.find((v) => v.name === island);
      if (!mesh) throw Error("Missing native island " + island);
      faces = terraces(mesh, green);
      cache.set(island, faces);
    }
    const groups: Grove[] = [];
    if (!faces.length) return groups;
    // Reserve the densest groves for distinct high terraces where possible.
    const archipelago = island === "archipelago";
    const levels =
      forest || archipelago ? [...new Set(faces.map((f) => f.z))] : [];
    const top = (x: number, y: number) => {
      for (const f of faces) {
        const dx = x - f.x,
          dy = y - f.y;
        const a = dx * f.s - dy * f.r;
        if (a < 0 || a > f.area) continue;
        const b = dy * f.u - dx * f.v;
        if (b >= 0 && a + b <= f.area) return f.z;
      }
    };
    for (let i = 0; i < count; i++) {
      const name = forest && i % 7 === 0 ? "tree-grove" : "small-grove";
      // Broad low crowns fill the cliff edge. Give narrow terraces a second
      // chance with smaller rooted groups, never by relaxing the trunk test.
      const spread = (forest ? 0.39 : 0.345) + random() * 0.171;
      const height = (forest ? 0.325 : 0.268) + random() * 0.189;
      const spin = random() * Math.PI * 2;
      const c = Math.cos(spin),
        s = Math.sin(spin);
      // Each island of the authored archipelago has a different elevation.
      const preferred = archipelago
        ? levels[i]
        : name === "tree-grove"
          ? levels[i / 7]
          : undefined;
      const first =
        preferred === undefined ? 0 : faces.findIndex((f) => f.z === preferred);
      let last = first;
      if (preferred !== undefined)
        while (last + 1 < faces.length && faces[last + 1].z === preferred)
          last++;
      for (let attempt = 0; attempt < 24; attempt++) {
        const scale = spread * (attempt < 12 ? 1 : attempt < 20 ? 0.7 : 0.48);
        const target =
          preferred !== undefined && (archipelago || attempt < 12)
            ? (faces[first - 1]?.end ?? 0) +
              random() * (faces[last].end - (faces[first - 1]?.end ?? 0))
            : random() * faces[faces.length - 1].end;
        let lo = 0,
          hi = faces.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (faces[mid].end < target) lo = mid + 1;
          else hi = mid;
        }
        const face = faces[lo];
        const u = Math.sqrt(random()),
          v = random() * u;
        const x = face.x + face.u * (u - v) + face.r * v,
          y = face.y + face.v * (u - v) + face.s * v;
        if (
          groups.some(
            (g) =>
              (g.centre[0] - x) ** 2 + (g.centre[1] - y) ** 2 <
              ((scale + g.scale) * 0.36) ** 2,
          )
        )
          continue;
        if (
          !roots[name].every(
            ([a, b]) =>
              top(x + (a * c - b * s) * scale, y + (a * s + b * c) * scale) ===
              face.z,
          )
        )
          continue;
        groups.push({ name, scale, height, spin, centre: [x, y, face.z] });
        break;
      }
    }
    return groups;
  };
}
