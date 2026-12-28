import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { crewMaterialSlot } from "./crew/crew-recolor";

/** A flat lock of hair turns through the reflection of a whole softbox at
 * once. Give it a base fill in the chosen colour and a little diffuse relief.
 * Only the portrait stage owns these materials. Refresh after recolouring. */
export function lightStageHair(material: Material | null) {
  if (
    !(material instanceof PBRMaterial) ||
    crewMaterialSlot(material.name) !== "hair"
  )
    return;
  material.specularIntensity = 0;
  material.metallicF0Factor = 0;
  material.clearCoat.isEnabled = false;
  material.roughness = 1;
  material.directIntensity = 0.055;
  material.environmentIntensity = 0.03;
  // The outfit scales exported glow strengths, including unlit hair slots.
  material.emissiveIntensity = 1;
  material.albedoColor.scaleToRef(0.86, material.emissiveColor);
}
