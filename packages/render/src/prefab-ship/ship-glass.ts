import { qualityOf } from "../quality-presets";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Scene } from "@babylonjs/core/scene";

// Only gameplay opts in. Studio, art reviews and unrelated scenes keep their
// authored transmission, even when they share a process with the game.
const directGlass = new WeakSet<Scene>();

export function configureShipGlass(scene: Scene, params?: URLSearchParams) {
  if (params?.get("shipGlass") !== "refractive") directGlass.add(scene);
}

/** Called on the placement material clone before it is assigned to any mesh.
 * Thin, alpha-blended ship panes can show the actual scene behind them directly.
 * Keep the source tint, reflections, lighting, sorting and transparency. Thick
 * glass, mapped transmission and other assets still need the refraction pass. */
export function prepareShipGlass(material: PBRMaterial) {
  const sub = material.subSurface;
  if (
    !qualityOf(material.getScene()).glass &&
    /^(glass_canopy|glass_dark)$/.test(material.name)
  ) {
    // Keep coverage and tint. Skip the extra glass coat and its normal map.
    material.clearCoat.isEnabled = false;
    material.bumpTexture = null;
    material.anisotropy.isEnabled = false;
  }
  if (
    !directGlass.has(material.getScene()) ||
    (material.name !== "glass_canopy" && material.name !== "glass_dark") ||
    material.transparencyMode !== PBRMaterial.PBRMATERIAL_ALPHABLEND ||
    !(material.alpha > 0 && material.alpha < 1) ||
    !sub.isRefractionEnabled ||
    sub.minimumThickness !== 0 ||
    sub.maximumThickness !== 0 ||
    sub.thicknessTexture ||
    sub.refractionIntensityTexture ||
    sub.linkRefractionWithTransparency
  )
    return;
  sub.isRefractionEnabled = false;
  sub.refractionTexture = null;
}
