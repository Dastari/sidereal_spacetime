import { describe, expect, test } from "vitest";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import {
  INVENTORY_DEFINITIONS,
  REPAIR_STOCK_ITEM_IDS,
  REPAIR_STOCK_MAX_STACK,
} from "@sidereal/content/inventory";
import { BASTION_REPAIR_FIT } from "@sidereal/content/prefabs";
import { planRectToShip } from "@sidereal/sim/prefab-deck-objects";
import * as worldModule from "./index";
import { FED_BASTION_PIN, FED_WREN_PIN } from "./prefab-ship-pins";
import { createWorldTestContext } from "./module-test-harness";

interface RepairBayPrivateState {
  stock: Record<string, number>;
  bench: {
    facility: string;
    job?: { product: string; remainingMs: number; output: number };
  };
  bay?: {
    slots: number;
    drones: Array<{
      slot: number;
      phase: string;
      carryingPatch: boolean;
      target?: string;
    }>;
  };
}

describe("production world module: manufacturing & freight input, output, full capacity, and denial", () => {
  test(
    "enforces operator/owner authorization, escrows recipe inputs, and rolls back full/duplicate supply denials",
    { timeout: 20_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness, operatorAuth } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-mfg-auth");
      const bob = worldCtx.connectDevPlayer("bob-mfg-auth");
      const { shipId } = worldCtx.enterPlayer(alice0, "Alice");
      worldCtx.enterPlayer(bob, "Bob");

      const { session: alice, repairBayDeviceId } =
        worldCtx.upgradeBastionToRepairBay(alice0, shipId, "mfg-auth-refit");

      const opCountBefore = [...harness.db.shipOperatorOperation.iter()].length;

      // 1. Non-operator cannot supply manufacturing inputs -> rejects and rolls back
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.operatorSupplyRepairBay(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "alice-unauthorized-supply",
          });
        }),
      ).toThrow(/operator/i);
      expect([...harness.db.shipRepairBay.by_ship.filter(shipId)]).toHaveLength(
        0,
      );
      expect([...harness.db.shipOperatorOperation.iter()]).toHaveLength(
        opCountBefore,
      );

      // 2. Supplying a non-repair-bay device rejects and rolls back
      const nonBayDevice = [
        ...harness.db.shipPowerDevice.by_ship.filter(shipId),
      ].find((d) => !d.definition.includes("/drone-bay."))!;
      expect(() =>
        harness.withReducerTx(operatorAuth, (ctx) => {
          worldModule.operatorSupplyRepairBay(ctx, {
            deviceId: nonBayDevice.id,
            operationId: "op-bad-device-supply",
          });
        }),
      ).toThrow(/Installed repair bay required/);
      expect([...harness.db.shipRepairBay.by_ship.filter(shipId)]).toHaveLength(
        0,
      );
      expect([...harness.db.shipOperatorOperation.iter()]).toHaveLength(
        opCountBefore,
      );

      // 3. Operator supplies manufacturing inputs into the 4-slot drone-bay.lg
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.operatorSupplyRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          operationId: "op-supply-bay-001",
        });
      });

      const rowAfterSupply =
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!;
      expect(rowAfterSupply).toBeDefined();
      expect(rowAfterSupply.enabled).toBe(true);
      expect(rowAfterSupply.revision).toBe(1n);

      const stateAfterSupply = JSON.parse(
        rowAfterSupply.stateJson,
      ) as RepairBayPrivateState;
      // drone-bay.lg has 4 slots -> 4 repair-drone batches + 8 patch-kit batches
      for (const [part, perBatch] of Object.entries(
        REPAIR_RECIPES["repair-drone"].inputs,
      )) {
        expect(stateAfterSupply.stock[part]).toBe(perBatch * 4);
      }
      for (const [part, perBatch] of Object.entries(
        REPAIR_RECIPES["patch-kit"].inputs,
      )) {
        expect(stateAfterSupply.stock[part]).toBe(perBatch * 8);
      }
      expect(
        harness.db.shipOperatorOperation.operationId.find("op-supply-bay-001"),
      ).toBeDefined();

      // 4. Exact replay is idempotent (no duplicate stock, no revision bump)
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.operatorSupplyRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          operationId: "op-supply-bay-001",
        });
      });
      expect(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.revision,
      ).toBe(1n);

      // 5. Attempting a second supply while inputs remain (buffer non-empty/full) rejects & rolls back
      const opsBeforeFullReject = [...harness.db.shipOperatorOperation.iter()]
        .length;
      expect(() =>
        harness.withReducerTx(operatorAuth, (ctx) => {
          worldModule.operatorSupplyRepairBay(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-supply-bay-duplicate",
          });
        }),
      ).toThrow(/Use remaining repair supplies first/);
      expect(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.stateJson,
      ).toBe(rowAfterSupply.stateJson);
      expect([...harness.db.shipOperatorOperation.iter()]).toHaveLength(
        opsBeforeFullReject,
      );
      expect(
        harness.db.shipOperatorOperation.operationId.find(
          "op-supply-bay-duplicate",
        ),
      ).toBeNull();

      // 6. Non-owner cannot view or toggle private repair bay settings -> denied & rolled back
      expect(worldModule.ownRepairBays(harness.viewContext(bob.auth))).toEqual(
        [],
      );
      expect(() =>
        harness.withReducerTx(bob.auth, (ctx) => {
          worldModule.setRepairBay(ctx, {
            deviceId: repairBayDeviceId,
            enabled: false,
            expectedRevision: 1n,
          });
        }),
      ).toThrow(/owner aboard required/i);
      expect(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.enabled,
      ).toBe(true);
      expect(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.revision,
      ).toBe(1n);
    },
  );

  test(
    "consumes escrowed inputs across deterministic ticks, pauses on disable, and produces a docked repair-drone output",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness, operatorAuth } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-mfg-cycle");
      const { shipId } = worldCtx.enterPlayer(alice0, "Alice");
      const { session: alice, repairBayDeviceId } =
        worldCtx.upgradeBastionToRepairBay(alice0, shipId, "mfg-cycle-refit");

      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.operatorSupplyRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          operationId: "op-supply-cycle-1",
        });
      });

      const readPrivate = () =>
        JSON.parse(
          harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.stateJson,
        ) as RepairBayPrivateState;
      const readView = () =>
        worldModule.ownRepairBays(harness.viewContext(alice.auth))[0];

      // Boot power grid and queue first repair-drone batch via full scheduled stepWorld
      worldCtx.stepWorldTicks(4);

      const queuedState = readPrivate();
      expect(queuedState.bench.job?.product).toBe("repair-drone");
      // Inputs for 1 repair-drone batch have been consumed from stock (leaving 3 batches)
      for (const [part, perBatch] of Object.entries(
        REPAIR_RECIPES["repair-drone"].inputs,
      )) {
        expect(queuedState.stock[part]).toBe(perBatch * 3);
      }
      const viewQueued = readView();
      expect(viewQueued.manufacturing).toBe("repair-drone");
      expect(viewQueued.remainingMs).toBeGreaterThan(0);
      // Stock debit on batch start bumped bay revision; non-stock crafting ticks must not bump it.
      const revAfterQueue = viewQueued.revision;
      expect(revAfterQueue).toBe(2n);
      worldCtx.stepWorldTicks(3);
      expect(readView().revision).toBe(revAfterQueue);

      // Pause manufacturing via owner reducer; stale expectedRevision must reject & roll back
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: false,
          expectedRevision: revAfterQueue,
        });
      });
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.setRepairBay(ctx, {
            deviceId: repairBayDeviceId,
            enabled: true,
            expectedRevision: revAfterQueue,
          });
        }),
      ).toThrow(/Repair bay settings changed/);
      expect(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.enabled,
      ).toBe(false);

      // Stepping full stepWorld while disabled must not consume inputs or advance remainingMs
      const pausedSnapshot =
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.stateJson;
      worldCtx.stepWorldTicks(6);
      expect(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.stateJson,
      ).toBe(pausedSnapshot);

      // Resume manufacturing and advance deterministic 50ms power ticks until first drone completes (42s = 840 ticks)
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: true,
          expectedRevision: revAfterQueue + 1n,
        });
      });
      worldCtx.stepShipPowerTicks(845);
      worldCtx.stepWorldTicks(2);

      const afterFirstDrone = readPrivate();
      expect(afterFirstDrone.bay?.slots).toBe(4);
      expect(afterFirstDrone.bay?.drones).toHaveLength(1);
      expect(afterFirstDrone.bay?.drones[0].phase).toBe("docked");
      // Second drone batch is now queued and its inputs have been deducted (2 batches of drone inputs remain)
      expect(afterFirstDrone.bench.job?.product).toBe("repair-drone");
      for (const [part, perBatch] of Object.entries(
        REPAIR_RECIPES["repair-drone"].inputs,
      )) {
        expect(afterFirstDrone.stock[part]).toBe(perBatch * 2);
      }

      // While a job is active and supplies remain, re-supplying is still denied & rolled back
      expect(() =>
        harness.withReducerTx(operatorAuth, (ctx) => {
          worldModule.operatorSupplyRepairBay(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-resupply-while-crafting",
          });
        }),
      ).toThrow(/Use remaining repair supplies first/);

      const viewAfterFirst = readView();
      expect(viewAfterFirst.manufacturing).toBe("repair-drone");
      expect(viewAfterFirst.remainingMs).toBeGreaterThan(0);
      expect(JSON.parse(viewAfterFirst.dronesJson)).toHaveLength(1);
    },
  );

  test("enforces station conveyor queue capacity, downstream-full stalls, output unload, and unauthorized denial rollback", () => {
    const worldCtx = createWorldTestContext();
    const { harness, operatorAuth } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-conv-mfg");
    const bob = worldCtx.connectDevPlayer("bob-conv-mfg");
    const { characterId: aliceId, shipId } = worldCtx.enterPlayer(
      alice,
      "Alice",
    );
    worldCtx.enterPlayer(bob, "Bob");
    // Solve authoritative host ship power via scheduled stepWorld before running the conveyor
    worldCtx.stepWorldTicks(2);

    const loc = harness.db.constructionLocation.characterId.find(aliceId)!;
    const actor = harness.db.character.id.find(aliceId)!;
    const laneId = "fab-feed-1";
    const laneKey = `${shipId}:${loc.deckId}:${laneId}`;

    // Install a 4-bay conveyor lane right at Alice's standing position with maxQueue = 1
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.installStationConveyorLane(ctx, {
        operationId: "conv-install-1",
        instanceId: shipId,
        deckId: loc.deckId,
        laneId,
        freightBays: 4,
        speedMps: 2.0,
        maxQueue: 1,
        autoUnload: false,
        accessX: actor.localX,
        accessY: actor.localY,
        accessZ: 0.1875,
      });
    });

    const lane0 = harness.db.stationConveyorLane.id.find(laneKey)!;
    expect(lane0).toBeDefined();
    expect(lane0.maxQueue).toBe(1);
    expect(lane0.revision).toBe(1n);

    // Enqueue 1 parcel into the lane as deployment operator (fills maxQueue = 1)
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.enqueueStationConveyorParcel(ctx, {
        operationId: "conv-enq-1",
        laneKey,
        parcelId: "parcel-ingot-1",
        definitionId: "medkit",
        expectedRevision: lane0.revision,
      });
    });

    const laneAfterEnq = harness.db.stationConveyorLane.id.find(laneKey)!;
    expect(laneAfterEnq.revision).toBe(lane0.revision + 1n);

    // Enqueue a 2nd parcel while queue is FULL (maxQueue = 1) -> must reject & roll back
    expect(() =>
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.enqueueStationConveyorParcel(ctx, {
          operationId: "conv-enq-full-reject",
          laneKey,
          parcelId: "parcel-ingot-2",
          definitionId: "medkit",
          expectedRevision: laneAfterEnq.revision,
        });
      }),
    ).toThrow(/full|queue|capacity/i);
    expect(harness.db.stationConveyorLane.id.find(laneKey)!.stateJson).toBe(
      laneAfterEnq.stateJson,
    );
    expect(harness.db.stationConveyorLane.id.find(laneKey)!.revision).toBe(
      laneAfterEnq.revision,
    );

    // Non-owner Bob cannot view or mutate Alice's private conveyor lane
    expect(
      worldModule.ownStationConveyorLanes(harness.viewContext(bob.auth)),
    ).toEqual([]);
    expect(() =>
      harness.withReducerTx(bob.auth, (ctx) => {
        worldModule.setStationConveyorControl(ctx, {
          operationId: "bob-conv-sabotage",
          laneKey,
          enabled: false,
          powered: false,
          obstructed: false,
          hasObstruction: false,
          obstructionM: 0,
          downstreamFull: false,
          segmentsJson: "",
          expectedRevision: laneAfterEnq.revision,
        });
      }),
    ).toThrow();
    expect(harness.db.stationConveyorLane.id.find(laneKey)!.revision).toBe(
      laneAfterEnq.revision,
    );

    // Regular player attempting to override operator-only downstreamFull state must reject & roll back
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setStationConveyorControl(ctx, {
          operationId: "alice-illegal-downstream-override",
          laneKey,
          enabled: true,
          powered: true,
          obstructed: false,
          hasObstruction: false,
          obstructionM: 0,
          downstreamFull: true,
          segmentsJson: "",
          expectedRevision: laneAfterEnq.revision,
        });
      }),
    ).toThrow(/deployment operator/i);
    expect(harness.db.stationConveyorLane.id.find(laneKey)!.revision).toBe(
      laneAfterEnq.revision,
    );

    // Operator marks downstreamFull = true, advance belt to discharge end via deterministic ticks
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.setStationConveyorControl(ctx, {
        operationId: "conv-downstream-full",
        laneKey,
        enabled: true,
        powered: true,
        obstructed: false,
        hasObstruction: false,
        obstructionM: 0,
        downstreamFull: true,
        segmentsJson: "",
        expectedRevision: laneAfterEnq.revision,
      });
    });

    // Step scheduled stepWorld ticks while downstreamFull=true; parcel traverses belt and queues/stalls at exit
    const laneSpec = worldModule.ownStationConveyorLanes(
      harness.viewContext(alice.auth),
    )[0];
    const traverseTicks =
      Math.ceil(laneSpec.lengthM / laneSpec.speedMps / 0.05) + 10;
    worldCtx.stepWorldTicks(traverseTicks);

    const laneStalled = worldModule.ownStationConveyorLanes(
      harness.viewContext(alice.auth),
    )[0];
    expect(laneStalled.downstreamFull).toBe(true);
    expect(laneStalled.parcelCount).toBe(1);

    const parcelsStalled = worldModule.ownStationConveyorParcels(
      harness.viewContext(alice.auth),
    );
    expect(parcelsStalled).toHaveLength(1);
    expect(parcelsStalled[0].parcelId).toBe("parcel-ingot-1");
    expect(parcelsStalled[0].queued).toBe(false);
    expect(parcelsStalled[0].moving).toBe(false);
    expect(parcelsStalled[0].centerM).toBeGreaterThan(0);

    // Verify stale expectedRevision on unload rejects & rolls back
    const revBeforeClear =
      harness.db.stationConveyorLane.id.find(laneKey)!.revision;
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.unloadStationConveyorParcel(ctx, {
          operationId: "conv-unload-stale-rev",
          laneKey,
          expectedRevision: revBeforeClear + 99n,
        });
      }),
    ).toThrow(/Stale conveyor lane revision/);
    expect(harness.db.stationConveyorLane.id.find(laneKey)!.revision).toBe(
      revBeforeClear,
    );

    // Operator clears downstreamFull and Alice unloads the lead parcel at output
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.setStationConveyorControl(ctx, {
        operationId: "conv-downstream-clear",
        laneKey,
        enabled: true,
        powered: true,
        obstructed: false,
        hasObstruction: false,
        obstructionM: 0,
        downstreamFull: false,
        segmentsJson: "",
        expectedRevision: revBeforeClear,
      });
    });
    worldCtx.stepWorldTicks(4);

    const revBeforeUnload =
      harness.db.stationConveyorLane.id.find(laneKey)!.revision;
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.unloadStationConveyorParcel(ctx, {
        operationId: "conv-unload-ok",
        laneKey,
        expectedRevision: revBeforeUnload,
      });
    });

    expect(
      worldModule.ownStationConveyorParcels(harness.viewContext(alice.auth)),
    ).toHaveLength(0);
    expect(harness.db.stationConveyorLane.id.find(laneKey)!.revision).toBe(
      revBeforeUnload + 1n,
    );
  });

  test(
    "integrates carried inventory with repair bay stock, enforcing reach/LOS, ownership, revisions, replay, stack cap 64, and escrow/drone isolation",
    { timeout: 30_000 },
    () => {
      // Verify repair stock item definitions match REPAIR_RECIPES inputs + patch-kit (1x1, maxStack 64)
      const expectedStockIds = [
        ...new Set([
          ...Object.values(REPAIR_RECIPES).flatMap((r) =>
            Object.keys(r.inputs),
          ),
          "patch-kit",
        ]),
      ];
      expect(REPAIR_STOCK_ITEM_IDS).toEqual(expectedStockIds);
      expect(REPAIR_STOCK_MAX_STACK).toBe(64);
      for (const id of expectedStockIds) {
        const def = INVENTORY_DEFINITIONS.find((d) => d.id === id);
        expect(def, id).toBeDefined();
        expect(def!.width).toBe(1);
        expect(def!.height).toBe(1);
        expect(def!.maxStack).toBe(64);
      }

      const worldCtx = createWorldTestContext();
      const { harness, operatorAuth } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-repair-stock");
      const bob = worldCtx.connectDevPlayer("bob-repair-stock");
      const { characterId: aliceId, shipId } = worldCtx.enterPlayer(
        alice0,
        "Alice",
      );
      worldCtx.enterPlayer(bob, "Bob");

      const { session: alice, repairBayDeviceId } =
        worldCtx.upgradeBastionToRepairBay(
          alice0,
          shipId,
          "repair-stock-refit",
        );

      const planPoint = (px: number, py: number) =>
        planRectToShip(BASTION_REPAIR_FIT, [px, py, px, py])[0];
      const stand = (px: number, py: number) => {
        const [localX, localY] = planPoint(px, py);
        const row = harness.db.character.id.find(aliceId)!;
        harness.db.character.id.update({ ...row, localX, localY });
      };
      const readBay = () =>
        worldModule.ownRepairBays(harness.viewContext(alice.auth))[0];
      const invRev = () =>
        harness.db.inventoryState.characterId.find(aliceId)!.revision;
      const pockets = [
        ...harness.db.inventoryContainer.by_character.filter(aliceId),
      ].find((c) => c.carried && !c.parentItemId && c.kind === "grid")!;
      const backpack = [
        ...harness.db.inventoryContainer.by_character.filter(aliceId),
      ].find((c) => c.name === "Field backpack")!;
      const nonBayDevice = [
        ...harness.db.shipPowerDevice.by_ship.filter(shipId),
      ].find((d) => !d.definition.includes("/drone-bay."))!;
      expect(pockets).toBeDefined();
      expect(backpack).toBeDefined();
      expect(nonBayDevice).toBeDefined();

      // 1. Unstocked installed bay is exposed in ownRepairBays at revision 0n; stock/transfer gated by reach & LOS
      // Far away (Bridge / default spawn) -> canTransfer=false, stockJson="{}"
      stand(32, 6);
      expect(readBay()).toMatchObject({
        deviceId: repairBayDeviceId,
        shipId,
        mountId: "mount:repair",
        componentId: "drone-bay.lg",
        enabled: true,
        revision: 0n,
        patches: 0,
        stockJson: "{}",
        canTransfer: false,
      });

      // Corridor behind solid Cargo partition wall (within 1.8m Euclidean of [12..15, 1..4] at [12, 5.4], blocked by wall at y=5)
      stand(12, 5.4);
      expect(readBay().canTransfer).toBe(false);
      expect(readBay().stockJson).toBe("{}");

      // Inside Cargo room under/beside mount:repair ([12..15, 1..4]) -> canTransfer=true
      stand(13.5, 2.5);
      expect(readBay().canTransfer).toBe(true);
      expect(readBay().stockJson).toBe("{}");

      // Seated at pilot seat denies reach even at Cargo coordinates
      harness.db.constructionPilotSeat.insert({
        characterId: aliceId,
        owner: alice.identity,
        stationId: `${shipId}:mount:helm`,
        shipId,
        deckId:
          harness.db.constructionLocation.characterId.find(aliceId)!.deckId,
        instanceRevision:
          harness.db.constructionInstance.id.find(shipId)!.revision,
        revision: 1n,
        recoveryRequested: false,
        recoveryReason: "",
      });
      expect(readBay().canTransfer).toBe(false);
      harness.db.constructionPilotSeat.characterId.delete(aliceId);
      expect(readBay().canTransfer).toBe(true);

      // 2. Operator supplies bay, verify stock hidden out of reach and visible in reach
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.operatorSupplyRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          operationId: "op-stock-supply-1",
        });
      });

      stand(12, 5.4);
      expect(readBay().canTransfer).toBe(false);
      expect(readBay().stockJson).toBe("{}");
      const transfer = (
        auth: typeof alice.auth,
        args: Parameters<typeof worldModule.transferRepairStock>[1],
      ) =>
        harness.withReducerTx(auth, (ctx) => {
          worldModule.transferRepairStock(ctx, args);
        });
      expect(() =>
        transfer(alice.auth, {
          deviceId: repairBayDeviceId,
          operationId: "op-blocked-by-wall",
          expectedRevision: readBay().revision,
          expectedInventoryRevision: invRev(),
          definitionId: "alloy-sheet",
          itemId: "",
          quantity: 1,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/within reach/i);

      stand(13.5, 2.5);
      const stockedView = readBay();
      expect(stockedView.canTransfer).toBe(true);
      const initialStock = JSON.parse(stockedView.stockJson) as Record<
        string,
        number
      >;
      expect(initialStock["alloy-sheet"]).toBe(8);
      expect(initialStock["pressure-seal"]).toBe(8);
      expect(initialStock["drone-frame"]).toBe(8);
      expect(initialStock["repair-drone"]).toBeUndefined();

      // Pause bay while testing deterministic stock transfers so bench doesn't consume mid-check
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: false,
          expectedRevision: stockedView.revision,
        });
      });

      // 3. Non-owner Bob cannot view or transfer stock
      expect(worldModule.ownRepairBays(harness.viewContext(bob.auth))).toEqual(
        [],
      );
      const bayRevBeforeBob = readBay().revision;
      const bobInvRev = harness.db.inventoryState.characterId.find(
        harness.db.activeCharacterSession.owner.find(bob.identity)!.characterId,
      )!.revision;
      expect(() =>
        transfer(bob.auth, {
          deviceId: repairBayDeviceId,
          operationId: "bob-steal-stock",
          expectedRevision: bayRevBeforeBob,
          expectedInventoryRevision: bobInvRev,
          definitionId: "alloy-sheet",
          itemId: "",
          quantity: 1,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/owner aboard/i);
      expect(readBay().revision).toBe(bayRevBeforeBob);

      // 4. Withdraw to explicit carried grid cell (pockets 0,0) + exact replay + reuse conflict
      const withdrawArgs = {
        deviceId: repairBayDeviceId,
        operationId: "op-withdraw-alloy-explicit",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "alloy-sheet",
        itemId: "",
        quantity: 3,
        containerId: pockets.id,
        x: 0,
        y: 0,
      };
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.transferRepairStock(ctx, withdrawArgs);
      });

      const withdrawnAlloy = [
        ...harness.db.inventoryItem.by_character.filter(aliceId),
      ].find(
        (i) =>
          i.definitionId === "alloy-sheet" &&
          i.containerId === pockets.id &&
          i.x === 0 &&
          i.y === 0,
      )!;
      expect(withdrawnAlloy).toBeDefined();
      expect(withdrawnAlloy.quantity).toBe(3);
      expect(
        harness.db.inventoryItemPin.itemId.find(withdrawnAlloy.id),
      ).toBeDefined();
      expect(
        harness.db.inventoryItemMembership.itemId.find(withdrawnAlloy.id),
      ).toMatchObject({
        containerId: pockets.id,
        rootContainerId: pockets.id,
      });
      expect(JSON.parse(readBay().stockJson)["alloy-sheet"]).toBe(5);
      const revAfterExplicit = readBay().revision;
      const invRevAfterExplicit = invRev();

      // Exact replay is a clean idempotent no-op
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.transferRepairStock(ctx, withdrawArgs);
      });
      expect(readBay().revision).toBe(revAfterExplicit);
      expect(invRev()).toBe(invRevAfterExplicit);
      expect(JSON.parse(readBay().stockJson)["alloy-sheet"]).toBe(5);

      // Reusing operationId with different payload rejects and rolls back
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            ...withdrawArgs,
            quantity: 1,
          });
        }),
      ).toThrow(/Operation ID reused/i);
      expect(readBay().revision).toBe(revAfterExplicit);

      // 5. Withdraw to auto-place (containerId="") places into carried inventory (backpack preferred)
      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-withdraw-seal-auto",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "pressure-seal",
        itemId: "",
        quantity: 2,
        containerId: "",
        x: 0,
        y: 0,
      });
      const withdrawnSeal = [
        ...harness.db.inventoryItem.by_character.filter(aliceId),
      ].find((i) => i.definitionId === "pressure-seal")!;
      expect(withdrawnSeal).toBeDefined();
      expect(withdrawnSeal.quantity).toBe(2);
      expect(withdrawnSeal.containerId).toBe(backpack.id);
      expect(JSON.parse(readBay().stockJson)["pressure-seal"]).toBe(6);

      // Drop withdrawnSeal onto the ground, verify neither withdrawing into a ground container nor loading a ground item is allowed
      const revBeforeDrop = invRev();
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.dropInventoryItem(ctx, {
          itemId: withdrawnSeal.id,
          expectedRevision: revBeforeDrop,
          operationId: "op-drop-seal-ground",
        });
      });
      const groundContainerId = harness.db.inventoryItem.id.find(
        withdrawnSeal.id,
      )!.containerId;
      expect(groundContainerId).not.toBe(backpack.id);
      const bayRevSnapshot = readBay().revision;
      const invRevSnapshot = invRev();
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-withdraw-overlap",
            expectedRevision: bayRevSnapshot,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "alloy-sheet",
            itemId: "",
            quantity: 1,
            containerId: pockets.id,
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/overlap/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-withdraw-non-carried",
            expectedRevision: bayRevSnapshot,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "alloy-sheet",
            itemId: "",
            quantity: 1,
            containerId: groundContainerId,
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/carried/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-load-ground-item-reject",
            expectedRevision: bayRevSnapshot,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "pressure-seal",
            itemId: withdrawnSeal.id,
            quantity: 2,
            containerId: "",
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/carried/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-withdraw-stale-bay",
            expectedRevision: bayRevSnapshot - 1n,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "alloy-sheet",
            itemId: "",
            quantity: 1,
            containerId: "",
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/Repair bay state changed/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-withdraw-stale-inv",
            expectedRevision: bayRevSnapshot,
            expectedInventoryRevision: invRevSnapshot - 1n,
            definitionId: "alloy-sheet",
            itemId: "",
            quantity: 1,
            containerId: "",
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/Inventory revision conflict/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-withdraw-drone-denied",
            expectedRevision: bayRevSnapshot,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "repair-drone",
            itemId: "",
            quantity: 1,
            containerId: "",
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/Unsupported repair bay stock item/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: nonBayDevice.id,
            operationId: "op-withdraw-wrong-device",
            expectedRevision: 0n,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "alloy-sheet",
            itemId: "",
            quantity: 1,
            containerId: "",
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/installed repair bay required/i);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-withdraw-over-pocket-mass",
            expectedRevision: bayRevSnapshot,
            expectedInventoryRevision: invRevSnapshot,
            definitionId: "drone-frame",
            itemId: "",
            quantity: 7,
            containerId: pockets.id,
            x: 1,
            y: 0,
          });
        }),
      ).toThrow(/payload limit|carry limit/i);
      expect(readBay().revision).toBe(bayRevSnapshot);
      expect(invRev()).toBe(invRevSnapshot);

      // Pick the ground pressure-seal stack back up into carried inventory before load tests
      const revBeforePickup = invRev();
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.transferInventoryItem(ctx, {
          itemId: withdrawnSeal.id,
          containerId: "",
          expectedRevision: revBeforePickup,
          operationId: "op-pickup-seal-carried",
        });
      });
      expect(
        harness.db.inventoryItem.id.find(withdrawnSeal.id)!.containerId,
      ).toBe(backpack.id);

      // 6. Load carried whole stack back into repair bay; reject partial quantity, wrong definition, non-repair item, or cap > 64
      expect(() =>
        transfer(alice.auth, {
          deviceId: repairBayDeviceId,
          operationId: "op-load-partial-reject",
          expectedRevision: readBay().revision,
          expectedInventoryRevision: invRev(),
          definitionId: "alloy-sheet",
          itemId: withdrawnAlloy.id,
          quantity: 2,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/whole|match/i);

      const medkit = [
        ...harness.db.inventoryItem.by_character.filter(aliceId),
      ].find((i) => i.definitionId === "medkit")!;
      expect(() =>
        transfer(alice.auth, {
          deviceId: repairBayDeviceId,
          operationId: "op-load-medkit-reject",
          expectedRevision: readBay().revision,
          expectedInventoryRevision: invRev(),
          definitionId: "medkit",
          itemId: medkit.id,
          quantity: 1,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/Unsupported repair bay stock item/i);

      // Load whole alloy-sheet stack (3) back into bay
      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-load-alloy-whole",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "alloy-sheet",
        itemId: withdrawnAlloy.id,
        quantity: 3,
        containerId: "",
        x: 0,
        y: 0,
      });
      expect(harness.db.inventoryItem.id.find(withdrawnAlloy.id)).toBeNull();
      expect(
        harness.db.inventoryItemPin.itemId.find(withdrawnAlloy.id),
      ).toBeNull();
      expect(
        harness.db.inventoryItemMembership.itemId.find(withdrawnAlloy.id),
      ).toBeNull();
      expect(JSON.parse(readBay().stockJson)["alloy-sheet"]).toBe(8);

      // Enforce stack cap 64: raise bay alloy-sheet stock to 63, then try loading a stack of 2 -> must reject & roll back
      const bayRowForCap =
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!;
      const capState = JSON.parse(
        bayRowForCap.stateJson,
      ) as RepairBayPrivateState;
      capState.stock["pressure-seal"] = 63;
      harness.db.shipRepairBay.deviceId.update({
        ...bayRowForCap,
        stateJson: JSON.stringify(capState),
      });
      const revBeforeCap = readBay().revision;
      const invRevBeforeCap = invRev();
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.transferRepairStock(ctx, {
            deviceId: repairBayDeviceId,
            operationId: "op-load-over-64",
            expectedRevision: revBeforeCap,
            expectedInventoryRevision: invRevBeforeCap,
            definitionId: "pressure-seal",
            itemId: withdrawnSeal.id,
            quantity: 2,
            containerId: "",
            x: 0,
            y: 0,
          });
        }),
      ).toThrow(/stock limit exceeded/i);
      expect(harness.db.inventoryItem.id.find(withdrawnSeal.id)?.quantity).toBe(
        2,
      );
      expect(JSON.parse(readBay().stockJson)["pressure-seal"]).toBe(63);
      expect(readBay().revision).toBe(revBeforeCap);
      expect(invRev()).toBe(invRevBeforeCap);

      // Restore pressure-seal to 6 and load carried stack (2) back -> 8
      capState.stock["pressure-seal"] = 6;
      harness.db.shipRepairBay.deviceId.update({
        ...bayRowForCap,
        stateJson: JSON.stringify(capState),
      });
      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-load-seal-whole",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "pressure-seal",
        itemId: withdrawnSeal.id,
        quantity: 2,
        containerId: "",
        x: 0,
        y: 0,
      });
      expect(JSON.parse(readBay().stockJson)["pressure-seal"]).toBe(8);

      // 7. Withdraw 6 unused drone-frames (leaving 1 drone batch + patch-kit batches), re-enable bay,
      // craft 1 drone (escrow & docked drone cannot be withdrawn) + 1 patch-kit batch (can be withdrawn and returned)
      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-withdraw-extra-frames",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "drone-frame",
        itemId: "",
        quantity: 6,
        containerId: "",
        x: 0,
        y: 0,
      });
      expect(JSON.parse(readBay().stockJson)["drone-frame"]).toBe(2);

      const revBeforeReenable = readBay().revision;
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: true,
          expectedRevision: revBeforeReenable,
        });
      });
      // Queue first (and only) repair-drone batch: all 2 drone-frames are now escrowed in bench.job.escrow
      worldCtx.stepWorldTicks(4);
      const midCraftView = readBay();
      expect(midCraftView.manufacturing).toBe("repair-drone");
      expect(JSON.parse(midCraftView.stockJson)["drone-frame"]).toBeUndefined();
      // Attempting to withdraw escrowed drone-frame must reject
      expect(() =>
        transfer(alice.auth, {
          deviceId: repairBayDeviceId,
          operationId: "op-steal-escrow",
          expectedRevision: midCraftView.revision,
          expectedInventoryRevision: invRev(),
          definitionId: "drone-frame",
          itemId: "",
          quantity: 1,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/Insufficient repair bay stock/i);

      // Step 1 repair-drone (42s = 840 ticks) + 1 patch-kit batch (6s = 120 ticks)
      worldCtx.stepShipPowerTicks(970);
      worldCtx.stepWorldTicks(2);

      const craftedView = readBay();
      expect(JSON.parse(craftedView.dronesJson)).toHaveLength(1);
      expect(craftedView.patches).toBeGreaterThanOrEqual(2);
      const patchesBeforeWithdraw = craftedView.patches;
      expect(JSON.parse(craftedView.stockJson)["patch-kit"]).toBe(
        patchesBeforeWithdraw,
      );
      // Docked drones can never be withdrawn
      expect(() =>
        transfer(alice.auth, {
          deviceId: repairBayDeviceId,
          operationId: "op-withdraw-docked-drone",
          expectedRevision: craftedView.revision,
          expectedInventoryRevision: invRev(),
          definitionId: "repair-drone",
          itemId: "",
          quantity: 1,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/Unsupported repair bay stock item/i);

      // Pause bay, withdraw 2 completed patch-kits, then return them back to the repair bay
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: false,
          expectedRevision: craftedView.revision,
        });
      });
      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-withdraw-patches",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "patch-kit",
        itemId: "",
        quantity: 2,
        containerId: pockets.id,
        x: 0,
        y: 0,
      });
      const patchItem = [
        ...harness.db.inventoryItem.by_character.filter(aliceId),
      ].find((i) => i.definitionId === "patch-kit")!;
      expect(patchItem).toBeDefined();
      expect(patchItem.quantity).toBe(2);
      expect(readBay().patches).toBe(patchesBeforeWithdraw - 2);
      expect(JSON.parse(readBay().stockJson)["patch-kit"] ?? 0).toBe(
        patchesBeforeWithdraw - 2,
      );

      const savedBay =
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!;
      const full = JSON.parse(savedBay.stateJson) as RepairBayPrivateState;
      full.stock["patch-kit"] = 60;
      full.bench.job = { product: "patch-kit", remainingMs: 4000, output: 2 };
      full.bay = {
        slots: 1,
        drones: [{ slot: 0, phase: "return", carryingPatch: true }],
      };
      harness.db.shipRepairBay.deviceId.update({
        ...savedBay,
        stateJson: JSON.stringify(full),
      });
      expect(readBay().patchCapacity).toBe(61);
      expect(() =>
        transfer(alice.auth, {
          deviceId: repairBayDeviceId,
          operationId: "op-return-reserved",
          expectedRevision: readBay().revision,
          expectedInventoryRevision: invRev(),
          definitionId: "patch-kit",
          itemId: patchItem.id,
          quantity: 2,
          containerId: "",
          x: 0,
          y: 0,
        }),
      ).toThrow(/stock limit exceeded/i);
      expect(harness.db.inventoryItem.id.find(patchItem.id)?.quantity).toBe(2);
      harness.db.shipRepairBay.deviceId.update(savedBay);

      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-return-patches",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "patch-kit",
        itemId: patchItem.id,
        quantity: 2,
        containerId: "",
        x: 0,
        y: 0,
      });
      expect(harness.db.inventoryItem.id.find(patchItem.id)).toBeNull();
      expect(readBay().patches).toBe(patchesBeforeWithdraw);
      expect(JSON.parse(readBay().stockJson)["patch-kit"]).toBe(
        patchesBeforeWithdraw,
      );

      // 8. Also test loading real carried materials directly into a fresh unstocked installed bay (revision 0n -> 1n)
      // Delete shipRepairBay row to simulate an untouched unstocked installed bay while Alice holds carried patch-kit materials
      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-take-patch-for-fresh-bay",
        expectedRevision: readBay().revision,
        expectedInventoryRevision: invRev(),
        definitionId: "patch-kit",
        itemId: "",
        quantity: 2,
        containerId: pockets.id,
        x: 0,
        y: 0,
      });
      const carriedPatch = [
        ...harness.db.inventoryItem.by_character.filter(aliceId),
      ].find((i) => i.definitionId === "patch-kit")!;
      harness.db.shipRepairBay.deviceId.delete(repairBayDeviceId);
      expect(readBay().revision).toBe(0n);
      expect(readBay().canTransfer).toBe(true);
      expect(readBay().stockJson).toBe("{}");

      transfer(alice.auth, {
        deviceId: repairBayDeviceId,
        operationId: "op-seed-unstocked-bay-from-carried",
        expectedRevision: 0n,
        expectedInventoryRevision: invRev(),
        definitionId: "patch-kit",
        itemId: carriedPatch.id,
        quantity: 2,
        containerId: "",
        x: 0,
        y: 0,
      });
      expect(readBay().revision).toBe(1n);
      expect(readBay().patches).toBe(2);
      expect(JSON.parse(readBay().stockJson)).toEqual({ "patch-kit": 2 });
    },
  );
});
