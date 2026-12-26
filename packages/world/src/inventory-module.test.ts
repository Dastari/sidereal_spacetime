import { giveItems } from "./rules/quests";
import { describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { deckCargoGridBounds } from "./cargo-containers";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import {
  createWorldTestContext,
  type WorldHarness,
} from "./module-test-harness";

function snapshotInventoryPrivateTables(
  harness: WorldHarness,
  characterId: string,
) {
  const items = [...harness.db.inventoryItem.by_character.filter(characterId)]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const pins = items
    .map((item) => harness.db.inventoryItemPin.itemId.find(item.id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((r) => ({ ...r }))
    .sort((a, b) => a.itemId.localeCompare(b.itemId));
  const memberships = items
    .map((item) => harness.db.inventoryItemMembership.itemId.find(item.id))
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
    .map((r) => ({ ...r }))
    .sort((a, b) => a.itemId.localeCompare(b.itemId));
  const state = harness.db.inventoryState.characterId.find(characterId);
  const receipts = [
    ...harness.db.inventoryReceipt.by_character.filter(characterId),
  ]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const lifecycleEvents = [...harness.db.lifecycleEvent.iter()]
    .map((r) => ({ ...r }))
    .sort((a, b) =>
      a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0,
    );
  return {
    items,
    pins,
    memberships,
    state: state ? { ...state } : null,
    receipts,
    lifecycleEvents,
  };
}

describe("production world module: inventory transfer, splitting, and rollback", () => {
  test("transfers items across carried containers with UUID preservation, private table consistency, and view isolation", () => {
    const worldCtx = createWorldTestContext();
    const { harness } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-inv-transfer");
    const bob = worldCtx.connectDevPlayer("bob-inv-transfer");
    const { characterId: aliceId } = worldCtx.enterPlayer(alice, "Alice");
    worldCtx.enterPlayer(bob, "Bob");

    const containers = [
      ...harness.db.inventoryContainer.by_character.filter(aliceId),
    ];
    const pockets = containers.find((c) => c.name === "Pockets");
    const backpack = containers.find((c) => c.name === "Field backpack");
    expect(pockets).toBeDefined();
    expect(backpack).toBeDefined();

    const medkitBefore = [
      ...harness.db.inventoryItem.by_character.filter(aliceId),
    ].find((i) => i.definitionId === "medkit");
    expect(medkitBefore).toBeDefined();
    expect(medkitBefore!.containerId).toBe(backpack!.id);

    const stateBefore = harness.db.inventoryState.characterId.find(aliceId)!;
    const revisionBefore = stateBefore.revision;

    // Transfer medkit from backpack -> pockets via real production reducer
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.transferInventoryItem(ctx, {
        itemId: medkitBefore!.id,
        containerId: pockets!.id,
        expectedRevision: revisionBefore,
        operationId: "inv-transfer-medkit-1",
      });
    });

    const medkitAfter = harness.db.inventoryItem.id.find(medkitBefore!.id);
    expect(medkitAfter).toBeDefined();
    expect(medkitAfter!.id).toBe(medkitBefore!.id);
    expect(medkitAfter!.containerId).toBe(pockets!.id);

    const membershipAfter = harness.db.inventoryItemMembership.itemId.find(
      medkitBefore!.id,
    );
    expect(membershipAfter?.containerId).toBe(pockets!.id);

    const stateAfter = harness.db.inventoryState.characterId.find(aliceId)!;
    expect(stateAfter.revision).toBe(revisionBefore + 1n);

    const receipts = [
      ...harness.db.inventoryReceipt.by_character.filter(aliceId),
    ];
    expect(
      receipts.some((r) => r.operationId === "inv-transfer-medkit-1"),
    ).toBe(true);

    // Replay with the exact same operationId is an idempotent no-op
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.transferInventoryItem(ctx, {
        itemId: medkitBefore!.id,
        containerId: pockets!.id,
        expectedRevision: revisionBefore,
        operationId: "inv-transfer-medkit-1",
      });
    });
    expect(harness.db.inventoryState.characterId.find(aliceId)!.revision).toBe(
      revisionBefore + 1n,
    );

    // Filtered public view exposes Alice's updated item only to Alice, never Bob
    const aliceViewItems = worldModule.ownInventoryItems(
      harness.viewContext(alice.auth),
    );
    expect(
      aliceViewItems.find((i) => i.id === medkitBefore!.id)?.containerId,
    ).toBe(pockets!.id);

    const bobViewItems = worldModule.ownInventoryItems(
      harness.viewContext(bob.auth),
    );
    expect(bobViewItems.some((i) => i.id === medkitBefore!.id)).toBe(false);
  });

  test("splits and merges stackable ammunition across containers and verifies pins and lifecycle rows", () => {
    const worldCtx = createWorldTestContext();
    const { harness } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-inv-split");
    const { characterId } = worldCtx.enterPlayer(alice, "Alice");

    const containers = [
      ...harness.db.inventoryContainer.by_character.filter(characterId),
    ];
    const pockets = containers.find((c) => c.name === "Pockets")!;
    const ammoBefore = [
      ...harness.db.inventoryItem.by_character.filter(characterId),
    ].find((i) => i.definitionId === "ammo-mag-sidearm")!;
    expect(ammoBefore.quantity).toBe(2);

    const sourcePin = harness.db.inventoryItemPin.itemId.find(ammoBefore.id)!;
    expect(sourcePin).toBeDefined();

    const rev0 =
      harness.db.inventoryState.characterId.find(characterId)!.revision;
    const itemCountBefore = [
      ...harness.db.inventoryItem.by_character.filter(characterId),
    ].length;

    // Split stack of 2 into 1 (original) + 1 (new child UUID in pockets at 0,0)
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.splitInventoryStack(ctx, {
        itemId: ammoBefore.id,
        splitQuantity: 1,
        destinationContainerId: pockets.id,
        x: 0,
        y: 0,
        rotated: false,
        expectedRevision: rev0,
        operationId: "inv-split-sidearm-1",
      });
    });

    const itemsAfterSplit = [
      ...harness.db.inventoryItem.by_character.filter(characterId),
    ];
    expect(itemsAfterSplit).toHaveLength(itemCountBefore + 1);

    const sourceAfterSplit = harness.db.inventoryItem.id.find(ammoBefore.id)!;
    expect(sourceAfterSplit.quantity).toBe(1);
    expect(sourceAfterSplit.containerId).toBe(ammoBefore.containerId);

    const splitChild = itemsAfterSplit.find(
      (i) => i.definitionId === "ammo-mag-sidearm" && i.id !== ammoBefore.id,
    )!;
    expect(splitChild).toBeDefined();
    expect(splitChild.quantity).toBe(1);
    expect(splitChild.containerId).toBe(pockets.id);
    expect(splitChild.x).toBe(0);
    expect(splitChild.y).toBe(0);

    // Child carries the exact same pinned definition revision
    const childPin = harness.db.inventoryItemPin.itemId.find(splitChild.id)!;
    expect(childPin.itemRevision).toBe(sourcePin.itemRevision);
    expect(childPin.weaponRevision).toBe(sourcePin.weaponRevision);

    // Private lifecycle log captured both object.updated (source) and object.created (child)
    const lifecycleAfterSplit = [...harness.db.lifecycleEvent.iter()];
    expect(
      lifecycleAfterSplit.some(
        (e) => e.objectId === ammoBefore.id && e.kind === "object.updated",
      ),
    ).toBe(true);
    expect(
      lifecycleAfterSplit.some(
        (e) => e.objectId === splitChild.id && e.kind === "object.created",
      ),
    ).toBe(true);

    const rev1 =
      harness.db.inventoryState.characterId.find(characterId)!.revision;
    expect(rev1).toBe(rev0 + 1n);

    // Merge the split child back into the source stack
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.mergeInventoryStacks(ctx, {
        sourceItemId: splitChild.id,
        targetItemId: ammoBefore.id,
        expectedRevision: rev1,
        operationId: "inv-merge-sidearm-1",
      });
    });

    expect(harness.db.inventoryItem.id.find(ammoBefore.id)!.quantity).toBe(2);
    expect(harness.db.inventoryItem.id.find(splitChild.id)).toBeNull();
    expect(harness.db.inventoryItemPin.itemId.find(splitChild.id)).toBeNull();
    expect(
      harness.db.inventoryState.characterId.find(characterId)!.revision,
    ).toBe(rev1 + 1n);
    expect(
      [...harness.db.lifecycleEvent.iter()].some(
        (e) => e.objectId === splitChild.id && e.kind === "object.destroyed",
      ),
    ).toBe(true);
  });

  test("rolls back all private inventory tables on split, transfer, revision, capacity, and authorization rejections", () => {
    const worldCtx = createWorldTestContext();
    const { harness } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-inv-rollback");
    const bob = worldCtx.connectDevPlayer("bob-inv-rollback");
    const { characterId: aliceId } = worldCtx.enterPlayer(alice, "Alice");
    const { characterId: bobId } = worldCtx.enterPlayer(bob, "Bob");

    const containers = [
      ...harness.db.inventoryContainer.by_character.filter(aliceId),
    ];
    const pockets = containers.find((c) => c.name === "Pockets")!;
    const backpack = containers.find((c) => c.name === "Field backpack")!;
    const ammo = [
      ...harness.db.inventoryItem.by_character.filter(aliceId),
    ].find((i) => i.definitionId === "ammo-mag-sidearm")!;
    const medkit = [
      ...harness.db.inventoryItem.by_character.filter(aliceId),
    ].find((i) => i.definitionId === "medkit")!;
    const rev = harness.db.inventoryState.characterId.find(aliceId)!.revision;

    const baseline = snapshotInventoryPrivateTables(harness, aliceId);

    // 1. Invalid split quantity (>= stack size) must throw and roll back completely
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.splitInventoryStack(ctx, {
          itemId: ammo.id,
          splitQuantity: 2,
          destinationContainerId: pockets.id,
          x: 0,
          y: 0,
          rotated: false,
          expectedRevision: rev,
          operationId: "reject-bad-qty",
        });
      }),
    ).toThrow(/Split quantity/);
    expect(snapshotInventoryPrivateTables(harness, aliceId)).toEqual(baseline);

    // 2. Non-stackable item split must throw and roll back
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.splitInventoryStack(ctx, {
          itemId: medkit.id,
          splitQuantity: 1,
          destinationContainerId: pockets.id,
          x: 0,
          y: 0,
          rotated: false,
          expectedRevision: rev,
          operationId: "reject-non-stackable",
        });
      }),
    ).toThrow(/cannot be stacked or split/);
    expect(snapshotInventoryPrivateTables(harness, aliceId)).toEqual(baseline);

    // 3. Overlapping target coordinates in backpack (occupied by compact-pistol at 0,0) must fail validation and roll back
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.splitInventoryStack(ctx, {
          itemId: ammo.id,
          splitQuantity: 1,
          destinationContainerId: backpack.id,
          x: 0,
          y: 0,
          rotated: false,
          expectedRevision: rev,
          operationId: "reject-overlap-cell",
        });
      }),
    ).toThrow();
    expect(snapshotInventoryPrivateTables(harness, aliceId)).toEqual(baseline);

    // 4. Stale expectedRevision on transfer must throw and leave zero mutations
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.transferInventoryItem(ctx, {
          itemId: medkit.id,
          containerId: pockets.id,
          expectedRevision: rev + 99n,
          operationId: "reject-stale-rev",
        });
      }),
    ).toThrow(/changed|revision/i);
    expect(snapshotInventoryPrivateTables(harness, aliceId)).toEqual(baseline);

    // 5. Cross-account unauthorized transfer attempt by Bob against Alice's item must fail and leave both inventories untouched
    const bobRev = harness.db.inventoryState.characterId.find(bobId)!.revision;
    const bobBaseline = snapshotInventoryPrivateTables(harness, bobId);
    expect(() =>
      harness.withReducerTx(bob.auth, (ctx) => {
        worldModule.transferInventoryItem(ctx, {
          itemId: medkit.id,
          containerId: pockets.id,
          expectedRevision: bobRev,
          operationId: "reject-bob-steal",
        });
      }),
    ).toThrow(/reach|unavailable/i);
    expect(snapshotInventoryPrivateTables(harness, aliceId)).toEqual(baseline);
    expect(snapshotInventoryPrivateTables(harness, bobId)).toEqual(bobBaseline);

    // 6. Reusing a committed operationId with different arguments must reject and roll back
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.transferInventoryItem(ctx, {
        itemId: medkit.id,
        containerId: pockets.id,
        expectedRevision: rev,
        operationId: "commit-then-reuse",
      });
    });
    const afterCommit = snapshotInventoryPrivateTables(harness, aliceId);
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.transferInventoryItem(ctx, {
          itemId: ammo.id,
          containerId: pockets.id,
          expectedRevision: rev + 1n,
          operationId: "commit-then-reuse",
        });
      }),
    ).toThrow(/already used|different/i);
    expect(snapshotInventoryPrivateTables(harness, aliceId)).toEqual(
      afterCommit,
    );
  });

  test("places ship cargo containers, transfers partial stacks across containers, and rolls back unauthorized crew transfers", () => {
    const worldCtx = createWorldTestContext();
    const { harness } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-cargo-xfer");
    const bob = worldCtx.connectDevPlayer("bob-cargo-xfer");
    const { characterId: aliceId, shipId } = worldCtx.enterPlayer(
      alice,
      "Alice",
    );
    worldCtx.enterPlayer(bob, "Bob");

    const loc = harness.db.constructionLocation.characterId.find(aliceId)!;
    const actor = harness.db.character.id.find(aliceId)!;
    const bounds = deckCargoGridBounds({ db: harness.db }, shipId, loc.deckId);

    const shipContainerPos = (id: string) => {
      const c = harness.db.inventoryContainer.id.find(id);
      return c
        ? Math.hypot(c.localX - actor.localX, c.localY - actor.localY)
        : Infinity;
    };

    // Place one crate in the aft hold (out of reach) and one right beside Alice on deck
    const allCells: [number, number][] = [];
    for (let cx = bounds.minX; cx < bounds.maxX; cx++) {
      for (let cy = bounds.minY; cy < bounds.maxY; cy++) {
        allCells.push([cx, cy]);
      }
    }
    const tryPlaceAt = (
      cx: number,
      cy: number,
      label: string,
      opId: string,
    ) => {
      const currentShipRev = harness.db.ship.id.find(shipId)!.revision;
      try {
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.placeCargoContainer(ctx, {
            shipId,
            deckId: loc.deckId,
            sizeClass: "cargo-crate-quarter",
            x: cx,
            y: cy,
            quarterTurns: 0,
            label,
            expectedRevision: currentShipRev,
            operationId: opId,
          });
        });
        return [...harness.db.shipCargoContainer.by_ship.filter(shipId)].find(
          (c) => c.x === cx && c.y === cy,
        )?.id;
      } catch {
        return undefined;
      }
    };

    // Place a distant crate first (lowest x is aft on Wren, far from bridge spawn)
    let distantCrateId = "";
    for (const [cx, cy] of allCells) {
      const id = tryPlaceAt(cx, cy, "Aft Crate", `place-aft-${cx}-${cy}`);
      if (id) {
        if (shipContainerPos(id) > 2.5) {
          distantCrateId = id;
          break;
        }
      }
    }

    // Place a crate within reach of Alice (search from bow/high-x inward)
    let crateId = "";
    for (const [cx, cy] of [...allCells].reverse()) {
      const id = tryPlaceAt(cx, cy, "Bridge Crate", `place-near-${cx}-${cy}`);
      if (id && shipContainerPos(id) <= 1.8) {
        crateId = id;
        break;
      }
    }
    expect(crateId).toBeTruthy();

    // Transfer 1 of 2 ammo-mag-sidearm from Alice's backpack into the reachable ship cargo crate
    const ammo = [
      ...harness.db.inventoryItem.by_character.filter(aliceId),
    ].find((i) => i.definitionId === "ammo-mag-sidearm")!;
    const sourceScope = harness.db.inventoryContainerScope.containerId.find(
      ammo.containerId,
    )!;
    const destScope =
      harness.db.inventoryContainerScope.containerId.find(crateId)!;

    // Attempting transfer into the distant crate must reject on physical reach/LOS and roll back
    if (distantCrateId) {
      const distantScope =
        harness.db.inventoryContainerScope.containerId.find(distantCrateId)!;
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferBetweenContainers(ctx, {
            itemId: ammo.id,
            sourceContainerId: ammo.containerId,
            destinationContainerId: distantCrateId,
            quantity: 1,
            x: 0,
            y: 0,
            rotated: false,
            expectedSourceRevision: sourceScope.revision,
            expectedDestinationRevision: distantScope.revision,
            operationId: "reject-distant-crate",
          });
        }),
      ).toThrow(/reach|line of sight|standing access/i);
      expect(harness.db.inventoryItem.id.find(ammo.id)!.quantity).toBe(2);
      expect([
        ...harness.db.inventoryItem.by_container.filter(distantCrateId),
      ]).toHaveLength(0);
    }

    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.transferBetweenContainers(ctx, {
        itemId: ammo.id,
        sourceContainerId: ammo.containerId,
        destinationContainerId: crateId,
        quantity: 1,
        x: 0,
        y: 0,
        rotated: false,
        expectedSourceRevision: sourceScope.revision,
        expectedDestinationRevision: destScope.revision,
        operationId: "cargo-split-transfer-1",
      });
    });

    // Source retains 1 unit with original UUID; crate receives a new stack of 1 unit
    expect(harness.db.inventoryItem.id.find(ammo.id)!.quantity).toBe(1);
    const crateItems = [
      ...harness.db.inventoryItem.by_container.filter(crateId),
    ];
    expect(crateItems).toHaveLength(1);
    expect(crateItems[0].definitionId).toBe("ammo-mag-sidearm");
    expect(crateItems[0].quantity).toBe(1);
    expect(
      harness.db.inventoryContainerScope.containerId.find(crateId)!.revision,
    ).toBe(destScope.revision + 1n);

    // Bob (no shipInventoryGrant) attempting to transfer out of Alice's crate must reject & roll back
    const crateItemsBeforeDeny = [
      ...harness.db.inventoryItem.by_container.filter(crateId),
    ].map((r) => ({ ...r }));
    const crateRevBeforeDeny =
      harness.db.inventoryContainerScope.containerId.find(crateId)!.revision;
    const bobPockets = [
      ...harness.db.inventoryContainer.by_character.filter(
        harness.db.activeCharacterSession.owner.find(bob.identity)!.characterId,
      ),
    ].find((c) => c.name === "Pockets")!;
    const bobPocketsRev = harness.db.inventoryContainerScope.containerId.find(
      bobPockets.id,
    )!.revision;

    expect(() =>
      harness.withReducerTx(bob.auth, (ctx) => {
        worldModule.transferBetweenContainers(ctx, {
          itemId: crateItems[0].id,
          sourceContainerId: crateId,
          destinationContainerId: bobPockets.id,
          quantity: 1,
          x: 0,
          y: 0,
          rotated: false,
          expectedSourceRevision: crateRevBeforeDeny,
          expectedDestinationRevision: bobPocketsRev,
          operationId: "bob-unauthorized-cargo-transfer",
        });
      }),
    ).toThrow();

    expect(
      [...harness.db.inventoryItem.by_container.filter(crateId)].map((r) => ({
        ...r,
      })),
    ).toEqual(crateItemsBeforeDeny);
    expect(
      harness.db.inventoryContainerScope.containerId.find(crateId)!.revision,
    ).toBe(crateRevBeforeDeny);
  });

  test("produces deterministic item UUIDs and private state across identical clock and RNG seeds", () => {
    const runScenario = () => {
      const worldCtx = createWorldTestContext({
        startMicros: 1_780_272_000_000_000n,
        rngSeed: 0x1234_5678_9abc_def0n,
      });
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_WREN_PIN);
      const alice = worldCtx.connectDevPlayer("deterministic-alice");
      const { characterId } = worldCtx.enterPlayer(alice, "Alice");
      const pockets = [
        ...harness.db.inventoryContainer.by_character.filter(characterId),
      ].find((c) => c.name === "Pockets")!;
      const ammo = [
        ...harness.db.inventoryItem.by_character.filter(characterId),
      ].find((i) => i.definitionId === "ammo-mag-sidearm")!;
      const rev =
        harness.db.inventoryState.characterId.find(characterId)!.revision;
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.splitInventoryStack(ctx, {
          itemId: ammo.id,
          splitQuantity: 1,
          destinationContainerId: pockets.id,
          x: 0,
          y: 0,
          rotated: false,
          expectedRevision: rev,
          operationId: "det-split-1",
        });
      });
      return {
        characterId,
        items: [...harness.db.inventoryItem.by_character.filter(characterId)]
          .map((i) => ({
            id: i.id,
            def: i.definitionId,
            qty: i.quantity,
            containerId: i.containerId,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      };
    };

    const first = runScenario();
    const second = runScenario();
    expect(second).toEqual(first);
  });
});

test("only the holder can accept a lower grade once, with no change to quantity or pin", () => {
  const w = createWorldTestContext(),
    { harness: h } = w;
  w.configureStarterPrefab(FED_WREN_PIN);
  const a = w.connectDevPlayer("grade-a"),
    b = w.connectDevPlayer("grade-b");
  const { characterId } = w.enterPlayer(a, "Alice"),
    other = w.enterPlayer(b, "Bob");
  h.withReducerTx(a.auth, (ctx) =>
    giveItems(ctx, characterId, [{ item: "iron-ingot", count: 2 }]),
  );
  const item = [...h.db.inventoryItem.by_character.filter(characterId)].find(
    (i) => i.definitionId === "iron-ingot",
  )!;
  h.withReducerTx(a.auth, (ctx) =>
    ctx.db.inventoryItem.id.update({ ...item, grade: 2 }),
  );
  const pin = h.db.inventoryItemPin.itemId.find(item.id);
  const command = {
    itemId: item.id,
    fromGrade: 2,
    grade: 1,
    operationId: "use-grade",
    expectedRevision:
      h.db.inventoryState.characterId.find(characterId)!.revision,
  };
  expect(() =>
    h.withReducerTx(b.auth, (ctx) =>
      worldModule.useOrdinaryStock(ctx, {
        ...command,
        expectedRevision: ctx.db.inventoryState.characterId.find(
          other.characterId,
        )!.revision,
      }),
    ),
  ).toThrow("Carry");
  for (let i = 0; i < 2; i++)
    h.withReducerTx(a.auth, (ctx) =>
      worldModule.useOrdinaryStock(ctx, command),
    );
  expect(h.db.inventoryItem.id.find(item.id)).toEqual({ ...item, grade: 1 });
  expect(h.db.inventoryItemPin.itemId.find(item.id)).toEqual(pin);
});
