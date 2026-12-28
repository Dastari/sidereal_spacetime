import { ColorCurves } from "@babylonjs/core/Materials/colorCurves";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";

/** The roster's neutral tone curve keeps white fabric shaded and preserves
 * dye hue. Use the same response for cloth lit by the ceiling aboard. */
export function gradeCrew(grade: ImageProcessingConfiguration) {
  grade.toneMappingEnabled = true;
  grade.toneMappingType =
    ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL;
  grade.contrast = 1.24;
  grade.colorCurves = new ColorCurves();
  grade.colorCurves.globalSaturation = 40;
  grade.colorCurves.highlightsSaturation = -60;
  grade.colorCurvesEnabled = true;
  grade.exposure = 1.1;
}

/** The ceiling replaces the studio key and reflections. Compensate on packed
 * clothing only. Face, hair, visor, lamps and rooms keep their own lighting. */
export function cabinClothing() {
  const grade = new ImageProcessingConfiguration();
  gradeCrew(grade);
  // The same mid-tone on the chest measures 196,116,0 on the pad and
  // 172,98,0 under the ceiling with just the stage curve (sRGB).
  const ceilingExposure = 1.5;
  const previous = new WeakMap<PBRMaterial, ImageProcessingConfiguration>();
  function dim(amount: number) {
    grade.exposure = 1 + (ceilingExposure - 1) * (1 - amount);
  }
  dim(0);
  return {
    dim,
    cover(material: PBRMaterial) {
      if (material.name !== "crew.flightline" || previous.has(material)) return;
      previous.set(material, material.imageProcessingConfiguration);
      material.imageProcessingConfiguration = grade;
    },
    release(material: PBRMaterial) {
      const original = previous.get(material);
      if (!original) return;
      material.imageProcessingConfiguration = original;
      previous.delete(material);
    },
    outside(material: PBRMaterial) {
      const original = previous.get(material);
      if (!original) return;
      material.imageProcessingConfiguration = original;
      return () => {
        material.imageProcessingConfiguration = grade;
      };
    },
  };
}
