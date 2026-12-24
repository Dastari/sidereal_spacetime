import { describe, expect, test } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { emptyLayout } from "@sidereal/sim/factory-floor-demo";
import { createFloor } from "@sidereal/sim/factory-floor";
import { saveLine } from "@sidereal/sim/factory-line";
import { factoryMachineBeamId } from "@sidereal/sim/factory-line-designs";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { applyShotDamage } from "./combat-damage";
import { resolveShotImpact } from "./combat-impact";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { createWorldTestContext } from "./module-test-harness";

describe("factory machines damaged and destroyed by shots (#700)", () => {
  test(
    "shots hit and pause a machine, player repairs it, and lethal shots destroy it and drop materials as lootable cargo",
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

      // 2. Player walks within reach and repairs the machine, then steps back to firing spot.
      harness.withReducerTx(alice.auth, (ctx) => {
        const a = ctx.db.character.id.find(actor.id)!;
        saveCharacter(ctx, { ...a, localX: lineX + 0.5, localY: lineY - 0.8 });
        worldModule.repairFactoryMachine(ctx, { lineId, machineId });
        const afterRepair = ctx.db.character.id.find(actor.id)!;
        saveCharacter(ctx, {
          ...afterRepair,
          localX: actor.localX,
          localY: actor.localY,
        });
      });
      const runRepaired = JSON.parse(
        harness.db.factoryRun.lineId.find(lineId)!.stateJson,
      );
      expect(runRepaired.broken).toBeUndefined();
      expect(runRepaired.health).toBeUndefined();

      // 3. Lethal shot destroys the machine, deletes the now-empty line, and drops materials as deck salvage.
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
});
