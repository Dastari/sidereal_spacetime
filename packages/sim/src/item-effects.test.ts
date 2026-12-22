import { expect, test } from "vitest";
import {
  BURNING,
  EFFECT_FIRST_LEVEL,
  EFFECT_SLOTS,
  EMERGENCY_SHIELD,
  ITEM_EFFECTS,
} from "@sidereal/content/item-effects";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { ITEM_QUALITIES } from "@sidereal/content/item-rolls";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import {
  absorb,
  burnStep,
  effectStarts,
  raisesShield,
  readEffects,
  rollEffects,
} from "./item-effects";
import { rollModel } from "./item-rolls";

const CHEST = "wardrobe-epic-ridgeline-chest";

test("quality gives the slots, and an effect fits what the item is", () => {
  for (const d of INVENTORY_DEFINITIONS.filter((i) => rollModel(i.id)))
    for (const quality of ITEM_QUALITIES) {
      const list = rollEffects(d.id, d.id, quality, 40, "found"),
        weapon = rollModel(d.id)!.slot === "hand";
      expect(new Set(list).size).toBe(list.length);
      // Armour has one effect for now, so a legendary piece has one as well.
      expect(list).toHaveLength(
        Math.min(EFFECT_SLOTS[quality] ?? 0, weapon ? 2 : 1),
      );
      for (const id of list)
        expect(ITEM_EFFECTS[id].on).toBe(weapon ? "weapon" : "armour");
    }
});

test("low items have none, except test copies", () => {
  const low = EFFECT_FIRST_LEVEL - 1;
  expect(rollEffects("s", "carbine", "epic", low, "found")).toEqual([]);
  expect(rollEffects("s", "carbine", "epic", low + 1, "found")).toHaveLength(1);
  expect(rollEffects("s", "carbine", "epic", 1, "test")).toHaveLength(1);
  expect(rollEffects("s", "medkit", "epic", 40, "test")).toEqual([]);
  expect(rollEffects("s", CHEST, "legendary", 40, "found")).toEqual(["shield"]);
});

test("both weapon effects turn up, and what is stored is read back", () => {
  const seen = new Set(
    Array.from({ length: 40 }, (_, i) =>
      rollEffects(`seed-${i}`, "carbine", "epic", 40, "found").join(),
    ),
  );
  expect([...seen].sort()).toEqual(["burning", "knockout"]);
  expect(readEffects('["burning","gone",3]')).toEqual(["burning"]);
  expect(readEffects("{")).toEqual([]);
});

test("a fast gun does not start effects more often than a slow one", () => {
  const perSecond = (cooldownMs: number) => {
    const shots = Math.round(4_000_000 / cooldownMs);
    let quiet = 0,
      run = true;
    // The share of whole seconds in which nothing started.
    const each = Math.round(1000 / cooldownMs);
    for (let i = 0; i < shots; i++) {
      if (effectStarts(0.3, { cooldownMs }, "seed", "burning", BigInt(i)))
        run = false;
      if ((i + 1) % each === 0) {
        if (run) quiet++;
        run = true;
      }
    }
    return 1 - quiet / (shots / each);
  };
  expect(perSecond(100)).toBeCloseTo(0.3, 1);
  expect(perSecond(1000)).toBeCloseTo(0.3, 1);
});

test("a fire is a small part of what the gun does, whatever the gun", () => {
  for (const weapon of Object.values(LAB_WEAPONS)) {
    if (!(weapon.damage > 0) || !(weapon.cooldownMs > 0)) continue;
    const whole = burnStep(weapon) * BURNING.steps;
    expect(whole).toBeGreaterThan(0);
    expect(whole).toBeLessThanOrEqual(BURNING.maxDamage + 1e-9);
  }
});

test("a shield takes what it can and comes up below the limit only", () => {
  expect(absorb(10, 15)).toEqual({ damage: 0, shield: 5 });
  expect(absorb(20, 15)).toEqual({ damage: 5, shield: 0 });
  expect(absorb(-3, 15)).toEqual({ damage: -3, shield: 15 });
  expect(raisesShield(100 * EMERGENCY_SHIELD.below, 100)).toBe(false);
  expect(raisesShield(49, 100)).toBe(true);
  expect(raisesShield(0, 100)).toBe(false);
});

test("only its own Unique has a large effect, at any level", () => {
  expect(rollEffects("s", "legend-ps16-scour", "epic", 1, "found")).toEqual([
    "groundfault",
  ]);
  expect(rollEffects("s", "legend-br71-treeline", "epic", 60, "found")).toEqual(
    [],
  );
});
