import {
  workshopProducts,
  workshopLimits,
} from "@sidereal/content/material-grades";
import { expect, test } from "vitest";
import { FACTORY_PROFILES } from "@sidereal/content/factory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { partRoom } from "./factory";
import { emptyBin, emptyLayout, lay, stockBin } from "./factory-floor-demo";
import { census, createFloor, stepFloor, type Floor } from "./factory-floor";
import { advanceFloor, loadLine, saveLine, ticksToRest } from "./factory-line";
import { LINE_DESIGNS } from "./factory-line-designs";
import {
  changeOrder,
  goodsOfStore,
  orderLimit,
  setRecipe,
  startOrder,
} from "./factory-orders";

const catalog = manufacturingCatalog();
const HOUR = 3600 * 20;
const any = () => true;
/** Crate, smelter, crate. */
const SMELTER_LINES = ["keystone-iron", "bastion-iron"];
/** A real line, with ore for iron and copper in its crate. */
function line(designId = "keystone-iron", ore = 3000): Floor {
  const { layout, orders, crates } = structuredClone(
    LINE_DESIGNS.find(({ id }) => id === designId)!,
  );
  return createFloor(
    catalog,
    layout,
    orders,
    Object.fromEntries(
      crates.map(({ store, lanes }) => [
        store,
        lanes
          ? stockBin({ "iron-ore": ore, "copper-ore": ore }, lanes)
          : emptyBin(20000),
      ]),
    ),
  );
}
const stop = (floor: Floor) => {
  changeOrder(floor, "smelter", "stop");
  advanceFloor(floor, 400);
};
const shape = ({ state }: Floor) => ({
  ...state,
  belts: { ...state.belts, loads: state.belts.loads.map((l) => l?.product) },
});

test("a counted order makes that many batches and then waits", () => {
  for (const id of SMELTER_LINES) {
    const floor = line(id);
    stop(floor);
    const before = floor.state.bins.goods.stock["iron-ingot"] ?? 0;
    startOrder(floor, "smelter", "iron-ingot", 25, any);
    advanceFloor(floor, HOUR);
    expect(floor.state.orders!.smelter.done).toBe(25);
    expect(floor.state.status.smelter).toBe("idle");
    expect(floor.state.bins.goods.stock["iron-ingot"] - before).toBe(25 * 8);
    // An idle machine costs nothing until somebody comes.
    expect(ticksToRest(floor)).toBe(0);
  }
});

test("a waiting machine is set to another product before it has an order", () => {
  const floor = line();
  expect(() => setRecipe(floor, "smelter", "copper-cathode", any)).toThrow(
    "Stop its order first",
  );
  stop(floor);
  const { smelter } = floor.state.plants;
  smelter.input = { "iron-ore": 7 };
  const { store, goods } = setRecipe(floor, "smelter", "copper-cathode", any);
  expect([smelter.target, smelter.input]).toEqual(["copper-cathode", {}]);
  expect([store, goods]).toEqual(["ore", { "iron-ore": 7 }]);
  expect(floor.state.orders!.smelter.stopped).toBe(true);
});

test("what was made before a change of recipe is not counted as the new goods (#1588)", () => {
  const floor = line();
  stop(floor);
  startOrder(floor, "smelter", "iron-ingot", 5, any);
  advanceFloor(floor, HOUR);
  expect(floor.state.orders!.smelter.done).toBe(5);
  // The same goods again: that order is still the last one.
  setRecipe(floor, "smelter", "iron-ingot", any);
  expect(floor.state.orders!.smelter.done).toBe(5);
  setRecipe(floor, "smelter", "copper-cathode", any);
  advanceFloor(floor, HOUR);
  expect(floor.state.orders!.smelter).toEqual({
    batches: 5,
    done: 0,
    stopped: true,
  });
  expect(floor.state.plants.smelter.output["copper-cathode"]).toBeUndefined();
});

test("skipping repeats ends an order at the same moment as every single step", () => {
  for (const batches of [1, 2, 7, 60, 0])
    for (const ticks of [900, 6007, HOUR / 4]) {
      const floors = [line(), line()];
      for (const floor of floors) {
        stop(floor);
        startOrder(floor, "smelter", "iron-ingot", batches, any);
      }
      const [stepped, jumped] = floors;
      for (let i = 0; i < ticks; i++) stepFloor(stepped);
      const run = advanceFloor(jumped, ticks);
      expect(run.ticks).toBe(ticks);
      expect(shape(jumped)).toEqual(shape(stepped));
    }
});

test("an order of a month costs a bounded number of steps", () => {
  const floor = line("keystone-iron", 100_000);
  stop(floor);
  startOrder(floor, "smelter", "iron-ingot", 9000, any);
  floor.state.bins.goods.capacity = 100_000;
  const run = advanceFloor(floor, 30 * 24 * HOUR);
  expect(run.ticks).toBe(30 * 24 * HOUR);
  expect(run.steps).toBeLessThan(4000);
  expect(floor.state.orders!.smelter.done).toBe(9000);
});

test("stop finishes the batch in the machine; pause holds it", () => {
  const floor = line();
  advanceFloor(floor, 700);
  const left = floor.state.plants.smelter.job!.remainingMs;
  changeOrder(floor, "smelter", "pause");
  advanceFloor(floor, HOUR);
  expect(floor.state.status.smelter).toBe("paused");
  expect(floor.state.plants.smelter.job!.remainingMs).toBe(left);
  changeOrder(floor, "smelter", "resume");
  changeOrder(floor, "smelter", "stop");
  expect(() => startOrder(floor, "smelter", "copper-cathode", 5, any)).toThrow(
    "not finished",
  );
  const run = advanceFloor(floor, HOUR);
  expect(run.finished).toHaveLength(1);
  expect(floor.state.plants.smelter.job).toBeUndefined();
  expect(floor.state.status.smelter).toBe("idle");
  expect(() => changeOrder(floor, "smelter", "stop")).toThrow("no order");
});

test("an order that is stopped while paused still finishes its batch", () => {
  const floor = line();
  advanceFloor(floor, 700);
  changeOrder(floor, "smelter", "pause");
  changeOrder(floor, "smelter", "stop");
  expect(advanceFloor(floor, HOUR).finished).toHaveLength(1);
});

test("another product: what is on the way goes back, and nothing is lost", () => {
  for (const id of SMELTER_LINES) {
    const floor = line(id);
    advanceFloor(floor, 1000);
    expect(() =>
      startOrder(floor, "smelter", "copper-cathode", 5, any),
    ).toThrow("Stop its order");
    stop(floor);
    const before = census(floor);
    const { store, goods } = startOrder(
      floor,
      "smelter",
      "copper-cathode",
      5,
      any,
    );
    expect(store).toBe("ore");
    expect(Object.keys(goods)).toEqual(["iron-ore"]);
    expect(goods["iron-ore"]).toBeGreaterThan(0);
    const after = census(floor);
    expect(after["iron-ore"] + goods["iron-ore"]).toBe(before["iron-ore"]);
    expect(after["iron-ingot"]).toBe(before["iron-ingot"]);
    // The ingots still on their way count as goods of the last crate.
    advanceFloor(floor, HOUR);
    expect(floor.state.bins.goods.stock).toEqual({
      "iron-ingot": before["iron-ingot"],
      "copper-cathode": 40,
    });
  }
});

test("a crate handles only what it gives out or what can still reach it", () => {
  const floor = line();
  advanceFloor(floor, 1000);
  const goods = (store: string) =>
    goodsOfStore(floor.net, floor.state, store).sort();
  expect(goods("ore")).toEqual(["iron-ore"]);
  expect(goods("goods")).toEqual(["iron-ingot"]);
  stop(floor);
  // The last ingots are still on the belt.
  floor.state.belts.loads[floor.net.slots.length - 1] ??= {
    id: 1e6,
    product: "iron-ingot",
  };
  startOrder(floor, "smelter", "copper-cathode", 1, any);
  expect(goods("ore")).toEqual(["copper-ore"]);
  const { sinks, slots } = floor.net;
  const end = slots.findIndex(
    ({ sink }) => sink !== undefined && sinks[sink].owner === "goods",
  );
  floor.state.belts.loads[end] = { id: 1e6 + 1, product: "iron-ingot" };
  expect(goods("goods")).toEqual(["copper-cathode", "iron-ingot"]);
});

test("the save keeps the order, and the crates are asked for their goods", () => {
  const floor = line();
  stop(floor);
  startOrder(floor, "smelter", "copper-cathode", 12, any);
  advanceFloor(floor, 1500);
  const asked: Record<string, string[]> = {};
  const again = loadLine(
    catalog,
    floor.state.layout,
    saveLine(floor),
    (store, goods) => {
      asked[store] = goods;
      return floor.state.bins[store];
    },
  );
  expect(asked.ore).toEqual(["copper-ore"]);
  expect(shape(again)).toEqual(shape(floor));
});

test("only what the belts of a machine can bring is offered", () => {
  const floor = line();
  const limit = (id: string, isItem: (id: string) => boolean = any) =>
    orderLimit(floor, "smelter", id, isItem);
  expect(limit("nickel-ingot")).toBeUndefined();
  expect(limit("nickel-ingot", (id) => id !== "nickel-ore")).toMatch(
    "Nothing brings",
  );
  // One belt: two parts would lie in each other's way.
  expect(limit("steel")).toMatch("Needs 2 belts");
  expect(limit("epoxy")).toBe("This machine cannot make that");
  expect(limit("no-such-thing")).toBe("This machine cannot make that");
});

test("two belts bring two parts, each from its own outlet", () => {
  let layout = emptyLayout(21, 9);
  layout.stores = [
    { id: "ore", x: 2, y: 4, turns: 0 },
    { id: "goods", x: 18, y: 4, turns: 0 },
  ];
  layout.machines = structuredClone(LINE_DESIGNS[0].layout.machines);
  layout = lay(layout, "a", [3, 3], [7, 3]);
  layout = lay(layout, "b", [3, 4], [5, 4], [5, 5], [7, 5]);
  layout = lay(layout, "goods", [11, 3], [16, 3]);
  const floor = createFloor(
    catalog,
    layout,
    { smelter: "iron-ingot" },
    {
      ore: stockBin(
        { "iron-ore": 200, "iron-ingot": 400, "carbon-powder": 100 },
        [["iron-ore"], ["iron-ore"]],
      ),
      goods: emptyBin(2000),
    },
  );
  expect(floor.net.sinks.filter((p) => p.owner === "smelter")).toHaveLength(2);
  advanceFloor(floor, 700);
  stop(floor);
  startOrder(floor, "smelter", "steel", 10, any);
  expect(floor.state.bins.ore.lanes!.flat().sort()).toEqual([
    "carbon-powder",
    "iron-ingot",
  ]);
  advanceFloor(floor, HOUR);
  expect(floor.state.bins.goods.stock.steel).toBe(90);
  expect(orderLimit(floor, "smelter", "stainless-steel", any)).toMatch(
    "Needs 3 belts",
  );
});

test("a small press lays several batches of each part aside, and a small refinery accepts hand-loaded liquid items", async () => {
  const { handLoad, handRoom, handStock, orderNeeds } =
    await import("./factory-orders");
  const { isInventoryItem } = await import("@sidereal/content/inventory");
  const layout = emptyLayout(10, 10);
  layout.machines = [
    {
      id: "press",
      facility: "advanced_alloy_forge",
      size: "sm",
      x: 3,
      y: 3,
      turns: 0,
    },
    {
      id: "refinery",
      facility: "chemical_refinery",
      size: "sm",
      x: 3.5,
      y: 7,
      turns: 0,
    },
  ];
  const floor = createFloor(
    catalog,
    layout,
    { press: "alloy-sheet", refinery: "hull-paint" },
    {},
  );
  // Press can make plate and frame with real inventory items.
  expect(
    orderLimit(floor, "press", "alloy-sheet", isInventoryItem),
  ).toBeUndefined();
  expect(
    orderLimit(floor, "press", "metal-frame", isInventoryItem),
  ).toBeUndefined();
  // Refinery accepts both polymer-resin and iron-ore by hand for hull-paint.
  expect(
    orderLimit(floor, "refinery", "hull-paint", isInventoryItem),
  ).toBeUndefined();

  // Three batches with one load of each part, both also while a batch runs.
  changeOrder(floor, "press", "stop");
  startOrder(floor, "press", "metal-frame", 3, isInventoryItem);
  expect(orderNeeds(floor, "press", "iron-ingot")).toBe(24);
  handLoad(floor, "press", "iron-ingot", 24);
  expect(handRoom(floor, "press", "nickel-ingot").reason).toBeUndefined();
  handLoad(floor, "press", "nickel-ingot", 2);
  advanceFloor(floor, 40);
  expect(floor.state.plants.press!.job).toBeDefined();
  expect(orderNeeds(floor, "press", "iron-ingot")).toBe(0);
  expect(orderNeeds(floor, "press", "nickel-ingot")).toBe(4);
  // A belt could still bring the other part.
  expect(partRoom(floor.state.plants.press!, "nickel-ingot", 2)).toBe(2);
  handLoad(floor, "press", "nickel-ingot", 4);
  // All of it can be taken out again.
  expect(handStock(floor, "press", "in")).toEqual({
    "iron-ingot": 16,
    "nickel-ingot": 4,
  });
  advanceFloor(floor, 600);
  const press = floor.state.plants.press!;
  expect(press.output).toEqual({ "metal-frame": 30 });
  expect([press.input, press.staged]).toEqual([{}, undefined]);
  // Without an order it takes what fits, and no part takes the room of another.
  const { bufferUnits } = FACTORY_PROFILES[press.facility];
  const most = (id: string) => handRoom(floor, "press", id).room;
  expect(most("iron-ingot") + most("nickel-ingot")).toBeLessThanOrEqual(
    bufferUnits,
  );
  handLoad(floor, "press", "iron-ingot", most("iron-ingot"));
  expect(handRoom(floor, "press", "iron-ingot").reason).toBe(
    "The input slot is full",
  );
  expect(most("nickel-ingot")).toBeGreaterThan(2);

  // Sequential hand loading on the refinery turns 5 polymer-resin + 5 iron-ore into 9 hull-paint.
  changeOrder(floor, "refinery", "stop");
  startOrder(floor, "refinery", "hull-paint", 1, isInventoryItem);
  expect(orderNeeds(floor, "refinery", "polymer-resin")).toBe(5);
  handLoad(floor, "refinery", "polymer-resin", 5);
  advanceFloor(floor, 20);
  handLoad(floor, "refinery", "iron-ore", 5);
  advanceFloor(floor, 300);
  expect(floor.state.plants.refinery!.output).toEqual({ "hull-paint": 9 });
});

test("a selected pass takes ten once, keeps its yield through pause and save, and sends only that grade down the belt", () => {
  const floor = line("keystone-iron", 0);
  stop(floor);
  const [work] = workshopProducts(
    catalog.get("iron-ingot")!,
    workshopLimits(1, { industry: 4, engineering: 0 }, 5),
  ).filter((p) => p.recipe!.inputs["iron-ingot"]);
  const feed = Object.values(floor.state.bins).find((b) =>
    b.lanes?.some((l) => l.includes("iron-ore")),
  )!;
  feed.stock = { "iron-ingot": 10 };
  startOrder(floor, "smelter", work.id, 1, any, work);
  expect(() => startOrder(floor, "smelter", work.id, 1, any, work)).toThrow(
    "Stop",
  );
  for (let i = 0; i < 500 && !floor.state.plants.smelter.job; i++)
    stepFloor(floor);
  expect(floor.state.plants.smelter.job?.escrow).toEqual({ "iron-ingot": 10 });
  changeOrder(floor, "smelter", "pause");
  const restored = loadLine(
    catalog,
    floor.state.layout,
    saveLine(floor),
    floor.state.bins,
  );
  advanceFloor(restored, HOUR);
  expect(restored.state.orders!.smelter.done).toBe(0);
  changeOrder(restored, "smelter", "resume");
  advanceFloor(restored, HOUR);
  expect(restored.state.bins.goods.stock).toEqual({ "iron-ingot#G2": 3 });
});

test("a heavy fabricator can assemble a station core for freight without an output belt", async () => {
  const { isInventoryItem } = await import("@sidereal/content/inventory");
  const { handLoad, handStock, ofHands } = await import("./factory-orders");
  const layout = emptyLayout(12, 12);
  layout.machines = [
    {
      id: "press",
      facility: "fabricator_lg",
      size: "sm",
      x: 5,
      y: 5,
      turns: 0,
    },
  ];
  const product = "item:station-core",
    recipe = catalog.get(product)!.recipe!;
  const floor = createFloor(catalog, layout, { press: product }, {});
  expect(orderLimit(floor, "press", product, isInventoryItem)).toBeUndefined();
  for (const [id, n] of Object.entries(recipe.inputs))
    handLoad(floor, "press", id, n);
  advanceFloor(floor, (recipe.seconds + 1) * 20);
  expect(handStock(floor, "press", "out")).toEqual({ [product]: 1 });
  expect(ofHands(product)).toEqual("station-core");
});
