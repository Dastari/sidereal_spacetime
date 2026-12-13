import { nativeBasins } from "./native-biomes";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

export function composeToxicReference(
  kit: ReviewedComposerInput,
  seed: number,
  _lod: 0 | 1 | 2,
  diagnostic = false,
) {
  // Broader basins and lower chimney height expose the active channels at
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
      scales: [0.53, 0.485, 0.51, 0.494],
      depth: 0.62,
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
