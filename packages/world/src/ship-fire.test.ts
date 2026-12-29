import { expect, test } from "vitest";
import { FIRE } from "@sidereal/sim/ship-fire";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { compileStation } from "@sidereal/sim/station-structure";
import { createWorldTestContext } from "./module-test-harness";
import { saveCharacter } from "./character-place";
import { forgetShipPrefabs } from "./ship-logic";
import { igniteAt, stepFires, visibleFireScene } from "./ship-fire";
import { stationHolders } from "./station-extinguishers";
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
  const box = boxes()[0]!,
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
