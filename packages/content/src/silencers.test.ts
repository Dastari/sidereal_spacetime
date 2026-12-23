import { expect, test } from "vitest";
import { GUN_ITEMS } from "./gun-items";
import { gunLookKey, readGunLook } from "./gun-looks";
import { itemModel } from "./item-models";
import { inventoryDefinition } from "./inventory";
import {
  SILENCED_GUN_IDS,
  SILENCERS,
  silencedId,
  silencerFor,
} from "./silencers";
import { weaponFeel, weaponFeelId } from "./weapon-feel";
import { weaponSound } from "./weapon-sound";

test("a silencer is part of the look of a gun, beside its mark and skin", () => {
  for (const look of [
    { mark: 3, skin: "", silenced: true },
    { mark: 2, skin: "riftjack", silenced: true },
  ])
    expect(readGunLook(gunLookKey(look))).toEqual(look);
  expect(gunLookKey({ mark: 3, skin: "", silenced: true })).toBe("3..quiet");
  // Looks without one read as before.
  expect(readGunLook("2.riftjack")).toEqual({ mark: 2, skin: "riftjack" });
});

test("each gun that takes one is a real gun with a muzzle look of its own", () => {
  expect(new Set(SILENCED_GUN_IDS).size).toBe(8);
  for (const id of SILENCED_GUN_IDS) {
    const gun = GUN_ITEMS.find((g) => g.id === id)!;
    expect(gun.silenced, id).toBeFalsy();
    const plain = weaponFeelId(gun)!,
      quiet = weaponFeelId({ ...gun, look: "3..quiet" })!;
    expect(quiet).toBe(silencedId(plain));
    // Its own profile, not the fallback; the shot itself looks the same.
    expect(weaponFeel(quiet).id).toBe(quiet);
    expect(weaponFeel(quiet).color).toBe(weaponFeel(plain).color);
    expect(weaponSound(silencedId(id))).toEqual({
      ...weaponSound(id),
      suppressed: true,
    });
    const near = itemModel({ id, crewItemId: `${id}~3..quiet` })!;
    expect(near.silencer?.near).toContain(
      `silencer_${silencerFor(id)!.size}.glb`,
    );
    expect(near.icon).toBe(itemModel({ id, crewItemId: id })!.icon);
  }
  // A look on a gun that takes none changes nothing.
  const other = GUN_ITEMS.find((g) => !silencerFor(g.id))!;
  expect(weaponFeelId({ ...other, look: "3..quiet" })).toBe(
    weaponFeelId(other),
  );
});

test("silencers are small items with a model and a picture", () => {
  for (const { id, width, height } of SILENCERS) {
    const d = inventoryDefinition(id);
    expect(d).toMatchObject({ width, height, maxStack: 1 });
    expect(d.equipSlot).toBeUndefined();
    expect(itemModel(d)).toMatchObject({
      near: expect.stringContaining(".glb"),
      icon: expect.stringContaining(".png"),
    });
  }
});
