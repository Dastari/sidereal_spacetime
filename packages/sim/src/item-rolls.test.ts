import { QUALITY_ODDS } from "@sidereal/content/economy-private";
import { expect, test } from "vitest";
import {
  ITEM_QUALITIES,
  ITEM_STATS,
  LINE_SPREAD,
  markName,
  QUALITY_BUDGET,
  SLOT_SHARE,
  uniqueQuality,
  type ItemStat,
} from "@sidereal/content/item-rolls";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import {
  chainStep,
  gearFigures,
  readStatPoints,
  requiredLevel,
  rolledWeapon,
  rollItem,
  rollModel,
  rollQuality,
  uniqueItem,
} from "./item-rolls";

const MODELS = INVENTORY_DEFINITIONS.filter((d) => rollModel(d.id));
const total = (points: object) =>
  Object.values(points).reduce((a: number, b) => a + (b as number), 0);

test("every roll spends its whole budget on stats that fit the model", () => {
  expect(MODELS.length).toBeGreaterThan(500);
  let n = 0;
  for (const d of MODELS)
    for (const quality of ITEM_QUALITIES) {
      const level = 1 + (n % 60),
        m = rollModel(d.id)!;
      const roll = rollItem(`seed-${n++}`, d.id, level, "found", quality)!;
      const { main, lines, line } = QUALITY_BUDGET[quality];
      const base = SLOT_SHARE[m.slot]! * (50 + roll.itemLevel);
      const { [m.main]: first, ...rest } = roll.points;
      expect(roll.itemLevel).toBe(Math.max(m.firstLevel, level));
      expect(first).toBeCloseTo(base * main, 1);
      expect(Object.keys(rest)).toHaveLength(lines);
      expect(m.pool).toEqual(expect.arrayContaining(Object.keys(rest)));
      expect(Math.abs(total(rest) - base * lines * line)).toBeLessThan(0.05);
      const sizes = Object.values(rest) as number[];
      expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(
        (1 + LINE_SPREAD) / (1 - LINE_SPREAD) + 0.02,
      );
    }
});

test("better quality or level is never worse in the main stat or the whole budget", () => {
  const points = (level: number, quality: (typeof ITEM_QUALITIES)[number]) =>
    rollItem("s", "carbine", level, "found", quality)!.points;
  for (const level of [1, 25, 50, 60])
    ITEM_QUALITIES.slice(1).forEach((quality, i) => {
      const low = points(level, ITEM_QUALITIES[i]!),
        high = points(level, quality);
      expect(high.damage).toBeGreaterThan(low.damage!);
      expect(total(high)).toBeGreaterThan(total(low));
    });
  expect(points(50, "common").damage).toBeGreaterThan(
    points(1, "common").damage!,
  );
});

test("the best full set stays inside every limit, and no figure is above it", () => {
  const slots = [
    "chest",
    "legs",
    "helmet",
    "shoulders",
    "gloves",
    "boots",
    "belt",
  ];
  const best = slots.map((slot) => {
    const d = MODELS.find((m) => m.equipSlot === slot)!;
    return rollItem("best" + slot, d.id, 60, "found", "legendary")!;
  });
  best.push(rollItem("gun", "carbine", 60, "found", "legendary")!);
  const f = gearFigures([...best, ...best, ...best]);
  for (const stat of Object.keys(ITEM_STATS) as ItemStat[])
    expect(f[stat]).toBeLessThanOrEqual(ITEM_STATS[stat].limit);
  expect(f.health).toBe(20);
});

test("a seed always gives the same item, and the chain never repeats a seed", () => {
  const a = chainStep("", "item-1", 5n),
    b = chainStep(a.link, "item-1", 5n);
  expect(rollItem(a.seed, "carbine", 10, "found", QUALITY_ODDS.found)).toEqual(
    rollItem(a.seed, "carbine", 10, "found", QUALITY_ODDS.found),
  );
  expect(new Set([a.seed, a.link, b.seed, b.link]).size).toBe(4);
});

test("quality follows the odds, and crafting never makes a legendary", () => {
  const count = (source: "found" | "crafted") => {
    const n: Record<string, number> = {};
    for (let i = 0; i < 10_000; i++) {
      const q = rollQuality(i / 10_000, QUALITY_ODDS[source]);
      n[q] = (n[q] ?? 0) + 1;
    }
    return n;
  };
  expect(count("found")).toEqual({
    common: 6000,
    uncommon: 2600,
    rare: 1100,
    epic: 270,
    legendary: 30,
  });
  expect(count("crafted").legendary).toBeUndefined();
});

test("stacks, thrown charges and Uniques never roll; heavy armour rolls no armour", () => {
  for (const d of INVENTORY_DEFINITIONS)
    if ((d.maxStack ?? 1) > 1 || uniqueQuality(d.id))
      expect([d.id, rollModel(d.id)]).toEqual([d.id, undefined]);
  expect(rollModel("legend-br71-treeline")).toBeUndefined();
  expect(uniqueQuality("unique-federation-escarp")).toBe("epic");
  expect(rollModel("wardrobe-epic-kilnborn-chest")).toBeUndefined();
  expect(rollModel("wardrobe-epic-standfast-chest")).toMatchObject({
    firstLevel: 20,
  });
  expect(rollModel("wardrobe-epic-standfast-chest")!.pool).not.toContain(
    "armour",
  );
  expect(rollModel("wardrobe-epic-ridgeline-chest")!.pool).toContain("armour");
});

test("a rolled gun changes only what it says, and standard issue changes nothing", () => {
  const w = LAB_WEAPONS.carbine!;
  expect(rolledWeapon(w, undefined)).toBe(w);
  const better = rolledWeapon(w, {
    points: { damage: 40, reload: 30, magazine: 3 },
  });
  expect(better).toEqual({
    ...w,
    damage: 7.7,
    reloadMs: Math.round(w.reloadMs! * 0.9),
    capacity: w.capacity + w.shotCost,
  });
});

test("levels, names and stored points", () => {
  expect([requiredLevel(12), requiredLevel(60)]).toEqual([12, 50]);
  expect(markName("Anvil weight pack (superior)")).toBe(
    "Anvil weight pack Mk 4",
  );
  expect(markName("Kilnborn helmet")).toBe("Kilnborn helmet");
  expect(
    INVENTORY_DEFINITIONS.filter((d) =>
      /\((un)?common|rare|superior\)/.test(d.name),
    ),
  ).toEqual([]);
  expect(readStatPoints('{"damage":4,"speed":9,"health":"x"}')).toEqual({
    damage: 4,
  });
  expect(readStatPoints("nonsense")).toEqual({});
});

test("every Unique gun and piece has fixed stats of its own quality", () => {
  const uniques = INVENTORY_DEFINITIONS.filter((d) => uniqueQuality(d.id));
  expect(uniques.length).toBeGreaterThan(16);
  for (const { id } of uniques) {
    const item = uniqueItem(id, 30, "found")!;
    expect([id, item?.quality]).toEqual([id, uniqueQuality(id)]);
    expect(uniqueItem(id, 30, "found")).toEqual(item);
    expect(rollItem("s", id, 30, "found", QUALITY_ODDS.found)).toBeUndefined();
  }
  expect(uniqueItem("carbine", 30, "found")).toBeUndefined();
});

test("a keepsake pays for its power with a secondary line", () => {
  const gun = uniqueItem("legend-house-edge", 30, "found")!;
  expect(Object.keys(gun.points)).toHaveLength(
    QUALITY_BUDGET[gun.quality].lines,
  );
  expect(gun.points.damage).toBeGreaterThan(0);
});
