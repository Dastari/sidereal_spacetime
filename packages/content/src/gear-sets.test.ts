import { describe, expect, it } from "vitest";
import { factionUnique, UNIQUE_FACTIONS } from "./faction-uniques";
import { INVENTORY_DEFINITIONS } from "./inventory";
import {
  ARMOURY_ENTRIES,
  ARMOURY_GROUPS,
  armouryLooks,
  GEAR_SETS,
  isArmouryGear,
} from "./gear-sets";

describe("armoury", () => {
  it("shows all gear of the game exactly once, and no ship parts or food", () => {
    const ids = armouryLooks().flatMap((look) =>
      look.entries.flatMap((e) => e.items),
    );
    expect([...ids].sort()).toEqual(
      INVENTORY_DEFINITIONS.filter(isArmouryGear)
        .map((d) => d.id)
        .sort(),
    );
    expect(ids).toContain("ammo-mag-carbine");
    expect(ids.some((id) => /^(part\.|food-|drink-)/.test(id))).toBe(false);
    expect(ARMOURY_ENTRIES.every((e) => ARMOURY_GROUPS.includes(e.group))).toBe(
      true,
    );
  });
  it("shows the grades of a set as one figure, lowest first", () => {
    const graded = armouryLooks().filter((l) => l.entries.length > 1);
    expect(graded.length).toBeGreaterThan(0);
    const order = ["common", "uncommon", "superior", "rare"];
    for (const look of graded) {
      const grades = look.entries.map((e) =>
        order.indexOf(e.id.split(".").at(-1)!),
      );
      expect(grades, look.id).toEqual([...grades].sort((a, b) => a - b));
      expect(look.name).not.toMatch(/\(/);
      // The buttons tell the grades apart.
      expect(new Set(look.entries.map((e) => e.name)).size, look.id).toBe(
        look.entries.length,
      );
    }
  });
  it("names the faction of its Uniques, eight each", () => {
    const count = new Map<string, number>();
    for (const { faction, entries } of armouryLooks()) {
      expect(faction).toBe(factionUnique(entries[0]!.id)?.faction);
      if (faction) count.set(faction, (count.get(faction) ?? 0) + 1);
    }
    expect([...count.keys()].sort()).toEqual(
      Object.keys(UNIQUE_FACTIONS).sort(),
    );
    expect(new Set(count.values())).toEqual(new Set([8]));
  });
  it("keeps the pieces of a set together, one per slot", () => {
    for (const set of GEAR_SETS) {
      const slots = set.items.map((d) => d.equipSlot);
      expect(new Set(slots).size, set.id).toBe(slots.length);
      expect(set.name).toBeTruthy();
    }
    expect(GEAR_SETS.filter((s) => s.items.length > 3).length).toBeGreaterThan(
      10,
    );
  });
});
