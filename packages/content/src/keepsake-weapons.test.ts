import { expect, it } from "vitest";
import { inventoryDefinition } from "./inventory";
import { itemModel } from "./item-models";
import { itemSources } from "./item-sources";
import { bindRule } from "./item-rolls";
import { uniqueEffectOf } from "./uniques";
import { KEEPSAKE_WEAPONS, keepsakeShot } from "./keepsake-weapons";
import { WEAPON_SOUNDS } from "./weapon-sound";
import {
  compatibleAmmoItemIds,
  weaponSupportsPassiveRecovery,
} from "./weapon-ammunition";
import { LAB_WEAPONS } from "./weapons";

it("gives each keepsake a model, recording and effect, with no commercial route", () => {
  expect(KEEPSAKE_WEAPONS).toHaveLength(17);
  for (const { id } of KEEPSAKE_WEAPONS) {
    const d = inventoryDefinition(id);
    expect(d.iconUrl, id).toContain(id + ".png");
    expect(itemModel(d)?.near, id).toContain(id.replaceAll("-", "_"));
    expect(WEAPON_SOUNDS[id]?.profile, id).toBeTruthy();
    expect(bindRule(id), id).toBe("pickup");
    expect(uniqueEffectOf(id), id).toBe(id);
    expect(
      itemSources(d).map((s) => s.kind),
      id,
    ).toEqual(["found"]);
  }
});
it("splits a single damage budget and changes only the qualifying shot", () => {
  const id = "legend-little-argosy",
    w = LAB_WEAPONS[id]!;
  const fan = keepsakeShot(id, w, null, w.capacity, 0, false);
  expect(fan.pellets).toBe(3);
  expect(fan.damage * fan.pellets!).toBeCloseTo(w.damage);
  expect(keepsakeShot(id, w, null, w.capacity - w.shotCost, 0, false)).toBe(w);
});
it("launches one crafted charge at a time and never refills by waiting", () => {
  const id = "legend-pl4-breakwater",
    w = LAB_WEAPONS[id]!;
  expect(w.capacity).toBe(w.shotCost);
  expect(w.fuseMs).toBeLessThan(w.cooldownMs);
  expect(compatibleAmmoItemIds(id)).toEqual(["ammo-grenade-charge"]);
  expect(weaponSupportsPassiveRecovery(id)).toBe(false);
  expect(WEAPON_SOUNDS[id]?.profile).toBe("ballistic.launcher");
  expect(
    itemSources({ id: "ammo-grenade-charge" }).some((s) => s.kind === "made"),
  ).toBe(true);
});

it("each themed weapon changes a reachable shot, reload or fuse", () => {
  for (const { id, rules } of KEEPSAKE_WEAPONS) {
    const base = LAB_WEAPONS[id]!;
    if (rules === "grenade") {
      expect(base.fuseMs, id).not.toBe(LAB_WEAPONS.grenade.fuseMs);
      continue;
    }
    const previous = { shotSequence: 5n, lastShotAngle: 0 };
    const changes = [
      keepsakeShot(id, base, previous, base.capacity, 0, false),
      keepsakeShot(id, base, previous, base.shotCost, 1, false),
      keepsakeShot(id, base, previous, 0, undefined, true),
    ];
    expect(
      changes.some((v) => v !== base),
      id,
    ).toBe(true);
  }
});
