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
      names: ["snow-cut-region", "snow-open-gorge"],
      scales: [0.35, 0.32, 0.38, 0.33],
      depth: 1,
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
