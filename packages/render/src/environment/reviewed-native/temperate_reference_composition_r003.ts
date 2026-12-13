import { globeAnchor, seeded, unit } from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** A continent and its canopy share one curved chart. All native terraces,
 * islands and groves retain the same locations as the water sphere refines. */
export function composeTemperateReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
  diagnostic = false,
  bankGroup: "all" | "common" | "lod" = "all",
) {
  const { emit, finish } = reliefAssembly(
    kit,
    (role) =>
      bankGroup === "all" || (bankGroup === "lod" ? role === 0 : role !== 0),
  );
  const random = seeded(seed);
  const phase = random() * Math.PI * 2;
  emit(
    ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"][lod],
    "ground",
  );
  // These anchors are on the matching Blender terraces in local units.
  const grovePlan = [
    [-0.89, 0.06, 0.1],
    [-0.65, 0.12, 0.1],
    [-0.76, 0.31, 0.1],
    [-0.61, -0.09, 0.1],
    [-0.95, -0.1, 0.1],
    [0.03, 0.32, 0.16],
    [0.21, 0.39, 0.16],
    [0.28, 0.18, 0.16],
    [0.03, 0.51, 0.16],
    [0.74, -0.13, 0.07],
    [0.92, -0.19, 0.07],
    [0.75, -0.34, 0.07],
    [-0.33, -0.38, 0],
    [0.43, -0.37, 0],
  ];

  for (let i = 0; i < (diagnostic ? 1 : 14); i++) {
    const anchor = diagnostic
      ? unit([0.452, 0.388, 0.794])
      : globeAnchor(i, 14, phase);
    const angle = diagnostic ? 0 : random() * Math.PI * 2;
    const frame = reliefFrame(
      anchor,
      angle,
      diagnostic ? 1 : [0.92, 1.13, 1.07, 0.84, 1.18][i % 5],
      diagnostic ? 0 : 0.033,
    );
    const scale = [0.38, 0.31, 0.34, 0.29, 0.35, 0.32, 0.33][i % 7];
    const height = diagnostic
      ? scale
      : scale * [1.27, 1.02, 1.35, 1.22, 1.04][i % 5];
    emit(
      ["continent-a", "continent-b", "continent-c"][i % 3],
      "continent-" + i,
      { frame, scale, height },
    );
    const plateau = [0.22, 0.27, 0.19][i % 3];
    for (let g = 0; g < grovePlan.length; g++) {
      const [gx, gy, raised] = grovePlan[g];
      const size = 0.07 + [0.015, 0.027, 0, 0.02, 0.01][(g + i) % 5];
      const spin = random() * Math.PI * 2;
      emit(
        g % 4 === 3 || g === 2 ? "small-grove" : "tree-grove",
        "forest-" + i + "-" + g,
        {
          frame,
          scale: size * 1.25,
          height: size * (0.96 + random() * 0.47),
          offset: [gx * scale, gy * scale, (plateau + raised) * height],
          spin,
        },
      );
    }
  }
  return finish();
}
