import { expect, test } from "vitest";
import { gunSkins, isGunLook } from "@sidereal/content/gun-looks";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";

const GUN = "escarp-ballistic";

test(
  "the server gives a new gun a mark and a skin, an operator can change them, and others see only the look",
  { timeout: 30_000 },
  () => {
    const world = createWorldTestContext();
    world.configureStarterPrefab(FED_WREN_PIN);
    const alice = world.connectDevPlayer("alice-looks");
    const { characterId } = world.enterPlayer(alice, "Alice");
    const db = world.harness.db;
    let operation = 0;
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorIssueRolledItem(ctx, {
        operationId: "issue-looks",
        dryRun: false,
        characterId,
        definitionId: GUN,
        itemLevel: 1,
        quality: "",
      }),
    );
    const row = () => [...db.itemRoll.iter()][0]!;
    const drawn = row(),
      stats = drawn.statsJson;
    expect(drawn.mark).toBeGreaterThan(0);
    expect(isGunLook(GUN, drawn)).toBe(true);

    const set = (
      mark: number,
      skin: string,
      { dryRun = false, auth = world.operatorAuth } = {},
    ) => {
      const operationId = `set-look-${operation++}`;
      world.harness.withReducerTx(auth, (ctx) =>
        worldModule.operatorSetItemLook(ctx, {
          operationId,
          dryRun,
          itemId: drawn.itemId,
          mark,
          skin,
        }),
      );
    };
    expect(() => set(1, "", { auth: alice.auth })).toThrow(/operator/i);
    expect(gunSkins(GUN)).not.toContain("riftjack");
    expect(() => set(1, "riftjack")).toThrow(/no such/);
    expect(() => set(5, "")).toThrow(/no such/);
    set(2, "aurelian", { dryRun: true });
    expect(row()).toEqual(drawn);
    set(2, "aurelian");
    expect(row()).toEqual({ ...drawn, mark: 2, skin: "aurelian" });
    expect(row().statsJson).toBe(stats);
    // Looks are outside what the seed is checked for.
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.operatorCheckItemRolls(ctx, {}),
    );
    expect(
      worldModule.ownItemRolls(world.harness.viewContext(alice.auth))[0],
    ).toMatchObject({ mark: 2, skin: "aurelian" });

    const worn = () =>
      worldModule.ownRosterEquipment(world.harness.viewContext(alice.auth))[0]!
        .equipmentJson;
    expect(worn()).not.toContain("hand:look");
    const { revision } = db.inventoryState.characterId.find(characterId)!;
    world.harness.withReducerTx(alice.auth, (ctx) =>
      worldModule.equipInventoryItem(ctx, {
        itemId: drawn.itemId,
        expectedRevision: revision,
        operationId: "hold-look",
      }),
    );
    expect(JSON.parse(worn())).toMatchObject({
      hand: GUN,
      "hand:look": "2.aurelian",
    });
    expect(worn()).not.toContain(drawn.itemId);
    // Drawn as it always was, a gun sends nothing more.
    set(3, "");
    expect(worn()).not.toContain("hand:look");
  },
);
