import { describe, expect, it } from "vitest";
import {
  SALVAGE_LIMITS,
  choosePickupDrone,
  isSalvageKind,
  isSalvageReachable,
  parseLootTableJson,
  rollLootTable,
  type LootTableDocument,
} from "./salvage";

describe("salvage sim helpers", () => {
  it("defines salvage limits and kinds", () => {
    expect(SALVAGE_LIMITS.corpseTtlSeconds).toBe(1800);
    expect(SALVAGE_LIMITS.shipWreckTtlSeconds).toBe(3600);
    expect(SALVAGE_LIMITS.maxReachAboardM).toBe(3.5);
    expect(SALVAGE_LIMITS.maxReachEvaM).toBe(6);
    expect(SALVAGE_LIMITS.maxItemsPerSalvage).toBe(64);
    expect(isSalvageKind("corpse")).toBe(true);
    expect(isSalvageKind("ship_wreck")).toBe(true);
    expect(isSalvageKind("asteroid")).toBe(false);
  });

  it("deterministically rolls loot tables from a server seed", () => {
    const table: LootTableDocument = {
      name: "Wreck Salvage",
      rolls: 6,
      emptyWeight: 1,
      entries: [
        { itemId: "medkit", weight: 3, minQuantity: 1, maxQuantity: 2 },
        { itemId: "wrench", weight: 2, minQuantity: 1, maxQuantity: 1 },
        { itemId: "flashlight", weight: 4, minQuantity: 1, maxQuantity: 3 },
      ],
    };

    const a = rollLootTable("server-seed-0001", table);
    const b = rollLootTable("server-seed-0001", table);
    const c = rollLootTable("server-seed-0002", table);

    expect(a).toEqual(b);
    expect(a.length).toBeLessThanOrEqual(6);
    for (const item of a) {
      const def = table.entries.find((e) => e.itemId === item.itemId);
      expect(def).toBeDefined();
      expect(item.quantity).toBeGreaterThanOrEqual(def!.minQuantity);
      expect(item.quantity).toBeLessThanOrEqual(def!.maxQuantity);
    }

    // Distinct seeds produce distinct rolls across repeated evaluations.
    const serialized = new Set<string>();
    for (let i = 0; i < 12; i++) {
      serialized.add(JSON.stringify(rollLootTable(`seed-${i}`, table)));
    }
    expect(serialized.size).toBeGreaterThan(1);
    expect(JSON.stringify(a) !== JSON.stringify(c) || serialized.size > 1).toBe(
      true,
    );
  });

  it("accepts raw entries array and respects emptyWeight and maxItems", () => {
    const raw = rollLootTable("raw-seed", [
      { itemId: "medkit", weight: 5, minQuantity: 2, maxQuantity: 4 },
    ]);
    expect(raw).toHaveLength(1);
    expect(raw[0]!.itemId).toBe("medkit");
    expect(raw[0]!.quantity).toBeGreaterThanOrEqual(2);
    expect(raw[0]!.quantity).toBeLessThanOrEqual(4);

    const capped = rollLootTable(
      "cap-seed",
      [{ itemId: "medkit", weight: 10, minQuantity: 1, maxQuantity: 1 }],
      { rolls: 8, maxItems: 3 },
    );
    expect(capped).toHaveLength(3);
  });

  it("parses and validates LOOT_TABLE_KIND JSON", () => {
    const parsed = parseLootTableJson(
      JSON.stringify({
        name: "Freighter Wreck",
        rolls: 3,
        emptyWeight: 0.5,
        entries: [
          { itemId: "medkit", weight: 2, minQuantity: 1, maxQuantity: 2 },
        ],
      }),
    );
    expect(parsed.rolls).toBe(3);
    expect(parsed.entries).toHaveLength(1);

    expect(() => parseLootTableJson("not-json")).toThrow(/JSON/i);
    expect(() =>
      parseLootTableJson(
        JSON.stringify({ rolls: 0, emptyWeight: 0, entries: [] }),
      ),
    ).toThrow(/rolls/i);
    expect(() =>
      parseLootTableJson(
        JSON.stringify({
          rolls: 1,
          emptyWeight: 0,
          entries: [{ itemId: "x", weight: 1, minQuantity: 5, maxQuantity: 2 }],
        }),
      ),
    ).toThrow(/quantity/i);
    expect(() => rollLootTable("", [])).toThrow(/seed/i);
  });

  it("evaluates aboard vs EVA reachability", () => {
    expect(isSalvageReachable({ x: 0, y: 0 }, { x: 3.5, y: 0 }, false)).toBe(
      true,
    );
    expect(isSalvageReachable({ x: 0, y: 0 }, { x: 3.6, y: 0 }, false)).toBe(
      false,
    );
    expect(isSalvageReachable({ x: 0, y: 0 }, { x: 6, y: 0 }, true)).toBe(true);
    expect(isSalvageReachable({ x: 0, y: 0 }, { x: 6.1, y: 0 }, true)).toBe(
      false,
    );
    expect(
      isSalvageReachable({ x: Number.NaN, y: 0 }, { x: 0, y: 0 }, false),
    ).toBe(false);
  });
});

it("assigns the earliest complete pickup, including repeat trips and deterministic ties", () => {
  const fast = {
    mountId: "a",
    slot: 1,
    loadItems: 1,
    startMicros: 100n,
    returnMicros: 110n,
  };
  const hauler = {
    ...fast,
    mountId: "b",
    slot: 0,
    loadItems: 4,
    returnMicros: 113n,
  };
  const same = { ...fast, slot: 0 };
  expect(choosePickupDrone([], 4)).toBeUndefined();
  expect(choosePickupDrone([hauler, fast], 1)).toBe(fast);
  expect(choosePickupDrone([fast, hauler], 4)).toBe(hauler);
  expect(choosePickupDrone([fast, same], 1)).toBe(same);
  expect(choosePickupDrone([same, fast], 1)).toBe(same);
});
