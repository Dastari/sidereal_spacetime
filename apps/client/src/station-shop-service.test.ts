import { shipSizeClass } from "./station-docking";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { shopOffers, stationShop } from "@sidereal/content/station-shops";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { itemDetails } from "@sidereal/canvas-ui/item-details";
import type { DbConnection } from "@sidereal/net";
import { beforeEach, expect, it, vi } from "vitest";
import {
  openStationShopService,
  shopOfPanel,
  shopThings,
  shopStock,
  shopsInReach,
} from "./station-shop-service";

vi.mock("./station-docking", () => ({
  shipSizeClass: vi.fn((_db: unknown, id: string) =>
    id === "wren" ? "S" : "L",
  ),
}));

const windows = vi.hoisted(() => ({
  read: undefined as any,
  actions: undefined as any,
  kind: "",
}));
vi.mock("@sidereal/canvas-ui/shop-window", () => ({
  createShopWindow: (read: unknown, actions: unknown) => (
    Object.assign(windows, { read, actions, kind: "full" }),
    { dispose() {} }
  ),
}));
vi.mock("@sidereal/canvas-ui/shop-kiosk", () => ({
  createKioskWindow: (read: unknown, actions: unknown) => (
    Object.assign(windows, { read, actions, kind: "kiosk" }),
    { dispose() {} }
  ),
}));
vi.mock("@sidereal/canvas-ui/shop-freight", () => ({
  createFreightWindow: (read: unknown, actions: unknown) => (
    Object.assign(windows, { read, actions, kind: "freight" }),
    { dispose() {} }
  ),
}));

const NOW = 1_800_000_000_000;
const rows = (list: unknown[] = []) => ({
  iter: () => list[Symbol.iterator](),
});
function world(
  shopId: string,
  patch: Record<string, unknown[]> = {},
  spot?: { deck: number; x: number; y: number },
  run?: () => Promise<void>,
) {
  const buyShopItem = vi.fn(async (_: unknown) => {}),
    sellShopItem = vi.fn(async (_: unknown) => {}),
    sellShipCargo = vi.fn(async (_: unknown) => {}),
    sellBulkGoods = vi.fn(async (_: unknown) => {}),
    buyBulkDelivery = vi.fn(async (_: unknown) => {}),
    buyYardShip = vi.fn(async (_: unknown) => {}),
    sellShipToYard = vi.fn(async (_: unknown) => {}),
    claimTestAllowance = vi.fn(async (_: unknown) => {}),
    loadStationFreight = vi.fn(async (_: unknown) => {}),
    takeStationJob = vi.fn(async (_: unknown) => {}),
    claimStationJob = vi.fn(async (_: unknown) => {}),
    dropStationJob = vi.fn(async (_: unknown) => {});
  const db = {
    ownActiveCharacter: rows([{ characterId: "me" }]),
    ownCharacters: rows([{ id: "me", connected: true }]),
    visibleStationShops: rows([
      { id: "a", stationId: "s1", planId: "keystone", shopId, open: true },
    ]),
    visibleShopShelves: rows(),
    ownResaleOffers: rows(),
    visibleStationPurse: rows(),
    visibleStationDeliveries: rows(),
    ownProgress: rows([{ experience: 0n }]),
    ownStationFreight: rows(),
    ownLawCase: rows(),
    ownStationBerth: rows(),
    visibleStations: rows([
      { stationId: "s1", planId: "keystone", planRevision: 3 },
    ]),
    visibleStationSections: rows(),
    ownShips: rows([{ id: "wren", name: "Morning Star" }]),
    ownCurrencies: rows(),
    ownCurrencyChanges: rows(),
    ownJobs: rows(),
    ownFactions: rows(),
    ownCharacterWallet: rows([
      { characterId: "me", credits: 900n, revision: 1n },
    ]),
    ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, rows(v)])),
  };
  let selectedShipId = "wren";
  const connection = {
    procedures: {
      shopDelivery: async () =>
        JSON.stringify({
          stationId: "s1",
          selectedShipId,
          chosenShipId: selectedShipId,
          ships: [
            { id: "wren", name: "Morning Star" },
            { id: "new", name: "Curlew" },
          ],
        }),
    },
    isActive: true,
    db,
    reducers: {
      chooseStationShip: async ({ shipId }: { shipId: string }) => {
        selectedShipId = shipId;
      },
      buyShopFreight: vi.fn(async () => {}),
      buyShopItem,
      sellShopItem,
      sellShipCargo,
      sellBulkGoods,
      buyBulkDelivery,
      buyYardShip,
      sellShipToYard,
      claimTestAllowance,
      loadStationFreight,
      takeStationJob,
      claimStationJob,
      dropStationJob,
    },
  } as unknown as DbConnection;
  const invalidate = vi.fn(),
    bought = vi.fn();
  const service = openStationShopService(connection, shopId, {
    close: vi.fn(),
    invalidate,
    bought,
    inventory: () =>
      ({
        revision: "41",
        items: [{ id: "gun", definitionId: "rifle" }],
      }) as never,
    look: () => ({}),
    reducedMotion: () => false,
    now: () => NOW,
    spot: () => spot,
    service: () =>
      run && { label: "Change your ship", short: "Your ship", run },
  })!;
  return {
    service,
    connection,
    buyShopItem,
    sellShopItem,
    sellShipCargo,
    sellBulkGoods,
    buyBulkDelivery,
    buyYardShip,
    sellShipToYard,
    claimTestAllowance,
    loadStationFreight,
    takeStationJob,
    claimStationJob,
    dropStationJob,
    invalidate,
    bought,
  };
}
const settled = () => new Promise((done) => setTimeout(done));
beforeEach(() =>
  Object.assign(windows, { read: undefined, actions: undefined, kind: "" }),
);

it("opens the small window for a kiosk and the full one for a shop", () => {
  world("kiosk-1");
  expect(windows.kind).toBe("kiosk");
  world("weapons");
  expect(windows.kind).toBe("full");
  expect(windows.read().name).toBe(stationShop("weapons")!.name);
});
it("lists only shops the server sent, and ignores ones it does not know", () => {
  const { connection } = world("weapons", {
    visibleStationShops: [
      { shopId: "weapons", planId: "keystone" },
      { shopId: "from-a-newer-server", planId: "keystone" },
    ],
  });
  const list = shopsInReach(connection);
  expect(list.map((s) => shopOfPanel(s.id)?.shopId)).toEqual(["weapons"]);
  expect(shopOfPanel("cargo")).toBeUndefined();
  expect(shopsInReach(null)).toEqual([]);
});
it("shows what the server says is left, and nothing comes back by the clock", () => {
  const offer = shopOffers(stationShop("weapons")!)[0]!;
  const left = (minutesAgo: number) => {
    world("weapons", {
      visibleShopShelves: [
        {
          shopId: "weapons",
          definitionId: offer.definitionId,
          quality: offer.quality,
          quantity: 0,
          sinceMicros: BigInt(NOW - minutesAgo * 60_000) * 1000n,
        },
      ],
    });
    return windows.read().goods[0].left;
  };
  expect(left(1)).toBe(0);
  expect(left(60 * 24)).toBe(0);
});
it("shows what a hand can use before what waits for its use", () => {
  world("general");
  const usable = (
    windows.read().goods as { definition: Parameters<typeof itemDetails>[0] }[]
  )
    .filter(({ definition }) => definition.category)
    .map(({ definition }) => itemDetails(definition).usable);
  expect(usable).toContain(false);
  expect(usable.lastIndexOf(true)).toBeLessThan(usable.indexOf(false));
});
it("sends the price shown and the inventory revision, one order at a time", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 720, "common");
  windows.actions.buy("rifle", 1, 720, "common");
  expect(windows.read().pending).toBe(true);
  expect(w.buyShopItem).toHaveBeenCalledTimes(1);
  // Nobody is thanked before the server has said yes.
  expect(w.bought).not.toHaveBeenCalled();
  expect(w.buyShopItem.mock.calls[0]![0]).toMatchObject({
    shopId: "weapons",
    definitionId: "rifle",
    quality: "common",
    quantity: 1,
    expectedUnitPrice: 720n,
    expectedRevision: 41n,
  });
  await settled();
  expect(windows.read()).toMatchObject({
    pending: false,
    notice: { tone: "success" },
  });
  expect(w.bought.mock.calls).toEqual([["weapons"]]);
  windows.actions.buy("rifle", 1, 720, "common");
  await settled();
  const ids = w.buyShopItem.mock.calls.map(
    (c) => (c[0] as { operationId: string }).operationId,
  );
  expect(new Set(ids).size).toBe(2);
});
it("orders the quality that was chosen, and knows the customer's level", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 1080, "uncommon");
  await settled();
  expect(w.buyShopItem.mock.calls[0]![0]).toMatchObject({
    quality: "uncommon",
    expectedUnitPrice: 1080n,
  });
  expect(windows.read().level).toBe(1);
  const rifles = windows
    .read()
    .goods.filter(
      (g: { definition: { id: string } }) => g.definition.id === "rifle",
    );
  expect(rifles).toMatchObject([
    { quality: "common", price: 720, left: 4 },
    { quality: "uncommon", price: 1080, left: 2 },
  ]);
});
it("counts every quality of a model as what is left on its shelf", () => {
  const row = (quality: string) => ({
    shopId: "weapons",
    definitionId: "rifle",
    quality,
    quantity: 0,
    sinceMicros: BigInt(NOW) * 1000n,
  });
  const stock = (...rows: unknown[]) =>
    shopStock(
      world("weapons", { visibleShopShelves: rows }).connection,
      NOW,
    ).find((r) => r.definitionId === "rifle");
  expect(stock(row("common"))).toMatchObject({ left: 2 });
  expect(stock(row("common"), row("uncommon"))).toMatchObject({ left: 0 });
});
it("shows prices by the stock, the next ship with its goods, and what the shops can pay", () => {
  const goods = (
    id: string,
    quality: string,
    count: number,
    shop = "weapons",
  ) => [shop, id, quality, count] as const;
  world("weapons", {
    visibleShopShelves: ["common", "uncommon"].map((quality) => ({
      shopId: "weapons",
      definitionId: "rifle",
      quality,
      quantity: quality === "common" ? 1 : 0,
      sinceMicros: 0n,
    })),
    visibleStationPurse: [
      { stationId: "s1", credits: 200n, sinceMicros: BigInt(NOW) * 1000n },
    ],
    visibleStationDeliveries: [
      {
        route: "supply",
        stationId: "s1",
        loaded: true,
        arrivesMicros: BigInt(NOW + 130 * 60_000) * 1000n,
        captainNews: "Freighter seeks an escort, 12 cr",
        captainDueMicros: BigInt(NOW + 25 * 60_000) * 1000n,
        goods: JSON.stringify([
          goods("rifle", "uncommon", 1),
          goods("drink-tea", "common", 6, "general"),
        ]),
      },
      // Brings ship parts, which this shop does not sell.
      {
        route: "parts",
        stationId: "s1",
        loaded: false,
        arrivesMicros: BigInt(NOW) * 1000n,
        goods: "[]",
      },
    ],
    ownResaleOffers: [{ itemId: "gun", credits: 720n }],
  });
  const view = windows.read();
  expect(view.trade).toMatchObject({
    ship: { name: "Supply ship", when: "in 2 h 10 min", brings: 1 },
    captainNews: "Freighter seeks an escort, 12 cr · Arrives in 25 min",
    purse: 200,
  });
  const rifles = view.goods.filter((g: any) => g.definition.id === "rifle");
  expect(rifles).toMatchObject([
    { left: 1, price: 990, usual: 720, coming: 0 },
    { left: 0, price: 1620, usual: 1080, coming: 1 },
  ]);
  // One of four is left, so it is worth more to the shop than its purse holds.
  expect(view.resale).toMatchObject([
    { credits: 369, refusal: "Not enough money left here" },
  ]);
});
it("reports an empty supplier only for the grade and shop which missed out", () => {
  world("weapons", {
    visibleShopShelves: ["common", "uncommon"].map((quality) => ({
      shopId: "weapons",
      definitionId: "rifle",
      quality,
      quantity: 0,
      sinceMicros: 0n,
    })),
    visibleStationDeliveries: [
      {
        route: "supply",
        stationId: "s1",
        loaded: true,
        arrivesMicros: BigInt(NOW) * 1000n,
        goods: "[]",
        short: JSON.stringify([
          ["weapons", "rifle", "common", 1],
          ["general", "rifle", "uncommon", 1],
        ]),
      },
    ],
  });
  const rifles = windows
    .read()
    .goods.filter((g: any) => g.definition.id === "rifle");
  expect(rifles.map((g: any) => g.origin)).toEqual([
    "Keystone workshop · store ran out",
    "Keystone workshop · not in this load",
  ]);
});
it("says why the server refused", async () => {
  const w = world("weapons");
  w.buyShopItem.mockRejectedValueOnce(new Error("not enough credits"));
  windows.actions.buy("rifle", 1, 720, "common");
  await settled();
  expect(windows.read().notice).toEqual({
    text: "Not enough credits",
    tone: "danger",
  });
  expect(w.bought).not.toHaveBeenCalled();
});
it("offers for resale only what this shop deals in", () => {
  const carried = { ownResaleOffers: [{ itemId: "gun", credits: 288n }] };
  world("weapons", carried);
  expect(windows.read().resale).toHaveLength(1);
  world("armour", carried);
  expect(windows.read().resale).toEqual([]);
});
it("says at a shelf what only the counter does, before the press (#1241)", () => {
  const shop = stationShop("general")!,
    station = stationStructure("keystone", 3)!,
    { desks, displays, rooms } = shopLayout(station, shop)!,
    room = station.rooms.get(rooms[0]!)!,
    wing = station.plan.wings.find((w) => w.id === room.wing)!;
  const stand = ([u, v]: readonly [number, number]) => {
    const [x, y] = wingToStation(wing, [u, v]);
    world(
      "general",
      {
        ownCargoResaleOffers: [
          {
            definitionId: "repair-tool",
            quality: "common",
            credits: 180n,
            itemId: "tool",
            containerName: "Crate",
            refusal: "",
          },
        ],
      },
      { deck: room.deck, x, y },
    );
    const { goods, resale, trade } = windows.read();
    return {
      trade,
      sale: resale[0].refusal,
      counterOnly: (id: string) =>
        goods.find((g: any) => g.definition.id === id).counterOnly,
    };
  };
  const desk = desks.find((d) => d.service === "shop")!;
  const counter = stand(desk.at);
  expect(counter.trade).toBeDefined();
  expect(counter.sale).toBeUndefined();
  expect(counter.counterOnly("wrench")).toBe(false);
  // The shelf that is farthest from the counter.
  const far = (d: (typeof displays)[number]) =>
    Math.hypot(d.at[0] - desk.at[0], d.at[1] - desk.at[1]);
  const display = [...displays].sort((a, b) => far(b) - far(a))[0]!;
  const shelf = stand(display.at);
  expect(shelf.trade).toBeUndefined();
  expect(shelf.sale).toBe("Only at the counter");
  expect(shelf.counterOnly(display.definitionId)).toBe(false);
  expect(shelf.counterOnly("wrench")).toBe(true);
});
it("offers for resale only what is still carried", async () => {
  const w = world("weapons", {
    ownResaleOffers: [
      { itemId: "gun", credits: 600n },
      { itemId: "gone", credits: 5n },
    ],
  });
  expect(windows.read().resale).toMatchObject([
    { itemId: "gun", credits: 240 },
  ]);
  windows.actions.sell("gun", 240);
  await settled();
  expect(windows.read().notice.text).toMatch(/for at least 240 cr$/);
  expect(w.sellShopItem.mock.calls[0]![0]).toMatchObject({
    itemId: "gun",
    expectedCredits: 240n,
    expectedRevision: 41n,
  });
});
it("sells goods out of the ship, but not those beside its cargo grid", async () => {
  const goods = {
    definitionId: "rifle",
    quality: "common",
    credits: 600n,
  };
  const changes: unknown[] = [];
  const w = world("weapons", {
    ownCurrencyChanges: changes,
    ownCargoResaleOffers: [
      { ...goods, itemId: "locked", containerName: "", refusal: "In a locker" },
      { ...goods, itemId: "crated", containerName: "Crate", refusal: "" },
    ],
  });
  const [first, second] = windows.read().resale;
  expect(first).toMatchObject({
    itemId: "crated",
    credits: 240,
    cargo: "In Crate on the cargo grid",
  });
  expect(first.refusal).toBeUndefined();
  expect(second).toMatchObject({
    refusal: "Not on the cargo grid",
    cargo: "In a locker",
  });
  windows.actions.sell("crated", first.credits);
  changes.push({
    id: "paid",
    currency: "credits",
    reason: "shop-sell",
    delta: 240n,
  });
  await settled();
  expect(windows.read().notice.text).toMatch(/out of your ship for 240 cr$/);
  expect(w.sellShopItem).not.toHaveBeenCalled();
  expect(w.sellShipCargo.mock.calls[0]![0]).toMatchObject({
    itemId: "crated",
    expectedCredits: 240n,
  });
});
it("sells ore by the kilogram, as much as the shop has room and money for", async () => {
  const ore = {
    ...{ definitionId: "iron-ore", quantity: 1_500 },
    ...{ refusal: "", room: 0 },
  };
  const shelf = (quantity: number) => ({
    ...{ id: "o", shopId: "hull-and-paint", definitionId: "iron-ore" },
    ...{ quality: "common", quantity, sinceMicros: 0n },
  });
  const old = {
    id: "old",
    currency: "credits",
    reason: "shop-sell",
    delta: 19n,
  };
  const changes = [old];
  const offer = (quantity: number, credits: bigint) => {
    const w = world("hull-and-paint", {
      ownCurrencyChanges: changes,
      ownBulkOffers: [ore],
      visibleShopShelves: [shelf(quantity)],
      visibleStationPurse: [
        { stationId: "s1", credits, sinceMicros: BigInt(NOW) * 1000n },
      ],
    });
    return { w, item: windows.read().resale[0] };
  };
  const { w, item } = offer(1_200, 5_000n);
  expect(item.bulk).toMatchObject({ have: 1_500, most: 800 });
  expect(item.cargo).toMatch(/room for 800 kg.*makes iron ingot/i);
  windows.actions.sell(item.itemId, item.bulk.credits(300), 300);
  const paid = item.bulk.credits(300) + 1;
  changes.push(
    { ...old, id: "job", reason: "job", delta: 90n },
    { ...old, id: "ore", delta: BigInt(paid) },
  );
  await settled();
  expect(windows.read().notice.text).toBe(
    `Sold 300 kg of iron ore for ${paid.toLocaleString("en-AU")} cr`,
  );
  expect(w.sellBulkGoods.mock.calls[0]![0]).toMatchObject({
    ...{ definitionId: "iron-ore", quantity: 300 },
    expectedCredits: BigInt(item.bulk.credits(300)),
  });
  expect(offer(2_000, 5_000n).item.refusal).toMatch(/enough/);
  expect(offer(0, 0n).item.refusal).toMatch(/money/);
  expect(offer(0, 50n).item.cargo).toMatch(/money for \d+ kg/);
});
it("buys metal by the kilogram into the crates of the ship, at the price it showed (#1441)", async () => {
  const w = world("general", {
    ownBulkOffers: [
      {
        ...{ definitionId: "iron-ingot", quantity: 0 },
        ...{ refusal: "", room: 600 },
      },
    ],
    visibleShopShelves: [
      {
        ...{ id: "i", shopId: "general", definitionId: "iron-ingot" },
        ...{ quality: "common", quantity: 2_400, sinceMicros: 0n },
      },
    ],
  });
  const { goods, resale } = windows.read(),
    iron = goods.find((g: any) => g.definition.id === "iron-ingot");
  // Nothing to sell of it, so it is not in that list.
  expect(resale.map((r: any) => r.definition.id)).not.toContain("iron-ingot");
  expect(iron.bulk.room).toBe(600);
  expect(iron.bulk.most).toBeGreaterThan(20);
  windows.read().delivery("iron-ingot", 100, true);
  await settled();
  windows.actions.buyBulk("iron-ingot", 100, iron.bulk.credits(100));
  await settled();
  expect(w.buyBulkDelivery.mock.calls[0]![0]).toMatchObject({
    ...{ definitionId: "iron-ingot", quantity: 100 },
    expectedShipId: "wren",
    expectedCredits: BigInt(iron.bulk.credits(100)),
  });
  // Each one costs a little more than the one before.
  expect(iron.bulk.credits(100)).toBeGreaterThan(100 * iron.price);
});
it("shows the player's own order first, with its time, and no second one can be taken (#1438)", () => {
  const order = {
    ...{ shopId: "hull-and-paint", quantity: 100, credits: 60n },
    ...{ state: "open", have: 0, refusal: "" },
  };
  world("hull-and-paint", {
    visibleStationOrders: [
      { ...order, id: "a", definitionId: "iron-ore" },
      { ...order, id: "b", definitionId: "silica", state: "taken" },
      { ...order, id: "c", definitionId: "nickel-ore", state: "mine" },
      { ...order, id: "d", definitionId: "iron-ingot", shopId: "general" },
    ],
    ownQuests: [
      {
        ...{ questId: "order:c", state: "active" },
        endsMicros: BigInt(NOW + 90_000) * 1000n,
      },
    ],
  });
  expect(
    windows.read().orders.map((o: any) => [o.id, o.leftS, o.refusal]),
  ).toEqual([
    ["c", 90, undefined],
    ["a", undefined, "You have an order"],
    ["b", undefined, "You have an order"],
  ]);
});
it("points back to the Ship Hall counter when the server refuses to open the builder", async () => {
  const station = stationStructure("keystone", 3)!,
    layout = shopLayout(station, stationShop("ship-hall")!)!,
    wing = station.plan.wings.find((w) => w.id === layout.wing)!,
    // Approach from the west of every service position at this counter.
    [x, y] = layout.desks
      .filter((d) => d.service === "shop")
      .map((d) => wingToStation(wing, d.at))
      .sort(([a], [b]) => a - b)[0]!,
    spot = { deck: layout.deck, x, y },
    run = vi
      .fn()
      .mockRejectedValueOnce(Error("Go to the counter first"))
      .mockRejectedValueOnce(Error("No power"));
  const { connection } = world("ship-hall", {}, spot, run);
  spot.x -= 8;
  Object.assign(connection.db, { visibleStationShops: rows() });
  windows.read().service.run();
  expect(windows.read().pending).toBe(true);
  await settled();
  expect(windows.read().notice).toEqual({
    text: "Go to the counter, 8 m east.",
    tone: "danger",
  });
  windows.read().service.run();
  await settled();
  expect(windows.read().notice.text).toBe("No power");
});
it("offers the ships of the yard with their price, and loads freight into the ship one came with", async () => {
  const w = world("ship-hall", {
    ownStationBerth: [
      {
        ...{ phase: "docked", stationId: "s1", berthId: "N2" },
        ...{ shipId: "new", phaseMicros: 1n },
      },
    ],
    visibleStationPurse: [{ credits: 9_004n, sinceMicros: 1n << 60n }],
    ownYardOffers: [
      {
        ...{ shipId: "new", name: "Curlew", berthId: "N2", credits: 12_630n },
        ...{ damaged: false, crates: 0, refusal: "" },
      },
    ],
    visibleYardShips: [
      {
        ...{ id: "y", prefabId: "fed.s.shuttle-plan", stock: 1, doneKg: 0 },
        waitsForJson: '["glass"]',
      },
    ],
  });
  const [ship] = windows.read().yard;
  expect(ship).toMatchObject({ stock: 1, waitsFor: ["Glass panes"] });
  expect(ship.price).toBeGreaterThan(20_000);
  windows.actions.buyShip(ship.id, ship.price);
  await settled();
  expect(w.buyYardShip.mock.calls[0]![0]).toMatchObject({
    prefabId: ship.id,
    expectedCredits: BigInt(ship.price),
  });
  expect(windows.read().notice.text).toMatch(/CURLEW is yours, at berth N2/);
  // The yard pays no more than the shops have, and says so.
  const [mine] = windows.read().ownShips;
  expect(mine).toMatchObject({ credits: 9_000, worth: 12_630 });
  windows.actions.sellShip(mine.id, mine.credits);
  await settled();
  expect(w.sellShipToYard.mock.calls[0]![0]).toMatchObject({
    shipId: "new",
    expectedCredits: 9_000n,
  });
  const berth = { phase: "docked", stationId: "s1" };
  world("freight", {
    ownStationBerth: [
      { ...berth, shipId: "new" },
      { ...berth, shipId: "wren" },
    ],
    ownStationVisit: [{ returnShipId: "wren" }],
  });
  windows.read();
  await settled();
  expect(windows.read()).toMatchObject({
    ship: "Morning Star",
    delivery: { choose: expect.any(Function) },
  });
  windows.read().delivery.choose("new");
  await settled();
  windows.read();
  await settled();
  expect(windows.read().ship).toBe("your ship");
});
it("shows test credits only when the server offers them, and no goods once out of reach", () => {
  world("weapons");
  expect(windows.read().allowance).toBe(false);
  world("weapons", {
    visibleStationShops: [
      { shopId: "weapons", planId: "keystone", open: true, testCredits: true },
    ],
  });
  expect(windows.read().allowance).toBe(true);
  world("weapons", { visibleStationShops: [] });
  expect(windows.read()).toMatchObject({
    allowance: false,
    closed: "Too far from the counter",
  });
});
it("an old counter cannot display another station's visitors and route jobs", () => {
  const { connection } = world("orion-quartermaster");
  expect(windows.read().jobs.length).toBeGreaterThan(0);
  Object.assign(connection.db, {
    visibleStationShops: rows([
      {
        stationId: "s2",
        planId: "tumbe",
        shopId: "outpost-trader",
        open: true,
      },
    ]),
    visibleStationDeliveries: rows([
      {
        stationId: "s2",
        route: "supply",
        captainNews: "At the berth",
        lastRaid: BigInt(NOW - 1000) * 1000n,
        previousRaid: 0n,
        arrivesMicros: BigInt(NOW + 600000) * 1000n,
        loaded: true,
        goods: "[]",
      },
    ]),
    visibleStationPurse: rows([
      { stationId: "s2", credits: 3000n, sinceMicros: BigInt(NOW) * 1000n },
    ]),
  });
  expect(windows.read().trade).toBeUndefined();
  expect(windows.read().jobs).toEqual([]);
});
it("restores jobs and news only at the original, open counter", () => {
  const shopId = "orion-quartermaster";
  const { connection } = world(shopId);
  const visit = (stationId: string, open: boolean) => {
    Object.assign(connection.db, {
      visibleStationShops: rows([
        { stationId, shopId, planId: "keystone", open },
      ]),
    });
    return windows.read();
  };
  expect(visit("s1", false)).toMatchObject({ jobs: [], trade: undefined });
  expect(visit("s2", true)).toMatchObject({
    closed: "Too far from the counter",
    jobs: [],
    trade: undefined,
  });
  const back = visit("s1", true);
  expect(back.jobs.length).toBeGreaterThan(0);
  expect(back.trade).toBeDefined();
});
it("does not touch the screen after it closed", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 720, "common");
  w.service.dispose();
  const drawn = w.invalidate.mock.calls.length;
  await settled();
  expect(w.invalidate.mock.calls.length).toBe(drawn);
});

it("offers the counter, and each item on show in the quality that is left", () => {
  const shop = stationShop("weapons")!;
  const things = (shelves: unknown[] = []) =>
    shopThings(
      world("weapons", { visibleShopShelves: shelves }).connection,
      NOW,
    );
  expect(things().counter(shop)).toEqual({
    panel: "shop:weapons",
    label: "Shop",
    object: "Weapons",
    spoken: "Shop at Weapons",
    refusal: undefined,
  });
  const { definitionId } = shopLayout(
      stationStructure("keystone", 3)!,
      shop,
    )!.displays.find((d) => d.piece.includes("/stand.plinth-"))!,
    offer = shopOffers(shop).find((o) => o.definitionId === definitionId)!;
  const ware = things().ware(shop, definitionId)!;
  expect(ware).toMatchObject({
    panel: `shop:weapons:${definitionId}`,
    label: "Buy",
    refusal: undefined,
  });
  expect(ware.detail).toContain(`${offer.price} cr`);
  expect(shopOfPanel(ware.panel)).toEqual({ shopId: "weapons", definitionId });
  const sold = {
    shopId: "weapons",
    definitionId,
    quality: offer.quality,
    quantity: 0,
    sinceMicros: BigInt(NOW) * 1000n,
  };
  // With the common ones gone, the display holds the uncommon one.
  const dearer = things([sold]).ware(shop, definitionId)!;
  expect(dearer.refusal).toBeUndefined();
  expect(dearer.detail).not.toContain(` ${offer.price} cr`);
  expect(
    things([sold, { ...sold, quality: "uncommon" }]).ware(shop, definitionId)
      ?.refusal,
  ).toBe("Sold out");
});

it("says where a part too heavy to carry went", async () => {
  const engine = "part.ion-drive.sm";
  const aboard = world("engines", {
    ownStationFreight: [{ definitionId: engine }],
  });
  windows.read().delivery(engine, 1);
  await settled();
  expect(windows.read().delivery(engine, 1).label).toBe("MORNING STAR");
  windows.actions.buy(engine, 1, 5500, "common");
  await settled();
  expect(aboard.connection.reducers.buyShopFreight).toHaveBeenCalledWith(
    expect.objectContaining({ expectedShipId: "wren" }),
  );
  expect(windows.read().notice.text).toMatch(/Loaded into MORNING STAR/);
  const waiting = world("engines");
  vi.spyOn(waiting.connection.procedures, "shopDelivery").mockResolvedValue(
    JSON.stringify({ stationId: "s1", ships: [], selectedShipId: "" }),
  );
  windows.read().delivery(engine, 1);
  await settled();
  windows.actions.buy(engine, 1, 5500, "common");
  await settled();
  expect(windows.read().notice.text).toMatch(/Freight exchange/);
  expect(
    windows
      .read()
      .goods.every(
        (g: { freight?: boolean; definition: { id: string } }) =>
          !!g.freight === g.definition.id.startsWith("part."),
      ),
  ).toBe(true);
});
it("sends nobody at the outpost to a counter that only Keystone has", () => {
  world("outpost-trader", {
    visibleStationShops: [
      {
        ...{ id: "a", stationId: "s1", planId: "tumbe", open: true },
        shopId: "outpost-trader",
      },
    ],
  });
  const heavy = windows
    .read()
    .goods.filter((g: { freight?: boolean }) => g.freight);
  expect(heavy.length).toBeGreaterThan(0);
  for (const { freightAt } of heavy) expect(freightAt).toBe("Workshop counter");
});
it("lists the parts of the Ship Hall in a small shop, but not for sale (#917)", () => {
  const { connection } = world("engines");
  const goods: { definition: { id: string }; soldAt?: string }[] =
    windows.read().goods;
  expect(
    goods.filter((g) => g.soldAt).map((g) => [g.definition.id, g.soldAt]),
  ).toContainEqual(["part.ion-drive.md", "Ship Hall, deck 2"]);
  expect(
    goods.find((g) => g.definition.id === "part.ion-drive.sm")!.soldAt,
  ).toBeUndefined();
  const things = shopThings(connection, NOW);
  expect(
    things.ware(stationShop("ship-hall")!, "part.reactor.md"),
  ).toMatchObject({
    label: "Buy",
    object: expect.any(String),
    detail: expect.stringMatching(/^\(3 × 3 tiles, 2\.7 × 2\.2 m\) · 22,?000/),
  });
  expect(things.ware(stationShop("power")!, "part.reactor.md")).toBeUndefined();
});
it("keeps a full ship in the freight list and blocks its loads (#2143)", async () => {
  const f = world("freight", {
    ownStationFreight: [
      { id: "f1", stationId: "s1", definitionId: "part.rcs.sm", quantity: 2 },
    ],
  });
  vi.spyOn(f.connection.procedures, "shopDelivery").mockResolvedValue(
    JSON.stringify({
      stationId: "s1",
      selectedShipId: "",
      chosenShipId: "wren",
      ships: [{ id: "wren", name: "Wren", full: true, loadable: [] }],
    }),
  );
  windows.read();
  await settled();
  expect(windows.read()).toMatchObject({
    ship: "Morning Star",
    delivery: {
      blocked: true,
      explanation: "No room aboard WREN",
      choices: [
        { disabled: true, chosen: true, reason: "No room aboard WREN" },
      ],
    },
  });
  windows.actions.load("f1");
  expect(f.loadStationFreight).not.toHaveBeenCalled();
});
it("lists what waits at this station and loads it into the ship docked here", async () => {
  const goods = [
    {
      id: "f1",
      stationId: "s1",
      definitionId: "part.rcs.sm",
      quality: "common",
      quantity: 2,
    },
    {
      id: "f2",
      stationId: "s2",
      definitionId: "part.rcs.sm",
      quality: "common",
      quantity: 1,
    },
  ];
  const away = world("freight", {
    ownStationFreight: goods,
    ownStationBerth: [{ shipId: "wren", stationId: "s1", phase: "approach" }],
  });
  expect(windows.kind).toBe("freight");
  expect(windows.read().ship).toBeUndefined();
  windows.actions.load("f1");
  expect(away.loadStationFreight).not.toHaveBeenCalled();
  const here = world("freight", {
    ownStationFreight: goods,
    ownStationBerth: [{ shipId: "wren", stationId: "s1", phase: "docked" }],
  });
  windows.read();
  await settled();
  expect(windows.read()).toMatchObject({
    ship: "Morning Star",
    goods: [{ id: "f1", quantity: 2 }],
  });
  windows.actions.load("f1");
  expect(here.loadStationFreight).toHaveBeenCalledWith(
    expect.objectContaining({ freightId: "f1", shipId: "wren" }),
  );
  await settled();
  expect(windows.read().notice.text).toMatch(/Loaded RCS/);
});
it("says why a shop serves nobody, in its window and beside its counter", () => {
  const shut = (level?: string) => {
    const w = world("weapons", {
      visibleStationShops: [
        { stationId: "s1", planId: "keystone", shopId: "weapons", open: false },
      ],
      visibleStationSections: level
        ? [{ stationId: "s1", sectionId: "market", level, motion: true }]
        : [],
    });
    return [
      windows.read().closed,
      shopThings(w.connection, NOW).counter(stationShop("weapons")!).refusal,
    ];
  };
  expect(shut()).toEqual(["Closed", "Closed"]);
  for (const level of ["low", "emergency"])
    expect(shut(level)).toEqual(["No power", "No power"]);
});

it("counts Chits at a quartermaster and hands on its job", async () => {
  const w = world("orion-quartermaster", {
    ownCurrencies: [
      { currency: "chits:federation", balance: 85n, earned: 260n },
    ],
  });
  expect(windows.read()).toMatchObject({
    currency: "chits:federation",
    balance: 85,
    faction: { name: "Orion Crest", earned: 260 },
    jobs: [{ id: "patrol-federation", state: "free", credits: 600, chits: 20 }],
  });
  windows.actions.jobs.take("patrol-federation");
  await settled();
  expect(w.takeStationJob).toHaveBeenCalledWith({
    jobId: "patrol-federation",
    operationId: expect.any(String),
  });
  windows.actions.jobs.claim("patrol-federation");
  await settled();
  expect(windows.read().notice.text).toMatch(/thank you for the patrol/i);
  windows.actions.jobs.drop("patrol-federation");
  await settled();
  expect(w.claimStationJob).toHaveBeenCalledTimes(1);
  expect(w.dropStationJob).toHaveBeenCalledWith({ jobId: "patrol-federation" });
  // An ordinary shop goes on in credits.
  world("weapons");
  expect(windows.read()).toMatchObject({ currency: "credits", balance: 900 });
  expect(windows.read().faction).toBeUndefined();
});
it("shows the jobs at the board on the wall as well, and nowhere else", () => {
  const jobs = (x: number, y: number) => {
    world("orion-quartermaster", {}, { deck: 3, x, y });
    return windows.read().jobs.length;
  };
  expect(jobs(164.1, 74.7)).toBe(1);
  expect(jobs(164.1, 71)).toBe(0);
});
it("names the escort on acceptance, payment and cancellation", async () => {
  world("orion-quartermaster");
  for (const action of ["take", "claim", "drop"]) {
    windows.actions.jobs[action]("escort-orion-quartermaster-supply");
    await settled();
    expect(windows.read().notice.text).toMatch(/escort/i);
  }
});
it("closes the quartermaster to an enemy of the faction, and no other shop", () => {
  const ownFactions = [{ id: "federation", hostile: true }];
  world("orion-quartermaster", { ownFactions });
  expect(windows.read().closed).toMatch(/at war/);
  world("weapons", { ownFactions });
  expect(windows.read().closed).toBeUndefined();
});

it("uses only the hand action for carried freight and reports the reward separately from the refund", async () => {
  const row = {
    id: "glass-1",
    definitionId: "glass",
    quantity: 40,
    credits: 47n,
    deposit: 434n,
    state: "carried",
    aboard: false,
    toName: "Tumbe",
    refusal: "",
    endsMicros: BigInt(NOW + 60000) * 1000n,
  };
  const { connection } = world("freight", {
    visibleStationHauls: [{ ...row, id: "glass-2", state: "here" }, row],
  });
  const hand = vi.fn(async () => {}),
    grid = vi.fn(async () => {});
  Object.assign(connection.reducers, {
    handOverStationHaul: hand,
    deliverStationHaul: grid,
  });
  expect(windows.read().hauls).toMatchObject([
    { id: "glass-1", have: 40, haul: { carried: true } },
    { id: "glass-2", have: 0 },
  ]);
  windows.actions.hauls.deliver("glass-1", true);
  windows.actions.hauls.deliver("glass-1", true);
  await settled();
  expect(hand).toHaveBeenCalledTimes(1);
  expect(hand).toHaveBeenCalledWith(
    expect.objectContaining({ haulId: "glass-1" }),
  );
  expect(grid).not.toHaveBeenCalled();
  expect(windows.read().notice.text).toContain(
    "Reward +47 cr · Deposit returned 434 cr",
  );
  row.endsMicros = BigInt(NOW) * 1000n;
  expect(windows.read().hauls[0].refusal).toBe("Time expired");
});

const glassOffer = {
  id: "glass",
  definitionId: "glass",
  quantity: 40,
  credits: 40n,
  deposit: 480n,
  state: "open",
  toName: "Tumbe",
  toSystemId: "there",
  sizeClass: "cargo-crate-half",
};
const lane = {
  id: "a",
  fromSystemId: "home",
  toSystemId: "there",
  fromGateId: "in",
  toGateId: "out",
  look: "ring",
  open: true,
  seconds: 10,
};
const freight = (more: Record<string, unknown[]> = {}) =>
  world("freight", {
    visibleStations: [
      {
        stationId: "s1",
        systemId: "home",
        name: "Keystone",
        planId: "keystone",
        planRevision: 3,
      },
    ],
    ownStationVisit: [{ stationId: "s1" }],
    visibleStationHauls: [glassOffer],
    ownStarLanes: [lane],
    visibleTransitGates: [{ gateId: "in", name: "Gate A", look: "ring" }],
    ...more,
  });
const trip = () =>
  windows.read().hauls.find((h: { id: string }) => h.id === "glass").haul.trip;

it("prices the selected hull, updates with the ship picker and waits for a real quote", async () => {
  freight();
  expect(trip()).toBeUndefined();
  await settled();
  expect(trip()).toMatchObject({ fare: 0, shipClass: "S", gate: "Gate A" });
  windows.read().delivery.choose("new");
  await settled();
  windows.read();
  await settled();
  expect(trip()).toMatchObject({ fare: 300, shipClass: "L" });
});

it("uses the quoted danger premium once and shares a crossing only with live, aboard jobs going that way", async () => {
  const held = {
    ...glassOffer,
    id: "mine",
    state: "away",
    aboard: true,
    credits: 110n,
    endsMicros: BigInt(NOW + 60000) * 1000n,
  };
  freight({ visibleStationHauls: [{ ...glassOffer, credits: 50n }, held] });
  windows.read();
  await settled();
  expect(trip().shared).toEqual({ reward: 160, crates: 2 });
  held.toSystemId = "elsewhere";
  expect(trip().shared).toBeUndefined();
  held.toSystemId = "there";
  held.aboard = false;
  expect(trip().shared).toBeUndefined();
  held.aboard = true;
  held.endsMicros = 1n;
  expect(trip().shared).toBeUndefined();
});

it("prices each outbound gate, including free wild gates, and never guesses a reverse fare", async () => {
  vi.mocked(shipSizeClass).mockReturnValue("M");
  const gates = [{ gateId: "in", name: "Gate A", look: "ring" }];
  const lanes = [
    { ...lane, toSystemId: "between" },
    {
      ...lane,
      id: "b",
      fromSystemId: "between",
      fromGateId: "b",
      toGateId: "far",
      look: "wild",
    },
  ];
  const offer = { ...glassOffer };
  freight({
    visibleStationHauls: [offer],
    ownStarLanes: lanes,
    visibleTransitGates: gates,
  });
  windows.read();
  await settled();
  expect(trip()).toMatchObject({ fare: 100, shipClass: "M", crossings: 2 });
  lanes[1]!.look = "halves";
  expect(trip().fare).toBe(200);
  lanes[1]!.look = "missing";
  expect(trip()).toBeUndefined();
  lanes[1]!.look = "wild";
  lanes[1]!.open = false;
  expect(trip()).toBeUndefined();
  offer.toSystemId = "home";
  expect(trip()).toEqual({ fare: 0, crossings: 0 });
  offer.toSystemId = "";
  expect(trip()).toBeUndefined();
  offer.toSystemId = "there";
  lanes.splice(0, 2, {
    ...lane,
    fromSystemId: "there",
    toSystemId: "home",
    fromGateId: "far",
    toGateId: "near",
  });
  expect(trip()).toBeUndefined();
  gates.push({ gateId: "near", name: "Near", look: "wild" });
  expect(trip().fare).toBe(0);
  vi.mocked(shipSizeClass).mockReset();
});
