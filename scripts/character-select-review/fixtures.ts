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
const kit = (role: string, slots: string[]) =>
  Object.fromEntries(slots.map((slot) => [slot, `crew-${role}-${slot}`]));

export type FixtureCharacter = {
  id: string;
  name: string;
  ship: string;
  look: CrewAppearance;
  items: FixtureItem[];
};
export const ROSTER: FixtureCharacter[] = [
  {
    id: "fixture-1",
    name: "Rhea Calder",
    ship: "Orion Crest",
    look: {
      outfit: "engineer",
      bodyType: "female",
      faceVariant: "f_classic",
      hairStyle: "hair.long_wavy",
      hair: "#5a3325",
      skin: "#e0b899",
      eyes: "#3b7f9c",
      suit: "#33486b",
      accent: "#ed903a",
    },
    items: worn("rhea", {
      ...kit("engineer", [
        "chest",
        "shoulders",
        "gloves",
        "belt",
        "legs",
        "boots",
      ]),
      uniform: "wardrobe-uniform-engineering",
      hand: "carbine",
    }),
  },
  {
    id: "fixture-2",
    name: "Tomas Okafor",
    ship: "Wayfarer",
    look: {
      outfit: "marine",
      bodyType: "male",
      faceVariant: "m_bold",
      hairStyle: "hair.crop",
      hair: "#1d1a1c",
      skin: "#764e3b",
      facialHair: "short",
      eyes: "#4a2f1c",
      suit: "#3a4152",
      accent: "#38a3e8",
    },
    items: worn("tomas", {
      ...kit("marine", [
        "chest",
        "shoulders",
        "gloves",
        "belt",
        "legs",
        "boots",
      ]),
      uniform: "wardrobe-uniform-security",
      hand: "compact-pistol",
    }),
  },
  {
    id: "fixture-3",
    name: "Ilse Marr",
    ship: "Orion Crest",
    look: {
      outfit: "pilot",
      bodyType: "female",
      faceVariant: "f_sharp",
      hairStyle: "hair.messy_bun",
      hair: "#d8c27c",
      skin: "#edc8ad",
      eyes: "#4d8b57",
      suit: "#4a3a5e",
      accent: "#ff4fa0",
    },
    items: worn("ilse", {
      ...kit("pilot", ["chest", "gloves", "belt", "boots"]),
      uniform: "wardrobe-uniform-command",
    }),
  },
  {
    id: "fixture-4",
    name: "Bram Teague",
    ship: "Kestrel",
    look: {
      outfit: "salvage",
      bodyType: "male",
      faceVariant: "m_classic",
      hairStyle: "hair.tousled",
      hair: "#8c4a24",
      skin: "#bc8c68",
      facialHair: "full",
      eyes: "#5a6d7a",
      suit: "#5b5140",
      accent: "#ffb547",
    },
    items: worn("bram", {
      ...kit("salvage", [
        "chest",
        "shoulders",
        "gloves",
        "belt",
        "legs",
        "boots",
      ]),
    }),
  },
];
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

/** The entry screen's view of a fixture. Only the active character has vitals and
 * equipment, as the server sends them. */
export function fixtureEntry(
  character: FixtureCharacter,
  active: boolean,
): CharacterEntry {
  const { appearance } = fixtureLook(
    active ? character : { ...character, items: [] },
  );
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
