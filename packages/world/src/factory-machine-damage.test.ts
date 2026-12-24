import { describe, expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import {
  createFloor,
  STATION_MACHINE_REPAIR_MS,
} from "@sidereal/sim/factory-floor";
import { saveLine } from "@sidereal/sim/factory-line";
import { factoryMachineBeamId } from "@sidereal/sim/factory-line-designs";
import { stationDeckId } from "@sidereal/sim/station-structure";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { applyShotDamage } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import { damageFactoryMachineByShot, settleLine } from "./factory-lines";
import { consumePatchKits, PATCH_KIT_DEFINITION_ID } from "./patch-kits";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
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
        sizeClass: "sm",
        label: "Parts Locker",
        x: actor.localX,
        y: actor.localY,
        baseZM: 0,
        quarterTurns: 0,
        revision: 1n,
        updatedMicros: now,
      });
      harness.db.inventoryItem.insert({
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
});
