/** The final skills of the tree on the real module (#1465). */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { handsBusy } from "./ability-state";
import { saveCharacter } from "./character-place";
import { damageCharacter } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import { hitGear } from "./placed-gear";
import { giveItems } from "./rules/quests";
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

test("no hit harms for a second after Last Stand, and the next one after that does", () => {
  const p = world("last-stand");
  p.hit(500);
  p.seconds(0.5);
  p.hit(500);
  expect(p.vitals()).toMatchObject({ health: 10, state: "active" });
  p.seconds(0.6);
  p.hit(5);
  expect(p.vitals()).toMatchObject({ health: 5, state: "active" });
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

test("same-microsecond gear placements keep distinct IDs and spend one medkit across retries (#3022)", () => {
  const p = world("triage-field"),
    { db, rng } = p.w.harness,
    pilots = [p.wingman("First", 50), p.wingman("Second", 100)];
  p.operator((ctx) => {
    for (const { id } of pilots)
      ctx.db.characterTalent.insert({
        key: JSON.stringify([id, "rally-point"]),
        characterId: id,
        node: "rally-point",
        learnedMicros: 0n,
      });
  });
  expect(p.call((ctx) => worldModule.claimStarterKit(ctx, {}))).toBe("");
  const kits = () =>
    [...db.inventoryItem.by_character.filter(p.me)]
      .filter((item) => item.definitionId.startsWith("medkit"))
      .reduce((total, item) => total + item.quantity, 0);
  const before = kits();
  // The harness normally advances its seed between calls even at a fixed time.
  const beacons = pilots.map(({ id, shipId }) => {
    rng.setSeed(3022);
    expect(
      p.callAs(id, (ctx) =>
        worldModule.useAbility(ctx, { ability: "rally-point", aim: 0 }),
      ),
    ).toBe("");
    const [beacon] = db.placedGear.by_character.filter(id);
    expect(beacon).toMatchObject({ shipId, kind: "rally-point" });
    return beacon!;
  });
  rng.setSeed(3022);
  expect(p.use("triage-field")).toBe("");
  const [field] = db.placedGear.by_character.filter(p.me);
  expect(field).toMatchObject({ shipId: p.shipId, kind: "triage-field" });
  expect(p.use("triage-field")).toMatch(/again in \d+ s/);
  expect(kits()).toBe(before - 1);
  expect(db.placedGear.count()).toBe(3n);
  for (const row of [...beacons, field!]) {
    expect(row.startedMicros).toBe(field!.startedMicros);
    expect(db.placedGear.id.find(row.id)).toEqual(row);
  }
});

test("exhausted gear IDs roll back Triage inventory and leave the ability ready to retry (#3022)", () => {
  const p = world("rally-point", "triage-field"),
    { db } = p.w.harness;
  expect(p.call((ctx) => worldModule.claimStarterKit(ctx, {}))).toBe("");
  expect(p.use("rally-point")).toBe("");
  const [beacon] = db.placedGear.by_character.filter(p.me);
  const inventory = () => ({
    state: db.inventoryState.characterId.find(p.me),
    items: [...db.inventoryItem.by_character.filter(p.me)],
  });
  const before = inventory();
  expect(
    p.call((ctx) => {
      const stuck = new Proxy(ctx, {
        get: (target, key) =>
          key === "newUuidV4" ? () => beacon!.id : target[key],
      });
      worldModule.useAbility(stuck, { ability: "triage-field", aim: 0 });
    }),
  ).toMatch(/Could not place gear/);
  expect(inventory()).toEqual(before);
  expect(p.use("triage-field")).toBe("");
  expect(db.placedGear.id.find(beacon!.id)).toEqual(beacon);
  expect(db.placedGear.count()).toBe(2n);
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
  // Nobody let the foe aboard, so they are not told of it (#1786).
  expect(p.seenBy(foe, "visiblePlacedGear")).toEqual([]);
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

test("Numb keeps every hit with its attacker and lands all of it over ten seconds", () => {
  const p = world("numb"),
    raider = p.friend("Raider", 0.6, 100);
  p.health(100);
  expect(p.use("numb")).toBe("");
  p.operator((ctx) => {
    for (const actorId of [raider, raider, undefined])
      expect(
        damageCharacter(
          ctx,
          p.me,
          12,
          { causationId: "burst", actorId },
          { bypassArmor: true },
        ).damage,
      ).toBe(12);
  });
  expect(p.vitals().health).toBe(100);
  expect(p.see("visibleAbilityCues")).toMatchObject([
    { ability: "numb", target: "36" },
  ]);
  expect(
    [...p.db.numbDamage.iter()].sort((a: any, b: any) => b.left - a.left),
  ).toMatchObject([
    { actorId: raider, left: 24 },
    { actorId: "", left: 12 },
  ]);
  p.seconds(4.8);
  expect(p.vitals().health).toBe(100);
  p.seconds(5.4);
  expect(p.vitals().health).toBeGreaterThan(75);
  expect(p.vitals().health).toBeLessThan(90);
  p.seconds(6);
  // Nothing is lost and nothing is added.
  expect(p.vitals().health).toBeCloseTo(64, 5);
  expect(p.db.numbDamage.count()).toBe(0n);
  expect(p.see("visibleAbilityCues")).toEqual([]);
});

test("a Triage Field heals everybody in reach alike for one medkit, and keeps its owner from shooting", () => {
  const p = world("triage-field");
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  const kits = () =>
      [...p.db.inventoryItem.by_character.filter(p.me)]
        .filter((i: any) => i.definitionId.startsWith("medkit"))
        .reduce((n: number, i: any) => n + i.quantity, 0),
    had = kits(),
    foe = p.friend("Foe", 0.6, 5),
    far = p.friend("Far", 1.2, 5);
  p.operator((ctx) => {
    const body = ctx.db.character.id.find(far);
    saveCharacter(ctx, { ...body, localY: body.localY - 6 });
  });
  expect(p.use("triage-field")).toBe("");
  expect(kits()).toBe(had - 1);
  p.operator((ctx) => {
    const now = ctx.timestamp.microsSinceUnixEpoch;
    expect(handsBusy(ctx.db, p.me, now, false)).toMatch(/healing field/);
    expect(handsBusy(ctx.db, p.me, now, true)).toBeUndefined();
  });
  p.seconds(10);
  // Both also recover a little by themselves.
  expect(p.healthOf(foe) - p.healthOf(far)).toBeCloseTo(40, 0);
  p.seconds(5.5);
  expect(p.see("visiblePlacedGear")).toEqual([]);
  expect(p.healthOf(foe) - p.healthOf(far)).toBeCloseTo(60, 0);
});

test("Field Bench makes a patch kit out of the bag, unless a step or a hit ends it", () => {
  const p = world("field-bench"),
    work = (step: string, productId = "patch-kit") =>
      p.call((ctx) =>
        worldModule.fieldBench(ctx, {
          productId,
          step,
          expectedRevision: ctx.db.inventoryState.characterId.find(p.me)
            .revision,
          operationId: ctx.newUuidV4().toString(),
        }),
      ),
    units = (id: string) =>
      [...p.db.inventoryItem.by_character.filter(p.me)]
        .filter((i: any) => i.definitionId === id)
        .reduce((n: number, i: any) => n + (i.quantity ?? 1), 0);
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  p.operator((ctx) => {
    for (const row of [...ctx.db.inventoryItem.by_character.filter(p.me)])
      if (
        !row.equipmentSlot &&
        ![...ctx.db.inventoryContainer.by_character.filter(p.me)].some(
          (c) => c.parentItemId === row.id,
        )
      )
        ctx.db.inventoryItem.id.delete(row.id);
  });
  expect(work("begin")).toMatch(/You need/);
  expect(
    p.call((ctx) =>
      giveItems(ctx, p.me, [
        { item: "alloy-sheet", count: 1 },
        { item: "pressure-seal", count: 1 },
      ]),
    ),
  ).toBe("");
  expect(units("alloy-sheet")).toBe(1);
  expect(work("begin", "carbine")).toMatch(/bench/);

  expect(work("begin")).toBe("");
  expect(p.see("visibleAbilityCues")).toMatchObject([
    { characterId: p.me, ability: "field-bench", target: "patch-kit" },
  ]);
  p.seconds(1);
  expect(work("finish")).toMatch(/Ready in/);
  p.hit(1);
  p.seconds(1);
  expect(p.see("visibleAbilityCues")).toEqual([]);
  expect(work("finish")).toMatch(/stopped/);

  expect(work("begin")).toBe("");
  const { localX, localY } = p.db.character.id.find(p.me);
  p.stand(localX + 0.5, localY);
  p.seconds(1);
  expect(p.see("visibleAbilityCues")).toEqual([]);
  expect(units("alloy-sheet")).toBe(1);

  expect(work("begin")).toBe("");
  p.seconds(18.2);
  expect(work("finish")).toBe("");
  expect([units("patch-kit"), units("alloy-sheet")]).toEqual([2, 0]);
  expect(work("finish")).toMatch(/stopped/);
});
