import { expect, test } from "vitest";
import { GUN_ITEMS } from "./gun-items";
import { shotCarriesM } from "./weapon-noise";
import { LAB_WEAPONS } from "./weapons";

test("every gun is heard, a silencer shortens it, a blade makes no bang", () => {
  for (const { id, fxProfile } of GUN_ITEMS)
    expect(shotCarriesM(id, false) > 20, id).toBe(!!fxProfile);
  const silent = Object.keys(LAB_WEAPONS).filter(
    (id) => !shotCarriesM(id, false),
  );
  // The blade among the Legendary weapons, and a charge that has not gone off yet.
  expect(silent.sort()).toEqual([
    "baton",
    "grenade",
    "legend-cb1-shearline",
    "stun-gun",
  ]);
  expect(shotCarriesM("carbine", true)).toBeLessThan(10);
});
