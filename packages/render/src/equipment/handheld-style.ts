import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { CrewItemDefinition } from "@sidereal/content/crew-items";
import { rifleTechnology } from "@sidereal/content/crew-study";
import { readGunLook } from "@sidereal/content/gun-looks";
import { ENERGY_COLOR, SHOCK_COLOR } from "@sidereal/content/weapon-feel";

// Enamel shells, satin insets and luminous family colours. The same swatch
// supplies the display rack, both handheld LODs and their transient effects.
function finish(
  family: "projectile" | "scatter" | "laser" | "plasma" | "arc",
  shell: string,
  inset: string,
  accent: string,
  light: string,
) {
  return { family, shell, inset, accent, light };
}

const styles = new Map([
  ["pistol", finish("projectile", "#e0ddd0", "#37475c", "#ec6242", "#ffad55")],
  ["smg", finish("projectile", "#659697", "#26334a", "#ffbb56", "#ffb34c")],
  [
    "compact-carbine",
    finish("projectile", "#ccd8db", "#253649", "#eb6137", "#ffa844"),
  ],
  ["rifle", finish("projectile", "#9fb6c6", "#28384f", "#f88b38", "#ffbb6b")],
  [
    "heavy-gun",
    finish("projectile", "#e0a34c", "#293342", "#ed643b", "#ff8738"),
  ],
  ["shotgun", finish("scatter", "#de643c", "#36263b", "#ffcd76", "#ff653c")],
  [
    "beam-rifle",
    finish("laser", "#d4f0f1", "#145772", "#18a9c9", ENERGY_COLOR.laser),
  ],
  [
    "rail-rifle",
    finish("plasma", "#b2a6ea", "#322251", "#a956f1", ENERGY_COLOR.plasma),
  ],
  ["stun-gun", finish("arc", "#2f4a6e", "#434b56", "#e2b32a", SHOCK_COLOR)],
]);

export function handheldStyle(item: CrewItemDefinition) {
  return styles.get(item.id);
}

export function handheldPalette(
  item: CrewItemDefinition,
  authored?: Readonly<Record<string, string>>,
) {
  const style = handheldStyle(item);
  // The stun gun's model brings its own colours; its style only lights the effects.
  // A selected rifle finish supplies its own enamel and metal colours.
  if (
    style &&
    authored &&
    rifleTechnology(item.id, item.look) &&
    readGunLook(item.look).skin
  )
    return authored;
  return style && style.family !== "arc"
    ? {
        ...authored,
        suit_primary: style.shell,
        suit_secondary: style.inset,
        dark: "#192231",
        metal: "#8399b1",
        accent: style.accent,
        emit: style.light,
        emit_b: style.light,
        glass: style.light,
      }
    : authored;
}

/** A soft shine on the shells, and lamps that show in a lit room. */
export function styleHandheld(
  container: AssetContainer,
  item: CrewItemDefinition,
) {
  const style = handheldStyle(item);
  if (!style || style.family === "arc") return;
  for (const { material } of container.meshes) {
    if (!(material instanceof PBRMaterial)) continue;
    if (material.name.startsWith("slot:emit_"))
      material.emissiveIntensity = 1.45;
    if (material.name.startsWith("slot:secondary@")) {
      material.roughness = 0.43;
      material.metallic = 0.24;
    }
    if (material.name.startsWith("slot:primary@")) {
      material.roughness = 0.29;
      material.metallic = 0.08;
    }
  }
}
