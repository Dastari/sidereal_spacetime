import { withTestModuleEnv } from "./module-test-harness";
import { expect, test } from "vitest";
import { EXPERIENCE } from "@sidereal/content/progression";
import { BASTION_REPAIR_FIT } from "@sidereal/content/prefabs";
import { planRectToShip } from "@sidereal/sim/prefab-deck-objects";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";

test(
  "batches pay whoever loaded the parts, once each, also after they logged out",
  { timeout: 30_000 },
  () => {
    const world = createWorldTestContext(),
      { harness } = world,
      { db } = harness;
    world.configureStarterPrefab(FED_BASTION_PIN);
    const first = world.connectDevPlayer("alice-crafting");
    const { characterId, shipId } = world.enterPlayer(first, "Alice");
    const { session, repairBayDeviceId: deviceId } =
      world.upgradeBastionToRepairBay(first, shipId, "crafting-refit");
    const row = () => db.shipRepairBay.deviceId.find(deviceId)!,
      state = () => JSON.parse(row().stateJson);
    // The arguments are read first: the test database cannot be read inside a transaction.
    const enable = (enabled: boolean) => {
      const args = { deviceId, enabled, expectedRevision: row().revision };
      harness.withReducerTx(session.auth, (ctx) =>
        worldModule.setRepairBay(ctx, args),
      );
    };
    let operation = 0;
    const move = (definitionId: string, quantity: number, itemId = "") => {
      const args = {
        deviceId,
        operationId: `crafting-move-${operation++}`,
        expectedRevision: row().revision,
        expectedInventoryRevision:
          db.inventoryState.characterId.find(characterId)!.revision,
        definitionId,
        itemId,
        quantity,
        containerId: "",
        x: 0,
        y: 0,
      };
      harness.withReducerTx(session.auth, (ctx) =>
        worldModule.transferRepairStock(ctx, args),
      );
    };
    const carried = (definitionId: string) =>
      [...db.inventoryItem.by_character.filter(characterId)].find(
        (i) => i.definitionId === definitionId,
      )!;

    harness.withReducerTx(world.operatorAuth, (ctx) =>
      withTestModuleEnv({ SIDEREAL_TEST_REPAIR_STOCK: "1" }, () =>
        worldModule.operatorSupplyRepairBay(ctx, {
          deviceId,
          operationId: "crafting-supply",
        }),
      ),
    );
    enable(false);
    const [[localX, localY]] = planRectToShip(
      BASTION_REPAIR_FIT,
      [13.5, 2.5, 13.5, 2.5],
    );
    db.character.id.update({
      ...db.character.id.find(characterId)!,
      localX,
      localY,
    });
    // Take three of each part, clear the operator's supplies, and put the three back.
    for (const part of ["alloy-sheet", "pressure-seal"]) move(part, 3);
    db.shipRepairBay.deviceId.update({
      ...row(),
      stateJson: JSON.stringify({ ...state(), stock: {} }),
    });
    for (const part of ["alloy-sheet", "pressure-seal"])
      move(part, 3, carried(part).id);
    expect(state().loads["alloy-sheet"]).toEqual([{ by: characterId, n: 3 }]);
    // Parts taken out again no longer count for the one who loaded them.
    move("alloy-sheet", 1);
    expect(state().loads["alloy-sheet"]).toEqual([{ by: characterId, n: 2 }]);
    move("alloy-sheet", 1, carried("alloy-sheet").id);

    // Loaded nine hours ago as far as the bay knows; switching it on counts as a visit.
    db.shipRepairBay.deviceId.update({
      ...row(),
      stateJson: JSON.stringify({
        ...state(),
        seen: { [characterId]: state().seen[characterId] - 9 * 3_600_000 },
      }),
    });
    enable(true);
    // The power grid starts in the first full steps.
    world.stepWorldTicks(4);
    world.disconnectPlayer(session);
    expect(db.characterProgress.characterId.find(characterId)).toBeNull();
    world.stepShipPowerTicks(3 * 120 + 20);

    expect(state().stock["patch-kit"]).toBe(6);
    expect(state()).not.toHaveProperty("maker");
    expect(state().loads).toEqual({});
    const earned = EXPERIENCE.firstBatch + 2 * EXPERIENCE.batch;
    const paid = db.characterProgress.characterId.find(characterId)!;
    expect(paid).toMatchObject({
      // The daily bonus doubles it for the level, not for the skill.
      experience: BigInt(2 * earned),
      hourPaid: earned,
      gainSequence: 3n,
      gainDeed: "Patch kits made",
      gainSkill: "industry",
    });
    expect(
      [...db.characterSkill.by_character.filter(characterId)].map((s) => [
        s.skill,
        s.experience,
      ]),
    ).toEqual([["industry", BigInt(earned)]]);
    world.stepShipPowerTicks(200);
    expect(db.characterProgress.characterId.find(characterId)).toEqual(paid);
    expect(state()).not.toHaveProperty("seen");
    // Left alone for more than eight hours it still makes the goods, but earns nothing more.
    db.shipRepairBay.deviceId.update({
      ...row(),
      stateJson: JSON.stringify({
        ...state(),
        stock: { ...state().stock, "alloy-sheet": 1, "pressure-seal": 1 },
        loads: {
          "alloy-sheet": [{ by: characterId, n: 1 }],
          "pressure-seal": [{ by: characterId, n: 1 }],
        },
        seen: {
          [characterId]:
            Number(harness.clock.now().microsSinceUnixEpoch / 1000n) -
            EXPERIENCE.awayMs -
            1000,
        },
      }),
    });
    const made = state().stock["patch-kit"];
    world.stepShipPowerTicks(140);
    expect(state().stock["patch-kit"]).toBe(made + 2);
    expect(db.characterProgress.characterId.find(characterId)).toEqual(paid);
  },
);
