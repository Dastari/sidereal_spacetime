import { expect, test } from "vitest";
import { ARMOURY_ENTRIES } from "./gear-sets";
import { inventoryDefinition } from "./inventory";
import { RACK_PLACES, rackTagOf } from "./rack-kinds";

const kind = (id: string) => rackTagOf(inventoryDefinition(id)!);
test("weapons and tools have the kind of place they hang in", () => {
  expect(kind("rifle")).toBe("weapon.long-gun");
  expect(kind("carbine")).toBe("weapon.long-gun");
  expect(kind("heavy-gun")).toBe("weapon.heavy");
  expect(kind("compact-pistol")).toBe("weapon.sidearm");
  expect(kind("baton")).toBe("weapon.blade");
  expect(kind("wrench")).toBe("tool");
  // Neither thrown things nor clothes hang on a rack.
  expect(kind("grenade")).toBeUndefined();
  expect(kind("field-pack")).toBeUndefined();
});
test("everything of a kind fits the place of that kind", () => {
  for (const id of new Set(ARMOURY_ENTRIES.flatMap((e) => e.items))) {
    const d = inventoryDefinition(id)!,
      own = rackTagOf(d);
    if (!own) continue;
    const { width, height } = RACK_PLACES[own];
    // Lying or upright: magazines stand in their place, long guns lie in it.
    const fits =
      Math.max(d.width, d.height) <= Math.max(width, height) &&
      Math.min(d.width, d.height) <= Math.min(width, height);
    expect(fits, id).toBe(true);
  }
});
