import { expect, test } from "vitest";
import { crateFitsArms, isBulky, loadOf } from "./carry-load";
import { inventoryDefinition } from "@sidereal/content/inventory";

test("the weight decides: one arm, both arms and slower, or a tool that lifts it", () => {
  const goods = (id: string, n = 1) => {
    const d = inventoryDefinition(id)!;
    expect(isBulky(d)).toBe(true);
    return loadOf(d.massKg * n);
  };
  expect(goods("ship-ammo-missile-std")).toEqual({ arms: 1, pace: 1 });
  expect(goods("part.rcs.sm")).toMatchObject({ arms: 2 });
  expect((goods("part.rcs.sm") as { pace: number }).pace).toBeCloseTo(0.786, 2);
  expect(goods("part.battery.sm")).toMatch(/180 kg.*tractor beam/);
  // What a bag holds goes into the bag, and a gun into the hand.
  for (const id of ["medkit", "carbine"])
    expect([id, isBulky(inventoryDefinition(id)!)]).toEqual([id, false]);
  expect(
    ["cargo-crate-quarter", "cargo-crate-small", "cargo-crate-large"].map(
      crateFitsArms,
    ),
  ).toEqual([true, true, false]);
});
