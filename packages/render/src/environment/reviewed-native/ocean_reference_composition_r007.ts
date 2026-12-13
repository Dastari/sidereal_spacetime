import {
  globeAnchor,
  seeded,
  unit,
  type Vec,
} from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** Broader reef shelves, staggered cliff heights and small island chains.
 * Keep the baked sand, stone and shallow-water layers at each distance. */
export function composeOceanReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
) {
  const { emit, finish } = reliefAssembly(kit);
  const random = seeded(seed);
  const phase = random() * Math.PI * 2;
  emit(
    ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"][lod],
    "ground",
  );
  const anchors: Vec[] = [];
  const layouts = [
    { name: "steep-island", scale: 0.25, height: 0.325 },
    { name: "archipelago", scale: 0.25, height: 0.28 },
    { name: "long-island", scale: 0.27, height: 0.23 },
    { name: "archipelago", scale: 0.23, height: 0.28 },
    { name: "steep-island", scale: 0.24, height: 0.325 },
    { name: "lagoon-atoll", scale: 0.18, height: 0 },
    { name: "steep-island", scale: 0.27, height: 0.325 },
    { name: "long-island", scale: 0.22, height: 0.23 },
    { name: "archipelago", scale: 0.25, height: 0.28 },
    { name: "steep-island", scale: 0.25, height: 0.325 },
    { name: "steep-island", scale: 0.25, height: 0.325 },
    { name: "long-island", scale: 0.25, height: 0.23 },
    { name: "steep-island", scale: 0.21, height: 0.325 },
    { name: "long-island", scale: 0.16, height: 0.23 },
    { name: "steep-island", scale: 0.24, height: 0.325 },
    { name: "long-island", scale: 0.22, height: 0.23 },
    { name: "steep-island", scale: 0.18, height: 0.325 },
    { name: "steep-island", scale: 0.22, height: 0.325 },
  ];

  for (let i = 0; i < layouts.length; i++) {
    const spec = layouts[i],
      anchor = globeAnchor(i, layouts.length, phase);
    anchors.push(anchor);
    const frame = reliefFrame(
      anchor,
      random() * Math.PI * 2,
      [1.18, 0.99, 0.95, 1.12][i % 4],
      0.018,
    );
    const scale = spec.scale * 1.64;
    const height = spec.scale * [1.36, 1.12, 1.06, 1.23][i % 4];
    emit(spec.name, "island-" + i, { frame, scale, height });
    if (!spec.height) continue;
    const groves =
      spec.name === "archipelago"
        ? [
            [-0.55, 0.21, 0.058, 0.19],
            [0.27, -0.24, 0.053, 0.28],
          ]
        : [
            [-0.1, 0.08, 0.085, spec.height],
            [0.19, -0.08, 0.072, spec.height],
          ];
    for (let g = 0; g < groves.length; g++) {
      const [x, y, size, level] = groves[g];
      emit(g === 0 ? "tree-grove" : "small-grove", "grove-" + i + "-" + g, {
        frame,
        scale: size * 1.44,
        height: size * 1.05,
        offset: [x * scale, y * scale, level * height],
        spin: i * 1.618,
      });
    }
  }
  for (let i = 0; i < 5; i++) {
    const a = anchors[i],
      n = unit([
        a[0] + (random() - 0.5) * 0.95,
        a[1] + (random() - 0.5) * 0.95,
        a[2] + (random() - 0.5) * 0.95,
      ]);
    const scale = 0.12 + random() * 0.085;
    emit("tiny-islet", "islet-" + i, {
      frame: reliefFrame(n, random() * Math.PI * 2),
      scale: scale * 1.38,
      height: scale,
    });
  }
  return finish();
}
