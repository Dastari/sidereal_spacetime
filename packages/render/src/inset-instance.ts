/**
 * Walls, roofs and cutaway of a layout with the inset boundary kit. No released ship or station is
 * one, and their piece lists are over 700 KB, so `construction-instance.ts` loads this file only
 * when such a layout appears.
 */
export { INSET_VISUAL_PARTS } from "./inset-visual-registry";
export { planLayoutInsetVisuals } from "./layout-inset-visual-plan";
export { loadInsetNativeVisuals } from "./inset-native-visuals";
export { createInsetWallCutaway } from "./inset-wall-cutaway";
