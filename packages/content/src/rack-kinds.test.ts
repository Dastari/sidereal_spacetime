import { expect, test } from "vitest";
import { ARMOURY_ENTRIES } from "./gear-sets";
import { inventoryDefinition } from "./inventory";
import { RACK_KINDS, rackKindOf } from "./rack-kinds";

const kind = (id: string) => rackKindOf(inventoryDefinition(id)!);
test("weapons and tools have the kind of place they hang in", () => {
  expect(kind("rifle")).toBe("long-gun");
  expect(kind("carbine")).toBe("long-gun");
  expect(kind("heavy-gun")).toBe("heavy");
  expect(kind("compact-pistol")).toBe("sidearm");
  expect(kind("baton")).toBe("blade");
  expect(kind("wrench")).toBe("tool");
  // Neither thrown things nor clothes hang on a rack.
  expect(kind("grenade")).toBeUndefined();
  expect(kind("field-pack")).toBeUndefined();
});
test("everything of a kind fits the place of that kind", () => {
  for (const id of new Set(ARMOURY_ENTRIES.flatMap((e) => e.items))) {
    const d = inventoryDefinition(id)!,
      own = rackKindOf(d);
    if (!own) continue;
    const { width, height } = RACK_KINDS[own],
      long = Math.max(d.width, d.height),
      short = Math.min(d.width, d.height);
    expect(long <= width && short <= height, id).toBe(true);
  }
});
