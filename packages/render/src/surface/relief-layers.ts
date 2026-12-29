/** The layers of the relief picture, in the order of the file (#2969): the materials, then the marks of use.
 * `scripts/surface-relief/draw.ts` draws them. */
import { RELIEFS, type Relief } from "@sidereal/content/surface-materials";

export const MARKS = ["masks", "damage", "rust", "water", "marks"] as const;
export const LAYERS = [...RELIEFS, ...MARKS] as const;
type Layer = Relief | (typeof MARKS)[number];
export const layerOf = (name: Layer) => LAYERS.indexOf(name);
