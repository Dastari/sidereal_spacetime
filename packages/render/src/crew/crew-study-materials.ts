import { setupCrewMaterials } from "./crew-material-setup";
import type { Material } from "@babylonjs/core/Materials/material";
import { CrewMaterialRegistry } from "./crew-recolor";
import { CREW_FAMILY_TO_MOLDED } from "./crew-study-material-config";
import { resolveCrewAppearance, type CrewAppearance } from "./appearance";

/** Source look strength 6 becomes the game's 0.9, preserving per-part ratios. */
export const STUDY_EMISSIVE_SCALE = 0.9 / 6;

/** Keep the individual garment's shell, underlayer and emissive colours until
 * the wearer explicitly customizes them. Skin, hair and eyes stay personal. */
export function studyCrewPalette(
  appearance: CrewAppearance,
  authored?: Readonly<Record<string, string>>,
): Record<string, string> {
  const look = resolveCrewAppearance(appearance);
  return {
    skin: look.skin,
    hair: look.hair,
    eye: look.eyes,
    suit_primary: appearance.suit ?? authored?.suit_primary ?? look.suit,
    suit_secondary: appearance.trim ?? authored?.suit_secondary ?? look.trim,
    accent: appearance.insignia ?? authored?.accent ?? look.insignia,
    metal: appearance.trim ?? authored?.metal ?? look.trim,
    dark: appearance.accent ?? authored?.dark ?? look.accent,
    emit: appearance.light ?? authored?.emit ?? look.light,
    emit_b: appearance.light ?? authored?.emit_b ?? look.light,
    ...(authored?.emit_c && { emit_c: authored.emit_c }),
    glass: appearance.visor ?? authored?.glass ?? look.visor,
    visor: appearance.visor ?? authored?.visor ?? look.visor,
  };
}

/** Ported registry owns slot factors only; no material clones and no alpha changes. */
export function studyMaterials(
  materials: readonly Material[],
  overrides: Record<string, string> = {},
  finish: Record<string, string> = {},
) {
  const registry = new CrewMaterialRegistry();
  registry.register(materials, "part", finish);
  setupCrewMaterials(materials, () => {
    registry.applyFinishes({ emissiveScale: STUDY_EMISSIVE_SCALE });
    for (const entry of registry.entries)
      entry.material.metadata = {
        ...entry.material.metadata,
        studySurfaceFamily:
          CREW_FAMILY_TO_MOLDED[entry.family] ?? "plastic-colour",
      };
    registry.setPalette(overrides);
  });
  return registry;
}
