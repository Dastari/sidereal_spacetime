import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { authoredHaloColor } from "./authored-asset-lighting";
import type { Color3 } from "@babylonjs/core/Maths/math.color";

export { createGlowOccluders } from "./glow-occluders";

/** Shared ship halo profile for public play and prefab review. Material emission stays intact. */
export const SHIP_GLOW_PROFILE = {
  intensity: 0.18,
  blurKernelSize: 16,
  mainTextureFixedSize: 512,
} as const;

export const AUTHORED_ASSET_GLOW_PROFILE = {
  blurKernelSize: 32,
  unrelatedRadianceCompensation: 2 * SHIP_GLOW_PROFILE.intensity,
} as const;

/** Eligible authored assets in any context; keep one target/pass and an explicit capability fallback. */
export function authoredGlowTargetOptions(scene: Scene, eligible: boolean) {
  const caps = scene.getEngine().getCaps();
  const assetHalo =
    eligible &&
    caps.textureHalfFloatRender &&
    caps.textureHalfFloatLinearFiltering;
  return {
    assetHalo,
    ...(assetHalo
      ? {
          mainTextureType: Constants.TEXTURETYPE_HALF_FLOAT,
          alphaBlendingMode: Constants.ALPHA_ONEONE,
          blurKernelSize: AUTHORED_ASSET_GLOW_PROFILE.blurKernelSize,
        }
      : {}),
  };
}

/** Large amber radiator surfaces get less halo than the compact cyan interfaces.
 * Asked for every mesh of every glow picture, so each name is read once. */
const dimNames = new Map<string, boolean>();
function dimName(name: string) {
  let dim = dimNames.get(name);
  if (dim === undefined) {
    if (dimNames.size > 8192) dimNames.clear();
    dimNames.set(name, (dim = /emit_b|radiator/.test(name)));
  }
  return dim;
}

export function applyShipGlowProfile(
  glow: GlowLayer,
  options: { assetHalo?: boolean } = {},
): void {
  glow.intensity = SHIP_GLOW_PROFILE.intensity;
  // Descriptor HDR must not release the previous UNORM ceiling on unrelated fixtures.
  const channel = (n: number) =>
    options.assetHalo
      ? Math.min(1, n) *
        AUTHORED_ASSET_GLOW_PROFILE.unrelatedRadianceCompensation
      : n;
  glow.customEmissiveColorSelector = (mesh, _sub, material, result) => {
    if (mesh.metadata?.glowPalette) return result.set(1, 1, 1, 1);
    const source = material as typeof material & {
      emissiveColor?: Color3;
      emissiveIntensity?: number;
      metadata?: { authoredAssetEmission?: unknown };
    };
    const color = source.emissiveColor;
    if (!color) return result.set(0, 0, 0, 0);
    if (options.assetHalo && source.metadata?.authoredAssetEmission) {
      const gain = mesh.metadata?.haloGain ?? 1,
        [r, g, b] = authoredHaloColor(color, source.emissiveIntensity ?? 1);
      return result.set(r! * gain, g! * gain, b! * gain, material.alpha);
    }
    const gain =
      (source.emissiveIntensity ?? 1) *
      (dimName(material.name) || dimName(mesh.name) ? 0.3 : 0.85);
    result.set(
      channel(color.r * gain),
      channel(color.g * gain),
      channel(color.b * gain),
      material.alpha,
    );
  };
}
