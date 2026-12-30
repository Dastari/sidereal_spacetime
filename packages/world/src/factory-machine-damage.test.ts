import { describe, expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import {
  createFloor,
  STATION_MACHINE_REPAIR_MS,
} from "@sidereal/sim/factory-floor";
import { saveLine } from "@sidereal/sim/factory-line";
import { factoryMachineBeamId } from "@sidereal/sim/factory-line-designs";
import { SHIP_FIGHT } from "@sidereal/sim/ship-fight";
import { ARMOUR_HP } from "@sidereal/sim/structure-strike";
import { stationDeckId } from "@sidereal/sim/station-structure";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { applyShotDamage } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import { damageFactoryMachineByShot, settleLine } from "./factory-lines";
import { addGridCrate, gridCorner } from "./grid-storage-test-fixture";
import { consumePatchKits, PATCH_KIT_DEFINITION_ID } from "./patch-kits";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { wakeShipPower } from "./ship-rest";
import { applyShipStrike } from "./ship-strike";
import { createWorldTestContext } from "./module-test-harness";

describe("factory machines damaged and destroyed by shots (#700)", () => {
  test(
    "shots hit and pause a machine, repair requires patch kits (bag -> stock -> crates), and lethal shots destroy player machines and drop cargo",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice = worldCtx.connectDevPlayer("alice-machine-dmg");
      const { shipId } = worldCtx.enterPlayer(alice, "Alice");
      worldCtx.stepWorldTicks(2);

      const actorRow = () =>
        [...harness.db.character.iter()].find((c) => c.shipId === shipId)!;
      const actor = actorRow();
      const loc = harness.db.constructionLocation.characterId.find(actor.id)!;

      // Place a small smelter on Alice's deck 2 m north (+Y) of Alice.
      const lineId = `${shipId}/built:test-shot`;
      const machineId = "sm-1";
      const layout = {
        ...emptyLayout(4, 4),
        machines: [
          {
            id: machineId,
            facility: "smelter" as const,
            size: "sm" as const,
            x: 0,
            y: 0,
            turns: 0 as const,
          },
        ],
      };
      const floor = createFloor(
        manufacturingCatalog(),
        layout,
        { [machineId]: "iron-ingot" },
        {},
      );
      floor.state.plants[machineId]!.input["iron-ore"] = 3;
      floor.state.plants[machineId]!.output["iron-ingot"] = 1;
      const lineX = actor.localX - 0.5;
      const lineY = actor.localY + 2.0;

      const now = harness.clock.now().microsSinceUnixEpoch;
      harness.db.factoryLine.insert({
        id: lineId,
        instanceId: shipId,
        deckId: loc.deckId,
        designId: "built",
        name: "Test line",
        x: lineX,
        y: lineY,
        layoutJson: JSON.stringify(layout),
        createdMicros: now,
      });
      harness.db.factoryRun.insert({
        lineId,
        stateJson: saveLine(floor),
        stockJson: "{}",
        savedMicros: now,
        restMicros: 0n,
        turns: [],
        coolTurns: [],
        originsJson: "",
      });
      harness.db.factoryBuild.insert({
        lineId,
        paidJson: JSON.stringify({ [machineId]: { "iron-ingot": 10 } }),
      });

      // 1. Handheld shot aimed north (+Y, angle = 0) stops on the machine with its structured ID.
      let hitTarget = "";
      let firstResult: ReturnType<typeof applyShotDamage> | undefined;
      harness.withReducerTx(alice.auth, (ctx) => {
        const a = ctx.db.character.id.find(actor.id)!;
        const hit = resolveShotImpact(ctx, a, 0, 15, 0);
        hitTarget = hit.targetId;
        firstResult = applyShotDamage(ctx, a, hit, 40, {
          causationId: "shot:test-1",
          actorId: a.id,
        });
      });
      expect(hitTarget).toBe(factoryMachineBeamId(lineId, machineId));
      expect(firstResult).toMatchObject({
        damage: 40,
        targetState: "damaged",
        targetHp: 80,
        targetMaxHp: 120,
      });
      const runDamaged = JSON.parse(
        harness.db.factoryRun.lineId.find(lineId)!.stateJson,
      );
      expect(runDamaged.broken).toContain(machineId);
      expect(runDamaged.status[machineId]).toBe("damaged");

      // 2a. Repair without patch kits is refused with a clear count message and leaves the machine damaged.
      harness.withReducerTx(alice.auth, (ctx) => {
        const a = ctx.db.character.id.find(actor.id)!;
        saveCharacter(ctx, { ...a, localX: lineX + 0.5, localY: lineY - 0.8 });
      });
      let refusal = "";
      try {
        harness.withReducerTx(alice.auth, (ctx) => {
          try {
            worldModule.repairFactoryMachine(ctx, { lineId, machineId });
          } catch (error) {
            refusal = (error as Error).message;
            throw error;
          }
        });
      } catch {
        // Expected refusal.
      }
      expect(refusal).toMatch(/Need 1 patch kit to repair \(have 0\)/);
      expect(
        JSON.parse(harness.db.factoryRun.lineId.find(lineId)!.stateJson).broken,
      ).toContain(machineId);

      // 2b. Give Alice 1 patch kit in her carried pockets -> repair consumes it with an audit record.
      const pockets = [
        ...harness.db.inventoryContainer.by_character.filter(actor.id),
      ].find((c) => c.carried && !c.parentItemId)!;
      const bagKitId = "kit-bag-1";
      harness.db.inventoryItem.insert({
        grade: 1,
        id: bagKitId,
        characterId: actor.id,
        definitionId: PATCH_KIT_DEFINITION_ID,
        containerId: pockets.id,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.repairFactoryMachine(ctx, { lineId, machineId });
        const afterRepair = ctx.db.character.id.find(actor.id)!;
        saveCharacter(ctx, {
          ...afterRepair,
          localX: actor.localX,
          localY: actor.localY,
        });
      });
      expect(harness.db.inventoryItem.id.find(bagKitId)).toBeNull();
      const auditEvents = [...harness.db.lifecycleEvent.iter()].filter(
        (e) => e.objectId === bagKitId,
      );
      expect(auditEvents.length).toBeGreaterThanOrEqual(1);
      const runRepaired = JSON.parse(
        harness.db.factoryRun.lineId.find(lineId)!.stateJson,
      );
      expect(runRepaired.broken).toBeUndefined();
      expect(runRepaired.health).toBeUndefined();

      // 2c. Shared consumePatchKits priority: bag first -> repair bay stock -> accessible ship crate.
      const bayDeviceId = `${shipId}/repair-bay-test`;
      harness.db.shipRepairBay.insert({
        deviceId: bayDeviceId,
        shipId,
        mountId: "bay-1",
        enabled: true,
        revision: 1n,
        stateJson: JSON.stringify({ stock: { [PATCH_KIT_DEFINITION_ID]: 1 } }),
      });
      const crateId = `${shipId}/crate-test-kits`;
      harness.db.inventoryContainer.insert({
        id: crateId,
        characterId: "",
        parentItemId: "",
        kind: "grid",
        name: "Parts Locker",
        width: 4,
        height: 4,
        maxMassKg: 200,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        shipId,
        localX: actor.localX,
        localY: actor.localY,
        carried: false,
      });
      harness.db.shipCargoContainer.insert({
        id: crateId,
        shipId,
        deckId: loc.deckId,
        sizeClass: "cargo-crate-small",
        label: "Parts Locker",
        ...gridCorner(harness.db, shipId),
        baseZM: 0,
        quarterTurns: 0,
        revision: 1n,
        updatedMicros: now,
      });
      harness.db.inventoryItem.insert({
        grade: 1,
        id: "kit-bag-2",
        characterId: actor.id,
        definitionId: PATCH_KIT_DEFINITION_ID,
        containerId: pockets.id,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
      harness.db.inventoryItem.insert({
        grade: 1,
        id: "kit-crate-1",
        characterId: "",
        definitionId: PATCH_KIT_DEFINITION_ID,
        containerId: crateId,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 2,
      });
      let takenResult: ReturnType<typeof consumePatchKits> | undefined;
      harness.withReducerTx(alice.auth, (ctx) => {
        takenResult = consumePatchKits(ctx, {
          actor: ctx.db.character.id.find(actor.id)!,
          count: 3,
          reason: "test-priority",
          causationId: "test:priority:1",
          shipId,
          deckId: loc.deckId,
        });
      });
      expect(takenResult).toEqual({
        consumed: 3,
        fromBag: 1,
        fromStock: 1,
        fromCrates: 1,
      });
      expect(harness.db.inventoryItem.id.find("kit-bag-2")).toBeNull();
      expect(
        JSON.parse(
          harness.db.shipRepairBay.deviceId.find(bayDeviceId)!.stateJson,
        ).stock[PATCH_KIT_DEFINITION_ID],
      ).toBeUndefined();
      expect(harness.db.inventoryItem.id.find("kit-crate-1")?.quantity).toBe(1);

      // 3. Lethal shot destroys the player ship machine, deletes the now-empty line, and drops materials as deck salvage.
      let killResult: ReturnType<typeof applyShotDamage> | undefined;
      harness.withReducerTx(alice.auth, (ctx) => {
        const a = ctx.db.character.id.find(actor.id)!;
        const hit = resolveShotImpact(ctx, a, 0, 15, 0);
        killResult = applyShotDamage(ctx, a, hit, 200, {
          causationId: "shot:test-kill",
          actorId: a.id,
        });
      });
      expect(killResult).toMatchObject({
        targetState: "destroyed",
        targetHp: 0,
      });
      expect(harness.db.factoryLine.id.find(lineId)).toBeNull();

      // Deck salvage container spawned with resting materials + 50% of paid build materials!
      const visible = worldModule.visibleSalvageContainers(
        harness.viewContext(alice.auth),
      );
      const wreck = visible.find((r) => r.kind === "machine_wreck");
      expect(wreck).toBeDefined();
      expect(wreck!.sourceName).toBe("Destroyed smelter");

      // Destroying an `advanced_alloy_forge` uses the readable name ("Destroyed press"), never the raw facility ID.
      const pressLineId = `${shipId}/built:test-press`;
      const pressLayout = {
        ...emptyLayout(6, 6),
        machines: [
          {
            id: "press-1",
            facility: "advanced_alloy_forge" as const,
            size: "sm" as const,
            x: 0,
            y: 0,
            turns: 0 as const,
          },
        ],
      };
      const pressFloor = createFloor(
        manufacturingCatalog(),
        pressLayout,
        { "press-1": "alloy-sheet" },
        {},
      );
      harness.db.factoryLine.insert({
        id: pressLineId,
        instanceId: shipId,
        deckId: loc.deckId,
        designId: "built",
        name: "Press line",
        x: lineX,
        y: lineY,
        layoutJson: JSON.stringify(pressLayout),
        createdMicros: now,
      });
      harness.db.factoryRun.insert({
        lineId: pressLineId,
        stateJson: saveLine(pressFloor),
        stockJson: "{}",
        savedMicros: now,
        restMicros: 0n,
        turns: [],
        coolTurns: [],
        originsJson: "",
      });
      harness.db.factoryBuild.insert({
        lineId: pressLineId,
        paidJson: JSON.stringify({ "press-1": { "iron-ingot": 4 } }),
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        damageFactoryMachineByShot(ctx, pressLineId, "press-1", 500, {
          causationId: "shot:press-kill",
          actorId: actor.id,
        });
      });
      const pressWreck = [...harness.db.salvageContainer.iter()].find(
        (r) => r.sourceId === `${pressLineId}#press-1`,
      );
      expect(pressWreck?.sourceName).toBe("Destroyed press");
      const items = [
        ...harness.db.inventoryItem.by_container.filter(wreck!.containerId),
      ];
      const byDef = Object.fromEntries(
        items.map((i) => [i.definitionId, i.quantity]),
      );
      expect(byDef["iron-ore"]).toBe(3);
      // 1 output ingot + floor(10 * 0.5) = 6 iron-ingot
      expect(byDef["iron-ingot"]).toBe(6);
    },
  );

  test(
    "public station machines cannot be destroyed for good and are restored automatically after 10 minutes",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext({ rngSeed: 70_002 });
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice = worldCtx.connectDevPlayer("alice-station-machine");
      const { characterId } = worldCtx.enterPlayer(alice, "Alice");
      worldCtx.stepWorldTicks(2);

      const stationId = "station-keystone";
      const deckId = stationDeckId(stationId, 1);
      const lineId = `${stationId}/public-smelter`;
      const machineId = "sm-pub";
      const layout = {
        ...emptyLayout(4, 4),
        machines: [
          {
            id: machineId,
            facility: "smelter" as const,
            size: "sm" as const,
            x: 0,
            y: 0,
            turns: 0 as const,
          },
        ],
      };
      const floor = createFloor(
        manufacturingCatalog(),
        layout,
        { [machineId]: "iron-ingot" },
        {},
      );
      const now = harness.clock.now().microsSinceUnixEpoch;
      harness.db.factoryLine.insert({
        id: lineId,
        instanceId: stationId,
        deckId,
        designId: "public",
        name: "Station smelter",
        x: 10,
        y: 10,
        layoutJson: JSON.stringify(layout),
        createdMicros: now,
      });
      harness.db.factoryRun.insert({
        lineId,
        stateJson: saveLine(floor),
        stockJson: "{}",
        savedMicros: now,
        restMicros: 0n,
        turns: [],
        coolTurns: [],
        originsJson: "",
      });

      // Lethal shot on a station machine leaves it intact at 0 HP, status "damaged", and drops no wreck.
      let result: ReturnType<typeof damageFactoryMachineByShot> | undefined;
      harness.withReducerTx(alice.auth, (ctx) => {
        result = damageFactoryMachineByShot(ctx, lineId, machineId, 500, {
          causationId: "shot:station-1",
          actorId: characterId,
        });
      });
      expect(result).toMatchObject({
        targetState: "damaged",
        targetHp: 0,
        targetMaxHp: 120,
      });
      expect(harness.db.factoryLine.id.find(lineId)).not.toBeNull();
      expect([...harness.db.salvageContainer.iter()]).toHaveLength(0);
      const damagedState = JSON.parse(
        harness.db.factoryRun.lineId.find(lineId)!.stateJson,
      );
      expect(damagedState.broken).toContain(machineId);
      expect(damagedState.status[machineId]).toBe("damaged");
      expect(damagedState.health[machineId]).toBe(0);
      expect(damagedState.repairAtMs[machineId]).toBeGreaterThan(0);

      // After 10 minutes, settling the line restores the station machine automatically.
      worldCtx.advanceMicros(BigInt(STATION_MACHINE_REPAIR_MS) * 1000n);
      harness.withReducerTx(alice.auth, (ctx) => {
        settleLine(ctx, lineId);
      });
      const restoredState = JSON.parse(
        harness.db.factoryRun.lineId.find(lineId)!.stateJson,
      );
      expect(restoredState.broken).toBeUndefined();
      expect(restoredState.health).toBeUndefined();
      expect(restoredState.repairAtMs).toBeUndefined();
    },
  );

  test(
    "penetrating ship hull strikes damage and destroy nearby cargo-room factory machines while sparing shields and distant rooms (#422)",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext({ rngSeed: 70_003 });
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice = worldCtx.connectDevPlayer("alice-hull-machine");
      const { shipId: victimId } = worldCtx.enterPlayer(alice, "Alice");
      const bob = worldCtx.connectDevPlayer("bob-hull-machine");
      const { shipId: attackerId } = worldCtx.enterPlayer(bob, "Bob");
      worldCtx.stepWorldTicks(20);

      // Install the Bastion port cargo-wing iron line (`origin: [-10, -12]`, smelter at x≈-8.5, y≈-5.5).
      const lineId = `${victimId}/bastion-iron`;
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        worldModule.operatorPlaceFactoryLine(ctx, {
          operationId: "hull-machine-place-1",
          instanceId: victimId,
          designId: "bastion-iron",
        });
      });
      const readRun = () =>
        JSON.parse(harness.db.factoryRun.lineId.find(lineId)!.stateJson);
      expect(readRun().broken).toBeUndefined();
      expect(
        [...harness.db.shieldSector.by_ship.filter(victimId)].length,
      ).toBeGreaterThan(0);

      // 1. A shielded laser strike on the port cargo-wing hull leaves the hull and smelter untouched.
      const portHullSpot: [number, number] = [-10.0, -5.5];
      let shielded: ReturnType<typeof applyShipStrike> | undefined;
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        for (const sector of [
          ...ctx.db.shieldSector.by_ship.filter(victimId),
        ]) {
          ctx.db.shieldSector.key.update({
            ...sector,
            powered: true,
            capacityHp: 500,
            chargeHp: 500,
          });
        }
        shielded = applyShipStrike(
          ctx,
          attackerId,
          victimId,
          portHullSpot,
          80,
          "laser",
          "strike:shielded",
        );
      });
      expect(typeof shielded === "object" && shielded.structural).toBe(0);
      expect(readRun().broken).toBeUndefined();

      // Drop shields for subsequent structural/penetrating hits.
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        for (const sector of [
          ...ctx.db.shieldSector.by_ship.filter(victimId),
        ]) {
          ctx.db.shieldSector.key.update({ ...sector, chargeHp: 0 });
        }
      });

      // 2. A non-penetrating hull strike (absorbed by hull armour) still protects the smelter inside.
      let absorbedByHull: ReturnType<typeof applyShipStrike> | undefined;
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        absorbedByHull = applyShipStrike(
          ctx,
          attackerId,
          victimId,
          portHullSpot,
          80,
          "kinetic",
          "strike:armour-holds",
        );
      });
      expect(
        typeof absorbedByHull === "object" && absorbedByHull.structural,
      ).toBe(80);
      expect(readRun().broken).toBeUndefined();

      // 3. A penetrating strike on the opposite (starboard) hull spares the port smelter.
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        applyShipStrike(
          ctx,
          attackerId,
          victimId,
          [10.0, -5.5],
          ARMOUR_HP.hull + 80,
          "kinetic",
          "strike:starboard",
        );
      });
      expect(readRun().broken).toBeUndefined();

      // 4. A penetrating strike on the port cargo-wing hull breaches the weakened cell and damages/pauses the smelter.
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        applyShipStrike(
          ctx,
          attackerId,
          victimId,
          portHullSpot,
          ARMOUR_HP.hull - 80 + 80 / SHIP_FIGHT.partShare,
          "kinetic",
          "strike:port-1",
        );
      });
      const damaged = readRun();
      expect(damaged.broken).toContain("smelter");
      expect(damaged.status.smelter).toBe("damaged");
      expect(damaged.health.smelter).toBeGreaterThan(0);
      expect(damaged.health.smelter).toBeLessThan(120);

      // 5. Follow-up penetrating strike through the breached hull destroys the smelter and drops a deck wreck.
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        applyShipStrike(
          ctx,
          attackerId,
          victimId,
          portHullSpot,
          260 / SHIP_FIGHT.partShare,
          "kinetic",
          "strike:port-2",
        );
      });
      const afterKill = readRun();
      expect(afterKill.plants.smelter).toBeUndefined();
      const updatedLine = harness.db.factoryLine.id.find(lineId);
      expect(updatedLine).not.toBeNull();
      expect(JSON.parse(updatedLine!.layoutJson).machines).toHaveLength(0);
      const wreck = [...harness.db.salvageContainer.iter()].find(
        (r) => r.sourceId === `${lineId}#smelter`,
      );
      expect(wreck).toBeDefined();
      expect(wreck?.sourceName).toBe("Destroyed smelter");
    },
  );

  test(
    "ship repair drones autonomously mend damaged cargo-room factory machines using bay patch kits (#422)",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext({ rngSeed: 70_004 });
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice = worldCtx.connectDevPlayer("alice-drone-machine-repair");
      const { shipId } = worldCtx.enterPlayer(alice, "Alice");
      worldCtx.stepWorldTicks(2);
      const { repairBayDeviceId } = worldCtx.upgradeBastionToRepairBay(
        alice,
        shipId,
        "drone-machine-refit",
      );
      worldCtx.stepWorldTicks(4);

      const lineId = `${shipId}/bastion-iron`;
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        worldModule.operatorPlaceFactoryLine(ctx, {
          operationId: "drone-machine-place-1",
          instanceId: shipId,
          designId: "bastion-iron",
        });
      });

      // Seed the repair bay with 1 docked repair drone and 0 patch kits.
      const bayDevice = harness.db.shipPowerDevice.id.find(repairBayDeviceId)!;
      const seedBay = (kits: number) => {
        const existing =
          harness.db.shipRepairBay.deviceId.find(repairBayDeviceId);
        const state = existing
          ? JSON.parse(existing.stateJson)
          : {
              stock: {},
              bench: { facility: "fabricator_sm" },
              bay: {
                origin: [0, 0, 2],
                rangeM: 3500,
                slots: 4,
                activeKw: 40,
                drones: [
                  {
                    slot: 0,
                    position: [0, 0, 2],
                    phase: "docked",
                    workMs: 0,
                    carryingPatch: false,
                  },
                ],
              },
            };
        state.automatic = true;
        state.stock = kits > 0 ? { "patch-kit": kits } : {};
        const nextRow = {
          deviceId: repairBayDeviceId,
          shipId,
          mountId: bayDevice.mountId,
          enabled: true,
          revision: (existing?.revision ?? 0n) + 1n,
          stateJson: JSON.stringify(state),
        };
        if (existing) harness.db.shipRepairBay.deviceId.update(nextRow);
        else harness.db.shipRepairBay.insert(nextRow);
        wakeShipPower(harness.db, shipId);
      };
      seedBay(0);

      // Damage the smelter (non-lethal).
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        damageFactoryMachineByShot(ctx, lineId, "smelter", 50, {
          causationId: "drone-machine-hit-1",
        });
      });
      const readRun = () =>
        JSON.parse(harness.db.factoryRun.lineId.find(lineId)!.stateJson);
      expect(readRun().broken).toContain("smelter");
      expect(readRun().status.smelter).toBe("damaged");

      // With 0 patch kits in the bay, drones do not repair the smelter for free.
      worldCtx.stepShipPowerTicks(40);
      expect(readRun().broken).toContain("smelter");

      // A kit in a crate beside the cargo grid stays where it is (#1241).
      const crate = addGridCrate(harness.db, shipId, "kit-crate", -100);
      harness.db.inventoryItem.insert({
        grade: 1,
        id: "stored-kit",
        characterId: "",
        definitionId: PATCH_KIT_DEFINITION_ID,
        containerId: crate,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
      harness.db.inventoryItemMembership.insert({
        itemId: "stored-kit",
        containerId: crate,
        rootContainerId: crate,
        rootCharacterId: "",
        revision: 1n,
      });
      worldCtx.stepShipPowerTicks(40);
      expect(readRun().broken).toContain("smelter");
      expect(harness.db.inventoryItem.id.find("stored-kit")).not.toBeNull();

      // On the grid the bay fetches it: the drone launches, welds the smelter and uses the kit.
      harness.db.shipCargoContainer.id.update({
        ...harness.db.shipCargoContainer.id.find(crate)!,
        ...gridCorner(harness.db, shipId),
      });
      wakeShipPower(harness.db, shipId);
      worldCtx.stepShipPowerTicks(300);
      expect(harness.db.inventoryItem.id.find("stored-kit")).toBeNull();
      const after = readRun();
      const bayAfter = JSON.parse(
        harness.db.shipRepairBay.deviceId.find(repairBayDeviceId)!.stateJson,
      );
      expect(after.broken).toBeUndefined();
      expect(after.health).toBeUndefined();
      expect(after.status.smelter).not.toBe("damaged");
      expect(bayAfter.stock["patch-kit"] ?? 0).toBe(0);
      expect(bayAfter.bay.drones[0].phase).toBe("docked");
    },
  );

  test(
    "a repair bay takes goods from the cargo grid only after explicit opt-in (#1241)",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext({ rngSeed: 70_005 });
      const { harness } = worldCtx;
      const { db } = harness;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);
      const alice = worldCtx.connectDevPlayer("alice-first-bay");
      const { shipId } = worldCtx.enterPlayer(alice, "Alice");
      worldCtx.stepWorldTicks(2);
      const { session, repairBayDeviceId } = worldCtx.upgradeBastionToRepairBay(
        alice,
        shipId,
        "first-bay-refit",
      );
      worldCtx.stepWorldTicks(4);
      const crate = addGridCrate(db, shipId, "kit-crate");
      db.inventoryItem.insert({
        grade: 1,
        id: "stored-kit",
        characterId: "",
        definitionId: PATCH_KIT_DEFINITION_ID,
        containerId: crate,
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 1,
      });
      db.inventoryItemMembership.insert({
        itemId: "stored-kit",
        containerId: crate,
        rootContainerId: crate,
        rootCharacterId: "",
        revision: 1n,
      });
      db.shipComponentDamage.insert({
        id: `${shipId}|mount:rad-2`,
        shipId,
        objectId: "mount:rad-2",
        componentId: "radiator.lg",
        catalog: "ship-components-v1@4",
        hp: 90,
        maxHp: 100,
        state: "scuffed",
        performance: 1,
        revision: 1n,
        updatedMicros: 1n,
        vitalMicros: 0n,
      });
      wakeShipPower(db, shipId);
      // No bay of the whole world has a row.
      expect([...db.shipRepairBay.iter()]).toEqual([]);
      worldCtx.stepShipPowerTicks(20);
      expect(db.inventoryItem.id.find("stored-kit")?.quantity).toBe(1);
      expect([...db.shipRepairBay.iter()]).toEqual([]);
      harness.withReducerTx(session.auth, (ctx) =>
        worldModule.setRepairBay(ctx, {
          deviceId: repairBayDeviceId,
          enabled: true,
          expectedRevision: 0n,
        }),
      );
      worldCtx.stepShipPowerTicks(20);
      expect(db.inventoryItem.id.find("stored-kit")).toBeNull();
      const [bay] = [...db.shipRepairBay.by_ship.filter(shipId)];
      expect(JSON.parse(bay!.stateJson).stock).toEqual({
        [PATCH_KIT_DEFINITION_ID]: 1,
      });
    },
  );
});
