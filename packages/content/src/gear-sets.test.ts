import { describe, expect, it } from "vitest";
import { factionUnique } from "./faction-uniques";
import { INVENTORY_DEFINITIONS } from "./inventory";
import {
  ARMOURY_ENTRIES,
  ARMOURY_GROUPS,
  fillArmoury,
  GEAR_SETS,
  type ArmouryEntry,
} from "./gear-sets";
import { KEYSTONE_PLAN } from "./station-plan";

describe("armoury", () => {
  it("holds every item of the game exactly once", () => {
    const ids = fillArmoury(KEYSTONE_PLAN.fixtures).flatMap((c) =>
      c.entries.flatMap((e) => e.items),
    );
    expect([...ids].sort()).toEqual(
      INVENTORY_DEFINITIONS.map((d) => d.id).sort(),
    );
  });
  it("uses the plan's crates, each at most once", () => {
    const crates = fillArmoury(KEYSTONE_PLAN.fixtures);
    const known = new Set(
      KEYSTONE_PLAN.fixtures
        .filter((f) => f.kind === "armoury-crate")
        .map((f) => f.id),
    );
    expect(new Set(crates.map((c) => c.id)).size).toBe(crates.length);
    expect(crates.every((c) => known.has(c.id) && c.label)).toBe(true);
  });
  it("keeps each faction's Uniques in a crate of their own", () => {
    const special = fillArmoury(KEYSTONE_PLAN.fixtures).filter(
      (c) => c.group === "weapon-legendary",
    );
    expect(special).toHaveLength(12);
    for (const { entries, label } of special) {
      expect(entries, label).toHaveLength(8);
      const factions = entries.map((e) => factionUnique(e.id)?.faction);
      expect(new Set(factions).size, label).toBe(1);
    }
  });
  it("takes in new items by itself, however many", () => {
    const extra: ArmouryEntry[] = Array.from({ length: 300 }, (_, i) => ({
      id: `new-${i}`,
      group: ARMOURY_GROUPS[i % 6]!,
      name: `New ${i}`,
      items: [`new-${i}`],
    }));
    const all = [...ARMOURY_ENTRIES, ...extra];
    const filled = fillArmoury(KEYSTONE_PLAN.fixtures, all).flatMap((c) =>
      c.entries.map((e) => e.id),
    );
    expect(filled.sort()).toEqual(all.map((e) => e.id).sort());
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
    console.log(
      fillArmoury(KEYSTONE_PLAN.fixtures)
        .map((c) => `${c.group}: ${c.label}`)
        .join("\n"),
    );
  });
});
