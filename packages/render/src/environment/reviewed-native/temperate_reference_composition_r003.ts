import { nativeGroves } from "./native-groves";
import { globeAnchor, seeded, unit } from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";
import { exposedRelief } from "./native-scree";
import { BURIED_LAND, nativeShoals } from "./native-shoals";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

/** A continent and its canopy share one curved chart. All native terraces,
 * islands and groves retain the same locations as the water sphere refines. */
export function composeTemperateReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
  diagnostic = false,
  bankGroup: "all" | "common" | "lod" | "far" = "all",
) {
  const assembly = reliefAssembly(
    exposedRelief(kit, (name) =>
      name.startsWith("continent-") ? BURIED_LAND : undefined,
    ),
    (role) =>
      bankGroup === "all" ||
      bankGroup === "far" ||
      (bankGroup === "lod" ? role === 0 : role !== 0),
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
  const groves = nativeGroves(kit);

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
    const island = ["continent-a", "continent-b", "continent-c"][i % 3];
    emit(island, "continent-" + i, { frame, scale, height });
    if (bankGroup !== "common")
      shoal(island, "shoal-" + i, { frame, scale }, 0.34, banks);
    // Retain the original 14 spin/height pairs in the geography stream.
    // Vegetation has its own seed so rejection never shifts a later island.
    for (let n = 0; n < 28; n++) random();
    if (bankGroup === "lod") continue;
    const plants = groves(
      island,
      seeded(seed ^ Math.imul(i + 1, 0x6d2b79f5)),
      19,
      true,
    );
    for (const [g, plant] of plants.entries()) {
      const [x, y, z] = plant.centre;
      emit(plant.name, "forest-" + i + "-" + g, {
        frame,
        scale: plant.scale * scale,
        height: plant.height * scale,
        spin: plant.spin,
        offset: [x * scale, y * scale, z * height],
      });
    }
  }
  return finish();
}
