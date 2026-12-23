import { expect, test } from "vitest";
import * as worldModule from "./index";
import { bindPickedUp, bindWorn } from "./item-binding";
import { deckCargoGridBounds } from "./cargo-containers";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { spawnShipWreckSalvage } from "./salvage";

const HELMET = "wardrobe-epic-ridgeline-helmet";
let operation = 0;
function setup() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PIN);
  const alice = world.connectDevPlayer("alice-binding");
  const { characterId, shipId } = world.enterPlayer(alice, "Alice");
  const { harness } = world,
    { db } = harness;
  const issue = (definitionId: string, quality: string) => {
    harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorIssueRolledItem(ctx, {
        operationId: `issue-binding-${operation++}`,
        dryRun: false,
        characterId,
        definitionId,
        itemLevel: 1,
        quality,
      }),
    );
    return [...db.itemRoll.iter()].at(-1)!.itemId;
  };
  const command = () => ({
    operationId: `binding-${operation++}`,
    expectedRevision: db.inventoryState.characterId.find(characterId)!.revision,
  });
  const run = (apply: Parameters<typeof harness.withReducerTx<void>>[1]) =>
    harness.withReducerTx(alice.auth, apply);
  // Every argument is read before the transaction opens.
  const act = {
    equip(itemId: string) {
      const args = { itemId, ...command() };
      run((ctx) => worldModule.equipInventoryItem(ctx, args));
    },
    unequip(itemId: string) {
      const args = { itemId, destinationContainerId: "", ...command() };
      run((ctx) => worldModule.unequipInventoryItem(ctx, args));
    },
    drop(itemId: string) {
      const args = { itemId, ...command() };
      run((ctx) => worldModule.dropInventoryItem(ctx, args));
    },
    take(itemId: string) {
      const args = { itemId, containerId: "", ...command() };
      run((ctx) => worldModule.transferInventoryItem(ctx, args));
    },
    destroy(itemId: string) {
      const args = { itemId, ...command() };
      run((ctx) => worldModule.destroyInventoryItem(ctx, args));
    },
  };
  const owner = (itemId: string) =>
    db.itemBinding.itemId.find(itemId)?.characterId;
  return {
    world,
    alice,
    characterId,
    shipId,
    db,
    harness,
    issue,
    act,
    run,
    owner,
  };
}

test(
  "a rare item can change hands until it is worn, and never after that",
  { timeout: 30_000 },
  () => {
    const { world, alice, characterId, db, harness, issue, act, owner } =
      setup();
    const plain = issue(HELMET, "uncommon");
    act.equip(plain);
    expect(owner(plain)).toBeUndefined();

    const rare = issue(HELMET, "rare");
    act.drop(rare);
    act.take(rare);
    expect(owner(rare)).toBeUndefined();
    act.equip(rare);
    expect(owner(rare)).toBe(characterId);
    act.unequip(rare);
    expect(() => act.drop(rare)).toThrow(/bound to you/);
    expect(db.inventoryItem.id.find(rare)!.characterId).toBe(characterId);

    // Only the owner is told, and only what is bound.
    expect(
      worldModule.ownItemBindings(harness.viewContext(alice.auth)),
    ).toEqual([{ itemId: rare }]);
    const bob = world.connectDevPlayer("bob-binding");
    world.enterPlayer(bob, "Bob");
    expect(worldModule.ownItemBindings(harness.viewContext(bob.auth))).toEqual(
      [],
    );
  },
);

test(
  "putting on an item from the ground never lays a bound one there",
  { timeout: 30_000 },
  () => {
    const { db, issue, act, owner } = setup();
    const worn = issue(HELMET, "epic"),
      other = issue(HELMET, "common");
    act.equip(worn);
    act.drop(other);
    act.equip(other);
    expect(db.inventoryItem.id.find(other)!.equipmentSlot).toBe("helmet");
    const kept = db.inventoryItem.id.find(worn)!,
      bag = db.inventoryContainer.id.find(kept.containerId)!;
    expect(bag.carried || !!bag.parentItemId).toBe(true);
    expect(owner(worn)).toBeDefined();
  },
);

test(
  "a bound item can be destroyed, and nothing else can",
  { timeout: 30_000 },
  () => {
    const { db, issue, act } = setup();
    const loose = issue(HELMET, "legendary");
    expect(() => act.destroy(loose)).toThrow(/bound to you/);
    act.equip(loose);
    expect(() => act.destroy(loose)).toThrow(/Take it off/);
    act.unequip(loose);
    act.destroy(loose);
    for (const table of [
      db.inventoryItemMembership,
      db.inventoryItemPin,
      db.itemRoll,
      db.itemBinding,
    ])
      expect(table.itemId.find(loose)).toBeFalsy();
    expect(db.inventoryItem.id.find(loose)).toBeFalsy();
    // The receipt stays, so the event cannot make the item again.
    expect([...db.itemOrigin.iter()].map((o) => o.itemId)).toContain(loose);
  },
);

test(
  "a Unique binds when it is picked up, and a test copy never binds",
  { timeout: 30_000 },
  () => {
    const { db, characterId, issue, run, owner } = setup();
    const unique = issue("carbine", "epic"),
      copy = issue(HELMET, "epic");
    db.itemRoll.itemId.delete(unique);
    db.inventoryItem.id.update({
      ...db.inventoryItem.id.find(unique)!,
      definitionId: "legend-br71-treeline",
    });
    run((ctx) => {
      ctx.db.armouryCopy.insert({
        itemId: copy,
        characterId,
        owner: ctx.sender,
        stationId: "station",
      });
      bindWorn(ctx, characterId, copy);
      bindPickedUp(ctx, characterId, copy);
      bindPickedUp(ctx, characterId, unique);
    });
    expect(owner(copy)).toBeUndefined();
    expect(owner(unique)).toBe(characterId);
  },
);

test(
  "a bound item may lie in the hold of its owner, is nobody else's to take, and never enters a wreck",
  { timeout: 30_000 },
  () => {
    const { alice, characterId, shipId, db, harness, issue, act, run } =
      setup();
    const bound = issue("compact-pistol", "epic"),
      loose = issue("compact-pistol", "common");
    act.equip(bound);
    act.unequip(bound);

    const deckId =
        db.constructionLocation.characterId.find(characterId)!.deckId,
      actor = db.character.id.find(characterId)!,
      bounds = deckCargoGridBounds({ db }, shipId, deckId);
    let crateId = "";
    for (let x = bounds.maxX - 1; x >= bounds.minX && !crateId; x--)
      for (let y = bounds.minY; y < bounds.maxY && !crateId; y++)
        try {
          const args = {
            shipId,
            deckId,
            sizeClass: "cargo-crate-half",
            x,
            y,
            quarterTurns: 0,
            label: "Crate",
            expectedRevision: db.ship.id.find(shipId)!.revision,
            operationId: `binding-place-${operation++}`,
          };
          run((ctx) => worldModule.placeCargoContainer(ctx, args));
          const crate = [...db.shipCargoContainer.by_ship.filter(shipId)].at(
              -1,
            )!,
            c = db.inventoryContainer.id.find(crate.id)!;
          if (
            Math.hypot(c.localX - actor.localX, c.localY - actor.localY) <= 1.8
          )
            crateId = crate.id;
        } catch {
          // Something stands there.
        }
    expect(crateId).toBeTruthy();
    const pockets = db.inventoryItem.id.find(bound)!.containerId;
    const revision = (id: string) =>
      db.inventoryContainerScope.containerId.find(id)!.revision;
    const move = (itemId: string, from: string, to: string) => {
      const args = {
        itemId,
        sourceContainerId: from,
        destinationContainerId: to,
        quantity: 1,
        x: -1,
        y: -1,
        rotated: false,
        expectedSourceRevision: revision(from),
        expectedDestinationRevision: revision(to),
        operationId: `binding-move-${operation++}`,
      };
      run((ctx) => worldModule.transferBetweenContainers(ctx, args));
    };
    move(bound, pockets, crateId);
    move(loose, db.inventoryItem.id.find(loose)!.containerId, crateId);
    expect(db.inventoryItem.id.find(bound)!.containerId).toBe(crateId);
    // The card of an item in a crate still knows its roll.
    expect(
      worldModule
        .ownItemRolls(harness.viewContext(alice.auth))
        .map((r) => r.itemId),
    ).toEqual(expect.arrayContaining([bound, loose]));

    // It is somebody else's now: not even the ship's owner can take it.
    const row = db.itemBinding.itemId.find(bound)!;
    db.itemBinding.itemId.update({ ...row, characterId: "someone-else" });
    expect(() => move(bound, crateId, pockets)).toThrow(
      /bound to another character/,
    );
    db.itemBinding.itemId.update(row);

    harness.withReducerTx(alice.auth, (ctx) => {
      spawnShipWreckSalvage(ctx, shipId, "sol", 10, 10);
    });
    expect(db.inventoryItem.id.find(bound)!.containerId).toBe(crateId);
    expect(db.inventoryItem.id.find(loose)!.containerId).not.toBe(crateId);
  },
);
