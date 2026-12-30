import { createOwnStationPage } from "./shop-own-station";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type InventoryDefinition,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { hullPlanProgress } from "@sidereal/sim/hull-plans";
import type { ShipFacts } from "@sidereal/sim/ship-facts";
import * as inventory from "./inventory";
import * as phone from "./phone/index";
import { kitFixture, touchScreen } from "./kit/test-fixture";
import { SAMPLE_OWN_STATION, sampleShop } from "./shop-gallery";
import { createKioskWindow } from "./shop-kiosk";
import { affordable, buyBlock, type ShopView } from "./shop-parts";
import { compareItems } from "./item-compare";
import { createShopWindow } from "./shop-window";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function open(
  shopId: string,
  size: [number, number] = [1280, 720],
  patch: Partial<ShopView> = {},
) {
  const f = kitFixture(...size);
  vi.stubGlobal("Image", class {});
  const sample = sampleShop(f.ui, shopId);
  const state: { -readonly [K in keyof ShopView]?: ShopView[K] } = {
    ...patch,
  };
  const actions = {
    buy: vi.fn(),
    sell: vi.fn(),
    buyBulk: vi.fn(),
    close: vi.fn(),
    allowance: vi.fn(),
  };
  const read = () => ({ ...sample.view(), ...state });
  const window = shopId.startsWith("kiosk")
    ? createKioskWindow(read, actions)
    : createShopWindow(read, actions);
  f.ui.draw = () => window.draw(f.ui);
  f.paint();
  return {
    ...f,
    window,
    actions,
    state,
    view: sample.view,
    shopJobs: () => read().jobs ?? [],
  };
}

/** Turns the page until the control is in sight, and presses it. */
function press(f: ReturnType<typeof open>, id: string) {
  // What the edge of the page cuts off is lower than a button.
  const inSight = () => f.has(id) && f.find(id).rect.h >= 28;
  f.wheel(640, 420, -9_000);
  for (let i = 0; i < 60 && !inSight(); i++) f.wheel(640, 420, 90);
  f.click(id);
}
it("shows what the station asks for, and hands it over only when all of it is there (#1438)", () => {
  const f = open("hull-and-paint"),
    orders = { take: vi.fn(), deliver: vi.fn(), drop: vi.fn() },
    [ore, glass] = f.view().orders!;
  Object.assign(f.actions, { orders });
  f.click("shop-mode-orders");
  f.paint();
  f.click("shop-order-ore");
  expect(orders.take).toHaveBeenCalledWith("ore");
  // Somebody else has it.
  expect(() => f.find("shop-order-glass")).toThrow(/No control/);
  f.state.orders = [{ ...ore!, state: "mine", have: 290 }, glass!];
  f.paint();
  expect(f.find("shop-order-ore").disabled).toBe(true);
  f.state.orders = [{ ...ore!, state: "mine", have: 300 }, glass!];
  f.paint();
  f.click("shop-order-ore");
  expect(orders.deliver).toHaveBeenCalledWith("ore");
  f.click("shop-order-drop-ore");
  f.paint();
  expect(orders.drop).not.toHaveBeenCalled();
  f.click("shop-order-drop-ore");
  expect(orders.drop).toHaveBeenCalledWith("ore");
});
it("says what is short and when the next ship comes, and a tester may call it", () => {
  const f = open("weapons", [1280, 720], { allowance: true });
  const callShip = vi.fn();
  Object.assign(f.actions, { callShip });
  const said = () => {
    const drawn: string[] = [];
    f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
    f.paint();
    return drawn.join(" | ");
  };
  expect(said()).toMatch(
    /Supply ship in 2 h 10 min, with 9 of the goods here.*Sold out: ESCARP/,
  );
  f.click("shop-call-ship");
  expect(callShip).toHaveBeenCalledTimes(1);
  f.click("Sell");
  expect(said()).toMatch(/can pay 5,300 credits now.*Pays most for: Rifles/);
  f.state.allowance = false;
  f.click("Buy");
  f.paint();
  expect(() => f.click("shop-call-ship")).toThrow();
});

it("paints only nearby goods but keeps the last shelf reachable by keyboard", () => {
  const picture = vi.spyOn(inventory, "drawInventoryIcon");
  const f = open("weapons", [640, 360]);
  const cards = f.ui.hits.filter((hit) => hit.id.startsWith("shop-good-"));
  const last = cards.at(-1)!;
  const drawn = () =>
    new Set(picture.mock.calls.map(([, d]) => "shop-good-" + d.id));
  expect(drawn().has(cards[0]!.id)).toBe(true);
  expect(drawn().size).toBeLessThan(cards.length);
  expect(drawn().has(last.id)).toBe(false);
  picture.mockClear();
  cards[0]!.grid!.enter(true);
  f.paint();
  expect(f.ui.focus).toBe(last.id);
  expect(drawn().has(last.id)).toBe(true);
  expect(drawn().has(cards[0]!.id)).toBe(false);
});

it("offers the better one with its own price when the common one is sold out", () => {
  const f = open("weapons");
  f.state.goods = f
    .view()
    .goods.map((g) =>
      g.definition.id === "rifle"
        ? { ...g, left: g.quality === "common" ? 0 : 1 }
        : g,
    );
  f.paint();
  f.click("Rifles");
  expect(f.find("shop-good-rifle").label).toMatch(/1,080 cr/);
  f.click("shop-good-rifle");
  f.click("shop-buy");
  expect(f.actions.buy).toHaveBeenCalledWith("rifle", 1, 1080, "uncommon");
});

it("sells a chosen weight of ore", () => {
  const f = open("hull-and-paint");
  f.click("Sell");
  expect(f.find("shop-resale-bulk:iron-ore").label).toMatch(/640 kg/);
  f.click("shop-resale-bulk:iron-ore");
  f.click("shop-quantity-half");
  expect(f.find("shop-sell").label).toMatch(/Sell 320 kg for 160/);
  f.click("shop-sell");
  expect(f.actions.sell).toHaveBeenCalledWith("bulk:iron-ore", 160, 320);
});

it.each([
  [390, 844],
  [844, 390],
])(
  "separates the touch quantity presets from Sell at %i × %i (#2150)",
  (w, h) => {
    const f = open("hull-and-paint", [w, h]);
    f.ui.phone = phone;
    f.ui.phonePage = true;
    f.paint();
    f.click("Sell");
    f.click("shop-resale-bulk:iron-ore");
    f.ui.pointerType = "touch";
    f.paint();
    const half = f.find("shop-quantity-half").rect;
    expect(half.y + half.h).toBeLessThanOrEqual(f.find("shop-sell").rect.y);
    f.click("shop-quantity-half");
    expect(f.actions.sell).not.toHaveBeenCalled();
    expect(f.find("shop-sell").label).toMatch(/Sell 320 kg/);
  },
);

function metalOrder(size: [number, number]) {
  const f = open("general", size);
  const metal = f.view().goods.find((g) => g.definition.id === "iron-ingot")!;
  f.state.goods = [
    { ...metal, bulk: { room: 600, most: 450, credits: (n) => n * 5 } },
  ];
  f.state.delivery = () => ({
    label: "Choose a ship",
    blocked: true,
    explanation: "No room aboard Curlew",
    choose: vi.fn(),
  });
  return f;
}

it("keeps touch presets above the delivery refusal on a sideways phone (#2141)", () => {
  touchScreen();
  const f = metalOrder([844, 390]);
  f.ui.phone = phone;
  f.ui.phonePage = true;
  f.ui.pointerType = "touch";
  (f.window as ReturnType<typeof createShopWindow>).show("iron-ingot");
  f.paint();
  const all = f.find("shop-quantity-all").rect;
  expect(all.h).toBeGreaterThanOrEqual(44);
  expect(all.y + all.h).toBeLessThanOrEqual(
    f.find("shop-delivery").rect.y - 21,
  );
  expect(
    f.find("shop-buy").rect.y + f.find("shop-buy").rect.h,
  ).toBeLessThanOrEqual(390);
});

it("keeps the weight controls clear of the cargo details in a short shop (#2141)", () => {
  const f = metalOrder([960, 540]);
  f.paint();
  f.click("shop-good-iron-ingot");
  let capacity = 0;
  f.ui.ctx.fillText = ((text: string, _x: number, y: number) => {
    if (text.includes("room for 600")) capacity = y;
  }) as never;
  f.paint();
  const all = f.find("shop-quantity-all").rect;
  expect(capacity).toBeGreaterThan(all.y + all.h);
  expect(all.h).toBeGreaterThanOrEqual(28);
  f.click("shop-quantity-all");
  expect(f.find("shop-buy").label).toContain("450 kg");
  expect(f.find("shop-buy").disabled).toBe(true);
  const ship = f.find("shop-delivery").rect;
  f.wheel(all.x, all.y, 114);
  expect(capacity).toBeLessThan(ship.y - 21);
  expect(f.find("shop-delivery").rect).toEqual(ship);
});

it("sells metal by the kilogram into the crates of a ship (#1441)", () => {
  const f = open("general"),
    metal = f.view().goods.find((g) => g.definition.id === "iron-ingot")!,
    bulk = { room: 600, most: 450, credits: (n: number) => n * 5 };
  const show = (room: number) => {
    f.state.goods = [
      { ...metal, news: "Tumbe paid 5.4 a kg.", bulk: { ...bulk, room } },
    ];
    f.paint();
  };
  const choose = vi.fn();
  f.state.delivery = () => ({
    label: "Wren",
    choose,
    blocked: false,
    choices: [
      { value: "wren", label: "Wren", chosen: true },
      {
        value: "full",
        label: "Curlew",
        chosen: false,
        disabled: true,
        reason: "No room for this order",
      },
      { value: "other", label: "Teal", chosen: false },
    ],
  });
  show(600);
  f.click("shop-good-iron-ingot");
  // In a small window only what stands above the card is seen.
  const drawn: string[] = [];
  f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
  f.paint();
  const lineOf = (text: RegExp) => drawn.findIndex((t) => text.test(t));
  expect(lineOf(/Tumbe paid/)).toBeGreaterThan(-1);
  expect(lineOf(/Tumbe paid/)).toBeLessThan(lineOf(/^Mass/));
  expect(lineOf(/room for 600/)).toBeGreaterThan(-1);
  expect(lineOf(/room for 600/)).toBeLessThan(lineOf(/^Mass/));
  expect(f.find("shop-delivery").label).toMatch(/DELIVER TO: Wren/);
  f.click("shop-delivery");
  f.paint();
  expect(choose).not.toHaveBeenCalled();
  expect(f.find("delivery-options-row-wren").a11y?.selected).toBe(true);
  expect(drawn).toContain("No room for this order");
  expect(f.has("delivery-options-row-full")).toBe(false);
  f.click("delivery-options-row-other");
  expect(choose).toHaveBeenCalledWith("other");
  f.state.delivery = () => ({ label: "Checking delivery…", blocked: true });
  f.paint();
  expect(f.find("shop-buy").disabled).toBe(true);
  f.state.delivery = () => ({ label: "Wren", blocked: false });
  f.click("shop-quantity-all");
  f.paint();
  f.click("shop-buy");
  expect(f.actions.buyBulk).toHaveBeenCalledWith("iron-ingot", 450, 2_250);
  // Without a crate a few by hand, as ever.
  show(0);
  f.click("shop-buy");
  expect(f.actions.buy.mock.lastCall![1]).toBeLessThanOrEqual(20);
});
it("asks once more before it buys a ship, and says what the next one waits for", () => {
  const ship = { stock: 0, built: 0.5, waitsFor: ["Glass panes"] };
  const f = open("ship-hall", [1280, 1000], {
    ownShips: [
      { ...{ id: "x", name: "Curlew", berth: "N1" }, credits: 12_630 },
      {
        ...{ id: "y", name: "Wren", berth: "N2", credits: 20_000 },
        refusal: "Still aboard: 3 things in Locker (Armory)",
      },
    ],
    yard: [
      {
        ...{ ...ship, id: "a", name: "Curlew", about: "small" },
        ...{ price: 1_900, stock: 1 },
      },
      { ...ship, id: "b", name: "Telfer", about: "small", price: 90_000 },
    ],
    earn: ["A patrol pays 600 credits."],
  });
  const buyShip = vi.fn(),
    sellShip = vi.fn();
  Object.assign(f.actions, { buyShip, sellShip });
  f.click("Ships");
  const drawn: string[] = [];
  f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
  f.paint();
  expect(drawn.join(" | ")).toMatch(/Yours, at berth N1/);
  expect(drawn.join(" | ")).toMatch(/Waits for: GLASS PANES/);
  expect(drawn.join(" | ")).toMatch(/None ready now/);
  press(f, "shop-yard-a");
  expect(buyShip).not.toHaveBeenCalled();
  press(f, "shop-yard-a");
  expect(buyShip).toHaveBeenCalledWith("a", 1_900);
  // Selling takes a second button that has the name of the ship on it.
  press(f, "shop-own-x");
  expect(sellShip).not.toHaveBeenCalled();
  expect(f.find("shop-own-sell-x").label).toMatch(/sell CURLEW/);
  // What keeps the yard from buying the other one stands there without a press.
  expect(drawn.join(" ")).toMatch(/Locker .Armory/);
  expect(() => f.find("shop-own-y").label).toThrow();
  press(f, "shop-own-sell-x");
  expect(sellShip).toHaveBeenCalledWith("x", 12_630);
});

it("blocks the centre of an exclusion and a nameless core, and lists all owned stations for scrap at the yard", () => {
  const sell = vi.fn(),
    f = open("ship-hall", [1280, 900], {
      yard: [],
      ownStations: [
        { id: "st-1", name: "Home One", pays: 68_000 },
        {
          id: "st-2",
          name: "Home Two",
          pays: 72_000,
          refusal: "A ship is still docked to it",
        },
      ],
    });
  Object.assign(f.actions, { ownStation: { sell } });
  f.click("shop-mode-ships");
  f.paint();
  expect(f.has("own-station-ask-st-1")).toBe(true);
  expect(f.has("own-station-ask-st-2")).toBe(false);
  f.click("own-station-ask-st-1");
  f.paint();
  f.click("own-station-sell-st-1");
  expect(sell).toHaveBeenCalledWith("st-1", 68_000);
  expect(f.has("own-station-place")).toBe(false);
  const page = createOwnStationPage(f.ui);
  f.ui.draw = () =>
    page.drawPlace({ x: 0, y: 0, w: 940, h: 560 }, SAMPLE_OWN_STATION, {
      pending: false,
    });
  f.paint();
  expect(f.find("own-station-deploy").disabled).toBe(true);
  const { rect, action } = f.find("own-station-map-plot");
  action?.({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 } as never);
  f.paint();
  expect(f.find("own-station-deploy").disabled).toBe(true);
});

it("holds the ships of the yard against one's own, and says what is missing", () => {
  const facts: ShipFacts = {
    ...{ size: "S" as const, lengthM: 8, beamM: 5, massKg: 9_000, outline: [] },
    ...{ beds: 0, cargoM2: 6, guns: 1, accelerationMs2: 3.8, cruiseMs: 90 },
    line: "nothing",
  };
  const base = { about: "small", stock: 1, built: 0, waitsFor: [] };
  const own = {
    ...{ id: "w", name: "Wren", berth: "N1", credits: 20_000 },
    facts: { ...facts, beds: 2 },
  };
  const plans = hullPlanProgress({
    ...{ highestPlan: "S", xpSinceUnlock: 0, trialDeliveredKg: 0 },
    ...{ researchDelivered: 0, skillRanks: [], canUseAboveS: true },
  });
  const f = open("ship-hall", [1280, 1600], {
    balance: 5_000,
    ownShips: [own],
    earn: ["A patrol pays 600 credits."],
    yard: [
      { ...base, id: "a", name: "Curlew", price: 40_000, facts },
      {
        ...{ ...base, id: "b", name: "Vireo", price: 50_000 },
        thenPays: 15_000,
        facts: { ...facts, guns: 2, cargoM2: 0 },
      },
    ],
    hullPlans: { ...plans, fleet: { owned: 1, building: 0, most: 3 } },
  });
  Object.assign(f.actions, { buyShip: vi.fn(), sellShip: vi.fn() });
  f.click("Ships");
  const read = () => {
    const drawn: string[] = [];
    f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
    f.paint();
    return drawn.join(" ");
  };
  const first = read();
  expect(first).toMatch(/cheapest ship that is ready costs 40,000 credits/);
  expect(first).toMatch(/A patrol pays 600/);
  expect(f.has("shop-yard-earn-action")).toBe(true);
  expect(first).toMatch(/35,000 credits short/);
  expect(first).toMatch(
    /empty WREN for 20,000 credits. .* costs you 20,000 credits/,
  );
  expect(first).toMatch(
    /for 15,000 credits, or for 20,000 credits when .* costs you 35,000 credits/,
  );
  expect(first).toMatch(/Compared with WREN/);
  expect(first).toMatch(/2 → None/);
  expect(first).toMatch(/1 of at most 3 ships/);
  press(f, "shop-compare-a");
  expect(read()).toMatch(/Compared with CURLEW.*1 → 2/);
  // Nobody has a fourth ship.
  f.state.hullPlans = { ...plans, fleet: { owned: 2, building: 1, most: 3 } };
  f.state.balance = 90_000;
  expect(read()).toMatch(/one that is being built, and 3 is the most/);
  expect(read()).toMatch(/enough ships/);
  // Larger ones are not for sale: the plans say how one gets there.
  press(f, "shop-yard-larger-action");
  const all = read();
  expect(all).toMatch(/Plan XL/);
  expect(all).toMatch(/After plan M: 20,000 experience/);
  expect(all).toMatch(
    /production line needs a ship of your own with a large hold/,
  );
});

it("goes on with the next quality when the last common one was bought", () => {
  const f = open("weapons");
  f.click("Rifles");
  f.click("shop-good-rifle");
  f.click("shop-buy");
  expect(f.actions.buy).toHaveBeenLastCalledWith("rifle", 1, 720, "common");
  f.state.goods = f
    .view()
    .goods.map((g) =>
      g.definition.id === "rifle" && g.quality === "common"
        ? { ...g, left: 0 }
        : g,
    );
  f.paint();
  expect(f.find("shop-buy").label).toMatch(/1,080 cr/);
  f.click("shop-buy");
  expect(f.actions.buy).toHaveBeenLastCalledWith("rifle", 1, 1080, "uncommon");
  // Who presses a quality themselves sees that one, also when it is gone.
  f.click("Common");
  expect(f.find("shop-buy").label).toMatch(/720 cr/);
});

describe("quartermaster", () => {
  const said = (f: ReturnType<typeof open>) => {
    const drawn: string[] = [];
    f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
    f.paint();
    return drawn.join(" | ");
  };
  const quartermaster = (
    patch: Partial<ShopView> = {},
    size?: [number, number],
  ) => {
    const f = open("orion-quartermaster", size, patch);
    const shop = f.window as ReturnType<typeof createShopWindow>;
    return { ...f, shop };
  };
  it("shows price, balance, what opens next and what is bound", () => {
    const f = quartermaster({ allowance: true });
    f.shop.show("postern-ballistic");
    const text = said(f);
    expect(text).not.toMatch(/test credits/i);
    expect(text).toMatch(/185 Chits/);
    expect(text).toMatch(/620 Chits earned here in all/);
    expect(text).toMatch(/More goods at 1,000/);
    expect(text).toMatch(/It binds to you when you buy it/);
    expect(text).toMatch(/Buy for \d+ Chits/);
    expect(text).not.toMatch(/Sell/);
    f.click("shop-buy");
    expect(f.actions.buy.mock.calls[0]).toMatchObject([
      "postern-ballistic",
      1,
      expect.any(Number),
      "uncommon",
    ]);
  });
  it("keeps a shelf shut until enough was earned", () => {
    const f = quartermaster({
      balance: 2_000,
      faction: { name: "Orion Crest", earned: 0 },
    });
    f.shop.show("postern-ballistic");
    f.paint();
    f.click("Rare");
    expect(said(f)).toMatch(/Opens at 250/);
    f.click("shop-buy");
    expect(f.actions.buy).not.toHaveBeenCalled();
    f.state.faction = { name: "Orion Crest", earned: 250 };
    f.paint();
    f.click("shop-buy");
    expect(f.actions.buy).toHaveBeenCalledTimes(1);
  });
  it("hands out a patrol and pays for it, and asks before giving up", () => {
    for (const size of [
      [1280, 720],
      [360, 640],
    ] as [number, number][]) {
      const f = quartermaster({}, size);
      const jobs = { take: vi.fn(), claim: vi.fn(), drop: vi.fn() };
      Object.assign(f.actions, { jobs });
      const [job] = f.shopJobs();
      const id = job!.id;
      f.click("Jobs");
      f.click(`shop-job-${id}`);
      expect(jobs.take).toHaveBeenCalledWith(id);
      f.state.jobs = [{ ...job!, state: "active", pointsDone: 1 }];
      expect(said(f)).toMatch(/Point 2 of 4 is next/);
      f.click(`shop-job-drop-${id}`);
      expect(jobs.drop).not.toHaveBeenCalled();
      f.click(`shop-job-drop-${id}`);
      expect(jobs.drop).toHaveBeenCalledWith(id);
      f.state.jobs = [{ ...job!, state: "done", pointsDone: 4 }];
      f.paint();
      f.click(`shop-job-${id}`);
      expect(jobs.claim).toHaveBeenCalledWith(id);
      f.state.jobs = [{ ...job!, state: "waiting", waitMin: 7 }];
      f.paint();
      f.click(`shop-job-${id}`);
      expect(jobs.take).toHaveBeenCalledTimes(1);
      expect(said(f)).toMatch(/Ready in 7 min/);
      f.state.closed = "Too far from the counter";
      f.state.jobs = [];
      expect(said(f)).toMatch(/Too far from the counter/);
      expect(f.has(`shop-job-${id}`)).toBe(false);
    }
  });
});

describe("full shop", () => {
  it("buys the chosen good at the price shown", () => {
    const f = open("weapons");
    // Opens on everything; a section narrows it.
    expect(f.find("shop-good-ammo-mag-carbine")).toBeTruthy();
    f.click("Rifles");
    expect(f.ui.hits.some((h) => h.id === "shop-good-pistol")).toBe(false);
    f.click("shop-good-rifle");
    f.click("shop-buy");
    expect(f.actions.buy).toHaveBeenCalledWith("rifle", 1, 720, "common");
  });
  it("shows one tile for a model and sells the quality that is chosen", () => {
    for (const size of [
      [1280, 720],
      [360, 640],
      [640, 360],
    ] as [number, number][]) {
      const f = open("weapons", size);
      expect(f.ui.hits.filter((h) => h.id === "shop-good-pistol")).toHaveLength(
        1,
      );
      f.click("Rifles");
      f.click("shop-good-rifle");
      f.click("Uncommon");
      f.click("shop-buy");
      expect(f.actions.buy, `${size}`).toHaveBeenCalledWith(
        "rifle",
        1,
        1080,
        "uncommon",
      );
    }
    // Goods in one quality have nothing to choose.
    const f = open("weapons");
    f.click("shop-good-ammo-mag-carbine");
    expect(f.ui.hits.some((h) => h.id.startsWith("shop-quality"))).toBe(false);
  });
  it("says what is certain before buying, and that the rest is drawn", () => {
    const f = open("armour");
    let drawn: string[] = [];
    f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
    const said = () => {
      drawn = [];
      f.paint();
      return drawn.join(" | ");
    };
    const medium = f.window as ReturnType<typeof createShopWindow>;
    medium.show("wardrobe-armor-chest-cordon-common");
    const words = said();
    expect(words).toMatch(/Item level \d+/);
    expect(words).toMatch(/\+[\d.]+ health/);
    expect(words).toMatch(/1 more bonus, drawn when you buy/);
    f.click("Uncommon");
    expect(said()).toMatch(/2 more bonuses, drawn when you buy/);
    f.state.level = 1;
    f.click("Common");
    expect(said()).toMatch(/Needs level 10. You are level 1/);
    f.state.level = 10;
    expect(said()).not.toMatch(/You are level/);
  });
  it("buys several of a stacking good and never more than the wallet allows", () => {
    const f = open("weapons", undefined, { balance: 40 });
    // As when the player walks up to the magazines.
    (f.window as ReturnType<typeof createShopWindow>).show("ammo-mag-carbine");
    f.paint();
    expect(f.ui.hits.some((h) => h.id === "shop-good-pistol")).toBe(false);
    f.click("shop-quantity-all");
    f.click("shop-buy");
    expect(f.actions.buy).toHaveBeenCalledWith(
      "ammo-mag-carbine",
      3,
      12,
      "common",
    );
  });
  it("says why a good cannot be bought and does not send an order", () => {
    const f = open("weapons", undefined, { balance: 10 });
    const buy = f.find("shop-buy");
    expect(buy.disabled).toBe(true);
    f.click("shop-buy");
    expect(f.actions.buy).not.toHaveBeenCalled();
  });
  it("says how large a ship part is and where the big ones are (#917)", () => {
    const f = open("engines");
    const drawn: string[] = [];
    const said = (id: string, patch: object = {}) => {
      f.state.goods = f.view().goods.map((g) => ({ ...g, ...patch }));
      (f.window as ReturnType<typeof createShopWindow>).show(id);
      drawn.length = 0;
      f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
      f.paint();
      return drawn.join(" | ");
    };
    const small = said("part.ion-drive.sm");
    expect(small).toMatch(/1\.4 × 1\.0 m/);
    expect(small).toMatch(/2 × 1 tiles/);
    expect(small).toContain("Ship Hall");
    expect(small).not.toMatch(/store room|On show in/);
    const big = said("part.ion-drive.md");
    expect(big).toMatch(/On show in the Ship Hall, deck 2\./);
    f.click("shop-buy");
    expect(f.actions.buy).not.toHaveBeenCalled();
    expect(said("part.ion-drive.sm", { unshown: true })).toContain(
      "In the store room",
    );
  });
  it("sends nothing while an order is under way", () => {
    const f = open("weapons", undefined, { pending: true });
    f.click("shop-buy");
    expect(f.actions.buy).not.toHaveBeenCalled();
    f.window.close();
    expect(f.actions.close).not.toHaveBeenCalled();
  });
  it("sells an owned item for the price offered", () => {
    const f = open("weapons");
    f.click("Sell");
    f.click("shop-resale-owned-0");
    f.click("shop-sell");
    expect(f.actions.sell).toHaveBeenCalledWith("owned-0", 288);
  });
  it("sells out of a crate on the cargo grid, and says where other goods must go", () => {
    const f = open("weapons");
    f.click("Sell");
    f.click("shop-resale-crated");
    f.click("shop-sell");
    expect(f.actions.sell).toHaveBeenCalledWith("crated", 96);
    f.click("shop-resale-locked");
    const drawn: string[] = [];
    f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
    f.paint();
    expect(drawn.join(" ")).toMatch(
      /In Weapon locker in Armory: put it in a\s+container on the cargo grid/,
    );
    expect(f.find("shop-sell").disabled).toBe(true);
  });
  it("opens details over the shelf on a phone and returns", () => {
    const f = open("weapons", [360, 640]);
    expect(f.ui.hits.some((h) => h.id === "shop-buy")).toBe(false);
    f.click("shop-good-pistol");
    expect(f.find("shop-buy")).toBeTruthy();
    f.click("shop-back");
    expect(f.find("shop-good-pistol")).toBeTruthy();
  });
  it("leaves the card readable on a phone held sideways", () => {
    for (const size of [
      [844, 390],
      [640, 360],
    ] as [number, number][])
      for (const patch of [
        {},
        { notice: { text: "Bought: Rifle", tone: "success" as const } },
      ]) {
        const f = open("weapons", size, patch);
        const shop = f.window as ReturnType<typeof createShopWindow>;
        shop.show("rifle");
        f.paint();
        const buy = f.find("shop-buy").rect,
          choice = f.find("Uncommon").rect;
        const where = `${size} ${patch.notice?.text ?? ""}`;
        expect(buy.y - (choice.y + choice.h), where).toBeGreaterThan(100);
        expect(buy.y + buy.h, where).toBeLessThanOrEqual(size[1]);
        expect(choice.x + choice.w, where).toBeLessThanOrEqual(size[0]);
      }
  });
  it("offers trying on only for clothes and armour", () => {
    expect(open("weapons").ui.hits.some((h) => h.id === "shop-try")).toBe(
      false,
    );
    expect(open("armour").find("shop-try")).toBeTruthy();
  });
  it("shows test credits only when allowed", () => {
    expect(open("weapons").ui.hits.some((h) => h.id === "shop-allowance")).toBe(
      false,
    );
    const f = open("weapons", undefined, { allowance: true });
    f.click("shop-allowance");
    expect(f.actions.allowance).toHaveBeenCalledOnce();
  });
  it("keeps every control on screen at any size", () => {
    for (const size of [
      [320, 568],
      [640, 360],
      [1280, 720],
      [2560, 1300],
    ] as [number, number][])
      for (const shop of ["weapons", "kiosk-1"]) {
        const f = open(shop, size);
        for (const id of [shop === "weapons" ? "Sell" : "kiosk-buy"]) {
          const { x, y, w, h } = f.find(id).rect;
          const where = `${shop} ${id} ${size}`;
          expect(x, where).toBeGreaterThanOrEqual(0);
          expect(y, where).toBeGreaterThanOrEqual(0);
          expect(x + w, where).toBeLessThanOrEqual(size[0]);
          expect(y + h, where).toBeLessThanOrEqual(size[1]);
        }
      }
  });
});
describe("kiosk", () => {
  it("takes two presses: the product, then Buy", () => {
    const f = open("kiosk-1");
    f.click("kiosk-buy");
    expect(f.actions.buy).not.toHaveBeenCalled();
    f.click("kiosk-drink-coffee");
    f.click("kiosk-buy");
    expect(f.actions.buy).toHaveBeenCalledWith("drink-coffee", 1, 6, "common");
  });
  it("can be used with the keyboard alone", () => {
    const f = open("kiosk-1");
    f.ui.focus = "kiosk-drink-coffee";
    f.ui.keyboard = true; // as Tab does
    f.key("ArrowRight");
    f.key("ArrowDown");
    expect(f.ui.focus).toBe("kiosk-food-ration-bar");
    f.key("Enter");
    f.ui.focus = "kiosk-buy";
    f.key("Enter");
    expect(f.actions.buy).toHaveBeenCalledWith(
      "food-ration-bar",
      1,
      7,
      "common",
    );
  });
});
describe("shop sums", () => {
  const view = (patch: Partial<ShopView>) =>
    ({ connected: true, balance: 100, buyLimit: 20, ...patch }) as ShopView;
  const good = {
    definition: {} as InventoryDefinition,
    quality: "common" as const,
    section: "",
    price: 30,
    left: 2,
  };
  it("limits by shelf, wallet and one order", () => {
    expect(affordable(view({}), good)).toBe(2);
    expect(affordable(view({}), { ...good, left: 9 })).toBe(3);
    expect(affordable(view({ balance: 9999 }), { ...good, left: 90 })).toBe(20);
    expect(buyBlock(view({}), { ...good, left: 0 })).toBe("Sold out");
    expect(buyBlock(view({ balance: 5 }), good)).toBe("Not enough credits");
    expect(buyBlock(view({ closed: "Shut" }), good)).toBe("Shut");
    expect(buyBlock(view({}), good)).toBeUndefined();
    expect(buyBlock(view({}), { ...good, counterOnly: true })).toBe(
      "Only at the counter",
    );
  });
  it("marks better and worse, and lighter as better", () => {
    const rows = compareItems(
      inventoryDefinition("carbine"),
      inventoryDefinition("rifle"),
    );
    const tone = (label: string) => rows.find((r) => r.label === label)?.tone;
    expect(tone("Damage")).toBe("success");
    expect(tone("Fire rate")).toBe("danger");
    expect(tone("Mass")).toBe("danger");
    const supply = compareItems(
      inventoryDefinition("rifle"),
      inventoryDefinition("pistol"),
    ).find((r) => r.label === "Supply");
    expect(supply?.tone).toBe("neutral");
    // Real figures of real items: the bonus health counts too.
    const chest = inventoryDefinition("wardrobe-t1-chest");
    expect(
      compareItems(chest, chest, {
        mine: {},
        other: { roll: { points: { health: 40 } } },
      }),
    ).toEqual([
      { label: "Bonus health", before: "0", value: "2", tone: "success" },
    ]);
  });
});

describe("Ship Hall hull plans tab (#987)", () => {
  const said = (f: ReturnType<typeof open>) => {
    const drawn: string[] = [];
    f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
    f.paint();
    return drawn.join(" | ");
  };

  it("shows owned XS/S plans and tester-only notice for non-testers", () => {
    const hullPlans = hullPlanProgress({
      highestPlan: "S",
      xpSinceUnlock: 0,
      trialDeliveredKg: 0,
      researchDelivered: 0,
      skillRanks: [],
      canUseAboveS: false,
    });
    const f = open("ship-hall", [1280, 720], { hullPlans });
    f.click("Plans");
    const text = said(f);
    expect(text).toMatch(/All hull plans/);
    expect(text).toMatch(/Plan XS/);
    expect(text).toMatch(/Plan S/);
    expect(text).toMatch(/Plans above S are in testing/);
  });

  it("shows next plan progress, missing requirements, and claims when ready", () => {
    const claim = vi.fn();
    const hullPlans = hullPlanProgress({
      highestPlan: "S",
      xpSinceUnlock: 10_000,
      trialDeliveredKg: 2_000,
      researchDelivered: 0,
      skillRanks: [2, 2],
      canUseAboveS: true,
    });
    const f = open("ship-hall", [1280, 720], { hullPlans });
    Object.assign(f.actions, { hullPlans: { claim } });
    f.click("Plans");
    const text = said(f);
    expect(text).toMatch(/Next plan: M/);
    expect(text).toMatch(/have 10,000, need 10,000 XP/);
    expect(text).toMatch(/All requirements for hull plan M are met/);
    f.click("shop-claim-hull-plan");
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it("delivers crafted ship material, explains when only bought goods exist, and resizes a berthed ship", () => {
    const deliverTrial = vi.fn();
    const resizeShip = vi.fn();
    const base = hullPlanProgress({
      highestPlan: "M",
      xpSinceUnlock: 5_000,
      trialDeliveredKg: 1_000,
      researchDelivered: 0,
      skillRanks: [3, 2],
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
        ],
        totalCraftedKg: 600,
        totalBoughtOnlyKg: 0,
        remainingKg: 5_000,
      },
      berthedShips: [
        {
          shipId: "ship-wren",
          name: "Wren",
          currentSizeClass: "S" as const,
          instanceRevision: "9",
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
            {
              plan: "M" as const,
              label: "Medium",
              maxLengthM: 30,
              maxWidthM: 18,
              maxMount: "LG",
              ok: true,
            },
          ],
        },
      ],
    };
    const f = open("ship-hall", [1280, 760], { hullPlans });
    Object.assign(f.actions, {
      hullPlans: { claim: vi.fn(), deliverTrial, resizeShip },
    });
    f.click("Plans");
    const text = said(f);
    expect(text).toMatch(/Crafted here: 600 kg Alloy sheet · takes 600 kg/i);
    expect(text).toMatch(/Ship in berth — Change plan size/);
    press(f, "shop-deliver-hull-trial");
    expect(deliverTrial).toHaveBeenCalledWith("alloy-sheet", 600);
    press(f, "shop-resize-ship-ship-wren");
    expect(resizeShip).toHaveBeenCalledWith("ship-wren", "9", "M");

    // Plain reason when only bought shop goods are present
    f.state.hullPlans = {
      ...hullPlans,
      trialStock: {
        items: [],
        totalCraftedKg: 0,
        totalBoughtOnlyKg: 120,
        remainingKg: 5_000,
        emptyReason:
          "Only crafted ship material counts. You have 120 kg of bought shop goods here, which cannot be used.",
      },
    };
    const emptyText = said(f);
    expect(emptyText).toMatch(/Only crafted ship material counts/);
  });
});

it.each([
  ["repair-drone", "Needs a powered drone bay"],
  ["part.flak-cannon.md", "Buying a gun does not fit it."],
])("shows what fitting %s needs before the player buys it", (id, hint) => {
  const f = open("ship-hall", [1280, 1000]);
  const good = f.view().goods[0]!;
  f.state.goods = [{ ...good, definition: inventoryDefinition(id) }];
  const drawn: string[] = [];
  f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
  f.paint();
  expect(drawn.join(" ")).toContain(hint);
  if (id === "repair-drone") expect(drawn.join(" ")).not.toContain("+0 more");
});

it("shows delivery-specific gun advice without blocking a stock purchase", () => {
  const f = open("ship-hall", [1280, 720], {
    delivery: () => ({
      label: "TEAL",
      blocked: false,
      gunFit: "Free roof space aft. Add the MD fixed mount in the builder.",
    }),
  });
  const good = f.view().goods[0]!;
  f.state.goods = [
    {
      ...good,
      freight: true,
      definition: inventoryDefinition("part.flak-cannon.md"),
    },
  ];
  const drawn: string[] = [];
  f.ui.ctx.fillText = ((text: string) => void drawn.push(text)) as never;
  f.paint();
  expect(drawn.join(" ")).toContain(
    "Free roof space aft. Add the MD fixed mount in the builder.",
  );
  expect(drawn.join(" ")).not.toContain("Buying a gun");
});
