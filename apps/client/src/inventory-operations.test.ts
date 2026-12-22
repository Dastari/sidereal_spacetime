import { afterEach, expect, it, vi } from "vitest";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { setItemPresentationSource } from "@sidereal/content/item-presentation";
import { LAB_WEAPONS } from "@sidereal/content/weapons";
import type { DbConnection } from "@sidereal/net";
import { openInventoryOperations } from "./inventory-operations";
import type { OwnMedkitRow } from "./medkit-use";

afterEach(() => setItemPresentationSource(null));
const grid = {
  id: "pockets",
  name: "Pockets",
  carried: true,
  width: 8,
  height: 6,
  kind: "grid",
  maxMassKg: 50,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
  parentItemId: "",
  placementId: "",
};
const item = (id: string, definitionId: string, x = 0, quantity = 1) => ({
  id,
  definitionId,
  containerId: "pockets",
  equipmentSlot: "",
  x,
  y: 0,
  rotated: false,
  quantity,
});
const tank = (id: string, amountLitres = 2, liquidType = "fuel") => ({
  ...grid,
  id,
  name: id,
  kind: "liquid",
  amountLitres,
  liquidType,
  capacityLitres: 5,
  width: 0,
  height: 0,
});
const ground = {
  id: "drop",
  definitionId: "medkit",
  quantity: 1,
  containerId: "ground",
  containerRevision: 13n,
  reachable: true,
};
const pin = (itemId: string, itemRevision = 2n) => ({
  itemId,
  definitionId: "power-cell",
  itemRevision,
  weaponRevision: 0n,
});
function setup(
  initialSupplyId?: Parameters<typeof openInventoryOperations>[3],
) {
  const state = {
    revision: 7n,
    pocketsId: "pockets",
    carriedMassKg: 4.5,
    carryLimitKg: 50,
  };
  const data = {
    ownInventoryState: [state],
    ownInventoryContainers: [{ ...grid }],
    ownInventoryItems: [] as ReturnType<typeof item>[],
    ownItemDefinitionPins: [] as ReturnType<typeof pin>[],
    visibleGroundItems: [{ ...ground }],
    ownCarriedInventoryRevisions: [] as {
      id: string;
      kind: string;
      revision: bigint;
    }[],
    ownReachableCargoSlotPolicies: [],
    ownReachableCargoContainers: [] as (typeof grid & { revision: bigint })[],
    ownMedkitUse: [] as OwnMedkitRow[],
    ownCharacterVitals: [{ health: 20, maxHealth: 100, state: "alive" }],
    ownCombat: [
      { weaponItemId: "device", energy: 80, capacity: 100, shotCost: 8 },
    ],
  };
  const reducers = {
    splitInventoryStack: vi.fn().mockResolvedValue(undefined),
    mergeInventoryStacks: vi.fn().mockResolvedValue(undefined),
    unequipInventoryItem: vi.fn().mockResolvedValue(undefined),
    useInventoryItem: vi.fn().mockResolvedValue(undefined),
    pickupGroundItem: vi.fn().mockResolvedValue(undefined),
    transferLiquid: vi.fn().mockResolvedValue(undefined),
  };
  const connection = {
    db: Object.fromEntries(
      Object.entries(data).map(([key, rows]) => [
        key,
        { iter: () => rows.values() },
      ]),
    ),
    reducers,
    isActive: true,
  };
  const close = vi.fn(),
    invalidate = vi.fn();
  const { display, dispose } = openInventoryOperations(
    connection as unknown as DbConnection,
    close,
    invalidate,
    initialSupplyId,
  );
  // Capture calls through the real service window and control callbacks.
  function paint() {
    const buttons = new Map<
      string,
      { label: string; disabled: boolean; variant?: string; run: () => void }
    >();
    const messages: string[] = [];
    let input: ((value: string) => void) | undefined;
    const ui = {
      width: 980,
      height: 780,
      hits: [],
      invalidate() {},
      windowFrame() {},
      scrollRegion(_r: unknown, draw: () => void) {
        draw();
      },
      text() {},
      paragraph(text: string) {
        messages.push(text);
      },
      button(
        id: string,
        label: string,
        _r: unknown,
        run: () => void,
        { disabled, variant }: { disabled: boolean; variant?: string },
      ) {
        buttons.set(id.replace("inventory-op-", ""), {
          label,
          disabled,
          variant,
          run,
        });
      },
      input(
        _id: string,
        _label: string,
        _value: string,
        _r: unknown,
        change: (value: string) => void,
      ) {
        input = change;
      },
    };
    display.draw(ui as unknown as Parameters<typeof display.draw>[0]);
    return { buttons, messages, input };
  }
  const press = (id: string) => {
    const target = paint().buttons.get(id);
    expect(target?.disabled, id).toBe(false);
    target!.run();
  };
  return {
    press,
    paint,
    connection,
    state,
    data,
    reducers,
    close,
    invalidate,
    display,
    dispose,
  };
}
function stackable() {
  setItemPresentationSource({
    item: (i) => {
      const def = INVENTORY_DEFINITIONS.find((d) => d.id === i.definitionId);
      return def?.id === "power-cell" ? { ...def, maxStack: 5 } : def;
    },
    weapon: (i) => LAB_WEAPONS[i.definitionId],
  });
}
it("splits only a valid amount and plans a free rotated cell without moving or minting an item", () => {
  stackable();
  const { press, paint, data, reducers } = setup();
  const source = item("src", "power-cell", 0, 4);
  data.ownInventoryItems.push(source);
  Object.assign(data.ownInventoryContainers[0], { width: 1, height: 2 });
  data.ownInventoryContainers.push({
    ...grid,
    width: 2,
    height: 1,
    id: "shelf",
    name: "Shelf",
    carried: false,
  });
  press("stacks");
  press("stack-src");
  for (const value of ["0", "4", "2.5", "-1", "2e0", ""]) {
    paint().input!(value);
    expect(paint().buttons.has("split-src-shelf")).toBe(false);
  }
  paint().input!("1");
  expect(paint().buttons.get("inventory-amount-src-prev")?.disabled).toBe(true);
  press("inventory-amount-src-next");
  press("inventory-amount-src-next");
  expect(paint().buttons.get("inventory-amount-src-next")?.disabled).toBe(true);
  press("inventory-amount-src-prev");
  expect(paint().buttons.has("split-src-pockets")).toBe(false);
  press("split-src-shelf");
  expect(reducers.splitInventoryStack).toHaveBeenCalledWith({
    itemId: "src",
    splitQuantity: 2,
    destinationContainerId: "shelf",
    expectedRevision: 7n,
    x: 0,
    y: 0,
    rotated: true,
    operationId: expect.any(String),
  });
  expect(data.ownInventoryItems).toEqual([item("src", "power-cell", 0, 4)]);
});
it("offers only pins with matching revisions and remaining space and reports partial merges", () => {
  stackable();
  const { press, paint, data, reducers } = setup();
  data.ownInventoryItems.push(
    item("a", "power-cell", 0, 3),
    item("b", "power-cell", 1, 4),
    item("full", "power-cell", 2, 5),
    item("other", "power-cell", 3, 1),
  );
  data.ownItemDefinitionPins.push(
    pin("a"),
    pin("b"),
    pin("full"),
    pin("other", 3n),
  );
  press("stacks");
  press("stack-a");
  expect(
    [...paint().buttons.keys()].filter((k) => k.startsWith("merge-")),
  ).toEqual(["merge-a-b"]);
  expect(paint().buttons.get("merge-a-b")?.label).toContain("Merge 1");
  expect(paint().buttons.get("merge-a-b")?.label).toContain("4 → 5");
  expect(paint().buttons.get("merge-a-b")?.variant).toBe("primary");
  press("merge-a-b");
  expect(reducers.mergeInventoryStacks).toHaveBeenCalledWith({
    sourceItemId: "a",
    targetItemId: "b",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
});
it("does not treat single-instance items, reservoirs or dropped stacks as stackable", () => {
  const { press, paint, data } = setup();
  data.ownInventoryItems.push(item("cell", "power-cell"));
  press("stacks");
  expect(paint().buttons.has("stack-cell")).toBe(false);
  stackable();
  data.ownInventoryContainers.push(
    { ...grid, id: "ground", placementId: "ground:drop", carried: false },
    { ...tank("fuel"), parentItemId: "cell" },
  );
  data.ownInventoryItems.push({
    ...item("drop", "power-cell"),
    containerId: "ground",
  });
  expect([...paint().buttons.keys()]).toEqual(["back"]);
});
it("stows equipped gear through the server's automatic placement policy", () => {
  const { press, data, reducers } = setup();
  data.ownInventoryItems.push({
    ...item("pack", "field-pack"),
    equipmentSlot: "back",
    containerId: "",
  });
  press("wear");
  press("unequip-pack");
  expect(reducers.unequipInventoryItem).toHaveBeenCalledWith({
    itemId: "pack",
    destinationContainerId: "",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
});
it("reviews only the requested medkit and waits for explicit confirmation", async () => {
  const { press, paint, data, reducers } = setup("kit");
  data.ownInventoryItems.push(
    item("kit", "medkit"),
    item("other", "medkit", 2),
  );
  expect(paint().buttons.get("use-kit-")?.label).toMatch(/50 health/);
  expect(paint().buttons.has("use-other-")).toBe(false);
  expect(reducers.useInventoryItem).not.toHaveBeenCalled();
  press("use-kit-");
  expect(reducers.useInventoryItem).toHaveBeenCalledWith({
    itemId: "kit",
    targetItemId: "",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
  await vi.waitFor(() =>
    expect(paint().messages).toContain("Using the medkit."),
  );
  expect(paint().buttons.has("use-other-")).toBe(false);
});
it("never substitutes another stack if a quick supply leaves the character", () => {
  const { press, paint, data, reducers } = setup("kit");
  data.ownInventoryItems.push(
    item("kit", "medkit"),
    item("other", "medkit", 2),
  );
  const old = paint().buttons.get("use-kit-")!;
  data.ownInventoryItems[0].containerId = "locker";
  old.run();
  expect(reducers.useInventoryItem).not.toHaveBeenCalled();
  expect(paint().messages.join(" ")).toMatch(/no longer carried/);
  expect(paint().buttons.has("use-other-")).toBe(false);
  press("back");
  expect(paint().buttons.has("use-other-")).toBe(true);
});
it("keeps weapon actions scoped to the requested instance and compatible supplies", () => {
  const { paint, data, reducers } = setup({ section: "weapon", id: "device" });
  data.ownInventoryItems.push(
    item("device", "beam-rifle"),
    item("other", "beam-rifle", 1),
    item("kit", "medkit", 2),
    item("cell", "power-cell", 3),
  );
  const rows = paint().buttons;
  expect(rows.has("use-cell-other")).toBe(false);
  expect(rows.has("use-kit-")).toBe(false);
  const use = rows.get("use-cell-device")!;
  data.ownInventoryItems.shift();
  use.run();
  expect(reducers.useInventoryItem).not.toHaveBeenCalled();
  expect(paint().messages.join(" ")).toMatch(/no longer carried/);
});
it("requires a compatible target to confirm the requested power cell", () => {
  const { press, paint, data, reducers } = setup("cell");
  data.ownInventoryItems.push(
    item("cell", "power-cell"),
    item("kit", "medkit", 2),
  );
  expect(paint().messages.join(" ")).toMatch(/No compatible/);
  expect(paint().buttons.has("use-kit-")).toBe(false);
  data.ownInventoryItems.push(item("device", "beam-rifle", 3));
  data.ownCombat[0].energy = 100;
  expect(paint().buttons.get("use-cell-device")?.disabled).toBe(true);
  data.ownCombat[0].energy = 0;
  press("use-cell-device");
  expect(reducers.useInventoryItem).toHaveBeenCalledWith({
    itemId: "cell",
    targetItemId: "device",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
});
it("says how long a medkit takes, and why the next one cannot start yet", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const { paint, data, dispose } = setup("kit");
    data.ownInventoryItems.push(item("kit", "medkit"));
    const button = () => paint().buttons.get("use-kit-")!;
    expect(button()).toMatchObject({
      label: "Restore up to 50 health · takes 2 s",
      disabled: false,
    });
    const row = {
      characterId: "me",
      itemId: "",
      startedMicros: 0n,
      finishMicros: 0n,
      readyMicros: 0n,
      sequence: 0n,
      endedMicros: 0n,
      outcome: "",
      healed: 0,
    };
    data.ownMedkitUse.push(row);
    button();
    data.ownMedkitUse[0] = {
      ...row,
      itemId: "kit",
      startedMicros: 5_000_000n,
      finishMicros: 7_000_000n,
    };
    expect(button()).toMatchObject({
      label: "Already using a medkit",
      disabled: true,
    });
    data.ownMedkitUse[0] = {
      ...row,
      sequence: 1n,
      endedMicros: 7_000_000n,
      readyMicros: 27_000_000n,
      outcome: "healed",
      healed: 50,
    };
    expect(button()).toMatchObject({
      label: "Next medkit in 20 s",
      disabled: true,
    });
    vi.advanceTimersByTime(12_500);
    expect(button().label).toBe("Next medkit in 8 s");
    vi.advanceTimersByTime(7_600);
    expect(button().disabled).toBe(false);
    dispose();
  } finally {
    vi.useRealTimers();
  }
});
it("requires missing health or energy and only uses a carried supply", () => {
  const { press, paint, data, reducers } = setup();
  data.ownInventoryItems.push(
    item("kit", "medkit"),
    item("cell", "power-cell"),
    {
      ...item("device", "beam-rifle"),
      containerId: "",
      equipmentSlot: "hand",
    },
    { ...item("stored", "medkit"), containerId: "locker" },
  );
  press("use");
  expect(paint().buttons.has("use-stored-")).toBe(false);
  const old = paint().buttons.get("use-kit-")!;
  data.ownCharacterVitals[0].health = 100;
  data.ownCombat[0].energy = 100;
  expect(paint().buttons.get("use-kit-")?.disabled).toBe(true);
  expect(paint().buttons.get("use-cell-device")?.disabled).toBe(true);
  old.run();
  expect(reducers.useInventoryItem).not.toHaveBeenCalled();
  data.ownCombat[0].energy = 20;
  press("use-cell-device");
  expect(reducers.useInventoryItem).toHaveBeenCalledWith({
    itemId: "cell",
    targetItemId: "device",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
});
it("rejects stale inventory hits, disconnected and disposed operations", () => {
  const { press, paint, data, state, connection, reducers, dispose } = setup();
  data.ownInventoryItems.push(item("kit", "medkit"));
  press("use");
  const old = paint().buttons.get("use-kit-")!;
  state.revision++;
  old.run();
  expect(paint().messages.join(" ")).toMatch(/changed/);
  const fresh = paint().buttons.get("use-kit-")!;
  connection.isActive = false;
  fresh.run();
  connection.isActive = true;
  dispose();
  fresh.run();
  expect(reducers.useInventoryItem).not.toHaveBeenCalled();
});
it("filters incompatible reservoirs and checks both CAS revisions before transferring litres", () => {
  const { press, paint, data, reducers } = setup();
  data.ownInventoryContainers.push(tank("mine"), tank("unversioned"));
  data.ownCarriedInventoryRevisions.push({
    id: "mine",
    kind: "container",
    revision: 8n,
  });
  data.ownReachableCargoContainers.push(
    { ...tank("cargo", 4), revision: 34n },
    { ...tank("water", 1, "water"), revision: 2n },
  );
  press("liquids");
  expect(paint().buttons.has("tank-unversioned")).toBe(false);
  press("tank-mine");
  for (const v of ["0", "-1", "NaN", "2e0", "Infinity", "2.01"]) {
    paint().input!(v);
    expect(paint().buttons.has("pour-mine-cargo")).toBe(false);
  }
  paint().input!("1.5");
  expect(paint().buttons.get("pour-mine-cargo")?.disabled).toBe(true);
  expect(paint().buttons.has("pour-mine-water")).toBe(false);
  paint().input!(".75");
  const old = paint().buttons.get("pour-mine-cargo")!;
  data.ownReachableCargoContainers[0].revision++;
  old.run();
  expect(reducers.transferLiquid).not.toHaveBeenCalled();
  press("pour-mine-cargo");
  expect(reducers.transferLiquid).toHaveBeenCalledWith({
    sourceContainerId: "mine",
    destinationContainerId: "cargo",
    litres: 0.75,
    expectedSourceRevision: 8n,
    expectedDestinationRevision: 35n,
    expectedCharacterRevision: 7n,
    operationId: expect.any(String),
  });
});
it("rechecks pickup reach and container revision, blocks double submits and ignores late disposal", async () => {
  const { press, paint, data, reducers, display, close, dispose, invalidate } =
    setup();
  let resolve!: () => void;
  const pending = {
    promise: new Promise<void>((r) => {
      resolve = r;
    }),
    resolve: () => resolve(),
  };
  reducers.pickupGroundItem.mockReturnValueOnce(pending.promise);
  press("nearby");
  const stale = paint().buttons.get("pickup-drop")!;
  data.visibleGroundItems[0].reachable = false;
  stale.run();
  expect(paint().buttons.has("pickup-drop")).toBe(false);
  data.visibleGroundItems[0].reachable = true;
  data.visibleGroundItems[0].containerRevision++;
  stale.run();
  expect(reducers.pickupGroundItem).not.toHaveBeenCalled();
  const fresh = paint().buttons.get("pickup-drop")!;
  fresh.run();
  fresh.run();
  display.close();
  expect(close).not.toHaveBeenCalled();
  expect(reducers.pickupGroundItem).toHaveBeenCalledTimes(1);
  expect(reducers.pickupGroundItem).toHaveBeenCalledWith({
    itemId: "drop",
    containerId: "ground",
    expectedContainerRevision: 14n,
    destinationContainerId: "",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
  dispose();
  invalidate.mockClear();
  pending.resolve();
  await pending.promise;
  expect(invalidate).not.toHaveBeenCalled();
});
it("preserves server rejection feedback and allows a deliberate new attempt", async () => {
  const { press, paint, reducers } = setup();
  reducers.pickupGroundItem.mockRejectedValueOnce(
    new Error("No room in pockets"),
  );
  press("nearby");
  press("pickup-drop");
  await Promise.resolve();
  await Promise.resolve();
  expect(paint().messages).toContain("No room in pockets");
  press("pickup-drop");
  const [a, b] = reducers.pickupGroundItem.mock.calls;
  expect(a[0].operationId).not.toBe(b[0].operationId);
});

it("only offers carried equipment compatible with this supply and counts whole rounds", () => {
  const { paint, press, data, reducers } = setup("pack");
  data.ownInventoryItems.push(
    item("pack", "ammo-mag-sidearm"),
    item("device", "compact-pistol"),
    item("cell-device", "beam-rifle"),
    item("other", "rifle"),
  );
  const buttons = paint().buttons;
  expect(buttons.has("use-pack-cell-device")).toBe(false);
  expect(buttons.has("use-pack-other")).toBe(false);
  data.ownCombat[0].energy = 96;
  expect(paint().buttons.get("use-pack-device")?.disabled).toBe(true);
  data.ownCombat[0].energy = 0;
  press("use-pack-device");
  expect(reducers.useInventoryItem).toHaveBeenCalledWith({
    itemId: "pack",
    targetItemId: "device",
    expectedRevision: 7n,
    operationId: expect.any(String),
  });
});
