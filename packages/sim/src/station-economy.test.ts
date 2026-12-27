import { OPENING_STOCK } from "@sidereal/content/economy-private";
import { describe, expect, it } from "vitest";
import { SHOP_DEFAULTS, SHOP_PURSE } from "@sidereal/content/shop-economy";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { STATION_WORKS } from "@sidereal/content/shop-works";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { stationPieceRows } from "@sidereal/content/station-things";
import { insidePolygon } from "@sidereal/content/construction-grammar";
import { stationStructure, wingToStation } from "./station-structure";
import {
  askPrice,
  cargoKinds,
  shelvesTold,
  loadDelivery,
  drawSupply,
  mostTaken,
  nextVisit,
  openingAmount,
  payMany,
  payPrice,
  planShelves,
  purseAfterSale,
  purseNow,
  reserveOf,
  residentsBuy,
  shelfNow,
  type Shelf,
  tradedShelves,
  makingOf,
  workshopRound,
  worksRound,
} from "./station-economy";

const MINUTE = 60_000_000n,
  HOUR = 60n * MINUTE;
const shelves = planShelves("keystone");
const shelf = (kind: Shelf["kind"]) => shelves.find((s) => s.kind === kind)!;

describe("shop economy", () => {
  it("shares one finite bin across ships, preserves fractions and caps idle production", () => {
    const medical = shelves.find((s) => s.offer.goods === "medical")!;
    const request = (count: number) => [{ shelf: medical, count }];
    const first = drawSupply(request(29), "{}", 0n);
    const next = drawSupply(request(2), first.stockJson, 0n);
    expect(next.loaded[0]?.count).toBe(1);
    expect(next.short).toEqual([
      [medical.shop.id, medical.offer.definitionId, medical.offer.quality, 1],
    ]);
    const other = [{ shelf: shelf("scarce"), count: 1 }];
    const refilled = drawSupply(other, next.stockJson, 6n * HOUR);
    expect(refilled.stockJson).toBe(
      drawSupply(other, "{}", 6n * HOUR).stockJson,
    );
    const empty = drawSupply(request(1), next.stockJson, 6n * MINUTE);
    expect(empty.loaded).toEqual([]);
    expect(empty.stockJson).toBe(next.stockJson);
    const later = drawSupply(request(3), empty.stockJson, 18n * MINUTE);
    expect(later.loaded[0]?.count).toBe(1);
    expect(
      drawSupply(request(1), later.stockJson, 24n * MINUTE).loaded[0]?.count,
    ).toBe(1);
    expect(
      drawSupply(request(100), later.stockJson, 100n * HOUR).loaded[0]?.count,
    ).toBe(30);
  });
  it("brings nothing back by itself but the basics, and those only to their reserve", () => {
    const later = 100n * 24n * HOUR,
      empty = { quantity: 0, sinceMicros: 0n };
    for (const kind of ["ordinary", "scarce", "issue"] as const)
      expect(shelfNow(empty, shelf(kind), later).quantity).toBe(0);
    const basic = shelf("basic"),
      reserve = reserveOf(basic.offer.full);
    expect(shelfNow(empty, basic, later).quantity).toBe(reserve);
    expect(shelfNow(empty, basic, 30n * MINUTE).quantity).toBe(reserve);
    const more = { quantity: reserve + 1, sinceMicros: 0n };
    expect(shelfNow(more, basic, later).quantity).toBe(reserve + 1);
    // Looking often makes no difference.
    let row = empty;
    for (let at = 0n; at < 20n * MINUTE; at += 7_000_000n)
      row = shelfNow(row, basic, at);
    expect(shelfNow(row, basic, 20n * MINUTE).quantity).toBe(
      shelfNow(empty, basic, 20n * MINUTE).quantity,
    );
  });
  it("opens with gaps: about 15% of the ordinary shelves are empty, the others at least 40% full", () => {
    const ordinary = shelves.filter((s) => s.kind === "ordinary");
    const fill = ordinary.map(
      (s) => openingAmount("s1", s, OPENING_STOCK) / s.offer.full,
    );
    const empty = fill.filter((f) => f === 0).length / fill.length;
    expect(empty).toBeGreaterThan(0.12);
    expect(empty).toBeLessThan(0.18);
    expect(Math.min(...fill.filter((f) => f > 0))).toBeGreaterThan(0.3);
    expect(Math.max(...fill)).toBeLessThanOrEqual(1);
  });
  it("follows the stock with its prices, within what the owner approved", () => {
    const { shop, offer } = shelves.find(
      (s) => s.offer.definitionId === "rifle" && s.offer.quality === "common",
    )!;
    expect(
      [0, 1, 2, 4, 8, 20].map((n) => askPrice({ shop, offer }, n)),
    ).toEqual([1080, 990, 900, 720, 648, 648]);
    expect(
      [0, 1, 4, 8].map((quantity) =>
        payPrice(720n, { quantity, full: offer.full }),
      ),
    ).toEqual([396n, 369n, 288n, 72n]);
    // Nobody keeps a shelf of these, so they bring what a full shelf brings.
    expect(payPrice(720n)).toBe(288n);
    for (const kind of ["basic", "issue"] as const)
      expect(askPrice(shelf(kind), 0)).toBe(shelf(kind).offer.price);
  });
  it("lets the purse grow by its daily money and by sales, but not over its limit", () => {
    const start = { credits: 0n, sinceMicros: 0n };
    expect(purseNow(start, 24n * HOUR).credits).toBe(BigInt(SHOP_PURSE.aDay));
    expect(purseNow(start, 99n * 24n * HOUR).credits).toBe(24_000n);
    expect(purseAfterSale(start, 1000n)).toBe(250n);
    expect(purseAfterSale({ ...start, credits: 23_900n }, 1000n)).toBe(24_000n);
  });
  it("loads a ship with what is short, within its weight, and never over a full shelf", () => {
    const mass = () => 50;
    const half = shelves.map((s, i) => ({
      ...s,
      quantity: i % 2 ? s.offer.full : 0,
    }));
    for (const [route, kinds, massKg] of [
      ["supply", ["ordinary", "basic"], 4_800],
      ["parts", ["scarce", "issue"], 9_600],
    ] as const) {
      const lines = loadDelivery(route, half, "visit", mass);
      expect(lines).toEqual(loadDelivery(route, half, "visit", mass));
      expect(lines.length).toBeGreaterThan(5);
      expect(
        lines.reduce(
          (sum, l) => sum + (l.shelf.kind === "fuel" ? 0 : l.count * 50),
          0,
        ),
      ).toBeLessThanOrEqual(massKg);
      for (const { shelf, count } of lines) {
        // In tanks of its own; what finds no room goes back.
        if (shelf.kind === "fuel") continue;
        // Material for the rooms of the station comes along (#1440).
        if (route === "supply" && ["metal", "works"].includes(shelf.kind))
          continue;
        expect(kinds).toContain(shelf.kind);
        const { quantity } = half.find((s) => s.offer === shelf.offer)!;
        expect(quantity).toBe(0);
        expect(count).toBeLessThanOrEqual(shelf.offer.full);
      }
    }
  });
  it("tells what is short and what the next ship brings from the same numbers (#1438)", () => {
    const stocked = shelves
        .filter((s) => s.shop.id === "weapons")
        .map((s) => ({ ...s, quantity: s.offer.full })),
      { shop, offer } = stocked[0]!,
      ships = [
        { route: "metal", arrivesMicros: HOUR },
        { route: "supply", arrivesMicros: 3n * HOUR },
      ],
      told = (left: typeof stocked) => shelvesTold(shop, left, ships, 0n);
    expect(told(stocked)).toBe("");
    expect(
      told(
        stocked.map((s) =>
          s.offer.definitionId === offer.definitionId
            ? { ...s, quantity: 0 }
            : s,
        ),
      ),
    ).toBe(
      `Just now I am out of {item:${offer.definitionId}}. The next ship comes in about 3 hours.`,
    );
    expect(told(stocked.map((s) => ({ ...s, quantity: 0 })))).toMatch(
      /^Just now I am out of \{item:[^}]+\}, \{item:[^}]+\} and \d+ more things\. /,
    );
    const line = (s: Shelf) =>
        [s.shop.id, s.offer.definitionId, s.offer.quality, 1] as const,
      food = shelves.filter((s) => s.offer.section === "Drinks");
    expect(
      cargoKinds(
        "keystone",
        JSON.stringify([line(stocked[0]!), ...food.slice(0, 2).map(line)]),
      ),
    ).toEqual(["Drinks", offer.section]);
  });
  it("lets the people of the station buy ordinary goods only, the same in the same round", () => {
    const stock = shelves.map((s) => ({ ...s, quantity: s.offer.full }));
    const round = residentsBuy(stock, "round 1");
    expect(round).toEqual(residentsBuy(stock, "round 1"));
    expect(round).not.toEqual(residentsBuy(stock, "round 2"));
    expect(round).toHaveLength(12);
    expect(new Set(round.map(({ shelf }) => shelf.offer)).size).toBe(12);
    for (const { shelf, count } of round)
      expect([shelf.kind, count]).toEqual(["ordinary", 1]);
    const none = stock.map((s) => ({
      ...s,
      quantity: s.kind === "ordinary" ? 0 : s.offer.full,
    }));
    expect(residentsBuy(none, "round 1")).toEqual([]);
  });
  it("keeps its timetable, also after a long break", () => {
    expect(nextVisit("supply", 5n * HOUR)).toBe(6n * HOUR);
    expect(nextVisit("supply", 6n * HOUR)).toBe(12n * HOUR);
    expect(nextVisit("parts", 4n * HOUR)).toBe(27n * HOUR);
    expect(nextVisit("supply", 100n * HOUR)).toBe(102n * HOUR);
  });
});

describe("what a station makes itself (#1440)", () => {
  const all = tradedShelves("keystone");
  /** Everything full, but for these. */
  const round = (have: Record<string, number>) =>
    Object.fromEntries(
      workshopRound(
        all.map((s) => ({
          ...s,
          quantity: have[s.offer.definitionId] ?? s.offer.full,
        })),
      ).map(({ shelf, change }) => [shelf.offer.definitionId, change]),
    );
  it("takes material for it by the recipes of players, and stops without", () => {
    expect(round({})).toEqual({});
    // Torpedoes take too long, better qualities and guns are no work for these rooms.
    const made = new Set(
      all.filter(makingOf).map(({ offer }) => offer.definitionId),
    );
    for (const id of ["food-bean-stew", "medkit", "repair-drone"])
      expect(made, id).toContain(id);
    for (const id of ["ship-ammo-torpedo-hvy", "rifle", "iron-ingot"])
      expect(made, id).not.toContain(id);
    // Ten missiles of 12 kg in ten minutes would be too many.
    const missiles = round({ "ship-ammo-missile-std": 0 });
    expect(missiles).toMatchObject({
      ...{ "ship-ammo-missile-std": 8, "alloy-sheet": -22 },
      ...{ "pressure-seal": -11, "liquid-hydrogen": -32 },
    });
    // A quarter of the metal is kept, and without rock there is no powder for a round.
    for (const [id, units] of [
      ["pressure-seal", 30],
      ["carbonaceous-rock", 0],
      ["liquid-hydrogen", 3],
    ] as const)
      expect(round({ "ship-ammo-missile-std": 0, [id]: units })).toEqual({});
    // Bean stew for one shop of three: the ice is just enough for 12 of them.
    const ice = round({ "food-bean-stew": 0, "water-ice": 8 });
    expect(ice).toMatchObject({ "water-ice": -8 });
  });
  it("gets material by ship, and fewer finished goods", () => {
    const empty = (share: number) =>
      loadDelivery(
        "supply",
        all.map((s) => ({ ...s, quantity: Math.ceil(s.offer.full * share) })),
        "visit",
        () => 0.1,
      ).filter(({ shelf }) => shelf.kind !== "fuel");
    const some = empty(0.4);
    expect(some.length).toBeGreaterThan(5);
    expect(some.filter(({ shelf }) => makingOf(shelf))).toEqual([]);
    expect(empty(0).some(({ shelf }) => makingOf(shelf))).toBe(true);
    const brought = (lines: typeof some) =>
      lines.find((l) => l.shelf.offer.definitionId === "water-ice")?.count;
    // Rock and ice up to a quarter: the rest of the shelf is for what players bring.
    expect([brought(empty(0)), brought(some)]).toEqual([50, undefined]);
  });
});

describe("metal for repairs at an outpost (#1626)", () => {
  it("lies on its shelves, comes by ship and is not worked into goods", () => {
    const outpost = (share: number) =>
        tradedShelves("tumbe").map((s) => ({
          ...s,
          quantity: Math.floor(s.offer.full * share),
        })),
      metal = [
        ...["iron-ingot", "copper-cathode", "nickel-ingot"],
        ...["polymer-resin", "alloy-sheet", "glass"],
      ];
    for (const route of ["supply", "metal"] as const) {
      const brings = loadDelivery(route, outpost(0), "visit", () => 1).map(
        ({ shelf }) => shelf.offer.definitionId,
      );
      for (const id of metal) expect(brings, route).toContain(id);
    }
    expect(loadDelivery("metal", outpost(1), "visit", () => 1)).toEqual([]);
    const sold = outpost(1).map((s) =>
      metal.includes(s.offer.definitionId) ? s : { ...s, quantity: 0 },
    );
    expect(workshopRound(sold)).toEqual([]);
  });
});

describe("ore for the station (#924)", () => {
  const works = (have: Record<string, number>) =>
    worksRound(
      tradedShelves("keystone").map((s) => ({
        ...s,
        quantity: have[s.offer.definitionId] ?? 0,
      })),
    ).map(({ shelf, change }) => [shelf.offer.definitionId, change]);
  it("becomes metal on the shelves, by the recipes, and nothing comes without ore", () => {
    expect(works({})).toEqual([]);
    // A quarter shelf of silica stays for the workshop.
    expect(works({ "iron-ore": 1_000, silica: 25 + 25 })).toEqual([
      ["iron-ore", -120],
      ["iron-ingot", 96],
      ["silica", -20],
      ["glass", 18],
    ]);
    // A full shelf needs no more.
    expect(works({ "iron-ore": 1_000, "iron-ingot": 2_390 })).toEqual([
      ["iron-ore", -10],
      ["iron-ingot", 8],
    ]);
    const catalog = manufacturingCatalog();
    for (const { from, to, gives } of STATION_WORKS) {
      const { recipe } = catalog.get(to)!;
      const rock = recipe!.inputs[from];
      // Resin takes two steps, which lose a little more.
      if (rock) expect((recipe!.output / rock) * 10, to).toBe(gives);
      else expect(gives, to).toBeLessThan(8);
    }
  });
  it("pays the same in one go as in many, and never more than there is room and money for", () => {
    const at = (quantity: number) => ({ quantity, full: 100 });
    const all = Number(payMany(10, at(0), 100));
    const parts = [0, 25, 50, 75].reduce(
      (sum, n) => sum + Number(payMany(10, at(n), 25)),
      0,
    );
    expect(all - parts).toBeGreaterThanOrEqual(0);
    expect(all - parts).toBeLessThan(4);
    expect(payMany(10, at(100), 50)).toBeLessThan(payMany(10, at(0), 50));
    expect(mostTaken(10, at(150), 80, 9_999n)).toBe(50);
    const some = mostTaken(10, at(0), 80, 200n);
    expect(payMany(10, at(0), some)).toBeLessThanOrEqual(200n);
    expect(payMany(10, at(0), some + 1)).toBeGreaterThan(200n);
  });
});

it("uses the same supplied rates in quotes, available funds and limits", () => {
  const terms = {
    ...SHOP_DEFAULTS,
    pay: { ...SHOP_DEFAULTS.pay, empty: 0.3 },
    purse: { ...SHOP_DEFAULTS.purse, aDay: 24 },
    stock: { ...SHOP_DEFAULTS.stock, reserveShare: 0.5 },
  };
  const empty = { quantity: 0, full: 10 };
  expect(payPrice(100n, empty, terms)).toBe(30n);
  expect(payPrice(100n, empty)).toBe(55n);
  expect(
    purseNow({ credits: 0n, sinceMicros: 0n }, 3600000000n, terms).credits,
  ).toBe(1n);
  expect(reserveOf(10, terms)).toBe(5);
});

describe("lockers that can be opened", () => {
  it("stand where a visitor reaches them, and are filled from a shelf of their own station", () => {
    let count = 0;
    for (const plan of STATION_PLANS)
      for (const room of plan.rooms)
        for (const [id, { stock }] of Object.entries(room.lockers ?? {})) {
          const station = stationStructure(plan.id, plan.revision)!,
            wing = plan.wings.find((w) => w.id === room.wing)!,
            row = stationPieceRows(station.furnish, room.id).find(
              (piece) => piece.id === id,
            )?.row;
          expect(row?.[0], id).toMatch(/^locker\./);
          const [x, y] = wingToStation(wing, [row![1], row![2]]),
            deck = station.decks.get(room.deck)!;
          const free = Array.from({ length: 16 }, (_, i) => i).some((i) => {
            const at = [
              x + Math.cos((i * Math.PI) / 8) * 1.3,
              y + Math.sin((i * Math.PI) / 8) * 1.3,
            ] as const;
            return (
              station.roomAt(room.deck, ...at)?.id === room.id &&
              deck.blockers.every(({ polygon }) =>
                [0, 1, 2, 3, 4, 5, 6, 7].every(
                  (a) =>
                    !insidePolygon(
                      polygon,
                      at[0] + Math.cos((a * Math.PI) / 4) * 0.3,
                      at[1] + Math.sin((a * Math.PI) / 4) * 0.3,
                    ),
                ),
              )
            );
          });
          expect(free, id).toBe(true);
          expect(
            tradedShelves(plan.id).some(
              ({ offer }) =>
                offer.goods === stock && !offer.freight && offer.full > 0,
            ),
            `${id}: ${stock}`,
          ).toBe(true);
          count++;
        }
    expect(count).toBeGreaterThan(4);
  });
});
