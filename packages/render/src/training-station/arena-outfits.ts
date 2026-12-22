import { CHARACTER_COMPONENT_SETS } from "@sidereal/content/character-components";
import {
  STARTER_CLOTHING,
  STUDY_CLOTHING,
  STUDY_EVA_FAMILIES,
  STUDY_RP_WEARABLES,
} from "@sidereal/content/crew-study-equipment";
import {
  CREW_WARDROBE_KITS,
  LEGACY_CREW_WARDROBE,
  WARDROBE_DEFINITION_PREFIX,
} from "@sidereal/content/crew-wardrobe";
import {
  characterEquipmentFromInventory,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import type { CharacterPreviewAppearance } from "../character-preview";
import { CREW_OUTFITS, type CrewLook } from "../crew/appearance";

type Choice = {
  id: string;
  group: string;
  label: string;
  gear?: CharacterPreviewAppearance;
};

// Convert the same definition IDs that the game uses to the renderer's slot map.
// Supply kits with multiple items per slot are split into wearable sets first.
function kit(
  group: string,
  id: string,
  label: string,
  definitions: readonly string[],
  outfit?: CrewLook,
): Choice {
  const equippedComponents = characterEquipmentFromInventory(
    definitions.map((definitionId) => ({
      definitionId,
      equipmentSlot: inventoryDefinition(definitionId).equipSlot!,
    })),
  );
  return {
    group,
    id,
    label,
    gear: { outfit, equippedComponents, civilianBase: true },
  };
}

function role(id: CrewLook): Choice {
  // The game's heavy marine set already supplies the T3 armour pieces.
  const marine = id === "marine";
  return {
    group: marine ? "Armour" : "Crew roles",
    id,
    label: (marine ? "T3 · " : "") + CREW_OUTFITS[id].name,
    gear: {
      outfit: id,
      equippedComponents: CHARACTER_COMPONENT_SETS[id],
      civilianBase: true,
    },
  };
}

const tiers = CREW_WARDROBE_KITS["uniforms-and-tiers"];
const roles = Object.keys(CREW_OUTFITS) as CrewLook[];
export const arenaOutfits: readonly Choice[] = [
  { group: "Wardrobe", id: "original", label: "Original outfit" },
  kit(
    "Armour",
    "t0",
    "T0 · Civilian",
    CREW_WARDROBE_KITS["study-clothing"].filter((id) =>
      id.startsWith("wardrobe-study-t0-"),
    ),
  ),
  kit(
    "Armour",
    "t1",
    "T1 · Light",
    tiers.filter((id) => id.startsWith("wardrobe-t1-")),
  ),
  kit(
    "Armour",
    "t2",
    "T2 · Standard",
    tiers.filter((id) => id.startsWith("wardrobe-t2-")),
  ),
  role("marine"),
  kit("EVA", "eva-suit", "EVA pressure suit", CREW_WARDROBE_KITS["eva-suit"]),
  ...STUDY_EVA_FAMILIES.map((family) => {
    const id = `study-eva-${family}`;
    return kit(
      "EVA",
      id,
      `${CREW_OUTFITS[family].name} EVA`,
      CREW_WARDROBE_KITS[id],
      family,
    );
  }),
  ...roles.filter((id) => id !== "marine").map(role),
  ...LEGACY_CREW_WARDROBE.filter(
    (item) => item.slot === "uniform" && !item.eva,
  ).map((item) =>
    kit(
      "Uniforms",
      item.id,
      item.name,
      [WARDROBE_DEFINITION_PREFIX + item.id],
      roles.find((role) => role === item.colourway),
    ),
  ),
  kit(
    "Clothing",
    "starter-clothing",
    "Basic crew clothing",
    STARTER_CLOTHING.map((item) => WARDROBE_DEFINITION_PREFIX + item.id),
  ),
  ...STUDY_CLOTHING.filter((item) => item.slot === "uniform").map((item) =>
    kit("Clothing", item.id, item.name, [WARDROBE_DEFINITION_PREFIX + item.id]),
  ),
  ...STUDY_RP_WEARABLES.map((item) =>
    kit("Accessories", item.id, item.name, [
      WARDROBE_DEFINITION_PREFIX + item.id,
    ]),
  ),
];

export const arenaOutfitGroups = [
  ...new Set(arenaOutfits.map((choice) => choice.group)),
];

export function arenaOutfit(
  id: string,
  original: CharacterPreviewAppearance,
): CharacterPreviewAppearance {
  return arenaOutfits.find((choice) => choice.id === id)?.gear ?? original;
}
