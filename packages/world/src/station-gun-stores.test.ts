import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import { gunsOfStation, stationGunsId } from "@sidereal/sim/ship-ammo-store";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { ammoBoxes, forgetShips, settleAmmoStore } from "./ship-ammo-stores";
import { stepOutsideReach } from "./ship-outside-reach";
import { markStationAttack } from "./station-defence";
import { stationGunSockets } from "./station-gun-parts";
import { dropStationGunStores } from "./station-gun-stores";
import { changeStationFault } from "./station-power";

const STATION = "keystone-test",
  GUNS = stationGunsId(STATION),
  SHELLS = shipAmmoItemId("ac-30mm");
let n = 0;
const op = () => `station-guns-${++n}-operation`;

test("the guns of a station are storage: they fire from it, fill up from their magazine and that from the shelves", () => {
  forgetShips();
  const ship = pilotedShip("alice-guns"),
    { db, harness, shipId, characterId, operator, pilot: alice } = ship,
    { systemId } = ship.motion();
  operator((ctx) => {
    dropStationGunStores(ctx, STATION);
    // What the ledger of the old rule says about a magazine that has fired.
    ctx.db.shipReserve.insert({
      key: `${GUNS}/gun-1-magazine`,
      spentGrams: 20_000n,
    });
    worldModule.operatorPlaceStation(ctx, {
      ...{ operationId: op(), stationId: STATION, planId: "keystone" },
      ...{ planRevision: 3, systemId, name: "Keystone", factionId: "" },
      ...{ x: 0, y: 0, heading: 0, stage: "public" },
    });
  });
  const rounds = (mountId: string) =>
      [
        ...db.inventoryItem.by_container.filter(
          ammoBoxes(db, GUNS).get(mountId)!,
        ),
      ].reduce((sum, i) => sum + i.quantity, 0),
    // Nothing was sold yet: a full shelf.
    shelf = () =>
      [...db.stationShopStock.iter()].find(
        (r) => r.definitionId === SHELLS && r.id.includes(STATION),
      )?.quantity ?? 1500;
  ship.stepWorldTicks(21);
  expect(ammoBoxes(db, GUNS).size).toBe(18);
  const fullGun = rounds("gun-4-cannon"),
    fullMagazine = rounds("gun-4-magazine");
  expect(fullGun).toBeGreaterThan(100);
  // Taken over, and filled at once: the ledger is gone.
  expect(rounds("gun-1-magazine")).toBe(fullMagazine);
  expect(
    [...db.shipReserve.iter()].filter(({ key }) => gunsOfStation(key)),
  ).toEqual([]);
  expect(
    [...db.stationStockChange.iter()].filter((r) => r.kind === "station-guns"),
  ).toHaveLength(1);

  // An attacker 150 m ahead of the arm.
  const arm = KEYSTONE_PLAN.outside!.find(({ id }) => id === "turret-4")!,
    aim = (arm.rotationDeg! * Math.PI) / 180;
  const still = { vx: 0, vy: 0, omega: 0 };
  ship.move({
    x: arm.at[0] + 150 * Math.cos(aim),
    y: arm.at[1] + 150 * Math.sin(aim),
    ...still,
  });
  operator((ctx) => {
    markStationAttack(ctx, STATION, shipId);
    for (const { targetId, kind } of [...ctx.db.stationPowerFault.iter()])
      if (kind === "off")
        changeStationFault(ctx, STATION, "off", targetId, false);
  });
  const before = shelf();
  ship.stepWorldTicks(20 * 9);
  // The gun was loaded again from its own magazine, and in a fight nothing comes from the shelves.
  expect(rounds("gun-4-magazine")).toBeLessThan(fullMagazine);
  expect(shelf()).toBeGreaterThanOrEqual(before);

  // In peace both fill up, and the shelf has less.
  ship.move({ x: 9000, y: 9000, ...still });
  operator((ctx) => {
    for (const row of [...ctx.db.stationAttacker.iter()])
      ctx.db.stationAttacker.id.delete(row.id);
  });
  ship.stepWorldTicks(20 * 45);
  expect(rounds("gun-4-cannon")).toBe(fullGun);
  expect(rounds("gun-4-magazine")).toBe(fullMagazine);
  expect(shelf()).toBeLessThan(before);

  const host = db.stationPlanHost.stationId.find(STATION)!,
    gun = stationGunSockets(db, host).find(
      (s) => s.mountId === "gun-4-defence",
    )!;
  // Alice floats beside the arm: she sees what is inside, and only staff take something out.
  const visit = db.constructionLocation.characterId.find(characterId)!;
  operator((ctx) => {
    ctx.db.constructionLocation.characterId.delete(characterId);
    ctx.db.evaBody.insert({
      ...{ characterId, owner: alice.identity },
      ...{ systemId, cellX: 0n, cellY: 0n, phase: "free" },
      ...{ x: gun.centreM[0], y: gun.centreM[1] + 2.5 },
      ...{ vx: 0, vy: 0, heading: 0, anchorShipId: "", localX: 0, localY: 0 },
      ...{ localHeading: 0, refShipId: "", refVx: 0, refVy: 0, forward: 0 },
      ...{ strafe: 0, turn: 0, walking: false, exitShipId: shipId },
      ...{ visitId: visit.visitId, deckId: visit.deckId },
      ...{ returnEndsMicros: 0n, serverTick: 0n, revision: 1n },
    });
    stepOutsideReach(ctx, 200_000n);
  });
  // A stack of the small rounds is light enough to carry.
  const box = ammoBoxes(db, GUNS).get("gun-4-defence")!,
    seen = [
      ...worldModule.ownReachableCargoContainers(
        harness.viewContext(alice.auth),
      ),
    ];
  expect(seen.find((c) => c.id === box)?.name).toBe(gun.name);
  expect(
    [
      ...worldModule.ownReachableCargoItems(harness.viewContext(alice.auth)),
    ].filter((i) => i.containerId === box),
  ).toHaveLength(4);
  // Room in the backpack.
  const bag = [...db.inventoryContainer.by_character.filter(characterId)]
    .filter((b) => b.kind === "grid")
    .sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
  operator((ctx) => {
    for (const { id } of [
      ...ctx.db.inventoryItem.by_container.filter(bag.id),
    ]) {
      ctx.db.inventoryItem.id.delete(id);
      ctx.db.inventoryItemMembership.itemId.delete(id);
      for (const inner of [...ctx.db.inventoryContainer.iter()])
        if (inner.parentItemId === id) {
          ctx.db.inventoryContainer.id.delete(inner.id);
          ctx.db.inventoryContainerScope.containerId.delete(inner.id);
        }
    }
  });
  const take = () => {
    const item = [...db.inventoryItem.by_container.filter(box)][0],
      revision = (id: string) =>
        db.inventoryContainerScope.containerId.find(id)!.revision;
    // Read before the reducer: the test database allows one open reader.
    const asked = {
      ...{ operationId: op(), itemId: item!.id },
      expectedItemRevision: db.inventoryItemMembership.itemId.find(item!.id)!
        .revision,
      ...{ sourceContainerId: box, expectedSourceRevision: revision(box) },
      destinationContainerId: bag.id,
      expectedDestinationRevision: revision(bag.id),
      expectedCharacterRevision:
        db.inventoryState.characterId.find(characterId)!.revision,
      ...{ x: 0, y: 0, rotated: false },
    };
    ship.run(alice.auth, (ctx) =>
      worldModule.transferScopedCargoItem(ctx, asked),
    );
  };
  expect(take).toThrow(/Only station staff/);
  operator((ctx) =>
    worldModule.operatorSetStationTester(ctx, {
      ...{ operationId: op(), characterId, allowed: true },
    }),
  );
  // As many of a stack as somebody can carry.
  take();
  const carried = [...db.inventoryItem.by_container.filter(bag.id)][0]!;
  expect(carried.definitionId).toBe(shipAmmoItemId("pd-20mm"));
  expect(carried.quantity).toBeGreaterThan(20);
  operator((ctx) => settleAmmoStore(ctx, box));
});
