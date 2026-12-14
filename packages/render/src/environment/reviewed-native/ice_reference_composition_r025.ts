import { nativeBasins } from "./native-biomes";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

export function composeIceReference(
  kit: ReviewedComposerInput,
  seed: number,
  _lod: 0 | 1 | 2,
  diagnostic: boolean | "gorge" = false,
) {
  return nativeBasins(
    kit,
    seed,
    {
      names: ["snow-open-gorge", "snow-cut-region"],
      // Broaden the open gorges but keep their sidewalls below the snow
      // shelf silhouette. The cut and its supporting ground share depth.
      scales: [0.35, 0.31, 0.37, 0.33],
      depth: 0.57,
      margin: 0.12,
      offset: 0,
      footprint: [
        [0.22, 0],
        [-0.22, 0],
        [0, 0.22],
        [0, -0.22],
        [0.16, 0.16],
        [-0.16, 0.16],
        [0.16, -0.16],
        [-0.16, -0.16],
      ],
    },
    diagnostic
      ? diagnostic === "gorge"
        ? "snow-open-gorge"
        : "snow-cut-region"
      : undefined,
  );
}
