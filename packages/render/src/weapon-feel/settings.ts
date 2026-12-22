import type { Scene } from "@babylonjs/core/scene";

/** Viewer choices for weapon effects. One object per scene, read every frame. */
export interface WeaponFeelSettings {
  /** `reduced` keeps every shot readable with far fewer pieces. */
  quality: "full" | "reduced";
  /** No camera kick, little recoil, no hanging smoke or shimmer. */
  reducedMotion: boolean;
  /** Dim muzzle and impact light. Follows `reducedMotion` until set. */
  reducedFlash?: boolean;
}
const bySceneSettings = new WeakMap<Scene, WeaponFeelSettings>();
export function weaponFeelSettings(scene: Scene): WeaponFeelSettings {
  let settings = bySceneSettings.get(scene);
  if (!settings) {
    settings = { quality: "full", reducedMotion: false };
    bySceneSettings.set(scene, settings);
  }
  return settings;
}
export const flashReduced = (s: WeaponFeelSettings) =>
  s.reducedFlash ?? s.reducedMotion;
