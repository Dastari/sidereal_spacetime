import { expect, test } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { readObjectTip } from "./object-tip";
import { moveCargoBatch, moveScopedCargo } from "./scoped-cargo";
import { pullIn, salvageTips } from "./salvage";

const ship = { x: 1000, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
const body = { characterId: "me", x: 1000, y: 0 };
const pile = (x: number) => ({
  id: "wreck",
  containerId: "hold",
  sourceName: "Wren Wreck",
  shipId: "",
  x,
  y: 0,
  revision: 1n,
});

test("a pile is pulled in from afar and opened from near by, on the one key there is in space", () => {
  const key = (x: number, held?: string) => {
    const tip = readObjectTip({
      near: salvageTips({ ship, body, piles: [pile(x)], held }),
      object: () => undefined,
      actor: { pose: "space" },
      at: { x: 0, y: 0 },
      facing: 0,
    });
    return tip?.rows.find((row) => row.key === "E")?.label;
  };
  expect(key(1013)).toBeUndefined();
  expect(key(1010)).toBe("Pull it in");
  expect(key(1010, "wreck")).toBe("Let go");
  expect(key(1005)).toBe("Open");
});

/** A server that holds a wreck with two medkits beside a suit with a pack. */
function world(at: number) {
  const calls: [string, Record<string, unknown>][] = [],
    row = pile(at),
    loot = ["one", "two"].map((id, x) => ({
      id,
      containerId: "hold",
      definitionId: "medkit",
      x: x * 2,
      y: 0,
      rotated: false,
      quantity: 1,
    })),
    own: ((typeof loot)[number] & { equipmentSlot: string })[] = [],
    table = (rows: unknown[]) => ({ iter: () => rows[Symbol.iterator]() }),
    tables: Record<string, unknown[]> = {
      ownEvaBody: [body],
      visibleSalvageContainers: [row],
      visibleSalvageItems: loot,
      ownInventoryItems: own,
      ownInventoryState: [
        { revision: 1n, pocketsId: "pockets", carryLimitKg: 32 },
      ],
      ownInventoryContainers: [
        {
          id: "pockets",
          name: "Pockets",
          parentItemId: "",
          kind: "grid",
          width: 8,
          height: 8,
          maxMassKg: 32,
          carried: true,
        },
      ],
      ownCarriedInventoryRevisions: [
        { id: "pockets", kind: "container", revision: 1n },
      ],
    };
  const reducers = new Proxy(
    {},
    {
      get: (_, name: string) => async (args: Record<string, unknown>) => {
        calls.push([name, args]);
        if (name !== "lootSalvageItem") return;
        if (args.expectedRevision !== row.revision) throw Error("conflict");
        row.revision++;
        const [item] = loot.splice(
          loot.findIndex(({ id }) => id === args.itemId),
          1,
        );
        own.push({ ...item!, containerId: "pockets", equipmentSlot: "" });
      },
    },
  );
  const db = new Proxy(
    {},
    { get: (_, key: string) => table(tables[key] ?? []) },
  );
  return {
    calls,
    c: { db, reducers, isActive: true } as unknown as DbConnection,
  };
}

test("everything is taken out one after the other, and nothing goes in", async () => {
  const { c, calls } = world(1003);
  await moveCargoBatch(c, "hold", "");
  expect(
    calls.map(([name, a]) => [name, a.itemId, a.expectedRevision]),
  ).toEqual([
    ["lootSalvageItem", "one", 1n],
    ["lootSalvageItem", "two", 2n],
  ]);
  await expect(moveScopedCargo(c, "one", "hold")).rejects.toThrow(
    "only be taken",
  );
});

test("the beam brings a pile to where it can be opened", async () => {
  const { c, calls } = world(1010);
  await pullIn(c, "wreck");
  expect(calls.map(([name]) => name)).toEqual([
    "engageTractorBeam",
    "updateTractorTarget",
  ]);
  expect(calls[1]![1]).toMatchObject({ holdX: 1002.5, expectedRevision: 1n });
});
