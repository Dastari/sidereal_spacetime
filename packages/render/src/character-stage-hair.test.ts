import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { CHARACTER_HAIR_COLORS } from "@sidereal/content/appearance";
import { lightStageHair } from "./character-stage-hair";
import { studyMaterials } from "./crew/crew-study-materials";

it("keeps the stage fill in the selected hair colour after each outfit change", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const hair = new PBRMaterial("crew.hair.001", scene);
    const visor = new PBRMaterial("crew.visor", scene);
    const registry = studyMaterials([hair, visor]);
    const shine = visor.specularIntensity;
    lightStageHair(visor);
    expect(visor.specularIntensity).toBe(shine);
    for (const [, colour] of CHARACTER_HAIR_COLORS) {
      registry.setSlotColour("hair", colour);
      registry.applyFinishes({ emissiveScale: 0.15, clearCoat: true });
      lightStageHair(hair);
      expect(hair.specularIntensity).toBe(0);
      expect(hair.clearCoat.isEnabled).toBe(false);
      expect(hair.emissiveColor.scale(hair.emissiveIntensity)).toEqual(
        hair.albedoColor.scale(0.86),
      );
    }
  } finally {
    engine.dispose();
  }
});
