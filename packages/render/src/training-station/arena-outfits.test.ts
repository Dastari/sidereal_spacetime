import { expect, it } from "vitest";
import { CHARACTER_COMPONENT_SETS } from "@sidereal/content/character-components";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import {
  crewStudyEquipment,
  crewStudyPartFile,
} from "@sidereal/content/crew-study";
import { STUDY_EVA_FAMILIES } from "@sidereal/content/crew-study-equipment";
import {
  CREW_WARDROBE,
  CREW_WARDROBE_KITS,
  evaSuitCheck,
} from "@sidereal/content/crew-wardrobe";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { arenaOutfit, arenaOutfits } from "./arena-outfits";
import { fitPracticeOutfit } from "./crew-arena";

const equipped = (id: string) => arenaOutfit(id, {}).equippedComponents!;

it("offers every role set and every wardrobe item in its real slot with both body fits", () => {
  const seen = new Set<string>();
  expect(new Set(arenaOutfits.map((choice) => choice.id)).size).toBe(
    arenaOutfits.length,
  );
  for (const [id, set] of Object.entries(CHARACTER_COMPONENT_SETS))
    expect(equipped(id)).toEqual(set);
  for (const { id } of arenaOutfits.slice(1)) {
    const parts = Object.entries(equipped(id));
    expect(parts.length, id).toBeGreaterThan(0);
    for (const [slot, item] of parts) {
      const definitionId = item.startsWith("wardrobe-") ? item : `crew-${item}`;
      expect(inventoryDefinition(definitionId).equipSlot, item).toBe(slot);
      seen.add(item);
      for (const female of [false, true]) {
        const request = crewStudyEquipment(slot, item, female);
        expect(
          request && crewStudyPartFile(request.id, female),
          item,
        ).toBeDefined();
      }
    }
  }
  for (const { id } of CREW_WARDROBE)
    expect(seen.has(`wardrobe-${id}`), id).toBe(true);
});

it("names every choice of a group differently and puts each new set in a named group", () => {
  const names = arenaOutfits.map(({ group, label }) => `${group}: ${label}`);
  expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  expect(arenaOutfits.map((o) => o.group)).not.toContain("New armour");
  expect(names).toContain("New clothing: Drifter · Mk 3");
  expect(names).toContain("New clothing: Garrison beret · Mk 3");
});

it("separates armour tiers, complete pressure kits and ordinary role clothing", () => {
  expect(Object.keys(equipped("t0")).sort()).toEqual([
    "back",
    "chest",
    "shoulders",
  ]);
  for (const id of ["t1", "t2"]) {
    const parts = Object.values(equipped(id));
    expect(parts).toHaveLength(7);
    expect(parts.every((part) => part.startsWith(`wardrobe-${id}-`))).toBe(
      true,
    );
  }
  expect(equipped("uniform-medical")).toEqual({
    uniform: "wardrobe-uniform-medical",
  });
  const suits = new Set([
    "eva-suit",
    ...STUDY_EVA_FAMILIES.map((family) => `study-eva-${family}`),
  ]);
  for (const id of suits)
    expect(Object.values(equipped(id)).sort()).toEqual(
      [...CREW_WARDROBE_KITS[id]].sort(),
    );
  // New armour with a closing helmet is a pressure suit as well.
  for (const { set, visor, ratedWith } of Object.values(ARSENAL_PARTS))
    if (visor && !ratedWith) suits.add(`arsenal-${set.replaceAll(".", "-")}`);
  for (const { id } of arenaOutfits.slice(1)) {
    const pieces = Object.entries(equipped(id)).map(([slot, item]) => ({
      slot,
      id: item,
    }));
    expect(evaSuitCheck(pieces).ready, id).toBe(suits.has(id));
  }
});

it("restores the custom draft and keeps the current wearer and held item through changes", () => {
  const original = {
    bodyType: "female" as const,
    hairStyle: "braids" as const,
    suit: "#377bbc",
    equipmentItem: "scanner",
    equippedComponents: { helmet: "engineer-helmet", back: "medic-back" },
  };
  const worn = fitPracticeOutfit(original, arenaOutfit("marine", original));
  expect(worn).toMatchObject({
    bodyType: "female",
    hairStyle: "braids",
    equipmentItem: "scanner",
    equippedComponents: CHARACTER_COMPONENT_SETS.marine,
  });
  expect(arenaOutfits[0].id).toBe("original");
  expect(arenaOutfit("original", original)).toBe(original);
  expect(arenaOutfit("unknown", original)).toBe(original);
  expect(original.equippedComponents).toEqual({
    helmet: "engineer-helmet",
    back: "medic-back",
  });
});
