/** Invented roster for review captures. The look goes through the client's own
 * inventory mapping, so equipment appears exactly as worn items do in the game. */
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { CharacterEntry } from "@sidereal/canvas-ui/entry";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import { equipmentAppearance } from "../../apps/client/src/inventory";

export type FixtureItem = {
  id: string;
  definitionId: string;
  equipmentSlot: string;
};
const worn = (role: string, items: Record<string, string>): FixtureItem[] =>
  Object.entries(items).map(([equipmentSlot, definitionId]) => ({
    id: `${role}-${equipmentSlot}`,
    definitionId,
    equipmentSlot,
  }));
const kit = (role: string, slots: string[], source = "crew-") =>
  Object.fromEntries(slots.map((slot) => [slot, `${source}${role}-${slot}`]));
const SET = ["chest", "legs", "gloves", "boots"];
const eva = (role: string, slots: string[]) =>
  kit(role, slots, "wardrobe-study-eva-");

export type FixtureCharacter = {
  id: string;
  name: string;
  ship: string;
  look: CrewAppearance;
  items: FixtureItem[];
};
const RHEA: CrewAppearance = {
  bodyType: "female",
  faceVariant: "f_classic",
  hairStyle: "hair.long_wavy",
  hair: "#5a3325",
  skin: "#e0b899",
  eyes: "#3b7f9c",
};
const TOMAS: CrewAppearance = {
  bodyType: "male",
  faceVariant: "m_bold",
  hairStyle: "hair.crop",
  hair: "#1d1a1c",
  skin: "#764e3b",
  facialHair: "short",
  eyes: "#4a2f1c",
};
const ILSE: CrewAppearance = {
  bodyType: "female",
  faceVariant: "f_sharp",
  hairStyle: "hair.messy_bun",
  hair: "#d8c27c",
  skin: "#edc8ad",
  eyes: "#4d8b57",
};
const BRAM: CrewAppearance = {
  bodyType: "male",
  faceVariant: "m_classic",
  hairStyle: "hair.tousled",
  hair: "#a8431f",
  skin: "#bc8c68",
  facialHair: "full",
  eyes: "#5a6d7a",
};
/** A pilot, an engineer, a marine and somebody in plain clothes. */
const MIXED: FixtureCharacter[] = [
  {
    id: "fixture-1",
    name: "Rhea Calder",
    ship: "Orion Crest",
    look: RHEA,
    items: worn("rhea", {
      ...eva("pilot", SET),
      ...kit("pilot", ["shoulders", "belt"]),
      hand: "compact-pistol",
    }),
  },
  {
    id: "fixture-2",
    name: "Bram Teague",
    ship: "Kestrel",
    look: BRAM,
    items: worn("bram", {
      ...eva("salvage", ["gloves", "boots"]),
      ...kit("engineer", ["shoulders", "belt", "back"]),
      uniform: "wardrobe-study-clothing-engineer",
      helmet: "wardrobe-study-goggles_up_orange",
      hand: "multi-tool",
    }),
  },
  {
    id: "fixture-3",
    name: "Tomas Okafor",
    ship: "Wayfarer",
    look: TOMAS,
    items: worn("tomas", {
      ...eva("marine", [...SET, "helmet", "back"]),
      ...kit("marine", ["shoulders", "belt"]),
      hand: "carbine",
    }),
  },
  {
    id: "fixture-4",
    name: "Ilse Marr",
    ship: "Orion Crest",
    look: ILSE,
    items: worn("ilse", { back: "field-pack" }),
  },
];
/** Complete sets with helmets and the highest packs. */
const SETS: FixtureCharacter[] = [
  {
    id: "fixture-1",
    name: "Tomas Okafor",
    ship: "Wayfarer",
    look: TOMAS,
    items: worn("tomas", {
      ...eva("marine", [...SET, "helmet", "back"]),
      ...kit("marine", ["shoulders", "belt"]),
      hand: "carbine",
    }),
  },
  {
    id: "fixture-2",
    name: "Bram Teague",
    ship: "Kestrel",
    look: BRAM,
    items: worn("bram", {
      ...kit("engineer", [...SET, "shoulders", "belt", "helmet", "back"]),
      hand: "multi-tool",
    }),
  },
  {
    id: "fixture-3",
    name: "Rhea Calder",
    ship: "Orion Crest",
    look: RHEA,
    items: worn("rhea", {
      ...eva("salvage", [...SET, "helmet", "back"]),
      ...kit("salvage", ["shoulders", "belt"]),
    }),
  },
  {
    id: "fixture-4",
    name: "Ilse Marr",
    ship: "Orion Crest",
    look: ILSE,
    items: worn("ilse", {
      ...kit("security", [...SET, "shoulders", "belt", "helmet", "back"]),
      hand: "carbine",
    }),
  },
];
export const ROSTERS: Record<string, FixtureCharacter[]> = {
  mixed: MIXED,
  sets: SETS,
};
export function fixtureLook(character: FixtureCharacter) {
  const { crewAppearance, heldItem } = equipmentAppearance(
    character.items,
    character.look,
  );
  return {
    preset: character.look.outfit ?? "engineer",
    appearance: {
      ...crewAppearance,
      ...(heldItem ? { equipmentItem: heldItem } : {}),
    },
  };
}

/** The entry screen's view of a fixture. Everyone is dressed, but only the active
 * character has vitals and item details, as the server sends them. */
export function fixtureEntry(
  character: FixtureCharacter,
  active: boolean,
): CharacterEntry {
  const { appearance } = fixtureLook(character);
  const item = (row: FixtureItem) => {
    const definition = itemDefinitionOf(row);
    return {
      id: row.id,
      name: definition?.name ?? "Equipment",
      slot: row.equipmentSlot,
      definition,
    };
  };
  const quick: FixtureItem[] = [
    { id: "quick-1", definitionId: "multi-tool", equipmentSlot: "" },
    { id: "quick-2", definitionId: "medkit", equipmentSlot: "" },
  ];
  return {
    id: character.id,
    name: character.name,
    shipName: character.ship,
    look: character.look,
    appearance,
    ...(active
      ? {
          location: "On board",
          health: { value: 86, max: 100 },
          suit: {
            oxygen: { value: 68, max: 100 },
            power: { value: 131, max: 180 },
            propellant: { value: 6, max: 10 },
          },
          carried: { massKg: 23.4, limitKg: 60 },
          equipment: character.items.map(item),
          quickSlots: quick.map((row, i) => ({ ...item(row), index: i + 1 })),
        }
      : {}),
  };
}
