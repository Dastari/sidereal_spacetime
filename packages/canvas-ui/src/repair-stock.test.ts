import { REPAIR_STOCK_DEFINITIONS } from "@sidereal/content/inventory";
import { inventoryIconUrl } from "./inventory";
import iconBounds from "./inventory-icon-bounds.json";
import { expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import type { InventoryState } from "./inventory";
import { drawRepairStock, type RepairStock } from "./repair-stock";

const inventory = {
  revision: "1",
  hotbar: [],
  carriedMassKg: 0,
  carryLimitKg: 32,
  containers: [{ id: "bag", carried: true }],
  items: [
    {
      id: "sheets",
      definitionId: "alloy-sheet",
      containerId: "bag",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 4,
    },
  ],
} as unknown as InventoryState;
function mount(
  over: Partial<RepairStock> = {},
  width = 460,
  waiting = false,
  bag = inventory,
) {
  const f = kitFixture(width, 1000);
  const bay: RepairStock = {
    deviceId: "bay",
    revision: 1n,
    canTransfer: true,
    enabled: true,
    patchCapacity: 64,
    stockJson: "{}",
    manufacturing: "",
    remainingMs: 0,
    ...over,
  };
  const said: string[] = [];
  const text = f.ui.text.bind(f.ui);
  vi.spyOn(f.ui, "text").mockImplementation((value, ...rest) => {
    said.push(value);
    return text(value, ...rest);
  });
  const transfer = vi.fn();
  let height = 0;
  f.ui.draw = () => {
    said.length = 0;
    height = drawRepairStock(
      f.ui,
      { x: 12, y: 10, w: width - 24, h: 980 },
      bag,
      bay,
      waiting ? undefined : transfer,
      () => {},
    );
  };
  f.paint();
  return {
    ...f,
    bay,
    transfer,
    height: () => height,
    words: () => said.join(" "),
  };
}

test("an idle bay lists the parts it is short of", () => {
  const m = mount({ stockJson: '{"alloy-sheet":1}' });
  expect(m.words()).toContain("Needs parts");
  expect(m.words()).toMatch(/Load 1 pressure seal to make\s+patch kits/);
});

test("a paused, stocked, ready and waiting bay each say so", () => {
  expect(mount({ enabled: false }).words()).toContain("Repairs are paused");
  const parts = '{"alloy-sheet":1,"pressure-seal":1}';
  expect(mount({ stockJson: parts }).words()).toContain("Ready");
  expect(
    mount({
      stockJson: '{"patch-kit":64}',
      componentId: "drone-bay.md",
      dronesJson: '[{"slot":0,"phase":"docked"},{"slot":1,"phase":"welding"}]',
    }).words(),
  ).toContain("Fully stocked");
  const waiting = mount({ stockJson: parts }, 460, true);
  expect(waiting.words()).toContain("Waiting for the server.");
  expect(waiting.find("repair-stock:bay-alloy-sheet-load").disabled).toBe(true);
});

test("a countdown that stops moving is reported, and recovers with it", () => {
  const m = mount({ manufacturing: "patch-kit", remainingMs: 3000 });
  expect(m.words()).toContain("Making patch kits");
  m.advance(6000);
  m.paint();
  expect(m.words()).toContain("The batch has stopped");
  m.bay.remainingMs = 2000;
  m.paint();
  expect(m.words()).toContain("Making patch kits");
});

test("drones show only when the server sends them", () => {
  expect(mount().words()).not.toContain("Empty");
  const m = mount({
    componentId: "drone-bay.md",
    dronesJson: '[{"slot":0,"phase":"welding"}]',
  });
  expect(m.words()).toContain("1 of 2");
  expect(m.words()).toContain("Welding");
  expect(m.words()).toContain("Empty");
});

test("load and take fit a 320 px phone and send one command each", () => {
  const m = mount({ stockJson: '{"alloy-sheet":3}' }, 320);
  for (const { id, rect } of m.ui.hits)
    expect(rect.x + rect.w, id).toBeLessThanOrEqual(320 - 12 + 0.01);
  m.click("repair-stock:bay-alloy-sheet-load");
  expect(m.transfer).toHaveBeenLastCalledWith(
    expect.objectContaining({ itemId: "sheets", quantity: 4 }),
  );
  m.click("repair-stock:bay-alloy-sheet-take");
  expect(m.transfer).toHaveBeenLastCalledWith(
    expect.objectContaining({ itemId: "", quantity: 1 }),
  );
  expect(m.transfer).toHaveBeenCalledTimes(2);
});

test("every part has a picture of its own", () => {
  const urls = REPAIR_STOCK_DEFINITIONS.map(inventoryIconUrl);
  expect(new Set(urls).size).toBe(REPAIR_STOCK_DEFINITIONS.length);
  for (const url of urls) expect(iconBounds).toHaveProperty([url]);
});

test("a packed drone goes to a free slot, never one reserved by the fabricator", () => {
  const bag = {
    ...inventory,
    items: [
      {
        ...inventory.items[0]!,
        definitionId: "repair-drone",
        id: "bought",
        quantity: 1,
      },
    ],
  };
  const bay = {
    componentId: "drone-bay.md",
    dronesJson: '[{"slot":0,"phase":"docked"}]',
  };
  const m = mount(bay, 320, false, bag);
  const id = "repair-stock:bay-load-drone-bought";
  m.click(id);
  expect(m.transfer).toHaveBeenCalledWith(
    expect.objectContaining({
      deviceId: "bay",
      itemId: "bought",
      definitionId: "repair-drone",
      quantity: 1,
      expectedRevision: 1n,
      expectedInventoryRevision: 1n,
    }),
  );
  expect(
    mount({ ...bay, manufacturing: "repair-drone" }, 320, false, bag).find(id)
      .disabled,
  ).toBe(true);
});
