import { reliefAssembly, reliefFrame } from "./native-relief";
import { nativeSurfaceFloor } from "./native_surface_clearance";
import { globeAnchor, seeded, type Vec } from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

type BasinProfile = {
  names: string[];
  scales: number[];
  depth: number;
  margin: number;
  offset: number;
  footprint: Vec2[];
};
type Vec2 = [number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Thick ice cuts and chemical basins must displace the supporting sphere.
 * Sample upward-facing Blender triangles under the whole footprint of a
 * ground triangle, so no corner can bridge the cut. Keep the same fixed
 * detail at every viewing distance. */
export function nativeBasins(
  kit: ReviewedComposerInput,
  seed: number,
  profile: BasinProfile,
  diagnostic?: string,
) {
  const { emit, finish } = reliefAssembly(kit);
  const get = (name: string) => {
    const m = kit.variants.find((v) => v.name === name);
    if (!m) throw Error("Missing native basin mesh " + name);
    return m;
  };
  const random = seeded(seed),
    phase = random() * 2 * Math.PI;
  const { names, scales, margin, offset, footprint } = profile;
  const floors = new Map(
    (diagnostic ? [diagnostic] : names).map((name) => {
      const mesh = get(name);
      // These bounds enclose every source triangle plus the footprint taps.
      let extentX = 0,
        extentY = 0;
      for (let i = 0; i < mesh.positions.length; i += 3) {
        extentX = Math.max(extentX, Math.abs(mesh.positions[i]));
        extentY = Math.max(extentY, Math.abs(mesh.positions[i + 1]));
      }
      return [
        name,
        {
          floor: nativeSurfaceFloor(mesh),
          maxX: extentX + Math.max(...footprint.map(([x]) => Math.abs(x))),
          maxY: extentY + Math.max(...footprint.map(([, y]) => Math.abs(y))),
        },
      ];
    }),
  );
  const regions = Array.from({ length: diagnostic ? 1 : 12 }, (_, i) => {
    const name = diagnostic ?? names[i % names.length],
      scale = diagnostic ? 0.28 : scales[i % scales.length];
    const frame = diagnostic
      ? reliefFrame([0.452, 0.388, 0.794], 0)
      : reliefFrame(globeAnchor(i, 12, phase), random() * 2 * Math.PI);
    const height = scale * (diagnostic ? 1 : profile.depth);
    return {
      name,
      id: diagnostic ? "region-diagnostic" : "region-" + i,
      frame,
      scale,
      height,
      ...floors.get(name)!,
    };
  });
  const ground = get("ground-sphere").positions;
  let relief = 0;
  for (let i = 0; i < ground.length; i += 3)
    relief = Math.max(
      relief,
      Math.hypot(ground[i], ground[i + 1], ground[i + 2]) - 1,
    );

  emit("ground-sphere", "ground", (p: Vec): Vec => {
    let depression = 0;
    // Project into precomputed chart bases. Homogeneous division cancels
    // the radius, including for the finite-difference normal probes.
    for (const region of regions) {
      const { n, u, v } = region.frame;
      const size = dot(p, n) * region.scale;
      if (size <= 0) continue;
      const x = dot(p, u) / size;
      if (Math.abs(x) > region.maxX) continue;
      const y = dot(p, v) / size;
      if (Math.abs(y) > region.maxY) continue;
      let z = region.floor(x, y);
      for (const [dx, dy] of footprint)
        z = Math.min(z, region.floor(x + dx, y + dy));
      if (Number.isFinite(z))
        depression = Math.max(
          depression,
          relief - offset + region.height * (margin - z),
        );
    }
    const factor = 1 - depression / Math.hypot(...p);
    return [p[0] * factor, p[1] * factor, p[2] * factor];
  });
  for (const { name, id, frame, scale, height } of regions)
    emit(name, id, { frame, scale, height, offset: [0, 0, offset] });
  return finish();
}
