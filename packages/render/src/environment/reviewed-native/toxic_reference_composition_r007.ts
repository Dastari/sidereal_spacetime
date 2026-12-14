import { nativeBasins } from "./native-biomes";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

export function composeToxicReference(
  kit: ReviewedComposerInput,
  seed: number,
  _lod: 0 | 1 | 2,
  diagnostic = false,
) {
  // Broad and narrow basins vary the chimney silhouettes at
  // grazing angles, retaining all twelve region identities for fog clearance.
  return nativeBasins(
    kit,
    seed,
    {
      names: [
        "toxic-basin-group-a",
        "toxic-basin-group-b",
        "toxic-basin-group-c",
      ],
      scales: [0.525, 0.368, 0.496, 0.428],
      depth: 0.59,
      margin: 0.07,
      offset: -0.012,
      footprint: [
        [0.12, 0],
        [-0.12, 0],
        [0, 0.12],
        [0, -0.12],
      ],
    },
    diagnostic ? "toxic-basin-group-a" : undefined,
  );
}
