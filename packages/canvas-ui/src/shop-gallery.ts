import { createOwnStationPage, type CoreSite } from "./shop-own-station";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { chitsOf, CHIT_FACTIONS } from "@sidereal/content/currencies";
import { gateFareNow, WATCH_FARES } from "@sidereal/content/jump-gates";
import { jobsAt } from "@sidereal/content/station-jobs";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { hullPlanProgress } from "@sidereal/sim/hull-plans";
import { shipFactsAndLine } from "@sidereal/sim/ship-facts";
import {
  SHOP_BUY_LIMIT,
  STATION_SHOPS,
  shopCurrency,
  shopOffers,
  showroomOffers,
  stationShop,
  wareKey,
} from "@sidereal/content/station-shops";
import type { InventoryState } from "./inventory";
import type { KitPage, KitPageFrame } from "./kit/gallery-page";
import { drawSurface } from "./kit/display/card";
import { inset } from "./kit/display/layout";
import { nameText } from "./kit/display/text";
import { createFreightWindow, type FreightView } from "./shop-freight";
import { createKioskWindow } from "./shop-kiosk";
import type { ShopJob } from "./shop-jobs";
import type { ShopOrder } from "./shop-orders";
import type { ShopActions, ShopView } from "./shop-parts";
import { notOnGridText } from "@sidereal/sim/grid-storage";
import { shopIcon } from "./shop-parts";
import { createShopWindow } from "./shop-window";
import type { CanvasUI } from "./toolkit";
import { createWalletWindow, type WalletView } from "./wallet-window";

const worn = (
  definitionId: string,
  equipmentSlot: InventoryState["items"][number]["equipmentSlot"],
) => ({
  id: "sample-" + definitionId,
  definitionId,
  containerId: "",
  equipmentSlot,
  x: 0,
  y: 0,
  rotated: false,
});
/** A shop with local stock and money. Nothing here reaches the game. */
const SAMPLE_YARD_SHIP = {
  ...{ id: "a", name: "Curlew", about: "Shuttle, 8 × 5 m, Orion Crest" },
  ...{ price: 1_900, stock: 1, built: 0, waitsFor: [] },
};
export const SAMPLE_OWN_STATION: CoreSite = {
  ship: { x: 0, y: 0, name: "your ship" },
  blocks: [
    { x: 0, y: 0, name: "Keystone", radiusM: 1_150 },
    { x: 5_200, y: 3_400, name: "Jump gate", radiusM: 1_300 },
    { x: -7_000, y: -2_500, name: "Tumbe", radiusM: 1_100 },
  ],
};
export function sampleShop(ui: Pick<CanvasUI, "invalidate">, shopId: string) {
  const shop = STATION_SHOPS.find(({ id }) => id === shopId)!;
  const hall = showroomOffers(shop);
  const stock = new Map(shopOffers(shop).map((o) => [wareKey(o), o.full]));
  let balance = shop.faction ? 185 : 2_400;
  let state: ShopJob["state"] = "free";
  let notice: ShopView["notice"];
  let sold = 0;
  const resale = ["rifle", "wardrobe-t1-chest"].map((id, i) => ({
    itemId: "owned-" + i,
    definition: inventoryDefinition(id),
    credits: i ? 128 : 288,
  }));
  // What another player sold here, in the shop that deals in it.
  let used = shopId === "weapons" ? ["postern-ballistic", "rifle"] : [];
  // What lies in a docked ship: sold out of the crate on its cargo grid, not out of a locker.
  let crated = true;
  const cargo = (): ShopView["resale"] => [
    ...(crated
      ? [
          {
            itemId: "crated",
            definition: inventoryDefinition("pistol"),
            credits: 96,
            cargo: "In Small crate on the cargo grid",
          },
        ]
      : []),
    {
      itemId: "locked",
      definition: inventoryDefinition("rifle"),
      credits: 288,
      refusal: "Not on the cargo grid",
      cargo: notOnGridText("Weapon locker", "Armory"),
    },
  ];
  // Ore by the kilogram, where the shop takes it.
  let ore = 640;
  const bulk = (): ShopView["resale"] =>
    shop.wants && ore
      ? [
          {
            itemId: "bulk:iron-ore",
            definition: inventoryDefinition("iron-ore"),
            credits: Math.floor(ore / 2),
            cargo: `${ore} kg on the cargo grid and on you. The station makes iron ingot for its shops out of it.`,
            bulk: {
              have: ore,
              most: ore,
              credits: (units) => Math.floor(units / 2),
            },
          },
        ]
      : [];
  let orderState: ShopOrder["state"] = "open";
  const orders = (): readonly ShopOrder[] => [
    {
      id: "ore",
      definition: inventoryDefinition("iron-ore"),
      quantity: 300,
      credits: 165,
      state: orderState,
      have: orderState === "mine" ? 180 : 0,
      ...(orderState === "mine" && { leftS: 18_600 }),
    },
    {
      id: "glass",
      definition: inventoryDefinition("glass"),
      quantity: 60,
      credits: 252,
      state: "taken",
      have: 0,
    },
  ];
  const view = (): ShopView => ({
    name: shop.name,
    icon: shopIcon(shop.neon.icon),
    accent: shop.neon.color,
    goods: [
      ...shopOffers(shop).map((o) => ({ ...o, soldAt: undefined })),
      ...(hall?.offers ?? []).map((o) => ({
        ...o,
        soldAt: `${hall!.shop.name}, deck 2`,
      })),
    ].map((o) => ({
      definition: INVENTORY_DEFINITIONS.find((d) => d.id === o.definitionId)!,
      section: o.section,
      quality: o.quality,
      level: o.level,
      price: o.price,
      opensAt: o.opensAt,
      freight: o.freight,
      soldAt: o.soldAt,
      left: stock.get(wareKey(o)) ?? o.full,
    })),
    resale: [...bulk(), ...resale.slice(sold), ...cargo()],
    used: used.map((id, i) => ({
      itemId: "used-" + id,
      definition: inventoryDefinition(id),
      credits: i ? 4_320 : 1_980,
    })),
    buysOre: !!shop.wants,
    orders: shop.wants && orders(),
    trade: {
      ship: { name: "Supply ship", when: "in 2 h 10 min", brings: 9 },
      short: shop.faction ? [] : ["Escarp service rifle", "Field pack"],
      wanted: ["Rifles", "Close range"],
      purse: 5_300,
    },
    currency: shopCurrency(shop),
    balance,
    faction: shop.faction && {
      name: CHIT_FACTIONS[shop.faction].name,
      earned: 620,
    },
    jobs: jobsAt(shopId).map((job) => ({
      id: job.id,
      faction: job.faction,
      name: job.name,
      text: job.text,
      ...{ kind: job.kind, step: job.step },
      rule: `A point counts within ${job.patrol.reachM} m, slower than ${job.patrol.maxSpeedMs} m/s.`,
      ...job.pay,
      state,
      points: job.patrol.points,
      pointsDone: state === "done" ? job.patrol.points : 1,
      waitMin: 12,
    })),
    closed: shop.closed,
    connected: true,
    pending: false,
    buyLimit: SHOP_BUY_LIMIT,
    level: 4,
    items: [
      worn("carbine", "hand"),
      worn("wardrobe-basic-jumpsuit", "uniform"),
    ],
    notice,
  });
  const actions: ShopActions = {
    buy(id, quantity, price, quality) {
      const ware = wareKey({ definitionId: id, quality });
      stock.set(ware, stock.get(ware)! - quantity);
      balance -= price * quantity;
      notice = {
        text: `Bought ${quantity > 1 ? quantity + " × " : ""}${nameText(inventoryDefinition(id).name)}`,
        tone: "success",
      };
      ui.invalidate();
    },
    sell(id, price, units) {
      if (units) ore -= units;
      else if (id === "crated") crated = false;
      else sold++;
      balance += price;
      ui.invalidate();
    },
    buyUsed(itemId, credits) {
      used = used.filter((id) => "used-" + id !== itemId);
      balance -= credits;
      ui.invalidate();
    },
    orders: {
      take: () => {
        orderState = "mine";
        ui.invalidate();
      },
      deliver: () => {},
      drop: () => {
        orderState = "open";
        ui.invalidate();
      },
    },
    jobs: {
      take: () => {
        state = "active";
        ui.invalidate();
      },
      drop: () => {
        state = "waiting";
        ui.invalidate();
      },
      claim: () => {
        state = "waiting";
        balance += 20;
        ui.invalidate();
      },
    },
    close: () => {},
  };
  const setJob = (next: ShopJob["state"]) => void (state = next);
  return { view, actions, setJob };
}
/** Goods waiting at the Freight exchange, with local state only. */
export function sampleFreight(ui: Pick<CanvasUI, "invalidate">, ship?: string) {
  const shop = stationShop("freight")!;
  let goods = [
    "part.ion-drive.sm",
    "part.reactor.sm",
    "ship-ammo-missile-std",
  ].map((id, i) => ({
    id: "waiting-" + i,
    definition: inventoryDefinition(id),
    quantity: i === 2 ? 8 : 1,
  }));
  let notice: FreightView["notice"];
  let state: ShopOrder["state"] = "open";
  const haul = (
    id: string,
    quantity: number,
    credits: number,
    deposit: number,
  ): ShopOrder => ({
    ...{ id, quantity, credits, have: 0 },
    definition: inventoryDefinition(id),
    state: id === "iron-ingot" ? state : "open",
    haul: {
      ...{ to: "Tumbe", deposit, size: "1 × 1 m" },
      trip: {
        fare: gateFareNow(WATCH_FARES, "L"),
        shipClass: "L",
        crossings: 1,
        ...(id === "glass" &&
          state === "mine" && { shared: { reward: credits + 110, crates: 2 } }),
      },
      ...(id === "iron-ingot" &&
        state === "mine" && { away: true, back: true }),
    },
    ...(id === "iron-ingot" && state === "mine" && { leftS: 84_600 }),
  });
  const view = (): FreightView => ({
    name: shop.name,
    icon: shopIcon(shop.neon.icon),
    accent: shop.neon.color,
    balance: 2_400,
    connected: true,
    pending: false,
    goods,
    hauls: [haul("iron-ingot", 200, 110, 1_240), haul("glass", 40, 40, 480)],
    ship,
    notice,
  });
  return {
    view,
    actions: {
      load(id: string) {
        const loaded = goods.find((g) => g.id === id);
        goods = goods.filter((g) => g !== loaded);
        notice = { text: `Loaded ${loaded?.definition.name}`, tone: "success" };
        ui.invalidate();
      },
      hauls: {
        take: () => {
          state = "mine";
          ui.invalidate();
        },
        deliver: () => {},
        drop: () => {
          state = "open";
          ui.invalidate();
        },
      },
      close: () => {},
    },
  };
}
/** A wallet with some of everything. */
export const sampleWallet = (): WalletView => ({
  connected: true,
  credits: 4_310,
  chits: [{ faction: "federation", balance: 185, earned: 620, atWar: false }],
  lodestars: 3,
  changes: [
    {
      currency: chitsOf("federation"),
      delta: 20,
      text: "Patrol flown",
      min: 2,
    },
    { currency: "credits" as const, delta: 600, text: "Patrol flown", min: 2 },
    {
      currency: chitsOf("federation"),
      delta: -85,
      text: "Bought in a shop",
      min: 26,
    },
    {
      currency: "credits" as const,
      delta: -340,
      text: "Ship rearmed",
      min: 41,
    },
  ].map(({ min, ...change }, i) => ({
    ...change,
    id: `sample-${i}`,
    when: `${min} min ago`,
  })),
});
const page = (
  id: string,
  title: string,
  size: (frame: KitPageFrame) => { w: number; h: number },
  create: (ui: CanvasUI) => ReturnType<typeof createKioskWindow>["paint"],
): KitPage => ({
  id,
  title,
  create(ui) {
    const paint = create(ui);
    return (frame) => {
      const { area } = frame;
      const { w, h } = size(frame);
      const r = { x: area.x, y: area.y, w: Math.min(area.w, w), h };
      drawSurface(ui, r);
      paint(ui, inset(r, 14));
      return h + 20;
    };
  },
});
const full = (shopId: string) => (ui: CanvasUI) => {
  const { view, actions } = sampleShop(ui, shopId);
  return createShopWindow(view, actions).paint;
};
export const pages: readonly KitPage[] = [
  page(
    "metal",
    "Repair metal",
    () => ({ w: 980, h: 640 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "outpost-trader");
      return createShopWindow(view, actions, { definitionId: "iron-ingot" })
        .paint;
    },
  ),
  page("full", "Full shop", () => ({ w: 980, h: 640 }), full("weapons")),
  page("clothes", "Clothes shop", () => ({ w: 980, h: 640 }), full("armour")),
  page(
    "narrow",
    "Full shop, narrow",
    () => ({ w: 360, h: 620 }),
    full("general"),
  ),
  // The longest sign, the button for test credits and its message, on a phone.
  page(
    "phone",
    "Full shop, phone",
    () => ({ w: 386, h: 700 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "weapons");
      return createShopWindow(
        () => ({
          ...view(),
          allowance: true,
          notice: { text: "Test credits received", tone: "success" },
        }),
        { ...actions, allowance: () => {} },
      ).paint;
    },
  ),
  page(
    "kiosk",
    "Kiosk",
    () => ({ w: 460, h: 420 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "kiosk-1");
      return createKioskWindow(view, actions).paint;
    },
  ),
  page(
    "quartermaster",
    "Quartermaster",
    () => ({ w: 980, h: 640 }),
    full("orion-quartermaster"),
  ),
  page(
    "jobs",
    "Quartermaster, jobs",
    () => ({ w: 980, h: 420 }),
    (ui) => {
      const { view, actions, setJob } = sampleShop(ui, "orion-quartermaster");
      setJob("active");
      const window = createShopWindow(view, actions);
      window.showJobs();
      return window.paint;
    },
  ),
  page(
    "orders",
    "Shop, orders",
    () => ({ w: 980, h: 520 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "hull-and-paint");
      actions.orders!.take("ore");
      const window = createShopWindow(view, actions);
      window.showOrders();
      return window.paint;
    },
  ),
  page(
    "wallet",
    "Wallet",
    () => ({ w: 560, h: 470 }),
    () => createWalletWindow(sampleWallet, { close: () => {} }).paint,
  ),
  // The clerk's talk waits behind the goods, and this counter does more than sell.
  page(
    "service",
    "Shop with a service",
    () => ({ w: 980, h: 640 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "ship-hall");
      const label = "Change your ship";
      const service = { label, short: "Change", run: () => ui.invalidate() };
      return createShopWindow(
        () => ({ ...view(), talk: () => ui.invalidate(), service }),
        actions,
      ).paint;
    },
  ),
  page(
    "hull-plans",
    "Ship Hall, hull plans",
    () => ({ w: 980, h: 640 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "ship-hall");
      const label = "Change your ship";
      const service = { label, short: "Change", run: () => ui.invalidate() };
      const base = hullPlanProgress({
        highestPlan: "S",
        xpSinceUnlock: 6_200,
        trialDeliveredKg: 1_200,
        researchDelivered: 0,
        ways: { flying: 2_400, exploring: 1_150, fighting: 1_700, making: 950 },
        skillRanks: [2, 1, 0],
        canUseAboveS: true,
      });
      const hullPlans = {
        ...base,
        trialStock: {
          items: [
            {
              definitionId: "alloy-sheet",
              name: "Alloy sheet",
              craftedKg: 600,
              deliverKg: 600,
            },
            {
              definitionId: "metal-frame",
              name: "Metal frame",
              craftedKg: 250,
              deliverKg: 250,
            },
          ],
          totalCraftedKg: 850,
          totalBoughtOnlyKg: 0,
          remainingKg: 800,
        },
        berthedShips: [
          {
            shipId: "sample-wren",
            name: "Wren",
            currentSizeClass: "S" as const,
            instanceRevision: "12",
            options: [
              {
                plan: "XS" as const,
                label: "Extra small",
                maxLengthM: 10,
                maxWidthM: 6,
                maxMount: "SM",
                ok: false,
                reason: "Hull is 16 x 10 m; size XS allows 10 x 6 m",
              },
            ],
          },
        ],
      };
      const window = createShopWindow(
        () => ({
          ...view(),
          talk: () => ui.invalidate(),
          service,
          hullPlans,
        }),
        {
          ...actions,
          hullPlans: {
            claim: () => ui.invalidate(),
            deliverTrial: () => ui.invalidate(),
            resizeShip: () => ui.invalidate(),
          },
        },
      );
      window.showPlans();
      return window.paint;
    },
  ),
  // The yard of the Ship Hall: one ready, one half built, one still to come.
  page(
    "yard",
    "Ships of the yard",
    () => ({ w: 980, h: 640 }),
    (ui) => {
      const { view, actions } = sampleShop(ui, "ship-hall");
      const ship = (
        id: string,
        name: string,
        about: string,
        price: number,
        over: object,
      ) => ({
        ...{ id, name, about, price, stock: 0, built: 0, waitsFor: [] },
        ...over,
      });
      const facts = (id: string) =>
        shipFactsAndLine(prefabById(id)!, defaultPrefabComponentCatalog());
      const yard = [
        ship("a", "Curlew", "Shuttle, 8 × 5 m, Orion Crest", 1_900, {
          ...{ stock: 1, facts: facts("fed.s.shuttle-plan") },
        }),
        ship("b", "Telfer", "Shuttle, 8 × 4 m, Windarra Industrial", 40_160, {
          ...{ built: 0.62, facts: facts("ind.s.shuttle-plan") },
          waitsFor: ["Glass panes", "Nickel ingot"],
        }),
        ship("c", "Vireo", "Fighter, 10 × 6 m, Orion Crest", 51_820, {
          facts: facts("fed.xs.fighter-plan"),
        }),
      ];
      // Three of the player's own: one to sell, one with things in it, one worth more than the purse.
      const own = { berth: "N1", credits: 12_630 };
      const ownShips = [
        { ...own, id: "x", name: "Curlew", damaged: true, crates: 2 },
        {
          ...{ ...own, id: "y", name: "Morning Star", berth: "N2" },
          refusal:
            "Take your things out first. Still aboard: 3 things in Weapon locker (Armory), 1,240 things in Cargo crate (Hold)",
        },
        {
          ...{ ...own, id: "z", name: "Wren", credits: 23_990, worth: 27_788 },
          facts: facts("fed.s.wren-plan"),
        },
      ];
      const hullPlans = {
        ...hullPlanProgress({
          ...{ highestPlan: "S", xpSinceUnlock: 0, trialDeliveredKg: 0 },
          ...{ researchDelivered: 0, skillRanks: [], canUseAboveS: true },
        }),
        fleet: { owned: 2, building: 0 },
      };
      const ownStations = [
        { id: "st-1", name: "Outpost Alpha", pays: 68_000, system: "Solstice" },
        {
          id: "st-2",
          name: "Outpost Beta",
          pays: 74_500,
          system: "Bosona",
          refusal: "A ship is still docked to it",
        },
      ];
      const window = createShopWindow(
        () => ({ ...view(), yard, ownShips, ownStations, hullPlans }),
        {
          ...actions,
          buyShip: () => ui.invalidate(),
          sellShip: () => ui.invalidate(),
          ownStation: { sell: () => ui.invalidate() },
        },
      );
      window.showShips();
      return window.paint;
    },
  ),
  page(
    "own-station-map",
    "Place station core",
    () => ({ w: 940, h: 560 }),
    (ui) => {
      const core = createOwnStationPage(ui);
      return (_, r) =>
        core.drawPlace(r, SAMPLE_OWN_STATION, { pending: false });
    },
  ),
  page("parts", "Ship part shop", () => ({ w: 980, h: 640 }), full("engines")),
  page(
    "freight",
    "Freight exchange",
    () => ({ w: 560, h: 380 }),
    (ui) => {
      const { view, actions } = sampleFreight(ui, "Morning Star");
      return createFreightWindow(view, actions).paint;
    },
  ),
  page(
    "freight-haul",
    "Freight exchange, crates to haul",
    () => ({ w: 640, h: 520 }),
    (ui) => {
      const { view, actions } = sampleFreight(ui, "Morning Star");
      actions.hauls.take();
      return createFreightWindow(() => ({ ...view(), goods: [] }), actions)
        .paint;
    },
  ),
];
