import { rollModel } from "@sidereal/content/roll-models";
import { expect, it } from "vitest";
import { SALVAGE } from "@sidereal/content/economy-private";
import { bindRule } from "@sidereal/content/item-rolls";
import { isLoot } from "@sidereal/content/station-shops";
import { factionGear } from "./faction-gear";
it("keeps issued drops in the right fleet, shares dry spells and respects armour level", () => {
  const seen = new Set<string>();
  let misses = 0;
  for (let i = 0; i < 512; i++) {
    expect(factionGear("federation", 15, 100, String(i))).toBeUndefined();
    const gear = factionGear("riftjack", 5, misses, String(i))!;
    expect(gear.misses).toBeLessThan(SALVAGE.guarantee);
    misses = gear.misses;
    if (!gear.itemId) continue;
    expect(gear.itemId).toMatch(/^wardrobe-(?:armor-)?\w+-scrapjack-rare$/);
    expect(gear.level).toBe(Math.max(5, rollModel(gear.itemId)!.firstLevel));
    expect(bindRule(gear.itemId, gear.quality)).toBe("equip");
    expect(isLoot(gear.itemId)).toBe(false);
    expect(
      factionGear("riftjack", 15, SALVAGE.guarantee - 1, String(i))?.level,
    ).toBe(15);
    seen.add(gear.itemId);
  }
  expect(seen.size).toBe(8);
});
