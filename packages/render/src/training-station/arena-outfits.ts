import { CHARACTER_COMPONENT_SETS } from "@sidereal/content/character-components";
import {
  ARSENAL_CATALOGUES,
  ARSENAL_KITS,
  arsenalMark,
} from "@sidereal/content/crew-arsenal";
import {
  STARTER_CLOTHING,
  STUDY_CLOTHING,
  STUDY_EVA_FAMILIES,
  STUDY_RP_WEARABLES,
} from "@sidereal/content/crew-study-equipment";
import {
  CREW_WARDROBE_KITS,
  isVisoredHelmet,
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

const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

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

const ARSENAL_GROUPS: Readonly<Record<string, string>> = {
  "arsenal-armor-r001": "Military gear",
  "arsenal-standard-r001": "Standard armour",
  "arsenal-looks-r001": "Themed armour",
  "arsenal-clothing-r001": "New clothing",
  "arsenal-epics-r001": "Epic armour",
  "arsenal-security-r001": "Common Watch",
  "arsenal-covert-r001": "Carbon gear",
  "arsenal-signature-r001": "Faction Uniques",
};
/** "Drifter", or "Garrison beret" for a piece that is a set of its own. */
const setName = (set: string, family: string) =>
  capital(set.startsWith(family + "_") ? set.split(".")[0] : family).replaceAll(
    "_",
    " ",
  );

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
  ...ARSENAL_CATALOGUES.flatMap(({ parts, revision }, i) =>
    // A later catalogue may hold single remodelled pieces of an earlier set.
    [...new Set(Object.values(parts).map((part) => part.set))]
      .filter(
        (set) =>
          !ARSENAL_CATALOGUES.slice(0, i).some((earlier) =>
            Object.values(earlier.parts).some((part) => part.set === set),
          ),
      )
      .map((set) => {
        const part = Object.values(parts).find((part) => part.set === set)!;
        const id = `arsenal-${set.replaceAll(".", "-")}`;
        return kit(
          // The list is long, so the best sets have a heading of their own.
          part.quality === "legendary"
            ? "Legendary armour"
            : (ARSENAL_GROUPS[revision] ?? "New armour"),
          id,
          part.issue
            ? setName(set, part.family)
            : `${setName(set, part.family)} · ${arsenalMark(part) ?? capital(part.quality)}`,
          ARSENAL_KITS[id],
        );
      }),
  ),
  ...LEGACY_CREW_WARDROBE.filter(
    (item) => item.slot === "uniform" && !item.set,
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

/** Whether the helmet of an outfit has a visor that opens. */
export const hasVisor = (gear: CharacterPreviewAppearance) =>
  isVisoredHelmet(gear.equippedComponents?.helmet);
