import { expect, test } from "vitest";
import { shipAmmoItemId } from "@sidereal/content/ship-ammunition";
import { ammoSockets } from "@sidereal/sim/ship-ammo-places";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { ammoBoxes, fireRounds, roundsIn } from "./ship-ammo-stores";
import { readShipArmament } from "./ship-mount-activation";
import { stepOutsideReach } from "./ship-outside-reach";

const MISSILE = shipAmmoItemId("missile-std");

test("a launcher fires its own missiles, fills up from aboard, and is unloaded by hand on a spacewalk", () => {
  const world = createWorldTestContext(),
    { harness } = world,
    { db } = harness;
  world.configureStarterPrefab(FED_BASTION_PIN);
  const alice = world.connectDevPlayer("alice-rounds"),
    { characterId, shipId } = world.enterPlayer(alice, "Alice");
  world.stepWorldTicks(25);

  const rig = readShipArmament(harness.viewContext(alice.auth), shipId)!,
    launcher = rig.mounts.find(
      (m) => rig.installed(m.id)?.weapon?.ammoType === "missile-std",
    )!.id,
    rack = rig.mounts.find((m) =>
      rig.installed(m.id)?.magazine?.ammoTypes.includes("missile-std"),
    )!.id,
    tubes = rig.installed(launcher)!.weapon!.roundsPerShot,
    missiles = (mountId: string) =>
      roundsIn(harness.viewContext(alice.auth), shipId)
        .filter((r) => r.mountId === mountId && r.definitionId === MISSILE)
        .reduce((n, r) => n + r.quantity, 0);
  // The ship has the rounds it always had, the weapons first.
  expect(missiles(launcher)).toBe(tubes);
  const spare = missiles(rack);
  expect(spare).toBeGreaterThan(0);

  // Two leave: everybody sees the empty tubes, and they fill one by one from the rack.
  const box = ammoBoxes(db, shipId).get(launcher)!;
  harness.withReducerTx(alice.auth, (ctx) =>
    fireRounds(ctx, rig, launcher, box, 2),
  );
  expect(missiles(launcher)).toBe(tubes - 2);
  expect(
    worldModule.visibleShipTubes(harness.viewContext(alice.auth)),
  ).toMatchObject([{ mountId: launcher, mask: 2 ** (tubes - 2) - 1 }]);
  world.stepWorldTicks(20 * 12);
  expect(missiles(launcher)).toBe(tubes);
  expect(missiles(rack)).toBe(spare - 2);
  expect(worldModule.visibleShipTubes(harness.viewContext(alice.auth))).toEqual(
    [],
  );

  // Aboard nobody reaches it.
  const reachable = () =>
    [
      ...worldModule.ownReachableCargoContainers(
        harness.viewContext(alice.auth),
      ),
    ].map((c) => c.id);
  expect(reachable()).not.toContain(box);

  // Outside, beside the launcher.
  const motion = [...db.shipWorldMotion.iter()].find(
      (m) => m.shipId === shipId,
    )!,
    socket = ammoSockets(rig.doc, rig.catalog, rig.installed).find(
      (s) => s.mountId === launcher,
    )!,
    [sx, sy] = socket.centreM,
    c = Math.cos(motion.heading),
    s = Math.sin(motion.heading);
  const visit = db.constructionLocation.characterId.find(characterId)!;
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.constructionLocation.characterId.delete(characterId);
    ctx.db.evaBody.insert({
      ...{ characterId, owner: alice.identity },
      ...{ systemId: motion.systemId, cellX: 0n, cellY: 0n, phase: "free" },
      x: motion.x + sx * c - sy * s,
      y: motion.y + sx * s + sy * c,
      ...{ vx: 0, vy: 0, heading: 0, anchorShipId: "", localX: 0, localY: 0 },
      ...{ localHeading: 0, refShipId: "", refVx: 0, refVy: 0, forward: 0 },
      ...{ strafe: 0, turn: 0, walking: false, exitShipId: shipId },
      ...{ visitId: visit.visitId, deckId: visit.deckId },
      ...{ returnEndsMicros: 0n, serverTick: 0n, revision: 1n },
    });
    stepOutsideReach(ctx, 0n);
  });
  expect(reachable()).toContain(box);

  // One missile into the backpack.
  const bag = [...db.inventoryContainer.by_character.filter(characterId)]
    .filter((b) => b.kind === "grid" && b.width >= 4)
    .sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
  const [item] = [...db.inventoryItem.by_container.filter(box)].filter(
    (i) => i.definitionId === MISSILE,
  );
  const loose = [...db.inventoryItem.by_container.filter(bag.id)].filter(
    ({ id }) => ![...db.inventoryContainer.by_parent_item.filter(id)].length,
  );
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    for (const { id } of loose) {
      ctx.db.inventoryItem.id.delete(id);
      ctx.db.inventoryItemMembership.itemId.delete(id);
    }
  });
  const kept = [...db.inventoryItem.by_container.filter(bag.id)],
    y = kept.some((i) => i.y < 1) ? bag.height - 1 : 0;
  const request = {
    operationId: "take-a-missile",
    itemId: item!.id,
    expectedItemRevision: db.inventoryItemMembership.itemId.find(item!.id)!
      .revision,
    sourceContainerId: box,
    expectedSourceRevision:
      db.inventoryContainerScope.containerId.find(box)!.revision,
    destinationContainerId: bag.id,
    expectedDestinationRevision: db.inventoryContainerScope.containerId.find(
      bag.id,
    )!.revision,
    expectedCharacterRevision:
      db.inventoryState.characterId.find(characterId)!.revision,
    ...{ x: 0, y, rotated: false },
  };
  harness.withReducerTx(alice.auth, (ctx) =>
    worldModule.transferScopedCargoItem(ctx, request),
  );
  expect(db.inventoryItem.id.find(item!.id)?.containerId).toBe(bag.id);
  expect(missiles(launcher)).toBe(tubes - 1);
});
