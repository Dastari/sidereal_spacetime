import { nativeGroves } from "./native-groves";
import {
  globeAnchor,
  seeded,
  unit,
  widestGaps,
  type Vec,
} from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";
import { exposedRelief } from "./native-scree";
import { BURIED_LAND, nativeShoals } from "./native-shoals";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** Broader reef shelves, staggered cliff heights and small island chains.
 * Keep the baked sand, stone and shallow-water layers at each distance. */
export function composeOceanReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
) {
  const assembly = reliefAssembly(
    exposedRelief(kit, (name) =>
      name.includes("isl") || name === "archipelago" || name === "lagoon-atoll"
        ? BURIED_LAND
        : undefined,
    ),
  );
  const { emit, finish } = assembly;
  const shoal = nativeShoals(kit, assembly);
  const banks = seeded(seed ^ 0x51f3a);
  const random = seeded(seed);
  const phase = random() * Math.PI * 2;
  emit(
    ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"][lod],
    "ground",
  );
  const anchors: Vec[] = [];
  const groves = nativeGroves(kit);
  const layouts = [
    { name: "steep-island", scale: 0.25, count: 3 },
    { name: "archipelago", scale: 0.25, count: 5 },
    { name: "long-island", scale: 0.27, count: 2 },
    { name: "archipelago", scale: 0.23, count: 5 },
    { name: "steep-island", scale: 0.24, count: 2 },
    { name: "lagoon-atoll", scale: 0.18, count: 0 },
    { name: "steep-island", scale: 0.27, count: 3 },
    { name: "long-island", scale: 0.22, count: 2 },
    { name: "archipelago", scale: 0.25, count: 5 },
    { name: "steep-island", scale: 0.25, count: 3 },
    { name: "steep-island", scale: 0.25, count: 2 },
    { name: "long-island", scale: 0.25, count: 2 },
    { name: "steep-island", scale: 0.21, count: 2 },
    { name: "long-island", scale: 0.16, count: 2 },
    { name: "steep-island", scale: 0.24, count: 2 },
    { name: "long-island", scale: 0.22, count: 2 },
    { name: "steep-island", scale: 0.18, count: 2 },
    { name: "steep-island", scale: 0.22, count: 2 },
  ];

  for (let i = 0; i < layouts.length; i++) {
    const spec = layouts[i],
      anchor = globeAnchor(i, layouts.length, phase);
    anchors.push(anchor);
    const frame = reliefFrame(
      anchor,
      random() * Math.PI * 2,
      [1.18, 0.99, 0.95, 1.12][i % 4],
      0.029,
    );
    const scale = spec.scale * 1.64;
    const height = spec.scale * [1.58, 1.38, 1.24, 1.43][i % 4];
    emit(spec.name, "island-" + i, { frame, scale, height });
    shoal(spec.name, "shoal-" + i, { frame, scale }, 0.13 / scale, banks);
    if (!spec.count) continue;
    const plants = groves(
      spec.name,
      seeded(seed ^ Math.imul(i + 1, 0x67479fea)),
      spec.count,
      false,
    );
    for (const [g, plant] of plants.entries()) {
      const [x, y, z] = plant.centre;
      emit(plant.name, "grove-" + i + "-" + g, {
        frame,
        scale: plant.scale * scale,
        height: plant.height * scale,
        spin: plant.spin,
        offset: [x * scale, y * scale, z * height],
      });
    }
  }
  // Reefs under the open sea (#240). They are painted by the water itself, so
  // they cost no draw and lie in the same place at every distance.
  const reefs = seeded(seed ^ 0x3b0c7);
  for (const [i, site] of widestGaps(anchors, 9, phase + 0.41).entries())
    shoal(
      "tiny-islet",
      "reef-" + i,
      {
        frame: reliefFrame(
          site,
          reefs() * Math.PI * 2,
          0.45 + 0.4 * reefs(),
          0.03,
        ),
        scale: 0.05 + 0.07 * reefs(),
      },
      0.9 + 0.8 * reefs(),
      reefs,
    );
  for (let i = 0; i < 5; i++) {
    const a = anchors[i],
      n = unit([
        a[0] + (random() - 0.5) * 0.95,
        a[1] + (random() - 0.5) * 0.95,
        a[2] + (random() - 0.5) * 0.95,
      ]);
    const scale = 0.12 + random() * 0.085;
    const frame = reliefFrame(n, random() * Math.PI * 2);
    const width = scale * 1.38;
    emit("tiny-islet", "islet-" + i, { frame, scale: width, height: scale });
    shoal(
      "tiny-islet",
      "shoal-islet-" + i,
      { frame, scale: width },
      0.08 / width,
      banks,
    );
    // Reassign some of the dense steep-island canopy to outlying shores.
    // Up to 46 mainland groups and five island groups fit the near budget.
    const [plant] = groves(
      "tiny-islet",
      seeded(seed ^ Math.imul(i + 1, 0x45d9f3b)),
      1,
      false,
    );
    if (plant) {
      const [x, y, z] = plant.centre;
      emit(plant.name, "grove-islet-" + i, {
        frame,
        scale: plant.scale * width,
        height: plant.height * width,
        spin: plant.spin,
        offset: [x * width, y * width, z * scale],
      });
    }
  }
  return finish();
}
