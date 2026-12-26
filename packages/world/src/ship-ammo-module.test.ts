import { expect, test, vi } from "vitest";
import {
  shipAmmoItemId,
  shipAmmoPrice,
} from "@sidereal/content/ship-ammunition";
import { ammoSockets } from "@sidereal/sim/ship-ammo-places";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { layOutOldOrdnance } from "./old-ordnance";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import {
  ammoBoxes,
  fireRounds,
  fitAmmoStores,
  roundsIn,
  stepAmmoStores,
} from "./ship-ammo-stores";
import { readShipArmament } from "./ship-mount-activation";
import { stepOutsideReach } from "./ship-outside-reach";

/** Who may fly has its own tests; here somebody sits at the helm. */
vi.mock(import("./ship-mount-activation"), async (original) => {
  const module = await original();
  return {
    ...module,
    pilot: (ctx, shipId) =>
      ctx.db.character.id.find(
        ctx.db.gameShipAccess.shipId.find(shipId)!.characterId,
      )!,
  };
});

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
    stepOutsideReach(ctx, 200_000n);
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

  // A friend beside the same launcher: closed, until the owner gives the use of the cargo.
  const ben = world.connectDevPlayer("ben-rounds"),
    friend = world.enterPlayer(ben, "Ben"),
    body = db.evaBody.characterId.find(characterId)!,
    own = db.constructionLocation.characterId.find(friend.characterId)!,
    friendReaches = () => {
      harness.withReducerTx(world.operatorAuth, (ctx) =>
        stepOutsideReach(ctx, 200_000n),
      );
      return [
        ...worldModule.ownReachableCargoContainers(
          harness.viewContext(ben.auth),
        ),
      ].some((c) => c.id === box);
    };
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.constructionLocation.characterId.delete(friend.characterId);
    ctx.db.evaBody.insert({
      ...{ ...body, characterId: friend.characterId, owner: ben.identity },
      ...{ visitId: own.visitId, deckId: own.deckId },
    });
  });
  expect(friendReaches()).toBe(false);
  const share = (allow: boolean, expectedRevision: bigint) =>
    harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.setShipInventoryGrant(ctx, {
        ...{ shipId, granteeId: friend.characterId, allow, expectedRevision },
        ...{ durationSeconds: 600, operationId: `share-${allow}` },
      }),
    );
  share(true, 0n);
  expect(friendReaches()).toBe(true);
  share(false, 1n);
  expect(friendReaches()).toBe(false);
});

test("a ship with full weapons costs a glance at its short row, never its plan (#616)", () => {
  const world = createWorldTestContext(),
    { harness } = world;
  world.configureStarterPrefab(FED_BASTION_PIN);
  world.enterPlayer(world.connectDevPlayer("alice-quiet"), "Alice");
  world.stepWorldTicks(45);
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    const find = vi.fn(ctx.db.constructionInstance.id.find),
      db = Object.create(ctx.db, {
        constructionInstance: { value: { id: { find } } },
      });
    stepAmmoStores(Object.create(ctx, { db: { value: db } }), 0n);
    expect(ctx.db.gameShipAccess.count()).toBe(1n);
    expect(find).not.toHaveBeenCalled();
  });
});

test("a depot fills the weapons first, then the ship's own stores, and old stacks of missiles are laid out", () => {
  const world = createWorldTestContext(),
    { harness } = world,
    { db } = harness;
  world.configureStarterPrefab(FED_BASTION_PIN);
  const alice = world.connectDevPlayer("alice-refill"),
    { characterId, shipId } = world.enterPlayer(alice, "Alice");
  world.stepWorldTicks(25);

  // A crate from before with eight missiles in one stack: six find a place, two are paid for.
  const credits = () =>
      db.characterWallet.characterId.find(characterId)?.credits ?? 0n,
    before = credits();
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    fitAmmoStores(ctx, shipId);
    const id = "old-crate",
      [like] = ammoBoxes(ctx.db, shipId).values(),
      box = ctx.db.inventoryContainer.id.find(like!)!,
      scope = ctx.db.inventoryContainerScope.containerId.find(like!)!;
    ctx.db.inventoryContainer.insert({ ...box, id, width: 4, height: 6 });
    ctx.db.inventoryContainerScope.insert({
      ...{ ...scope, containerId: id, rootContainerId: id },
    });
    ctx.db.inventoryItem.insert({
      grade: 1,
      ...{ id: "old-stack", characterId: "", definitionId: MISSILE },
      ...{ containerId: id, equipmentSlot: "", x: 0, y: 0 },
      ...{ rotated: false, quantity: 8 },
    });
    layOutOldOrdnance(ctx);
  });
  const old = [...db.inventoryItem.by_container.filter("old-crate")];
  expect(old.map((i) => [i.y, i.quantity]).sort()).toEqual(
    [0, 1, 2, 3, 4, 5].map((y) => [y, 1]),
  );
  expect(credits() - before).toBe(2n * BigInt(shipAmmoPrice("missile-std")));

  const view = () => harness.viewContext(alice.auth),
    rig = readShipArmament(view(), shipId)!,
    total = () =>
      roundsIn(view(), shipId)
        .filter((r) => r.definitionId === MISSILE)
        .reduce((n, r) => n + r.quantity, 0),
    launchers = rig.mounts.filter(
      (m) => rig.installed(m.id)?.weapon?.ammoType === "missile-std",
    ),
    tubes = launchers.reduce(
      (n, m) => n + rig.installed(m.id)!.weapon!.roundsPerShot,
      0,
    );
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    // Not one missile aboard, at the helm in front of the depot, with money.
    for (const item of [...ctx.db.inventoryItem.iter()])
      if (item.definitionId === MISSILE) {
        ctx.db.inventoryItem.id.delete(item.id);
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
      }
    const motion = ctx.db.shipWorldMotion.shipId.find(shipId)!;
    ctx.db.shipWorldMotion.shipId.update({
      ...{ ...motion, x: 20, y: 0, vx: 0, vy: 0 },
    });
    const seat = ctx.db.station.shipId.find(shipId)!;
    ctx.db.station.id.update({ ...seat, occupantId: characterId });
    const wallet = ctx.db.characterWallet.characterId.find(characterId)!;
    ctx.db.characterWallet.characterId.update({ ...wallet, credits: 100_000n });
    for (const row of [...ctx.db.stationShopStock.iter()])
      if (row.definitionId === MISSILE)
        ctx.db.stationShopStock.id.update({ ...row, quantity: 40 });
  });
  const quote = () => worldModule.ownShipRearm(view())[0]!,
    buy = (operationId: string) => {
      const args = {
        ...{ shipId, bank: "missiles", source: "station", operationId },
        stationId: worldModule.ownRearmStation(view())[0]!.stationId,
        expectedPrice: quote().missilePrice,
      };
      harness.withReducerTx(alice.auth, (ctx) =>
        worldModule.rearmShip(ctx, args),
      );
      return args.expectedPrice;
    };
  expect(quote()).toMatchObject({ missilesLeft: 0, missileSpares: 0 });
  const paid = buy("fill-weapons");
  expect(quote()).toMatchObject({ missilesLeft: tubes, missileSpares: 0 });
  expect(quote().credits).toBe(100_000n - BigInt(paid));
  buy("fill-stores");
  expect(quote().missileSpares).toBeGreaterThan(0);
  expect(total()).toBe(tubes + quote().missileSpares);

  const depot = worldModule.ownRearmStation(view())[0]!.stationId;
  // Three missiles are left on the shelf: that is what comes aboard and what is paid.
  const shelf = [...db.stationShopStock.iter()].find(
    (r) => r.definitionId === MISSILE && r.shopKey.includes(depot),
  )!;
  expect(shelf.quantity).toBe(40 - total());
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.stationShopStock.id.update({ ...shelf, quantity: 3 });
    for (const item of [...ctx.db.inventoryItem.iter()])
      if (item.definitionId === MISSILE) {
        ctx.db.inventoryItem.id.delete(item.id);
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
      }
  });
  const purse = quote().credits;
  buy("last-three");
  expect(total()).toBe(3);
  expect(purse - quote().credits).toBe(
    BigInt(3 * shipAmmoPrice("missile-std")),
  );
  expect(() => buy("none-left")).toThrow("none of these rounds left");
});
