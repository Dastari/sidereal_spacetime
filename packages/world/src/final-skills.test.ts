/** The final skills of the tree on the real module (#1465). */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { damageCharacter } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import { hitGear } from "./placed-gear";
import { skilledWorld as world } from "./skilled-world-test-support";

test("Last Stand leaves 10 health once in ten minutes, and the gun is down for three seconds", () => {
  const p = world("last-stand");
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  p.health(40);
  p.hit(500);
  expect(p.vitals()).toMatchObject({ health: 10, state: "active" });
  expect(p.see("visibleAbilityCues")).toMatchObject([
    { characterId: p.me, ability: "last-stand" },
  ]);
  p.operator((ctx) => {
    for (const row of [...ctx.db.inventoryItem.by_character.filter(p.me)])
      if (row.definitionId === "carbine")
        ctx.db.inventoryItem.id.update({
          ...row,
          equipmentSlot: "hand",
          containerId: "",
        });
  });
  const gun = [...p.db.inventoryItem.by_character.filter(p.me)].find(
      (i: any) => i.equipmentSlot === "hand",
    ) as any,
    shoot = () =>
      p.call((ctx) =>
        worldModule.fireWeaponWithAim(ctx, {
          itemId: gun.id,
          expectedRevision:
            ctx.db.weaponEnergy.itemId.find(gun.id)?.revision ?? 0n,
          operationId: "after-last-stand",
          aimAngle: 0,
        }),
      );
  expect(gun).toBeTruthy();
  expect(shoot()).toMatch(/one knee/);
  p.seconds(3.1);
  expect(shoot()).toBe("");
  // The next hit is the end, and the wait goes on after it.
  p.hit(500);
  expect(p.vitals().state).toBe("dead");
  p.seconds(9);
  p.hit(500);
  expect(p.vitals().state).toBe("dead");
});

test("all pellets of one shot are one hit for Last Stand, and bad air is none", () => {
  const p = world("last-stand");
  p.operator((ctx) => {
    for (let pellet = 0; pellet < 3; pellet++)
      damageCharacter(ctx, p.me, 90, { causationId: "one-shot" });
  });
  expect(p.vitals()).toMatchObject({ health: 10, state: "active" });

  const q = world("last-stand");
  q.operator(
    (ctx) =>
      void damageCharacter(
        ctx,
        q.me,
        500,
        { causationId: "vacuum" },
        { bypassArmor: true },
      ),
  );
  expect(q.vitals().state).toBe("dead");
});

test("who dies near a friend's Rally Point can come back there with half health, a foe cannot", () => {
  const p = world("rally-point"),
    friend = p.friend("Friend", 0.6, 100),
    foe = p.friend("Foe", 1.2, 100);
  expect(p.use("rally-point")).toBe("");
  const [beacon] = p.see("visiblePlacedGear");
  expect(beacon).toMatchObject({
    kind: "rally-point",
    name: "Skilled",
    own: true,
    health: 100,
    open: false,
  });
  expect(p.use("rally-point")).toMatch(/again in \d+ s/);
  const choose = (id: string, yes = true) =>
    p.callAs(id, (ctx) =>
      worldModule.comeBackAtBeacon(ctx, { gearId: beacon.id, yes }),
    );
  expect(choose(friend)).toBe("You are not dead");
  p.operator(
    (ctx) =>
      void damageCharacter(ctx, foe, 500, {
        causationId: "duel",
        actorId: p.me,
      }),
  );
  expect(choose(foe)).toBe("This beacon is not there any more");
  expect(p.seenBy(foe, "visiblePlacedGear")).toMatchObject([{ open: false }]);
  // They fall far from it, on the same deck.
  p.hit(500, friend);
  expect(p.seenBy(friend, "visiblePlacedGear")).toMatchObject([
    { open: true, chosen: false },
  ]);
  expect(choose(friend)).toBe("");
  p.seconds(8.2);
  expect(p.healthOf(friend)).toBeCloseTo(50, 0);
  const at = p.db.character.id.find(friend);
  expect(
    Math.hypot(at.localX - beacon.localX, at.localY - beacon.localY),
  ).toBeLessThan(2.3);
  expect(p.healthOf(foe)).toBe(100);
});

test("a shot stops at a beacon and wears it down until it is gone", () => {
  const p = world("rally-point"),
    raider = p.friend("Raider", 0.6, 100);
  expect(p.use("rally-point")).toBe("");
  const [beacon] = p.see("visiblePlacedGear");
  const shoot = (damage: number) =>
    p.operator((ctx) => {
      const from = ctx.db.character.id.find(raider);
      const hit = resolveShotImpact(
        ctx,
        from,
        Math.atan2(beacon.localX - from.localX, beacon.localY - from.localY),
        5,
      );
      expect(hit).toMatchObject({ kind: "gear", targetId: beacon.id });
      hitGear(ctx, hit.targetId, damage, raider);
    });
  shoot(60);
  expect(p.see("visiblePlacedGear")).toMatchObject([{ health: 40 }]);
  shoot(60);
  expect(p.see("visiblePlacedGear")).toEqual([]);
});
