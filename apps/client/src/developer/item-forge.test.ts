import { expect, test } from "vitest";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { ITEM_QUALITIES, type ItemStat } from "@sidereal/content/item-rolls";
import { rollModel, rollModelOf } from "@sidereal/content/roll-models";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import { drawItem, rollBudget } from "@sidereal/sim/item-rolls";
import { besideOthers, createItemForge, iconPlaces } from "./item-forge";

const pistol = INVENTORY_DEFINITIONS.find((d) => d.id === "pistol")!;

test("the points shown are the points a copy really gets", () => {
  const m = rollModel("pistol")!;
  for (const quality of ITEM_QUALITIES)
    for (const level of [1, 17, 60]) {
      const b = rollBudget(m, level, quality);
      for (let i = 0; i < 40; i++) {
        const { points } = drawItem(m, `t${i}`, level, "found", quality);
        const { [m.main]: main, ...lines } = points;
        expect(main).toBe(b.main);
        const values = Object.values(lines) as number[];
        expect(values).toHaveLength(b.lines);
        for (const v of values) {
          expect(v).toBeGreaterThanOrEqual(b.linePoints[0] - 0.01);
          expect(v).toBeLessThanOrEqual(b.linePoints[1] + 0.01);
        }
        expect(
          Object.values(points).reduce((a: number, v) => a + (v ?? 0), 0),
        ).toBeCloseTo(b.spent, 1);
      }
    }
});

test("a draft that nobody has published can be looked at with its stats", () => {
  const draft = { ...pistol, id: "not-yet-there" };
  expect(rollModel(draft.id)).toBeUndefined();
  const pool = rollModelOf(draft, {
    ...LAB_WEAPONS.pistol!,
    reloadMs: 0,
  })!.pool;
  expect(pool).not.toContain("reload" satisfies ItemStat);
  const forge = createItemForge({ invalidate() {} });
  const first = forge.copy(draft, LAB_WEAPONS.pistol);
  expect(first).toEqual(forge.copy(draft, LAB_WEAPONS.pistol));
  forge.another();
  expect(forge.copy(draft, LAB_WEAPONS.pistol)).not.toEqual(first);
});

test("a weapon stronger than every other of its kind is pointed out", () => {
  const w = LAB_WEAPONS.pistol!;
  expect(besideOthers("pistol", w)!.warning).toBeUndefined();
  expect(besideOthers("pistol", { ...w, damage: 900 })!.warning).toContain(
    "more damage",
  );
});

test("the icon stays inside its frame at any width", () => {
  for (const w of [240, 520])
    for (const d of INVENTORY_DEFINITIONS)
      for (const { box } of iconPlaces(d, { x: 10, y: 5, w, h: 200 })) {
        expect(box.x).toBeGreaterThanOrEqual(10);
        expect(box.x + box.w).toBeLessThanOrEqual(10 + w);
        expect(box.y + box.h).toBeLessThanOrEqual(205);
      }
});
