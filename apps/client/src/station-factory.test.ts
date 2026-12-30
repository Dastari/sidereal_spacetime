import { expect, it, vi } from "vitest";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import type { DbConnection } from "@sidereal/net";
import { createFloor } from "@sidereal/sim/factory-floor";
import { advanceFloor, saveLine } from "@sidereal/sim/factory-line";
import type { FactoryLineRow } from "@sidereal/sim/factory-line-client";
import { lineDesign } from "@sidereal/sim/factory-line-designs";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { kitFixture } from "@sidereal/canvas-ui/test-fixture";
import {
  machineAccess,
  machineTips,
  openMachineService,
} from "./station-factory";

vi.stubGlobal(
  "Image",
  class {
    complete = false;
  },
);
const design = lineDesign("keystone-iron")!;
function lineRow(broken?: string[], mayOrder = false): FactoryLineRow {
  const floor = createFloor(
    manufacturingCatalog(),
    design.layout,
    design.orders,
    {
      ore: {
        stock: { "iron-ore": 400 },
        capacity: 1200,
        lanes: design.crates[0]!.lanes,
      },
      goods: { stock: {}, capacity: 1200 },
    },
  );
  advanceFloor(floor, 2000);
  floor.state.broken = broken;
  return {
    id: "s/keystone-iron",
    instanceId: "s",
    deckId: stationDeckId("s", 1),
    designId: design.id,
    name: design.name,
    x: 126,
    y: 57,
    layoutJson: JSON.stringify(design.layout),
    stateJson: saveLine(floor),
    stockJson: JSON.stringify(floor.state.bins),
    savedMicros: BigInt(Date.now()) * 1000n,
    cratesJson: "{}",
    mayOrder,
  };
}

it("offers every machine of the deck, measured from its edge", () => {
  const smelter = (x: number, y: number, deck = 1) =>
    machineTips({ deckId: stationDeckId("s", deck), x: 126 + x, y: 57 + y }, [
      lineRow(),
    ]).find(({ id }) => id.endsWith("#smelter"));
  // The smelter is centred at 9.5, 4.5.
  const near = smelter(9.5, 1.5)!;
  expect(near.name).toBe("Medium smelter");
  expect(near.offers).toMatchObject([
    {
      label: "Open",
      object: "Medium smelter",
      run: {
        kind: "fixture",
        action: { id: "s/keystone-iron#smelter", service: "machine" },
      },
    },
  ]);
  const [offer] = near.offers;
  expect(offer!.distanceM).toBeLessThanOrEqual(offer!.reachM);
  expect(near.box[0]).toBeLessThan(126 + 9.5);
  expect(near.box[3]).toBeGreaterThan(126 + 9.5);
  const far = smelter(9.5, -3)!.offers[0]!;
  expect(far.distanceM).toBeGreaterThan(far.reachM);
  expect(smelter(9.5, 1.5, 2)).toBeUndefined();

  // Damaged medium smelter offers repair with exact patch kit count (1 per started 120 HP).
  const damagedRow = lineRow(["smelter"]);
  const damagedState = JSON.parse(damagedRow.stateJson);
  damagedState.health = { smelter: 0 };
  damagedRow.stateJson = JSON.stringify(damagedState);
  const brokenTip = machineTips(
    { deckId: stationDeckId("s", 1), x: 126 + 9.5, y: 57 + 1.5 },
    [damagedRow],
  ).find(({ id }) => id.endsWith("#smelter"))!;
  expect(brokenTip.offers[0]).toMatchObject({
    id: "repair",
    label: "Repair",
    object: "Medium smelter",
    detail: "(2 kits)",
  });
});

it("draws the window, and closes it when the line is out of view", () => {
  const close = vi.fn();
  let row: FactoryLineRow | undefined = lineRow();
  const service = openMachineService(
    {
      isActive: true,
      db: { visibleFactoryLines: { id: { find: () => row } } },
    } as unknown as DbConnection,
    close,
    () => "s/keystone-iron#smelter",
  );
  const { ui, paint } = kitFixture(1280, 800);
  ui.draw = () => service.display.draw(ui);
  paint();
  expect(ui.hits.some(({ id }) => id === "factory-machine-line")).toBe(true);
  expect(close).not.toHaveBeenCalled();
  row = undefined;
  paint();
  expect(close).toHaveBeenCalled();
});

it("draws a machine that makes a ship part, which is no item of the bag", () => {
  const row = lineRow();
  const state = JSON.parse(row.stateJson);
  state.plants.smelter.target = "component:quantum-tank.lg";
  row.stateJson = JSON.stringify(state);
  const service = openMachineService(
    {
      isActive: true,
      db: { visibleFactoryLines: { id: { find: () => row } } },
    } as unknown as DbConnection,
    vi.fn(),
    () => "s/keystone-iron#smelter",
  );
  const { ui, paint } = kitFixture(1280, 800);
  ui.draw = () => service.display.draw(ui);
  expect(paint).not.toThrow();
  expect(ui.hits.some(({ id }) => id === "factory-machine-line")).toBe(true);
});

it("reads the same clock as the picture of the line, whatever that is", () => {
  // A review page has a time of its own, far from this computer's.
  const row = { ...lineRow(), savedMicros: 5_000_000n };
  const service = openMachineService(
    {
      isActive: true,
      db: { visibleFactoryLines: { id: { find: () => row } } },
    } as unknown as DbConnection,
    vi.fn(),
    () => "s/keystone-iron#smelter",
    () => 6000,
  );
  const { ui, paint } = kitFixture(1280, 800);
  const words: string[] = [];
  ui.canvas.getContext("2d")!.fillText = (text) => void words.push(text);
  ui.draw = () => service.display.draw(ui);
  paint();
  expect(words).toContain("IRON ORE · G1");
  // By this computer's clock the ore would have run out years ago.
  expect(words).not.toContain("No iron ore · G1 is arriving");
});

it("names no numbers of a crate to somebody who may not open it (#1786)", () => {
  const words = (mayUse: boolean) => {
    const row = {
      ...lineRow(),
      mayUse,
      stockJson: JSON.stringify({
        ore: { stock: { "iron-ore": 300 }, capacity: 600 },
        goods: { stock: {}, capacity: 300 },
      }),
    };
    const service = openMachineService(
      {
        isActive: true,
        db: { visibleFactoryLines: { id: { find: () => row } } },
      } as unknown as DbConnection,
      vi.fn(),
      () => "s/keystone-iron#smelter",
      () => Number(row.savedMicros / 1000n),
    );
    const f = kitFixture(1280, 800);
    f.ui.draw = () => service.display.draw(f.ui);
    f.paint();
    f.click("factory-machine-line");
    const seen: string[] = [];
    f.ui.canvas.getContext("2d")!.fillText = (text) => void seen.push(text);
    f.paint();
    return seen;
  };
  expect(words(true)).toContain("300");
  expect(words(false)).not.toContain("300");
  expect(words(false)).toContain("Has goods");
});

/** The window with a server that takes every order and never answers with a row. */
function ordering(
  mayOrder: boolean,
  stopped = true,
  width = 1280,
  height = 800,
) {
  const row = lineRow(undefined, mayOrder);
  const state = JSON.parse(row.stateJson);
  if (stopped) {
    delete state.plants.smelter.job;
    state.orders = { ...state.orders, smelter: { batches: 4, done: 4 } };
    state.status.smelter = "idle";
  }
  row.stateJson = JSON.stringify(state);
  row.stockJson = JSON.stringify({
    ore: {
      stock: { "iron-ore": 60 },
      capacity: 1200,
      other: { "copper-ore": 30 },
    },
    goods: { stock: {}, capacity: 1200 },
  });
  const orderFactoryMachine = vi.fn(async () => {});
  const setFactoryRecipe = vi.fn(async () => {});
  const changeFactoryOrder = vi.fn(async () => {
    throw new Error("Go to the machine first");
  });
  const service = openMachineService(
    {
      isActive: true,
      db: { visibleFactoryLines: { id: { find: () => row } } },
      reducers: { orderFactoryMachine, setFactoryRecipe, changeFactoryOrder },
    } as unknown as DbConnection,
    vi.fn(),
    () => "s/keystone-iron#smelter",
  );
  const f = kitFixture(width, height);
  f.ui.draw = () => service.display.draw(f.ui);
  f.paint();
  const has = (id: string) =>
    f.ui.hits.some((hit) => hit.id === "factory-machine-" + id);
  const click = (id: string) => {
    f.click("factory-machine-" + id);
    f.paint();
  };
  return {
    ...{ ...f, has, click },
    ...{ orderFactoryMachine, setFactoryRecipe, changeFactoryOrder },
  };
}
const MACHINE = { lineId: "s/keystone-iron", machineId: "smelter" };

it("gives an order: another product, how much, then until stopped", async () => {
  const w = ordering(true);
  w.click("change");
  const recipes = w.ui.hits
    .filter(({ id }) => id.startsWith("factory-machine-recipes:"))
    .map(({ label }) => label);
  // Only what the belts can bring and a crate can hold.
  expect(recipes.filter((l) => /cathode|ingot|steel/i.test(l))).toEqual([
    "Iron ingot · G1, ready",
    "Nickel ingot · G1",
    "Copper cathode · G1, ready",
  ]);
  w.click("recipes:copper-cathode");
  w.click("make");
  // At once, so that copper ore can be put in before the start.
  expect(w.setFactoryRecipe).toHaveBeenCalledWith({
    ...MACHINE,
    productId: "copper-cathode",
  });
  await new Promise((done) => setTimeout(done));
  w.paint();
  w.click("batches-next");
  w.click("start");
  expect(w.orderFactoryMachine).toHaveBeenLastCalledWith({
    ...MACHINE,
    productId: "copper-cathode",
    batches: 5,
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  w.paint();
  w.click("endless");
  expect(w.has("batches-next")).toBe(false);
  w.click("start");
  expect(w.orderFactoryMachine).toHaveBeenLastCalledWith({
    ...MACHINE,
    productId: "iron-ingot",
    batches: 0,
  });
});

it("gives the other lane of a larger machine an order of its own", () => {
  // The first lane is at work all the time.
  const w = ordering(true, false);
  expect(w.has("start")).toBe(false);
  w.click("lane-2");
  expect(w.has("stop")).toBe(false);
  w.click("start");
  expect(w.orderFactoryMachine).toHaveBeenCalledWith({
    lineId: MACHINE.lineId,
    machineId: "smelter~2",
    productId: "iron-ingot",
    batches: 10,
  });
  w.click("lane-1");
  expect(w.has("stop")).toBe(true);
});

it("stops a running order, and shows why the server refused", async () => {
  const w = ordering(true, false);
  expect(w.has("start")).toBe(false);
  w.click("stop");
  expect(w.changeFactoryOrder).toHaveBeenCalledWith({
    ...MACHINE,
    change: "stop",
  });
  await new Promise((done) => setTimeout(done));
  w.paint();
  expect(w.has("dismiss")).toBe(true);
  w.click("dismiss");
  w.click("pause");
  expect(w.changeFactoryOrder).toHaveBeenLastCalledWith({
    ...MACHINE,
    change: "pause",
  });
});

it("shows no controls to somebody who may not give orders", () => {
  for (const stopped of [true, false]) {
    const w = ordering(false, stopped);
    for (const id of ["start", "stop", "pause", "change", "batches-next"])
      expect(w.has(id), id).toBe(false);
  }
});

it("fits the controls into every screen", () => {
  for (const [width, height] of [
    [1920, 1080],
    [844, 390],
    [390, 844],
    [320, 568],
  ] as const)
    for (const stopped of [true, false]) {
      const w = ordering(true, stopped, width, height);
      const own = w.ui.hits.filter(({ id }) =>
        /-(start|stop|pause|endless|batches)/.test(id),
      );
      expect(own.length).toBeGreaterThan(1);
      for (const { id, rect } of own) {
        expect(rect.x, id).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.w, `${id} ${width}`).toBeLessThanOrEqual(width);
        expect(rect.y + rect.h, `${id} ${height}`).toBeLessThanOrEqual(height);
        for (const other of own)
          if (other.id !== id)
            expect(
              rect.x + rect.w <= other.rect.x + 1 ||
                other.rect.x + other.rect.w <= rect.x + 1 ||
                rect.y + rect.h <= other.rect.y + 1 ||
                other.rect.y + other.rect.h <= rect.y + 1 ||
                id.includes("batches"),
              `${id} over ${other.id} at ${width}`,
            ).toBe(true);
      }
    }
});

it("tells a guest at once what they may do at a machine (#2398)", () => {
  const row = { deckId: "deck", mayOrder: false, mayUse: true };
  expect(machineAccess({ ...row, mayOrder: true }, true)).toBeUndefined();
  expect(machineAccess(row, true)).toContain("You may load and collect");
  expect(machineAccess(row, false)).toContain("Only the owner gives orders");
  expect(machineAccess({ ...row, mayUse: false }, true)).toContain(
    "Ask the owner",
  );
});
