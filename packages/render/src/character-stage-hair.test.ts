import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { CHARACTER_HAIR_COLORS } from "@sidereal/content/appearance";
import { lightStageHair } from "./character-stage-hair";
import { studyMaterials } from "./crew/crew-study-materials";

it("lights the hair by the lights of the stage alone, in every colour and after each outfit change", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const hair = new PBRMaterial("crew.hair.001", scene);
    const visor = new PBRMaterial("crew.visor", scene);
    const registry = studyMaterials([hair, visor]);
    const { roughness } = visor;
    lightStageHair(visor);
    expect(visor.roughness).toBe(roughness);
    for (const [, colour] of CHARACTER_HAIR_COLORS) {
      registry.setSlotColour("hair", colour);
      registry.applyFinishes({ emissiveScale: 0.15, clearCoat: true });
      lightStageHair(hair);
      // A glow in the colour of the hair hides every step of it.
      expect(hair.emissiveColor.toLuminance()).toBe(0);
      expect(hair.directIntensity).toBeGreaterThan(0.5);
      // Smooth hair flashes when it turns through a softbox.
      expect(hair.roughness).toBe(1);
      expect(hair.clearCoat.isEnabled).toBe(false);
      const { r, g, b } = hair.albedoColor;
      expect(Math.max(r, g, b)).toBeGreaterThan(0.027);
    }
  } finally {
    engine.dispose();
  }
});
