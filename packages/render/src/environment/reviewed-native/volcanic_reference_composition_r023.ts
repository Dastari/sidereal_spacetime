import type { ReviewedComposerInput } from "./reviewed-composer-input";
import { globeAnchor, seeded, type Vec } from "./native_reference_assembly";
import { reliefAssembly, reliefFrame } from "./native-relief";

/** Only the substrate changes resolution. Each basalt region includes its
 * own molten floor recessed to -0.27, so the substrate must clear that floor. */
export function composeVolcanicReference(
  kit: ReviewedComposerInput,
  seed: number,
  lod: 0 | 1 | 2,
  diagnostic = false,
) {
  if (!Number.isFinite(seed) || ![0, 1, 2].includes(lod))
    throw new Error("Invalid volcanic composition parameters");
  const { emit, finish } = reliefAssembly(kit);
  const scales = [0.32, 0.29, 0.35, 0.31, 0.3, 0.34];
  const relief = diagnostic ? 1 : 0.57;
  const maxHeight = diagnostic ? 0.26 : Math.max(...scales) * relief;
  emit(
    ["ground-sphere", "ground-sphere-medium", "ground-sphere-low"][lod],
    "volcanic-ground",
    1 - 0.27 * maxHeight - 0.004,
  );
  const random = seeded(seed),
    phase = random() * 2 * Math.PI;
  const count = diagnostic ? 1 : 18;
  for (let i = 0; i < count; i++) {
    const anchor: Vec = diagnostic
      ? [0.452, 0.388, 0.794]
      : globeAnchor(i, count, phase);
    const scale = diagnostic ? 0.26 : scales[i % scales.length];
    const angle = diagnostic ? 0 : random() * 2 * Math.PI;
    emit("volcanic-region-" + "abc"[i % 3], "volcanic-region-" + i, {
      frame: reliefFrame(anchor, angle, 1, diagnostic ? 0 : 0.023),
      scale,
      height: scale * relief,
    });
  }
  return finish();
}
