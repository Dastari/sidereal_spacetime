import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { crewMaterialSlot } from "./crew/crew-recolor";

export const isHair = (material: Material | null) =>
  !!material && crewMaterialSlot(material.name) === "hair";

/** A flat lock of hair turns through the reflection of a whole softbox at once and flashes.
 * So hair is dull on the stage, and its shape comes from the lights and from the shades of
 * its locks, see `shadeHairLocks`. Only the portrait stage owns these materials. Refresh
 * after recolouring. */
export function lightStageHair(material: Material | null) {
  if (!(material instanceof PBRMaterial) || !isHair(material)) return;
  material.clearCoat.isEnabled = false;
  material.roughness = 1;
  material.directIntensity = 1.4;
  material.environmentIntensity = 0.7;
}
