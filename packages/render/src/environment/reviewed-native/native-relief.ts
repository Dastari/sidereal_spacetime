import { deformedNormalAt } from "./native_deformation_normals";
import { indexExactVertices } from "./exact-vertex-indexing";
import { cross, unit, type Vec } from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

export function reliefFrame(anchor: Vec, angle: number, aspect = 1, bend = 0) {
  const n = unit(anchor),
    east = unit(cross(Math.abs(n[1]) > 0.94 ? [1, 0, 0] : [0, 1, 0], n)),
    north = cross(n, east);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const u = east.map((a, i) => a * c + north[i] * s) as Vec;
  const v = north.map((a, i) => a * c - east[i] * s) as Vec;
  return { n, u, v, aspect, bend, angle };
}
export type Placement = {
  frame: ReturnType<typeof reliefFrame>;
  scale: number;
  height: number;
  offset?: Vec;
  spin?: number;
};

/** Project a Blender mesh onto a local tangent chart. Land and attached groves
 * share a chart, including its shoreline bends. Corner normals use the analytic
 * inverse transpose of the same transform, preserving hard edges and smooth
 * faces without four more projections per corner for finite differences. */
export function reliefAssembly(
  kit: ReviewedComposerInput,
  accepts: (role: number) => boolean = () => true,
  /** Placed faces with all corners in here can never be seen. */
  buried?: (x: number, y: number, z: number) => boolean,
) {
  const batches = kit.materials.map(() => ({
    positions: [] as number[],
    normals: [] as number[],
    uvs: [] as number[],
    indices: [] as number[],
    ranges: [] as {
      firstTriangle: number;
      triangleCount: number;
      partId: string;
    }[],
  }));
  const byName = new Map(kit.variants.map((mesh) => [mesh.name, mesh]));
  function emit(
    name: string,
    id: string,
    placement?: Placement | number | ((point: Vec) => Vec),
    track?: (point: Vec) => void,
  ) {
    const mesh = byName.get(name);
    if (!mesh) throw Error("Missing native relief mesh " + name);
    const { positions, normals, uvs, indices, triangleMaterials } = mesh;
    if (
      normals?.length !== positions.length ||
      uvs?.length !== (positions.length / 3) * 2
    )
      throw Error("Missing native relief normals or UVs");
    const starts = batches.map((b) => b.indices.length / 3);
    const chart = typeof placement === "object" ? placement : undefined;
    const [ox, oy, oh] = chart?.offset ?? [0, 0, 0];
    const c = Math.cos(chart?.spin ?? 0),
      s = Math.sin(chart?.spin ?? 0);
    for (let i = 0; i < indices.length; i += 3) {
      const role = triangleMaterials[i / 3];
      if (!accepts(role)) continue;
      const b = batches[role];
      if (!b) throw Error("Invalid native relief material");
      const start = b.positions.length / 3;
      for (let k = 0; k < 3; k++) {
        const j = indices[i + k],
          p = j * 3;
        const x = positions[p],
          y = positions[p + 1],
          z = positions[p + 2];
        const nx = normals[p],
          ny = normals[p + 1],
          nz = normals[p + 2];
        if (typeof placement === "function") {
          // A cavity cut into the base sphere can cross several charts.
          const point: Vec = [x, y, z];
          const result = placement(point);
          track?.(result);
          b.positions.push(...result);
          b.normals.push(...deformedNormalAt([nx, ny, nz], point, placement));
        } else if (!chart) {
          const groundScale = typeof placement === "number" ? placement : 1;
          b.positions.push(x * groundScale, y * groundScale, z * groundScale);
          b.normals.push(nx, ny, nz);
        } else {
          const {
            scale,
            height,
            frame: { n, u, v, aspect, bend, angle },
          } = chart;
          let a = ox + scale * (c * x - s * y),
            d = (oy + scale * (s * x + c * y)) * aspect;
          let ax = (c * nx - s * ny) / scale,
            dy = (s * nx + c * ny) / (scale * aspect);
          if (bend) {
            // Bounded shear, with positive determinant for every chart.
            const wa = 17 * d + angle,
              wd = 13 * a - angle;
            a += bend * Math.sin(wa);
            d += bend * Math.sin(wd);
            const da = 17 * bend * Math.cos(wa),
              dd = 13 * bend * Math.cos(wd);
            const inv = 1 / (1 - da * dd),
              old = ax;
            ax = (ax - dd * dy) * inv;
            dy = (dy - da * old) * inv;
          }
          const radius = 1 + oh + z * height;
          const norm2 = 1 + a * a + d * d;
          const length = radius / Math.sqrt(norm2);
          // For q = (a,d,1) and p = radius q / |q|, the normal
          // component along q also contributes to the two chart axes.
          const up = (radius * nz) / (height * norm2);
          const radial = up - a * ax - d * dy;
          ax += up * a;
          dy += up * d;
          const inverse = 1 / Math.sqrt(ax * ax + dy * dy + radial * radial);
          for (let t = 0; t < 3; t++) {
            b.positions.push((n[t] + u[t] * a + v[t] * d) * length);
            b.normals.push((u[t] * ax + v[t] * dy + n[t] * radial) * inverse);
          }
        }
        b.uvs.push(uvs[j * 2], uvs[j * 2 + 1]);
      }
      if (buried && chart) {
        const p = b.positions,
          first = start * 3;
        if (
          buried(p[first], p[first + 1], p[first + 2]) &&
          buried(p[first + 3], p[first + 4], p[first + 5]) &&
          buried(p[first + 6], p[first + 7], p[first + 8])
        ) {
          p.length = b.normals.length = first;
          b.uvs.length = start * 2;
          continue;
        }
      }
      b.indices.push(start, start + 1, start + 2);
    }
    batches.forEach((b, i) => {
      const triangleCount = b.indices.length / 3 - starts[i];
      if (triangleCount)
        b.ranges.push({ firstTriangle: starts[i], triangleCount, partId: id });
    });
  }
  return {
    emit,
    batches,
    finish: () =>
      batches.map((b) =>
        indexExactVertices({
          positions: Float32Array.from(b.positions),
          normals: Float32Array.from(b.normals),
          uvs: Float32Array.from(b.uvs),
          indices: Uint32Array.from(b.indices),
          ranges: b.ranges,
        }),
      ),
  };
}
