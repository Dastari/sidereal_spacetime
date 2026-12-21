import { describe, expect, test } from "vitest";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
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

      // Pause manufacturing via owner reducer; stale expectedRevision must reject & roll back
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: false,
          expectedRevision: 1n,
        });
      });
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.setRepairBay(ctx, {
            deviceId: repairBayDeviceId,
            enabled: true,
            expectedRevision: 1n,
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
          expectedRevision: 2n,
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
});
