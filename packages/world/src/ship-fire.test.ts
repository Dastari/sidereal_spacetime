import { expect, test } from "vitest";
import { LAST_STAND, showCue } from "./ability-state";
import { FIRE } from "@sidereal/sim/ship-fire";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { compileStation } from "@sidereal/sim/station-structure";
import { createWorldTestContext } from "./module-test-harness";
import { giveItems } from "./rules/quests";
import { saveCharacter } from "./character-place";
import { forgetShipPrefabs } from "./ship-logic";
import {
  fireCrew,
  igniteAt,
  sprayExtinguisher,
  stepFires,
  visibleFireScene,
} from "./ship-fire";
import { stationHolders } from "@sidereal/sim/station-holders";
import { issueMissingStorage } from "./ship-cargo-operator";
import * as api from "./index";

function aboard() {
  const world = createWorldTestContext();
  world.configureStarterPrefab();
  const session = world.connectDevPlayer("fire-test"),
    { shipId, characterId } = world.enterPlayer(session, "Engineer");
  const { harness } = world,
    { db } = harness;
  const boxes = () =>
    [...db.instanceInventoryBinding.by_instance.filter(shipId)].filter((b) =>
      b.placedObjectId.endsWith("/extinguisher-holder"),
    );
  expect(boxes()).toHaveLength(2);
  const box = boxes().find((b) =>
      b.placedObjectId.endsWith(":helm/extinguisher-holder"),
    )!,
    { accessX: x, accessY: y } = db.inventoryContainerScope.containerId.find(
      box.containerId,
    )!;
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX: x,
      localY: y,
    });
    expect(igniteAt(ctx, shipId, x, y)).toBe(true);
  });
  const fire = () => [...db.roomFire.by_ship.filter(shipId)][0]!;
  const step = () => {
    world.advanceMicros(1000000n);
    harness.withReducerTx(world.operatorAuth, (ctx) => stepFires(ctx));
  };
  return { world, session, shipId, characterId, harness, db, box, fire, step };
}
test("a fire takes air and health, survives a pause, and dies in the vented room", () => {
  const { world, session, harness, db, fire, step, characterId } = aboard();
  const before = fire();
  expect(() =>
    harness.withReducerTx(session.auth, (ctx) => api.startFireHere(ctx, {})),
  ).toThrow(/Developer access/);
  const stranger = world.connectDevPlayer("observer");
  expect(visibleFireScene(harness.viewContext(stranger.auth))).toEqual([]);
  expect(
    visibleFireScene(harness.viewContext(session.auth)).filter(
      (r) => r.kind === "fire",
    ),
  ).toHaveLength(1);
  forgetShipPrefabs();
  world.advanceMicros(86400000000n);
  step();
  expect(fire().age).toBe(1);
  expect(fire().strength).toBeGreaterThan(before.strength);
  expect(db.characterVitals.characterId.find(characterId)!.health).toBeLessThan(
    100,
  );
  const air = db.prefabCompartmentAtmosphere.id.find(before.id)!;
  expect(air.pressureKpa).toBeLessThan(101.3);
  harness.withReducerTx(session.auth, (ctx) =>
    api.cycleShipVent(ctx, {
      shipId: air.shipId,
      compartmentId: air.compartmentId,
      expectedRevision: air.revision,
      vented: true,
      operationId: "open-vent-fire",
    }),
  );
  world.stepWorldTicks(90);
  expect(fire().strength).toBe(0);
  expect(
    visibleFireScene(harness.viewContext(session.auth)).some(
      (r) => r.kind === "scorch",
    ),
  ).toBe(true);
}, 120000);

test("an empty holder stays empty across upgrades and an empty ship cannot burn overnight", () => {
  const { world, harness, db, session, shipId, characterId, box, step, fire } =
    aboard();
  const bottle = [...db.inventoryItem.by_container.filter(box.containerId)][0]!;
  const equip = {
    operationId: "equip-bottle-test",
    itemId: bottle.id,
    expectedCharacterRevision:
      db.inventoryState.characterId.find(characterId)!.revision,
    expectedItemRevision: db.inventoryItemMembership.itemId.find(bottle.id)!
      .revision,
    sourceContainerId: box.containerId,
    expectedSourceRevision: db.inventoryContainerScope.containerId.find(
      box.containerId,
    )!.revision,
  };
  harness.withReducerTx(session.auth, (ctx) =>
    api.equipScopedCargoItem(ctx, equip),
  );
  harness.withReducerTx(world.operatorAuth, (ctx) =>
    issueMissingStorage(ctx, shipId),
  );
  expect([
    ...db.inventoryItem.by_container.filter(box.containerId),
  ]).toHaveLength(0);
  const pulse = () =>
    harness.withReducerTx(session.auth, (ctx) =>
      api.sprayExtinguisher(ctx, {
        itemId: bottle.id,
        expectedRevision: 0n,
        aimAngle: 0,
      }),
    );
  pulse();
  const left = db.weaponEnergy.itemId.find(bottle.id)!;
  expect(left.energy).toBeLessThan(1);
  pulse();
  expect(db.weaponEnergy.itemId.find(bottle.id)).toEqual(left);
  harness.withReducerTx(session.auth, (ctx) =>
    giveItems(ctx, characterId, [{ item: "distilled-water", count: 1 }]),
  );
  const water = [...db.inventoryItem.by_character.filter(characterId)].find(
    (i) => i.definitionId === "distilled-water",
  )!;
  const expectedRevision =
    db.inventoryState.characterId.find(characterId)!.revision;
  harness.withReducerTx(session.auth, (ctx) =>
    api.useInventoryItem(ctx, {
      itemId: water.id,
      targetItemId: bottle.id,
      expectedRevision,
      operationId: "fill-bottle-test",
    }),
  );
  expect(db.weaponEnergy.itemId.find(bottle.id)!.energy).toBe(1);
  expect(db.inventoryItem.id.find(water.id)?.quantity ?? 0).toBe(
    water.quantity - 1,
  );
  world.disconnectPlayer(session);
  const before = [...db.shipComponentDamage.by_ship.filter(shipId)];
  for (let i = 0; i < FIRE.unattended; i++) step();
  expect(fire().strength).toBe(0);
  expect([...db.shipComponentDamage.by_ship.filter(shipId)]).toEqual(before);
}, 120000);

test("station holders face accessible public rooms", () => {
  for (const plan of STATION_PLANS) {
    const station = compileStation(plan),
      holders = stationHolders(station);
    expect(holders.length, plan.id).toBeGreaterThan(0);
    for (const h of holders)
      expect(
        station.roomAt(h.deck, h.x + h.dx * 0.75, h.y + h.dy * 0.75)?.access,
      ).toBe("public");
  }
});

test("a shut bridge door buys time and an open one carries the fire", () => {
  for (const open of [true, false]) {
    const { world, session, characterId, harness, db, fire, step, shipId } =
      aboard();
    const root = fire(),
      fires = () => [...db.roomFire.by_ship.filter(shipId)];
    expect(root.roomId).toBe("bridge");
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.constructionDoor.insert({
        id: "d-bridge",
        instanceId: shipId,
        deckId: root.deckId,
        x: 0,
        y: 0,
        quarterTurns: 0,
        fraction: 0,
        targetOpen: false,
        blocked: false,
        moving: false,
        revision: 1n,
      });
      ctx.db.roomFire.id.update({ ...root, age: FIRE.spreadOpen - 1 });
    });
    step();
    expect(fires()).toHaveLength(1);
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      const door = ctx.db.constructionDoor.id.find("d-bridge")!;
      if (open)
        ctx.db.constructionDoor.id.update({
          ...door,
          fraction: 1,
          targetOpen: true,
        });
      else
        ctx.db.roomFire.id.update({
          ...ctx.db.roomFire.id.find(root.id)!,
          age: FIRE.spreadClosed - 1,
        });
    });
    step();
    expect(fires()).toHaveLength(2);
    expect(db.constructionDoor.id.find("d-bridge")!.targetOpen).toBe(open);
    if (!open) continue;
    // From the bridge the jet reaches the flames next door through the open door, not through a wall.
    const next = fires().find((f) => f.id !== root.id)!,
      item = [...db.inventoryItem.iter()].find(
        (i) => i.definitionId === "fire-extinguisher",
      )!;
    let expectedRevision = 0n;
    const sprayAt = (x: number) => {
      world.advanceMicros(1000000n);
      harness.withReducerTx(session.auth, (ctx) => {
        const { localX, localY } = ctx.db.character.id.find(characterId)!;
        ctx.db.roomFire.id.update({ ...next, x });
        ctx.db.inventoryItem.id.update({
          ...item,
          characterId,
          containerId: "",
          equipmentSlot: "hand",
        });
        sprayExtinguisher(ctx, {
          itemId: item.id,
          expectedRevision: expectedRevision++,
          aimAngle: Math.atan2(x - localX, next.y - localY),
        });
      });
      return db.roomFire.id.find(next.id)!.strength;
    };
    expect(sprayAt(2.65)).toBe(next.strength);
    expect(sprayAt(next.x)).toBeLessThan(next.strength);
  }
}, 120000);

test("an invited passenger alone cannot sustain a fire after the owner's grant expires", () => {
  const { world, harness, db, shipId, session, fire, step } = aboard();
  const guest = world.enterPlayer(world.connectDevPlayer("passenger"), "Guest");
  const original = fire();
  world.disconnectPlayer(session);
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    const actor = {
      ...ctx.db.character.id.find(guest.characterId)!,
      shipId,
      localX: original.x,
      localY: original.y,
    };
    saveCharacter(ctx, actor);
    expect(fireCrew(ctx, shipId, actor)).toBe(false);
    ctx.db.shipInventoryGrant.insert({
      id: "temporary",
      shipId,
      owner: ctx.db.ship.id.find(shipId)!.owner,
      granteeId: actor.id,
      granteeOwner: actor.owner,
      capability: "inventory.transfer",
      expiresMicros: ctx.timestamp.microsSinceUnixEpoch + 500000n,
      revoked: false,
      revision: 1n,
    });
    expect(fireCrew(ctx, shipId, actor)).toBe(true);
    ctx.db.roomFire.id.update({ ...original, age: FIRE.spreadClosed });
  });
  const damage = [...db.shipComponentDamage.by_ship.filter(shipId)];
  for (let i = 0; i < FIRE.unattended; i++) step();
  expect(fire().strength).toBe(0);
  expect([...db.roomFire.by_ship.filter(shipId)]).toHaveLength(1);
  expect([...db.shipComponentDamage.by_ship.filter(shipId)]).toEqual(damage);
}, 120000);

test("entering and standing up again both protect someone in a burning room", () => {
  const { world, harness, db, characterId, step } = aboard();
  const health = () =>
    db.characterVitals.characterId.find(characterId)?.health ?? 100;
  for (let i = 1; i < FIRE.entryGrace; i++) step();
  expect(health()).toBe(100);
  world.advanceMicros(950000n);
  harness.withReducerTx(world.operatorAuth, (ctx) =>
    showCue(ctx, characterId, LAST_STAND, 1000),
  );
  world.advanceMicros(50000n);
  harness.withReducerTx(world.operatorAuth, (ctx) => stepFires(ctx));
  expect(health()).toBe(100);
  step();
  expect(health()).toBeLessThan(100);
}, 120000);
