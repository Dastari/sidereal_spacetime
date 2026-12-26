import { buildHandheldDisplayPolicy } from "@sidereal/sim/inventory-slot-policy";
import { expect, test } from "vitest";
import {
  ammoHandling,
  cargoFailure,
  moveCargoBatch,
  moveScopedCargo,
  planCargoMove,
  planCargoEquip,
  usesScopedCargo,
  usesScopedContainers,
  type CargoRead,
} from "./scoped-cargo";
const box = (id: string, carried = false) => ({
  id,
  name: id,
  parentItemId: "",
  kind: "grid" as const,
  width: 8,
  height: 8,
  maxMassKg: 500,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
  carried,
});
const fixture = (): CargoRead => ({
  pocketsId: "pockets",
  inventory: {
    revision: "9",
    carryLimitKg: 32,
    carriedMassKg: 1,
    hotbar: [],
    containers: [box("pockets", true), box("cargo"), box("private")],
    items: [
      {
        id: "gun",
        definitionId: "compact-pistol",
        containerId: "pockets",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
      },
    ],
  },
  items: [],
  containers: [{ id: "cargo", parentItemId: "", revision: 3n }],
  carried: [
    { id: "pockets", kind: "container", revision: 4n },
    { id: "gun", kind: "item", revision: 5n },
  ],
});
test("drag carries exact independent revisions and placement, no client actor/position fields", () => {
  const s = fixture(),
    p = planCargoMove(s, "gun", "cargo", {
      itemId: "gun",
      containerId: "cargo",
      x: 2,
      y: 3,
      rotated: true,
    });
  expect(p).toEqual({
    itemId: "gun",
    expectedItemRevision: 5n,
    sourceContainerId: "pockets",
    expectedSourceRevision: 4n,
    destinationContainerId: "cargo",
    expectedDestinationRevision: 3n,
    expectedCharacterRevision: 9n,
    x: 2,
    y: 3,
    rotated: true,
  });
  expect(usesScopedCargo(s, "gun", "cargo")).toBe(true);
  expect(usesScopedCargo(s, "gun", "private")).toBe(false);
});
test("auto retrieval proposes supported carried grid, excludes unrelated private roots", () => {
  const s = fixture();
  s.inventory.items[0].containerId = "cargo";
  s.items = [{ id: "gun", revision: 8n }];
  // Invalid/unrelated private content must not poison this carried+cargo move.
  s.inventory.items.push({
    id: "unrelated",
    definitionId: "unknown-private-item",
    containerId: "private",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
  });
  expect(planCargoMove(s, "gun", "").destinationContainerId).toBe("pockets");
});
test("lost access and equipped items fail before calling authority, no stale UUID fallback", () => {
  const s = fixture();
  s.containers = [];
  expect(() => planCargoMove(s, "gun", "cargo")).toThrow(
    "Storage access changed",
  );
  const held = fixture();
  held.inventory.items[0].containerId = "";
  held.inventory.items[0].equipmentSlot = "back";
  expect(() => planCargoMove(held, "gun", "cargo")).toThrow("Stow");
});
test("a gun in the hands goes straight into storage, from the pockets as the server counts it", () => {
  const held = fixture();
  held.inventory.items[0].containerId = "";
  held.inventory.items[0].equipmentSlot = "hand";
  expect(planCargoMove(held, "gun", "cargo")).toMatchObject({
    itemId: "gun",
    sourceContainerId: "pockets",
    expectedSourceRevision: 4n,
    destinationContainerId: "cargo",
    expectedDestinationRevision: 3n,
  });
});

test("locker equip pins the three revisions without choosing where to put the displaced pack", () => {
  const s = fixture();
  expect(planCargoEquip(s, "gun")).toBeUndefined();
  s.inventory.items.push({
    ...s.inventory.items[0],
    definitionId: "wardrobe-suit-pack",
    id: "jet",
    containerId: "cargo",
  });
  s.items.push({ id: "jet", revision: 8n });
  expect(planCargoEquip(s, "jet")).toEqual({
    itemId: "jet",
    expectedItemRevision: 8n,
    sourceContainerId: "cargo",
    expectedSourceRevision: 3n,
    expectedCharacterRevision: 9n,
  });
  s.containers = [];
  expect(() => planCargoEquip(s, "jet")).toThrow("Storage changed");
});

test("stale locker IDs cannot fall back to personal storage and auto-stow still works", () => {
  const s = fixture();
  expect(usesScopedCargo(s, "gun", "")).toBe(false);
  expect(() => usesScopedCargo(s, "gone", "pockets")).toThrow("access changed");
  expect(() => usesScopedCargo(s, "gun", "gone")).toThrow("access changed");
  expect(usesScopedContainers(s, "cargo")).toBe(true);
  expect(usesScopedContainers(s, "pockets", "private")).toBe(false);
  expect(() => usesScopedContainers(s, "gone")).toThrow("access changed");
  expect(() => usesScopedContainers(s, "cargo", "gone")).toThrow(
    "access changed",
  );
});

test("a batch stops instead of following the second item into another locker", async () => {
  const s = fixture();
  const first = { ...s.inventory.items[0], containerId: "cargo", revision: 5n };
  const second = { ...first, id: "second", x: 4 };
  const rows = <T>(list: T[]) => ({ iter: () => list.values() });
  const calls: string[] = [];
  const c = {
    isActive: true,
    db: {
      ownInventoryState: rows([
        { revision: 9n, pocketsId: s.pocketsId, carryLimitKg: 32 },
      ]),
      ownInventoryHotbar: rows([]),
      ownInventoryContainers: rows([s.inventory.containers[0]]),
      ownInventoryItems: rows([]),
      ownReachableCargoItems: rows([first, second]),
      ownShipCargoContainers: rows([]),
      ownReachableCargoSlotPolicies: rows([]),
      ownEvaBody: { iter: () => [].values() },
      ownReachableCargoContainers: rows([
        { ...box("cargo"), revision: 3n },
        { ...box("other"), revision: 6n },
      ]),
      ownCarriedInventoryRevisions: rows(s.carried),
    },
    reducers: {
      transferScopedCargoItem: async ({ itemId }: { itemId: string }) => {
        calls.push(itemId);
        first.revision++;
        second.containerId = "other";
        second.revision++;
      },
    },
  };
  await expect(
    moveCargoBatch(
      c as unknown as Parameters<typeof moveCargoBatch>[0],
      "cargo",
      "",
    ),
  ).rejects.toThrow(
    "1 of 2 items transferred. Item left the selected container",
  );
  expect(calls).toEqual(["gun"]);
});

test("taking everything skips what does not fit and says what stayed", async () => {
  const batch = async (names: string[]) => {
    const s = fixture();
    const pockets = { ...box("pockets", true), width: 2, height: 2 };
    const loot = names.map((definitionId, i) => ({
      ...s.inventory.items[0],
      id: "loot-" + i,
      definitionId,
      containerId: "cargo",
      x: 0,
      y: i * 2,
      revision: 1n,
    }));
    const taken: string[] = [];
    const list = <T>(read: () => T[]) => ({ iter: () => read().values() });
    const inside = (id: string) => loot.filter((i) => i.containerId === id);
    const c = {
      isActive: true,
      db: {
        ownInventoryState: list(() => [
          { revision: 9n, pocketsId: "pockets", carryLimitKg: 32 },
        ]),
        ownInventoryHotbar: list(() => []),
        ownInventoryContainers: list(() => [pockets]),
        ownInventoryItems: list(() => inside("pockets")),
        ownReachableCargoItems: list(() => inside("cargo")),
        ownShipCargoContainers: list(() => []),
        ownReachableCargoSlotPolicies: list(() => []),
        ownEvaBody: { iter: () => [].values() },
        ownReachableCargoContainers: list(() => [
          { ...box("cargo"), revision: 3n },
        ]),
        ownCarriedInventoryRevisions: list(() => [
          ...s.carried,
          ...inside("pockets").map((i) => ({ ...i, kind: "item" })),
        ]),
      },
      reducers: {
        transferScopedCargoItem: async (move: { itemId: string }) => {
          const item = loot.find((i) => i.id === move.itemId)!;
          Object.assign(item, move, { containerId: "pockets", revision: 2n });
          taken.push(item.definitionId);
        },
      },
    };
    const error = await moveCargoBatch(
      c as unknown as Parameters<typeof moveCargoBatch>[0],
      "cargo",
      "",
    ).then(
      () => "",
      (e: Error) => e.message,
    );
    return { taken, error };
  };
  // The rifle comes first and is larger than the pockets.
  expect(await batch(["rifle", "power-cell"])).toEqual({
    taken: ["power-cell"],
    error: "1 of 2 items transferred. No room for the other 1, or too heavy.",
  });
  expect(await batch(["power-cell"])).toEqual({
    taken: ["power-cell"],
    error: "",
  });
  const none = await batch(["rifle"]);
  expect(none.taken).toEqual([]);
  expect(none.error).toContain("None of these items fit");
});

test("a confirmed stow stops waiting once the destination leaves the actor view", async () => {
  const s = fixture();
  const rows = <T>(list: T[]) => ({ iter: () => list.values() });
  let calls = 0;
  const c = {
    isActive: true,
    db: {
      ownInventoryState: rows([
        { revision: 9n, pocketsId: s.pocketsId, carryLimitKg: 32 },
      ]),
      ownInventoryHotbar: rows([]),
      ownInventoryContainers: rows([s.inventory.containers[0]]),
      ownInventoryItems: rows(s.inventory.items),
      ownReachableCargoItems: rows([]),
      ownShipCargoContainers: rows([]),
      ownReachableCargoSlotPolicies: rows([]),
      ownEvaBody: { iter: () => [].values() },
      ownReachableCargoContainers: rows(s.containers),
      ownCarriedInventoryRevisions: rows(s.carried),
    },
    reducers: {
      transferScopedCargoItem: async () => {
        calls++;
        s.inventory.items.length = 0;
        s.containers.length = 0;
        s.carried.length = 0;
      },
    },
  };
  await moveScopedCargo(
    c as unknown as Parameters<typeof moveScopedCargo>[0],
    "gun",
    "cargo",
    { itemId: "gun", containerId: "cargo", x: 3, y: 4, rotated: true },
  );
  expect(calls).toBe(1);
}, 1500);

test("a lost shared-loot race explains the changed view without asking for a reload", () => {
  const shown = cargoFailure(
    "SenderError: revision-conflict: Inventory changed; refresh before retrying",
  );
  expect(shown).toBe(
    "Inventory changed. Check the current items before trying again.",
  );
  expect(cargoFailure(new Error("missing-item: item missing"))).toBe(shown);
  expect(cargoFailure(new Error("grant-denied: revoked"))).toContain(
    "no longer available",
  );
  expect(
    cargoFailure("SenderError: grant-denied: Only station staff can load this"),
  ).toBe("Only station staff can load this");
  expect(cargoFailure(new Error("out-of-reach: unavailable"))).toContain(
    "Move closer",
  );
  expect(cargoFailure(new Error("1 of 2 items transferred. " + shown))).toBe(
    "1 of 2 items transferred. " + shown,
  );
  expect(cargoFailure(new Error("Other operation failed"))).toBe(
    "Other operation failed",
  );
  // Players never see the name of an error type.
  expect(cargoFailure("SenderError: Missile target unavailable")).toBe(
    "Missile target unavailable",
  );
  expect(
    cargoFailure("UnknownCallResultError: Connection lost before the call"),
  ).toMatch(/^The connection was lost\./);
});

function display() {
  const s = fixture();
  const { width, height, policy } = buildHandheldDisplayPolicy("display-case");
  Object.assign(s.inventory.containers[1], {
    width,
    height,
    slotPolicy: policy,
  });
  const incoming = s.inventory.items[0];
  incoming.definitionId = "scanner";
  s.inventory.items.push({ ...incoming, containerId: "cargo", id: "stored" });
  s.items.push({ id: "stored", revision: 8n });
  return s;
}
test("quick transfer skips spare cells in occupied compartments, preserving the revision contract", () => {
  const s = display();
  expect(planCargoMove(s, "gun", "cargo")).toEqual({
    itemId: "gun",
    expectedItemRevision: 5n,
    sourceContainerId: "pockets",
    expectedSourceRevision: 4n,
    destinationContainerId: "cargo",
    expectedDestinationRevision: 3n,
    expectedCharacterRevision: 9n,
    x: 0,
    y: 2,
    rotated: false,
  });
  expect(planCargoMove(s, "stored", "")).toMatchObject({
    destinationContainerId: "pockets",
    expectedItemRevision: 8n,
  });
  const next = { ...s.inventory.items[1], id: "next", y: 2 };
  s.inventory.items.push(next, { ...next, id: "final", y: 4 });
  expect(() => planCargoMove(s, "gun", "cargo")).toThrow("one item");
});
test("direct drops cannot drift to a different bay, straddle bays, or smuggle nested storage", () => {
  const s = display();
  const move = {
    itemId: "gun",
    containerId: "cargo",
    x: 2,
    y: 0,
    rotated: false,
  };
  const drop = (overrides: Partial<typeof move> = {}) =>
    planCargoMove(s, "gun", "cargo", { ...move, ...overrides });
  expect(() => drop()).toThrow("one item");
  expect(() => drop({ y: 1 })).toThrow("entirely inside");
  expect(() => drop({ containerId: "pockets" })).toThrow("selection changed");
  expect(drop({ x: 0, y: 4 })).toMatchObject({ x: 0, y: 4 });
  s.inventory.containers.push({ ...box("inner", true), parentItemId: "gun" });
  expect(() => drop({ y: 2 })).toThrow("does not fit");
});
test("invalid, unsupported and overweight stocking proposals stop before submission", () => {
  const s = display();
  const plan = () => planCargoMove(s, "gun", "cargo");
  const dest = s.inventory.containers[1];
  dest.maxMassKg = 0.6;
  expect(plan).toThrow(/mass|weight|load/i);
  dest.maxMassKg = 40;
  s.inventory.items[0].quantity = 2;
  expect(plan).toThrow("one item");
  s.inventory.items[0].quantity = 1;
  s.inventory.items[0].definitionId = "field-pack";
  expect(plan).toThrow("does not fit");
  dest.slotPolicy = null;
  expect(plan).toThrow("layout unavailable");
  expect(cargoFailure("SenderError: slot-capacity: denied")).toMatch(
    /one item/,
  );
});

test("a missile slides home only at a launcher, and a crate has distinct in and out movements", () => {
  const { inventory } = fixture();
  const item = inventory.items[0],
    hold = inventory.containers[1];
  item.definitionId = "ship-ammo-missile-std";
  hold.placementId = "ship:inside:mag/ammo";
  const move = (to: string) => ammoHandling(inventory, item.id, to);
  expect(move("cargo")).toBe("missile-take");
  hold.placementId = "ship:outside:pod/ammo";
  expect(move("cargo")).toBe("missile-load");
  item.definitionId = "ship-ammo-ac-30mm";
  expect(move("cargo")).toBe("box-in");
  item.containerId = "cargo";
  expect(move("cargo")).toBeUndefined();
  expect(move("pockets")).toBe("box-out");
});
