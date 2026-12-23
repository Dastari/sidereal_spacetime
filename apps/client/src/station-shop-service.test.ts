import { shopLayout } from "@sidereal/content/station-shop-layout";
import { shopOffers, stationShop } from "@sidereal/content/station-shops";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import type { DbConnection } from "@sidereal/net";
import { beforeEach, expect, it, vi } from "vitest";
import {
  openStationShopService,
  shopOfPanel,
  shopPrompt,
  shopStock,
  shopsInReach,
} from "./station-shop-service";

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
function world(shopId: string, patch: Record<string, unknown[]> = {}) {
  const buyShopItem = vi.fn(async (_: unknown) => {}),
    sellShopItem = vi.fn(async (_: unknown) => {}),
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
    ownProgress: rows([{ experience: 0n }]),
    ownStationFreight: rows(),
    ownLawCase: rows(),
    ownStationBerth: rows(),
    visibleStations: rows([
      { stationId: "s1", planId: "keystone", planRevision: 1 },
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
  const connection = {
    isActive: true,
    db,
    reducers: {
      buyShopItem,
      sellShopItem,
      claimTestAllowance,
      loadStationFreight,
      takeStationJob,
      claimStationJob,
      dropStationJob,
    },
  } as unknown as DbConnection;
  const invalidate = vi.fn();
  const service = openStationShopService(connection, shopId, {
    close: vi.fn(),
    invalidate,
    inventory: () =>
      ({
        revision: "41",
        items: [{ id: "gun", definitionId: "rifle" }],
      }) as never,
    look: () => ({}),
    reducedMotion: () => false,
    now: () => NOW,
  })!;
  return {
    service,
    connection,
    buyShopItem,
    sellShopItem,
    claimTestAllowance,
    loadStationFreight,
    takeStationJob,
    claimStationJob,
    dropStationJob,
    invalidate,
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
it("shows a full shelf where there is no row, and restocks by the clock", () => {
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
  expect(left(11)).toBe(Math.min(offer.batch, offer.full));
  expect(left(60 * 24)).toBe(offer.full);
});
it("sends the price shown and the inventory revision, one order at a time", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 720, "common");
  windows.actions.buy("rifle", 1, 720, "common");
  expect(windows.read().pending).toBe(true);
  expect(w.buyShopItem).toHaveBeenCalledTimes(1);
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
    )[0];
  expect(stock(row("common"))).toMatchObject({ left: 2 });
  expect(stock(row("common"), row("uncommon"))).toMatchObject({ left: 0 });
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
});
it("offers for resale only what this shop deals in", () => {
  const carried = { ownResaleOffers: [{ itemId: "gun", credits: 288n }] };
  world("weapons", carried);
  expect(windows.read().resale).toHaveLength(1);
  world("armour", carried);
  expect(windows.read().resale).toEqual([]);
});
it("offers for resale only what is still carried", async () => {
  const w = world("weapons", {
    ownResaleOffers: [
      { itemId: "gun", credits: 240n },
      { itemId: "gone", credits: 5n },
    ],
  });
  expect(windows.read().resale).toMatchObject([
    { itemId: "gun", credits: 240 },
  ]);
  windows.actions.sell("gun", 240);
  await settled();
  expect(w.sellShopItem.mock.calls[0]![0]).toMatchObject({
    itemId: "gun",
    expectedCredits: 240n,
    expectedRevision: 41n,
  });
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
it("does not touch the screen after it closed", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 720, "common");
  w.service.dispose();
  const drawn = w.invalidate.mock.calls.length;
  await settled();
  expect(w.invalidate.mock.calls.length).toBe(drawn);
});

it("offers the item in front of the player, or the counter", () => {
  const station = stationStructure("keystone", 1)!;
  const { plan } = station;
  const layout = shopLayout(station, stationShop("weapons")!)!;
  const wing = plan.wings.find((w) => w.id === layout.wing)!;
  const prompt = (
    at: readonly [number, number],
    deck = 2,
    shelves: unknown[] = [],
  ) => {
    const [x, y] = wingToStation(wing, [at[0], at[1]]);
    const { connection } = world("weapons", { visibleShopShelves: shelves });
    return shopPrompt(connection, station, { deck, x, y }, NOW);
  };
  expect(prompt(layout.desks[0]!.at)).toEqual({
    panel: "shop:weapons",
    label: "Shop at Weapons",
  });
  // Next to the stand furthest from the counter.
  const stand = layout.displays.find((d) =>
    d.piece.includes("/stand.plinth-"),
  )!;
  const near: [number, number] = [stand.at[0], stand.at[1] - 0.9];
  const offer = shopOffers(stationShop("weapons")!).find(
    (o) => o.definitionId === stand.definitionId,
  )!;
  expect(prompt(near)).toMatchObject({
    panel: `shop:weapons:${stand.definitionId}`,
  });
  expect(prompt(near)!.label).toContain(`${offer.price} cr`);
  expect(shopOfPanel(prompt(near)!.panel)).toEqual({
    shopId: "weapons",
    definitionId: stand.definitionId,
  });
  const sold = {
    shopId: "weapons",
    definitionId: stand.definitionId,
    quality: offer.quality,
    quantity: 0,
    sinceMicros: BigInt(NOW) * 1000n,
  };
  // With the common ones gone, the display holds the uncommon one.
  const dearer = prompt(near, 2, [sold])!;
  expect(dearer.panel).toBe(`shop:weapons:${stand.definitionId}`);
  expect(dearer.label).not.toContain(` ${offer.price} cr`);
  expect(
    prompt(near, 2, [sold, { ...sold, quality: "uncommon" }])?.panel,
  ).not.toBe(`shop:weapons:${stand.definitionId}`);
  expect(prompt(near, 3)).toBeUndefined();
});

it("says where a part too heavy to carry went", async () => {
  const engine = "part.ion-drive.sm";
  world("engines", {
    ownCharacterWallet: [{ characterId: "me", credits: 1n }],
  });
  windows.actions.buy(engine, 1, 5500, "common");
  await settled();
  expect(windows.read().notice.text).toMatch(/Loaded into your ship/);
  world("engines", { ownStationFreight: [{ definitionId: engine }] });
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
it("says why a shop serves nobody, in its window and where the player stands", () => {
  const shut = (level?: string) => {
    const w = world("weapons", {
      visibleStationShops: [
        { stationId: "s1", planId: "keystone", shopId: "weapons", open: false },
      ],
      visibleStationSections: level
        ? [{ stationId: "s1", sectionId: "market", level, motion: true }]
        : [],
    });
    const station = stationStructure("keystone", 1)!;
    const layout = shopLayout(station, stationShop("weapons")!)!;
    const wing = station.plan.wings.find((x) => x.id === layout.wing)!;
    const [x, y] = wingToStation(wing, layout.desks[0]!.at);
    return [
      windows.read().closed,
      shopPrompt(w.connection, station, { deck: layout.deck, x, y }, NOW),
    ];
  };
  expect(shut()).toEqual([
    "Closed",
    { panel: "shop:weapons", label: expect.stringMatching(/: Closed$/) },
  ]);
  for (const level of ["low", "emergency"])
    expect(shut(level)).toEqual([
      "No power",
      { panel: "shop:weapons", label: expect.stringMatching(/: No power$/) },
    ]);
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
  windows.actions.jobs.drop("patrol-federation");
  await settled();
  expect(w.claimStationJob).toHaveBeenCalledTimes(1);
  expect(w.dropStationJob).toHaveBeenCalledWith({ jobId: "patrol-federation" });
  // An ordinary shop goes on in credits.
  world("weapons");
  expect(windows.read()).toMatchObject({ currency: "credits", balance: 900 });
  expect(windows.read().faction).toBeUndefined();
});
it("closes the quartermaster to an enemy of the faction, and no other shop", () => {
  const ownFactions = [{ id: "federation", hostile: true }];
  world("orion-quartermaster", { ownFactions });
  expect(windows.read().closed).toMatch(/at war/);
  world("weapons", { ownFactions });
  expect(windows.read().closed).toBeUndefined();
});
