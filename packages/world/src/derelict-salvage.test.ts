import { expect, test } from "vitest";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { salvageDroneBays } from "@sidereal/sim/salvage-drone";
import { stepDerelictOrders } from "./derelict-salvage";
import { shipToWorld } from "@sidereal/sim/eva";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { createWorldTestContext } from "./module-test-harness";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { addGridCrate } from "./grid-storage-test-fixture";
import { saveCharacter } from "./character-place";
import { saveShipMotion } from "./ship-place";
import { shipPrefabBinding, stepShipLogic } from "./ship-logic";
import { stepShipSalvageDrones } from "./ship-salvage-drone";
import { stepSalvageDoors } from "./salvage-intake";
import { layCargo } from "./salvage";
import { TEST_HEART, TEST_SHELL } from "./giant-test-plan";
import { shipBayDrones } from "./ship-build-queue";
import * as world from "./index";

function setup(seed: number) {
  const w = createWorldTestContext({ rngSeed: seed }),
    { harness } = w,
    { db } = harness;
  w.configureStarterPrefab(FED_BASTION_PIN);
  const pilot = w.connectDevPlayer("derelict-haul");
  const { shipId, characterId } = w.enterPlayer(pilot, "Hauler");
  w.stepWorldTicks(2);
  const { session, repairBayDeviceId } = w.upgradeBastionToRepairBay(
    pilot,
    shipId,
  );
  type Act = Parameters<typeof harness.withReducerTx>[1];
  const run = (auth: typeof session.auth, fn: Act) => {
    let reason: unknown;
    try {
      harness.withReducerTx(auth, (ctx) => {
        try {
          fn(ctx);
        } catch (e) {
          reason = e;
          throw e;
        }
      });
    } catch (e) {
      throw reason ?? e;
    }
  };
  const call = (fn: Act) => run(session.auth, fn);
  const operator = (fn: Act) => run(w.operatorAuth, fn);
  const motion = () => shipMotionOf<ShipMotionRow>(db, shipId)!;
  w.stepWorldTicks(2);
  call((ctx) => {
    world.claimInputControl(ctx, {});
    const st = ctx.db.station.shipId.find(shipId)!;
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX: st.localX,
      localY: st.localY,
    });
  });
  const flight = [
    ...world.ownAuthoredFlights(w.harness.viewContext(session.auth)),
  ].find((r) => r.shipId === shipId)!;
  call((ctx) =>
    world.enterAuthoredPilot(ctx, {
      stationId: flight.stationId,
      expectedStationRevision: flight.stationRevision,
      operationId: "seat-derelict",
    }),
  );
  w.stepWorldTicks(2);
  return { ...w, db, call, operator, motion, shipId, repairBayDeviceId };
}

test(
  "only real unclaimed freight on a visible derelict is recoverable, and a shield returning before pickup cancels the job",
  { timeout: 90000 },
  () => {
    const w = setup(31830),
      { db, operator, call, shipId } = w;
    const bayCrates = [...db.shipCargoContainer.by_ship.filter(shipId)]
      .filter((crate) => crate.sizeClass === "cargo-crate-small")
      .map((crate) => crate.id);
    expect(bayCrates.length).toBeGreaterThan(0);
    const { systemId, x, y } = w.motion();
    const centre = { x: x + 3000, y };
    operator((ctx) => {
      ctx.db.freighter.insert({
        shipId: "lost",
        stage: "beaten",
        deliveryId: "trip",
        stationId: "port",
        arrivesMicros: 0n,
        stageMicros: 0n,
        threatShipId: "",
        stuckMicros: 0n,
        aloneMicros: 0n,
      });
      layCargo(
        ctx,
        {
          shipId: "lost",
          systemId,
          name: "Freight",
          theme: "",
          x,
          y,
          besideM: 10,
        },
        [{ definitionId: "iron-ore", quality: "common", count: 1 }],
      );
    });
    const pile = [...db.salvageContainer.iter()].find(
      (p) => p.sourceId === "lost",
    )!;
    const [item] = [...db.inventoryItem.by_container.filter(pile.containerId)];
    operator((ctx) =>
      world.operatorSetGiantAsteroid(ctx, {
        operationId: "test-giant-3183",
        id: "hollow",
        systemId,
        ...centre,
        shellJson: JSON.stringify(TEST_SHELL),
        heartJson: JSON.stringify(TEST_HEART),
        contentsJson: JSON.stringify({
          rocks: [],
          derelict: {
            prefabId: "ind.m.mule-plan",
            name: "Hauler",
            x: 0,
            y: 30,
            heading: 0,
            holes: [],
            broken: [],
            freight: { id: pile.id, revision: String(pile.revision) },
          },
        }),
      }),
    );
    const wreck = db.giantAsteroidPlan.id.find("hollow")!.derelictId;
    const order = () =>
      call((ctx) =>
        world.orderDerelictSalvage(ctx, {
          shipId,
          targets: [shipId, wreck, wreck],
        }),
      );
    expect(order).toThrow(/derelict/i);
    const motion = db.shipWorldMotion.shipId.find(wreck)!;
    const entries = shipPrefabBinding(db, wreck)!.eva.entries;
    const entry = entries.find((e) => !e.airlock) ?? entries[0]!;
    const [sx, sy] = shipToWorld(motion, [
      entry.hatch[0] + entry.normal[0] * 40,
      entry.hatch[1] + entry.normal[1] * 40,
    ]);
    const cell = spatialCell({ x: sx, y: sy });
    operator((ctx) => {
      saveShipMotion(ctx.db, {
        ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
        x: sx,
        y: sy,
        heading: 0,
        cellX: BigInt(cell.cellX),
        cellY: BigInt(cell.cellY),
      });
      for (const r of [...ctx.db.spaceContacts.iter()])
        ctx.db.spaceContacts.observerId.delete(r.observerId);
    });
    w.stepShipPowerTicks(1);
    const hull = db.ship.id.find(wreck)!;
    const owner = db.ship.id.find(shipId)!.owner;
    db.ship.id.update({ ...hull, owner });
    expect(order).toThrow(/derelict/i);
    db.ship.id.update(hull);
    const job = () => db.shipSalvageDrone.salvageId.find(pile.id);
    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        order();
        expect(
          job(),
          db.shipMiningNotice.shipId.find(shipId)?.message,
        ).toBeTruthy();
        const launched = job()!;
        const sector = {
          key: wreck + "|test",
          shipId: wreck,
          sector: 1,
          chargeHp: 1,
          capacityHp: 2,
          rechargePerS: 0,
          powered: true,
          rechargeAtMicros: 0n,
          updatedMicros: 0n,
          delayMicros: 0n,
        };
        db.shieldSector.insert(sector);
        operator(stepShipSalvageDrones);
        expect(job()).toBeNull();
        expect(order).toThrow(/derelict/i);
        expect(db.inventoryItem.id.find(item!.id)?.containerId).toBe(
          pile.containerId,
        );
        db.shieldSector.key.delete(sector.key);
        // Occupy the real bay slots and release them before the next queue wake.
        const binding = shipPrefabBinding(db, shipId)!;
        const [bay] = salvageDroneBays(binding.doc);
        for (let slot = 0; slot < bay!.slots; slot++) {
          db.shipSalvageDrone.insert({
            ...launched,
            salvageId: "busy-" + slot,
            slot,
          });
        }
        order();
        expect(job()).toBeNull();
        expect(db.derelictOrders.shipId.find(shipId)?.targets).toEqual([wreck]);
        for (let slot = 0; slot < bay!.slots; slot++)
          db.shipSalvageDrone.salvageId.delete("busy-" + slot);
        w.stepShipPowerTicks(1, 300_000n);
        operator(stepDerelictOrders);
        expect(db.derelictOrders.shipId.find(shipId)).toBeNull();
        expect(job()).toBeTruthy();
        const advance = (due: bigint) => {
          const now = w.harness.clock.now().microsSinceUnixEpoch;
          w.stepShipPowerTicks(
            1,
            due > now ? due - now + 100_000n : 4_000_000n,
          );
          operator((ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageDrones(ctx);
          });
        };
        advance(job()!.departMicros);
        const route = () => db.salvageIntake.salvageId.find(pile.id);
        expect(
          route(),
          db.shipMiningNotice.shipId.find(shipId)?.message,
        ).toBeTruthy();
        for (let i = 0; i < 15 && route(); i++) advance(route()!.endMicros);
        const receivedBy = db.inventoryItem.id.find(item!.id)?.containerId;
        expect(
          bayCrates,
          db.shipMiningNotice.shipId.find(shipId)?.message,
        ).toContain(receivedBy);
        expect(db.ship.id.find(wreck)).toEqual(hull);
        w.stepWorldTicks(1);
        expect(order).toThrow(/derelict/i);
        expect(db.salvageContainer.id.find(pile.id)).toBeNull();
        expect(db.inventoryItem.id.find(item!.id)?.containerId).toBe(
          receivedBy,
        );
      },
    );
  },
);

test(
  "selected repairs never borrow a salvage slot, never auto-start, and consume only the chosen damage bill",
  { timeout: 60000 },
  () => {
    const w = setup(31831),
      { db, shipId, repairBayDeviceId, call, operator } = w;
    const damage = (vx: number) => ({
      shipId,
      id: shipId + ":0:" + vx + ",0,0",
      deckIndex: 0,
      vx,
      vy: 0,
      vz: 0,
      integrity: 0.5,
      revision: 1n,
      updatedMicros: 0n,
    });
    const selected = damage(10),
      other = damage(11);
    const device = db.shipPowerDevice.id.find(repairBayDeviceId)!;
    db.shipRepairBay.insert({
      deviceId: repairBayDeviceId,
      mountId: device.mountId,
      shipId,
      revision: 1n,
      enabled: true,
      stateJson: JSON.stringify({
        stock: { "patch-kit": 4 },
        bench: { facility: "fabricator_sm" },
        bay: {
          activeKw: 25,
          slots: 4,
          rangeM: 25,
          origin: [0, 0, 0],
          drones: [
            {
              slot: 0,
              phase: "docked",
              position: [0, 0, 0],
              workMs: 0,
              carryingPatch: false,
            },
          ],
        },
      }),
    });
    db.shipVoxelDamage.insert(selected);
    db.shipVoxelDamage.insert(other);
    w.stepShipPowerTicks(12);
    expect(
      JSON.parse(db.shipRepairBay.deviceId.find(repairBayDeviceId)!.stateJson)
        .bay.drones[0].phase,
    ).toBe("docked");
    const run = () =>
      call((ctx) =>
        world.orderDroneRepairs(ctx, {
          shipId,
          operationId: "select-one",
          damageIds: [selected.id, selected.id, "foreign"],
        }),
      );
    const away = Object.create(db, {
      shipSalvageDrone: {
        value: { by_ship: { filter: () => [{ mountId: "repair", slot: 0 }] } },
      },
    });
    expect(shipBayDrones({ db: away }, shipId).count).toBe(0);
    expect(shipBayDrones({ db }, shipId).count).toBe(1);
    run();
    run();
    addGridCrate(db, shipId, "on-grid");
    const queue = () => db.shipBuildQueue.shipId.find(shipId)!;
    expect(queue().status).toBe("paused_missing_material");
    const [step] = JSON.parse(queue().stepsJson);
    expect(step.repair.voxelIds).toEqual([selected.id]);
    Object.entries<number>(step.materialBill).forEach(
      ([definitionId, quantity], x) =>
        db.inventoryItem.insert({
          id: "mat" + x,
          definitionId,
          quantity,
          grade: 1,
          containerId: "on-grid",
          characterId: "",
          equipmentSlot: "",
          rotated: false,
          x,
          y: 0,
        }),
    );
    call((ctx) => world.resumeShipBuildQueue(ctx, { shipId }));
    expect(queue().status).toBe("active");
    // Reserving cargo changes the mass and invalidates the flight solve.
    w.stepWorldTicks(1);
    w.stepShipPowerTicks(
      1,
      queue().stepFinishesMicros -
        w.harness.clock.now().microsSinceUnixEpoch +
        50_000n,
    );
    operator((ctx) =>
      world.wakeShipBuildQueue(ctx, {
        wake: ctx.db.shipBuildWake.shipId.find(shipId)!,
      }),
    );
    expect(
      db.shipVoxelDamage.id.find(selected.id),
      queue()?.statusReason,
    ).toBeNull();
    expect(db.shipVoxelDamage.id.find(other.id)).toEqual(other);
    expect([...db.inventoryItem.by_container.filter("on-grid")]).toHaveLength(
      0,
    );
  },
);
