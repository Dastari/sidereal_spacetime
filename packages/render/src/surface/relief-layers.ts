/** The layers of the relief picture, in the order of the file (#2969): the materials, then the marks of use.
 * `scripts/surface-relief/draw.ts` draws them. */
import { RELIEFS, type Relief } from "@sidereal/content/surface-materials";

export const MARKS = ["masks", "damage", "rust", "water", "marks"] as const;
export const LAYERS = [...RELIEFS, ...MARKS] as const;
type Layer = Relief | (typeof MARKS)[number];
/** The mean of each layer. Until the file is there every place looks like this: as from far away. */
export const RELIEF_MEANS: readonly (readonly [
  number,
  number,
  number,
  number,
])[] = [
  [128, 128, 126, 128],
  [128, 128, 168, 115],
  [128, 128, 132, 128],
  [128, 128, 154, 140],
  [128, 128, 50, 141],
  [128, 128, 96, 180],
  [128, 128, 142, 113],
  [128, 128, 150, 121],
  [128, 128, 87, 128],
  [128, 128, 141, 141],
  [128, 128, 152, 128],
  [128, 128, 220, 137],
  [128, 128, 138, 125],
  [128, 128, 166, 128],
  [128, 128, 126, 128],
  [128, 128, 121, 130],
  [128, 128, 128, 128],
  [128, 128, 14, 2],
  [128, 128, 128, 128],
  [128, 128, 45, 128],
  [7, 4, 128, 128],
];
export const layerOf = (name: Layer) => LAYERS.indexOf(name);
