/** The links between two branches of the skill tree, on the real module (#1465). */
import { expect, test } from "vitest";
import * as worldModule from "./index";
import { giveItems } from "./rules/quests";
import { buildShipComponentCatalog } from "@sidereal/content/ship-components-source";
import { installRepairBay, loadDrone } from "@sidereal/sim/repair-drones";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { shipPrefabBinding } from "./ship-logic";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import {
  outside,
  sitAtHelm,
  skilledWorld as world,
} from "./skilled-world-test-support";

type World = ReturnType<typeof world>;
const accept = (p: World, id: string, ability: string) =>
    p.callAs(id, (ctx) =>
      worldModule.acceptSkillOffer(ctx, { characterId: p.me, ability }),
    ),
  /** Every sign that is up, the way the table keeps them. */
  signs = (p: World) => [...p.db.abilityCue.iter()].map((c: any) => c.ability);

test("a medkit in healthy hands treats the person beside them, and the link protects both, once", () => {
  const p = world(),
    friend = p.friend("Hurt", 1.2, 45),
    treat = () =>
      p.call((ctx) => {
        const kit = [...ctx.db.inventoryItem.by_character.filter(p.me)].find(
          (i) => i.definitionId === "medkit",
        )!;
        worldModule.useInventoryItem(ctx, {
          itemId: kit.id,
          targetItemId: "",
          expectedRevision: ctx.db.inventoryState.characterId.find(p.me)!
            .revision,
          operationId: ctx.newUuidV4().toString(),
        });
      }),
    /** What a hit of ten takes from the friend. */
    hurt = () => {
      const before = p.healthOf(friend);
      p.hit(10, friend);
      return before - p.healthOf(friend);
    };
  p.call((ctx) => worldModule.claimStarterKit(ctx, {}));
  p.call((ctx) => giveItems(ctx, p.me, [{ item: "medkit", count: 3 }]));
  const bare = hurt();
  expect(treat()).toBe("");
  expect(signs(p)).toEqual(["treat"]);
  expect(hurt()).toBeCloseTo(bare, 5);
  // Whoever is treated can walk away.
  p.operator((ctx) => {
    const row = ctx.db.character.id.find(friend);
    ctx.db.character.id.update({ ...row, localX: row.localX + 4 });
  });
  p.seconds(0.1);
  expect(p.see("ownMedkitUse")).toMatchObject([{ outcome: "apart" }]);
  p.operator((ctx) => {
    const row = ctx.db.character.id.find(friend);
    ctx.db.character.id.update({ ...row, localX: row.localX - 4 });
  });

  p.learn("shield-patient");
  expect(treat()).toBe("");
  expect(signs(p).sort()).toEqual([
    "shield-patient",
    "shield-patient",
    "treat",
  ]);
  expect(hurt()).toBeCloseTo(bare * 0.4, 5);
  // Breaking it off and starting again does not keep the shield up.
  p.call((ctx) => worldModule.cancelMedkitUse(ctx, {}));
  expect(treat()).toBe("");
  expect(signs(p)).toEqual(["treat"]);
  const before = p.healthOf(friend);
  p.seconds(2.2);
  expect(p.healthOf(friend)).toBeGreaterThan(before + 30);
  expect(p.see("ownMedkitUse")).toMatchObject([{ outcome: "treated" }]);
});

test("Shared Air evens out two suits only after a yes, and makes no air", () => {
  const p = world("shared-air"),
    friend = p.friend("Friend", 1);
  p.stand(0, 0);
  for (const id of [p.me, friend]) outside(p, id, 1_000);
  p.seconds(0.1);
  const suit = (id: string) => p.db.evaSuit.characterId.find(id),
    fill = (id: string, oxygenLitres: number, powerJ: number) =>
      p.operator((ctx) =>
        ctx.db.evaSuit.characterId.update({
          ...ctx.db.evaSuit.characterId.find(id),
          ...{ oxygenLitres, powerJ },
        }),
      );
  fill(p.me, 90, 60_000);
  fill(friend, 10, 100_000);
  expect(p.use("shared-air")).toBe("");
  p.seconds(1);
  expect(suit(friend).oxygenLitres).toBeLessThan(10.01);
  expect(accept(p, friend, "shared-air")).toBe("");
  expect(accept(p, friend, "shared-air")).toBe("This offer is over");
  p.seconds(2.5);
  expect(signs(p)).toEqual(["air-hose"]);
  expect(suit(friend).oxygenLitres).toBeGreaterThan(20);
  expect(suit(friend).oxygenLitres).toBeLessThan(45);
  p.seconds(3);
  expect(suit(friend).oxygenLitres).toBeCloseTo(suit(p.me).oxygenLitres, 1);
  expect(suit(friend).powerJ).toBeCloseTo(suit(p.me).powerJ, -2);
  const sum = suit(friend).oxygenLitres + suit(p.me).oxygenLitres;
  expect(sum).toBeLessThanOrEqual(100);
  expect(sum).toBeGreaterThan(98);
});

test("Scoop takes somebody aboard in passing: after a yes, near enough and slow enough", () => {
  const p = world("scoop"),
    friend = p.friend("Friend", 1);
  sitAtHelm(p);
  expect(p.use("scoop")).toBe("Nobody is in space within 300 m");
  outside(p, friend, 120);
  p.operator((ctx) => {
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(friend),
      shipId: ctx.db.worldAdmission.characterId.find(friend).shipId,
    });
  });
  expect(p.use("scoop")).toBe("Friend may not come aboard your ship");
  expect(p.see("visibleAbilityCues")).toEqual([]);
  p.operator((ctx) => {
    const instance = ctx.db.constructionInstance.id.find(p.shipId);
    ctx.db.constructionPassengerGrant.insert({
      ...{ id: "visit", shipId: p.shipId, granteeId: friend },
      owner: ctx.db.ship.id.find(p.shipId).owner,
      granteeOwner: ctx.db.character.id.find(friend).owner,
      deckId: instance.spawnDeckId,
      instanceRevision: instance.revision,
      expiresMicros: ctx.timestamp.microsSinceUnixEpoch + 600_000_000n,
      revision: 1n,
    });
  });
  expect(p.use("scoop")).toBe("");
  expect(
    p.seenBy(friend, "visibleAbilityCues").filter((c: any) => c.name),
  ).toMatchObject([{ ability: "scoop", name: "Skilled" }]);
  expect(accept(p, friend, "scoop")).toBe("");
  const pass = (metres: number, mps: number) =>
    p.operator((ctx) => {
      const ship = shipMotionOf<ShipMotionRow>(ctx.db, p.shipId)!,
        body = ctx.db.evaBody.characterId.find(friend);
      ctx.db.evaBody.characterId.update({
        ...body,
        ...{ x: ship.x + metres, y: ship.y },
        ...{ vx: ship.vx, vy: ship.vy + mps },
      });
    });
  p.seconds(0.5);
  pass(30, 20);
  p.seconds(0.3);
  expect(p.db.evaBody.characterId.find(friend)).toBeTruthy();
  pass(30, 10);
  p.seconds(0.3);
  expect(p.db.evaBody.characterId.find(friend)).toBeFalsy();
  expect(p.db.character.id.find(friend).shipId).toBe(p.shipId);
  expect(p.see("visibleShipCues")).toMatchObject([
    { ability: "scoop-cable", shipId: p.shipId },
  ]);
});

test("Vent the Arc pays for cold guns with one side of the shield", () => {
  const p = world("vent-arc");
  sitAtHelm(p);
  p.seconds(1);
  expect(p.use("vent-arc")).toMatch(/less than half|shields are down/);
  const charge = (share: number) =>
    p.operator((ctx) => {
      for (const row of [...ctx.db.shieldSector.by_ship.filter(p.shipId)])
        ctx.db.shieldSector.key.update({
          ...row,
          chargeHp: row.capacityHp * share,
        });
    });
  charge(1);
  expect(p.use("vent-arc")).toBe("Your guns are cool");
  p.operator((ctx) => {
    for (const mountId of ["a", "b"])
      ctx.db.shipWeaponCycle.insert({
        ...{ key: `${p.shipId}/${mountId}`, shipId: p.shipId, mountId },
        ...{ component: "x", mode: "", nextBarrel: 0 },
        ...{ sequence: 1n, heatJ: 500, nextFireMicros: 0n, barrelMask: 1 },
        ...{ updatedMicros: 0n, recentRequests: [] },
      });
  });
  charge(0.4);
  expect(p.use("vent-arc")).toMatch(/less than half/);
  charge(1);
  expect(p.use("vent-arc")).toBe("");
  expect(
    [...p.db.shipWeaponCycle.by_ship.filter(p.shipId)].map((c: any) => c.heatJ),
  ).toEqual([0, 0]);
  const sides = [...p.db.shieldSector.by_ship.filter(p.shipId)],
    down = sides.filter((s: any) => !s.chargeHp);
  expect(down.map((s: any) => s.sector).sort((a, b) => a - b)).toEqual([
    0,
    1,
    sides.length - 1,
  ]);
  // It waits its normal time before it fills again.
  p.seconds(0.5);
  expect(p.db.shieldSector.key.find(p.shipId + "|0").chargeHp).toBe(0);
  expect(p.use("vent-arc")).toMatch(/again in \d+ s/);
});

test("Parting Shot keeps the guns fed while a jump charges, for a longer charge without shields", () => {
  const p = world("parting-shot");
  p.place(p.shipId, 400_000, -400_000);
  const foe = p.wingman("Foe", 300);
  sitAtHelm(p);
  p.operator((ctx) =>
    worldModule.operatorSetShipJumpDrive(ctx, {
      ...{ operationId: "fit-drive", shipId: p.shipId, fuelL: 280 },
      ...{ installed: true, tankSize: "large" },
    }),
  );
  p.seconds(1);
  const drive = () => p.db.shipJumpDrive.shipId.find(p.shipId),
    choose = (on: boolean) =>
      p.call((ctx) =>
        worldModule.setSkillChoice(ctx, { ability: "parting-shot", on }),
      ),
    jump = (operationId: string) =>
      p.call((ctx) => {
        const { systemId, x, y } = shipMotionOf<ShipMotionRow>(
          ctx.db,
          p.shipId,
        )!;
        worldModule.requestShipJumpDrive(ctx, {
          ...{ operationId, shipId: p.shipId, targetSystemId: systemId },
          ...{ targetX: x + 60_000, targetY: y, targetName: "Far away" },
        });
      }),
    /** The least that a gun of the ship gets, and whether its shield is up. */
    state = () => {
      const supply = JSON.parse(
          p.db.shipPowerState.shipId.find(p.shipId).supplyJson,
        ),
        guns = p
          .see("ownShipWeapons")
          .map((w: any) => supply["mount:" + w.mountId]);
      expect(guns.length).toBeGreaterThan(0);
      return {
        guns: Math.min(...guns),
        shield: [...p.db.shieldSector.by_ship.filter(p.shipId)].some(
          (s: any) => s.powered,
        ),
      };
    };
  expect(jump("plain-jump")).toBe("");
  const plain = drive().energyRequiredMJ;
  p.seconds(0.5);
  expect(state().shield).toBe(true);
  expect(p.seenBy(foe.id, "visibleShipCues")).toEqual([]);
  p.call((ctx) =>
    worldModule.cancelShipJumpDrive(ctx, {
      ...{ operationId: "stop-jump", shipId: p.shipId },
    }),
  );
  p.operator((ctx) =>
    ctx.db.shipJumpDrive.shipId.update({
      ...ctx.db.shipJumpDrive.shipId.find(p.shipId),
      ...{ phase: "standby", cooldownUntilMicros: 0n },
    }),
  );
  expect(choose(true)).toBe("");
  expect(p.see("ownAbilities")).toMatchObject([
    { ability: "parting-shot", slot: -1, armed: true },
  ]);
  // Without the guns first, a ship short of power would leave them dark.
  expect(jump("shooting")).toBe("");
  p.seconds(0.5);
  expect(drive()).toMatchObject({ phase: "charging", guns: true });
  expect(drive().energyRequiredMJ).toBeCloseTo(plain * 1.5, 5);
  expect(state()).toEqual({ guns: 1, shield: false });
  expect(p.seenBy(foe.id, "visibleShipCues")).toMatchObject([
    { ability: "parting-shot", shipId: p.shipId },
  ]);
  // The choice cannot be taken back while the drive charges.
  expect(choose(false)).toBe("");
  p.seconds(0.2);
  expect(state().shield).toBe(false);
});

test("a drone foreman says what is fixed first, and lends the drones to a docked ship that agrees", () => {
  const p = world(),
    other = p.wingman("Neighbour", 60);
  p.upgrade();
  const { w, db } = p,
    { doc, catalog } = shipPrefabBinding(db, p.shipId)!,
    mounts = prefabShipObjects(doc, catalog).filter((o) =>
      /^(reactor|battery|radiator)/.test(o.componentId ?? ""),
    ),
    [far, near] = [mounts[0]!, mounts.at(-1)!],
    hurt = (
      shipId: string,
      objectId: string,
      componentId: string,
      hp: number,
    ) =>
      p.operator((ctx) => {
        ctx.db.shipComponentDamage.insert({
          vitalMicros: 0n,
          ...{ id: `${shipId}|${objectId}`, shipId, componentId },
          ...{ objectId, maxHp: 1_000, hp, revision: 0n },
          ...{ catalog: "ship-components-v1@4", state: "scuffed" },
          ...{ performance: 1, updatedMicros: 0n },
        });
      }),
    aim = (objectId: string) =>
      p.call((ctx) => worldModule.aimRepairDrones(ctx, { objectId })),
    send = (shipId: string) =>
      p.call((ctx) => worldModule.sendRepairDrones(ctx, { shipId })),
    [bay] = p.see("ownRepairBays"),
    state = () =>
      JSON.parse(db.shipRepairBay.deviceId.find(bay.deviceId).stateJson),
    /** Where the drones are going. */
    goals = (): string[] =>
      state().bay.drones.flatMap((d: any) => (d.target ? [d.target] : []));
  expect(bay.enabled).toBe(false);
  expect(
    p.call((ctx) =>
      worldModule.setRepairBay(ctx, {
        deviceId: bay.deviceId,
        enabled: true,
        expectedRevision: BigInt(bay.revision),
      }),
    ),
  ).toBe("");
  hurt(p.shipId, far.id, far.componentId!, 900);
  hurt(p.shipId, near.id, near.componentId!, 300);
  expect(aim(far.id)).toBe("Learn Drone Foreman first");
  p.learn("drone-foreman");
  expect(aim("mount:none")).toBe("There is nothing to repair here");
  expect(aim(far.id)).toBe("");
  expect(p.see("ownRepairBays")[0].focus).toBe(far.id);
  const stock = (kits: number, drones: number) =>
    p.operator((ctx) => {
      const row = ctx.db.shipRepairBay.deviceId.find(bay.deviceId),
        now = JSON.parse(row.stateJson),
        store = { "patch-kit": kits, "repair-drone": drones },
        bench = buildShipComponentCatalog().components.find(
          (c) => c.id === bay.componentId,
        )!,
        hangar = installRepairBay(bench, [0, 0, 0]);
      for (let n = drones; n; n--) loadDrone(hangar, store);
      ctx.db.shipRepairBay.deviceId.update({
        ...row,
        stateJson: JSON.stringify({
          ...now,
          bay: hangar,
          stock: store,
        }),
      });
      markShipSystemsDirty(ctx, p.shipId, "damage");
    });
  stock(20, 1);
  p.seconds(1);
  // The part that was named goes first, though the other one is worse off.
  expect(goals()[0]).toContain(`|${far.id}/`);

  // Help for the neighbour: only docked, and only after a yes.
  expect(send(other.shipId)).toBe("That ship is not docked with yours");
  const [entryAId, entryBId] = [p.shipId, other.shipId].map(
    (id) => shipPrefabBinding(db, id)!.eva.entries[0]!.id,
  );
  p.operator((ctx) =>
    ctx.db.shipDockingLink.insert({
      ...{ id: "link", collarAKey: "a", collarBKey: "b", state: "docked" },
      ...{
        shipAId: p.shipId,
        entryAId,
        shipBId: other.shipId,
      },
      ...{
        entryBId,
        requestedByCharacterId: p.me,
        revision: 0n,
      },
      ...{ systemId: shipMotionOf<ShipMotionRow>(ctx.db, p.shipId)!.systemId },
      ...{ requestedBy: ctx.db.character.id.find(p.me).owner },
      ...{ sealPressurized: true, createdMicros: 0n, updatedMicros: 0n },
    }),
  );
  hurt(other.shipId, near.id, near.componentId!, 500);
  expect(send(other.shipId)).toBe("");
  expect([...db.skillPact.iter()]).toEqual([]);
  expect(accept(p, other.id, "drone-foreman")).toBe("");
  p.operator((ctx) => {
    // One more drone at home, and the first job done.
    for (const row of [...ctx.db.shipComponentDamage.by_ship.filter(p.shipId)])
      if (row.objectId === far.id) ctx.db.shipComponentDamage.id.delete(row.id);
  });
  stock(20, 1);
  p.seconds(1);
  expect(goals().some((goal) => goal.includes(other.shipId))).toBe(true);
  // Their part gets whole with kits of this ship.
  p.seconds(40);
  const theirs = () =>
    db.shipComponentDamage.id.find(`${other.shipId}|${near.id}`);
  expect(theirs()).toBeFalsy();
  // It ends when the ships part.
  p.operator((ctx) => ctx.db.shipDockingLink.id.delete("link"));
  p.seconds(1);
  expect([...db.skillPact.iter()]).toEqual([]);
});
