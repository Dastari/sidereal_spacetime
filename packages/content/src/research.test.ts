import { expect, test } from "vitest";
import { inventoryDefinition } from "./inventory";
import { hasOrigin, itemSources } from "./item-sources";
import { uniqueQuality } from "./item-rolls";
import { BLUEPRINTS, canStudy, STUDY_BILL } from "./research";

test("every blueprint makes eight real pieces out of goods that somebody makes", () => {
  const pieces = BLUEPRINTS.flatMap((b) => b.pieces);
  expect(pieces).toHaveLength(40);
  for (const { definitionId, bill } of pieces) {
    expect(inventoryDefinition(definitionId).name).toBeTruthy();
    expect(uniqueQuality(definitionId)).toBeUndefined();
    for (const id of Object.keys({ ...bill, ...STUDY_BILL }))
      expect(hasOrigin({ id }), id).toBe(true);
    expect(JSON.stringify(itemSources({ id: definitionId }))).toContain(
      "research desk",
    );
  }
  expect(canStudy("wardrobe-epic-ridgeline-boots")).toBe(true);
  expect(canStudy("wardrobe-epic-ridgeline-back")).toBe(false);
  expect(canStudy("wardrobe-legend-longwatch-boots")).toBe(false);
});
