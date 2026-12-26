import { inventoryDefinition } from "@sidereal/content/inventory";
import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { rollModel, uniqueModel } from "@sidereal/content/roll-models";
import {
  WARSHIP_GEAR_SHARE,
  WARSHIP_LOOT_LEVEL,
  fieldFindLootTable,
  fieldFindScrapBill,
  miningChunkDurationMicros,
  miningLasers,
  miningPiecePosition,
  veinAppearanceForMaterial,
  warshipLootTable,
} from "./mining";
import { rollLootTable } from "./salvage";

test("miningLasers extracts installed mining-laser mounts from real ship prefabs and scales cut time", () => {
  const shard = prefabById("cry.m.shard-plan")!;
  const mule = prefabById("ind.m.mule-plan")!;
  const shardLasers = miningLasers(shard);
  const muleLasers = miningLasers(mule);
  expect(shardLasers.length).toBeGreaterThanOrEqual(1);
  expect(muleLasers.length).toBeGreaterThanOrEqual(2);
  expect(shardLasers[0]!.rangeM).toBe(120);
  expect(muleLasers[0]!.rangeM).toBe(200);

  // Larger mining laser cuts faster than small laser for identical ore mass.
  const smDur = miningChunkDurationMicros(shardLasers[0]!.rateKgPerS, 1.5, 5);
  const mdDur = miningChunkDurationMicros(muleLasers[0]!.rateKgPerS, 1.5, 5);
  expect(mdDur).toBeLessThan(smDur);
});

test("vein appearances, floating piece clearance, scrap bills, and loot crate pools stay bounded", () => {
  expect(veinAppearanceForMaterial("iron-ore")).toBe("iron");
  expect(veinAppearanceForMaterial("copper-ore")).toBe("copper");
  expect(veinAppearanceForMaterial("water-ice")).toBe("ice");
  expect(veinAppearanceForMaterial("phase-quartz")).toBe("crystal");
  expect(veinAppearanceForMaterial("titanium-ore")).toBe("titanium");
  expect(veinAppearanceForMaterial("silica")).toBe("silica");
  expect(veinAppearanceForMaterial("carbonaceous-rock")).toBe("carbon");

  const pos = miningPiecePosition(
    { x: 100, y: 200, radius: 12 },
    { x: 150, y: 200 },
    0,
  );
  expect(Math.hypot(pos.x - 100, pos.y - 200)).toBeGreaterThan(15);

  const scrap = fieldFindScrapBill("scrap", "common", 5, "rock-1");
  const wreck = fieldFindScrapBill("wreck", "epic", 30, "rock-1");
  expect(wreck.bill["alloy-sheet"]!).toBeGreaterThan(
    scrap.bill["alloy-sheet"]!,
  );
  expect(wreck.bill.glass).toBeGreaterThan(0);
  // A material nobody can hold would be lost without a word.
  for (const id of Object.keys(wreck.bill))
    expect(inventoryDefinition(id), id).toBeDefined();

  const table = fieldFindLootTable(15, "rare");
  expect(table.entries.length).toBeGreaterThan(0);
  for (const entry of table.entries) {
    expect(uniqueModel(entry.itemId)).toBeUndefined();
  }
  // Many crates together hold the shapes no shop sells, but no first model and no duty clothes.
  const held = Array.from({ length: 60 }, (_, i) =>
    fieldFindLootTable(60, "common", String(i)).entries.map((e) => e.itemId),
  ).flat();
  expect(held).toContain("wardrobe-armor-chest-sapper-superior");
  expect(held).toContain("wardrobe-epic-ridgeline-chest");
  expect(
    held.filter((id) =>
      /^(crew-|wardrobe-t[12]-|carbine$)|-security$/.test(id),
    ),
  ).toEqual([]);
});

test("personal gear lies only in some wrecks of computer-flown warships, and is of their level", () => {
  let found = 0;
  for (let i = 0; i < 2_000; i++) {
    const drops = rollLootTable(`wreck-${i}`, warshipLootTable(`ship-${i}`));
    expect(drops.length).toBeLessThanOrEqual(1);
    for (const { itemId } of drops)
      expect(rollModel(itemId)!.firstLevel).toBeLessThanOrEqual(
        WARSHIP_LOOT_LEVEL,
      );
    found += drops.length;
  }
  expect(found / 2_000).toBeGreaterThan(WARSHIP_GEAR_SHARE - 0.04);
  expect(found / 2_000).toBeLessThan(WARSHIP_GEAR_SHARE + 0.04);
});
