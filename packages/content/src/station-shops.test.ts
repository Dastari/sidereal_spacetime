import { withEconomyFactors } from "./economy-factors";
import { plainPartId } from "./technology";
import { describe, expect, it } from "vitest";
import { STATION_TRADE } from "./station-trade";
import { ARSENAL_PARTS } from "./crew-arsenal";
import { evaRating } from "./crew-wardrobe";
import { CHIT_LIMIT, chitPrice, CURRENCIES, moneyText } from "./currencies";
import { FACTION_UNIQUES } from "./faction-uniques";
import { FACTORY_GOODS_IDS, isShipGoods, SHIP_GOODS } from "./factory-goods";
import { itemModel } from "./item-models";
import { stockKind } from "./shop-economy";
import { METAL_A_DAY } from "./shop-metal";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
  OPERATOR_ITEM_KITS,
} from "./inventory";
import { INVENTORY_PHYSICAL_DEFINITIONS } from "./inventory-physical-definitions";
import {
  isMadeOnly,
  SHIP_PART_DEFINITIONS,
  shipPart,
  shipPartSize,
} from "./ship-part-items";
import { CARGO_CONTAINER_SPECS } from "./cargo-containers";
import { isDroneItemId } from "./drone-rules";
import { ITEM_QUALITIES, uniqueQuality } from "./item-rolls";
import { rollModel } from "./roll-models";
import { PROVISIONS } from "./provisions";
import { jobsAt, STATION_JOBS } from "./station-jobs";
import { KEYSTONE_PLAN, STATION_PLANS } from "./station-plan";
import {
  buildShopOffers,
  prepareShopOffers,
  QUARTERMASTER_STEPS,
  shopCurrency,
  SHOP_BUY_LIMIT,
  SHOP_METALS,
  shopGoods,
  shopModels,
  shopOffers,
  STATION_SHOPS,
  shelfMovedFrom,
  showroomOffers,
  stationShop,
  stationTrades,
} from "./station-shops";
import {
  counterDesks,
  SHOP_PIECE_SLOTS,
  shopLayout,
} from "./station-shop-layout";
/** The rule for a station without furniture. */
const KEYSTONE = { plan: KEYSTONE_PLAN };
const planOf = (shop: { planId: string }) =>
  STATION_PLANS.find(({ id }) => id === shop.planId)!;

const weapons = stationShop("weapons")!;

describe("station shops", () => {
  it("keeps every shelf in order when the station prepares shops in steps", () => {
    withEconomyFactors({}, () => {
      for (const shop of STATION_SHOPS) {
        const work = prepareShopOffers(shop);
        let turns = 0;
        while (!work.next().done) turns++;
        expect(turns).toBeGreaterThanOrEqual(shop.sells.length);
        expect(shopOffers(shop), shop.id).toEqual(buildShopOffers(shop));
      }
    });
  });
  it("discards partial prices on an economy change and lets an immediate reader win", () => {
    const shop = stationShop("armour")!;
    const item = buildShopOffers(shop)[0]!.definitionId;
    const work = prepareShopOffers(shop);
    const before = {};
    withEconomyFactors(before, () => {
      expect(work.next().done).toBe(false);
      expect(work.next().done).toBe(false);
    });
    withEconomyFactors({ [item]: { price: 2.5, stock: 3 } }, () => {
      while (!work.next().done) {
        /* finish the new economy */
      }
      expect(shopOffers(shop)).toEqual(buildShopOffers(shop));
    });
    withEconomyFactors(before, () => {
      const other = prepareShopOffers(shop);
      expect(other.next().done).toBe(false);
      const direct = shopOffers(shop);
      expect(other.next().done).toBe(true);
      expect(shopOffers(shop)).toBe(direct);
      expect(direct).toEqual(buildShopOffers(shop));
    });
  });
  it("covers every shop room and kiosk of the plan once", () => {
    const kiosks = KEYSTONE_PLAN.fixtures.filter(
      (f) => f.kind === "kiosk-shop",
    );
    const shops = STATION_SHOPS.filter((s) => s.planId === KEYSTONE_PLAN.id);
    const places = shops.map((s) =>
      "room" in s.place ? s.place.room : s.place.fixture,
    );
    expect(new Set(places).size).toBe(24);
    expect(places).toEqual(expect.arrayContaining(kiosks.map((k) => k.id)));
    for (const shop of shops)
      expect(shopLayout(KEYSTONE, shop), shop.id).toBeDefined();
  });
  it("has one name on its room, its sign and its window (#2528)", () => {
    const plain = (name: string) => name.replace("&", "and").toUpperCase();
    // Counters in a room that is more than their shop.
    const inside = new Set(["Orion Crest stores", "Workshop counter"]);
    for (const plan of STATION_PLANS)
      for (const shop of STATION_SHOPS) {
        if (shop.planId !== plan.id || !("room" in shop.place)) continue;
        const { room } = shop.place,
          sign = plan.fixtures.find(
            (f) => f.kind === "neon" && f.room === room,
          );
        if (sign?.text) expect(plain(sign.text)).toBe(plain(shop.name));
        const name = plan.rooms.find((r) => r.id === room)!.name;
        if (!inside.has(shop.name)) expect(plain(name)).toBe(plain(shop.name));
      }
  });
  it("sells real, carriable goods and gives a kiosk about six", () => {
    const known = new Set(INVENTORY_DEFINITIONS.map((d) => d.id));
    for (const shop of STATION_SHOPS) {
      const offers = shopOffers(shop);
      for (const offer of offers) {
        expect(known.has(offer.definitionId)).toBe(true);
        expect(Number.isInteger(offer.price) && offer.price > 0).toBe(true);
      }
      if (shop.kind === "kiosk") expect(offers).toHaveLength(6);
      else expect(offers.length > 0).toBe(!shop.closed && !shop.service);
    }
  });
  it("sells ship parts at the catalogue's price and sends them as freight", () => {
    const engines = shopOffers(stationShop("engines")!);
    expect(engines.find((o) => o.definitionId === "part.ion-drive.sm")).toEqual(
      expect.objectContaining({ price: 5500, freight: true }),
    );
    // Covers for the outside of a ship are carried like other items.
    expect(engines.every((o) => o.freight || o.goods === "ship-cover")).toBe(
      true,
    );
    expect(shopOffers(weapons).some((o) => o.freight)).toBe(false);
    // Every part fits a crate that exists, on its own. Only the jump drive and what players make
    // themselves wait at the exchange (#1203, #1435).
    const crate = CARGO_CONTAINER_SPECS["cargo-crate-large"];
    for (const part of SHIP_PART_DEFINITIONS) {
      if (plainPartId(part.id) === "part.warp-drive.lg" || isMadeOnly(part.id))
        continue;
      expect(part.width, part.id).toBeLessThanOrEqual(crate.gridWidth);
      expect(part.height, part.id).toBeLessThanOrEqual(crate.gridHeight);
      expect(part.massKg, part.id).toBeLessThanOrEqual(crate.maxMassKg);
    }
  });
  it("puts a new weapon on the shelf without an edit, up to the level limit", () => {
    const fresh = {
      ...INVENTORY_DEFINITIONS.find((d) => d.id === "rifle")!,
      id: "new-rifle",
      crewItemId: undefined,
    };
    const list = [...INVENTORY_DEFINITIONS, fresh];
    const sold = (level: number) =>
      buildShopOffers(weapons, list, (id) =>
        id === "new-rifle" ? level : undefined,
      ).find((o) => o.definitionId === "new-rifle");
    expect(sold(10)).toMatchObject({ section: "Rifles", level: 10 });
    expect(sold(10)!.price).toBeGreaterThan(sold(1)!.price);
    expect(sold(11)).toBeUndefined();
  });
  it("sells the medkits of the catalogue's medical kit, cheapest first", () => {
    const kit = OPERATOR_ITEM_KITS.medical ?? ["medkit"];
    for (const id of ["general", "eva", "kiosk-2"]) {
      const offers = shopOffers(stationShop(id)!).filter((o) =>
        kit.includes(o.definitionId),
      );
      expect(
        offers.map((o) => o.definitionId),
        id,
      ).toEqual(kit);
      const prices = offers.map((o) => o.price);
      expect(prices).toEqual([...prices].sort((a, b) => a - b));
    }
  });
  it("sells weapons and armour in two qualities, and everything else in one", () => {
    for (const shop of STATION_SHOPS.filter((s) => !s.faction)) {
      const models = shopModels(shop);
      const offers = shopOffers(shop);
      expect(new Set(models.map((o) => o.definitionId)).size).toBe(
        models.length,
      );
      for (const model of models) {
        const all = offers.filter((o) => o.definitionId === model.definitionId);
        const id = model.definitionId;
        expect(
          all.map((o) => o.quality),
          id,
        ).toEqual(
          rollModel(id) || isDroneItemId(id)
            ? ["common", "uncommon"]
            : ["common"],
        );
        if (all[1]) {
          expect(all[1].price, id).toBeGreaterThan(all[0]!.price);
          expect(all[1].full, id).toBeLessThanOrEqual(all[0]!.full);
          expect(all[1].level).toBe(rollModel(id)?.firstLevel ?? 1);
          // A freight crate has no place for a roll.
          expect(all[1].freight, id).toBeUndefined();
        }
      }
    }
    expect(ITEM_QUALITIES.slice(0, 2)).toEqual(["common", "uncommon"]);
  });
  it("sells no heavy armour on the first station: it starts above the limit", () => {
    const levels = new Set(
      shopOffers(stationShop("armour")!)
        .filter((o) => o.goods === "armour" && rollModel(o.definitionId))
        .map((o) => o.level),
    );
    expect(levels).toEqual(new Set([1, 10]));
  });
  it("neither sells nor buys faction Uniques, issued uniforms and most factory goods", () => {
    const issued = INVENTORY_DEFINITIONS.filter(({ id }) =>
      Object.entries(ARSENAL_PARTS).some(
        ([part, { issue }]) =>
          issue && id === "wardrobe-" + part.replaceAll(".", "-"),
      ),
    );
    expect(issued.length).toBeGreaterThan(0);
    expect(FACTION_UNIQUES.length).toBeGreaterThan(0);
    const never = [
      ...issued.map((d) => d.id),
      ...FACTION_UNIQUES.map((g) => g.id),
      ...FACTORY_GOODS_IDS.filter(
        (id) =>
          !SHOP_METALS.includes(id) &&
          !isShipGoods(id) &&
          !(id in STATION_TRADE.tumbe!.has),
      ),
    ];
    for (const { id } of issued)
      expect(shopGoods(inventoryDefinition(id)!), id).toBeUndefined();
    for (const shop of STATION_SHOPS) {
      const sold = new Set(shopOffers(shop).map((o) => o.definitionId));
      expect(
        never.filter((id) => sold.has(id)),
        shop.id,
      ).toEqual([]);
    }
  });
  it("sells the metal for a small production line in the general store, and at the outpost for repairs", () => {
    const sellers = STATION_SHOPS.filter((s) =>
      shopOffers(s).some((o) => SHOP_METALS.includes(o.definitionId)),
    );
    expect(sellers.map((s) => [s.planId, s.id])).toEqual([
      ["keystone", "general"],
      ["tumbe", "outpost-trader"],
      ["nelcynda", "outpost-trader"],
    ]);
    const metals = shopOffers(sellers[0]!).filter((o) => o.goods === "metal");
    expect(metals.map((o) => o.definitionId)).toEqual(SHOP_METALS);
    for (const metal of metals) {
      expect(metal).toMatchObject({ section: "Metal", price: 4 });
      expect(metal.freight).toBeUndefined();
      // Whole stacks, and enough for several lines of about 40.
      const stack = inventoryDefinition(metal.definitionId)!.maxStack!;
      expect(SHOP_BUY_LIMIT % stack).toBe(0);
      expect(metal.full).toBeGreaterThanOrEqual(100);
    }
  });
  it("has a shelf for all that ships are built from, filled by the metal ship", () => {
    const sold = STATION_SHOPS.filter(
      ({ planId }) => planId === "keystone",
    ).flatMap((shop) =>
      shopOffers(shop)
        .filter((o) => isShipGoods(o.definitionId))
        .map((offer) => ({ shop, offer })),
    );
    // Without a shelf the yard would have to hand it out from nowhere.
    expect(sold.map(({ offer }) => offer.definitionId)).toEqual(SHIP_GOODS);
    for (const { shop, offer } of sold) {
      expect(shop.id).toBe("hull-and-paint");
      expect(stockKind(shop, offer), offer.definitionId).toBe("metal");
      expect(offer.full).toBe(METAL_A_DAY[offer.definitionId]! * 2);
      const item = inventoryDefinition(offer.definitionId)!;
      expect(item.massKg, item.id).toBe(1);
      expect(itemModel(item)?.icon, item.id).toBeTruthy();
    }
  });
  it("keeps fine and legendary pieces off the shelves", () => {
    const ids = STATION_SHOPS.filter((s) => !s.faction).flatMap((s) =>
      shopOffers(s).map((o) => o.definitionId),
    );
    expect(ids).toContain("wardrobe-armor-chest-cordon-uncommon");
    for (const id of ids) {
      expect(id).not.toMatch(/rare|superior|epic-|legend-|unique-/);
      expect(uniqueQuality(id)).toBeUndefined();
    }
    // A shop still knows what it is, so whoever finds one can sell it.
    const found = INVENTORY_DEFINITIONS.find((d) =>
      d.id.startsWith("wardrobe-legend-"),
    )!;
    expect(shopGoods(found)).toBe("armour");
  });
  it("charges the same for the same slot whatever it looks like", () => {
    const chests = shopOffers(stationShop("armour")!).filter(
      (o) =>
        o.goods === "armour" &&
        INVENTORY_DEFINITIONS.find((d) => d.id === o.definitionId)!
          .equipSlot === "chest",
    );
    expect(chests.length).toBeGreaterThan(1);
    // Only its level, its quality and a seal against vacuum make one dearer.
    const prices = new Map<string, Set<number>>();
    for (const o of chests) {
      const kind = `${o.level} ${o.quality} ${!!evaRating(o.definitionId)}`;
      prices.set(kind, (prices.get(kind) ?? new Set()).add(o.price));
    }
    for (const [kind, set] of prices) expect(set.size, kind).toBe(1);
  });
  it("carries a flight mass for food, drink and ship parts", () => {
    for (const p of SHIP_PART_DEFINITIONS)
      expect(
        INVENTORY_PHYSICAL_DEFINITIONS.find((d) => d.id === "inventory:" + p.id)
          ?.massKg,
        p.id,
      ).toBe(p.massKg);
    for (const p of PROVISIONS)
      expect(
        INVENTORY_PHYSICAL_DEFINITIONS.find((d) => d.id === "inventory:" + p.id)
          ?.massKg,
      ).toBe(p.massKg);
    expect(
      shopGoods(INVENTORY_DEFINITIONS.find((d) => d.id === "drink-tea")!),
    ).toBe("drink");
  });
});

describe("quartermaster", () => {
  const orion = stationShop("orion-quartermaster")!;
  const offers = shopOffers(orion);
  it("sells for Chits, at the worth of the goods in credits", () => {
    expect(shopCurrency(orion)).toBe("chits:federation");
    expect(shopCurrency(weapons)).toBe("credits");
    for (const o of offers) {
      expect(o.price % 5, o.definitionId).toBe(0);
      expect(o.price, o.definitionId).toBeLessThanOrEqual(CHIT_LIMIT);
      // Everything is carried away: Chits buy no freight.
      expect(o.freight, o.definitionId).toBeUndefined();
    }
    const postern = offers.filter(
      (o) => o.definitionId === "postern-ballistic",
    );
    expect(postern.map((o) => o.quality)).toEqual(["uncommon", "rare"]);
    expect(postern[1]!.price).toBeGreaterThan(postern[0]!.price);
  });
  it("opens its shelves by what was earned in all", () => {
    const steps = new Set(offers.map((o) => o.opensAt ?? 0));
    expect(steps).toEqual(
      new Set([0, QUARTERMASTER_STEPS.rare, QUARTERMASTER_STEPS.heavy]),
    );
    // A new customer finds something in every section.
    expect(
      new Set(offers.filter((o) => !o.opensAt).map((o) => o.section)),
    ).toEqual(new Set(["Guns", "Armour", "Uniforms"]));
    expect(
      offers
        .filter((o) => o.quality === "rare")
        .every((o) => (o.opensAt ?? 0) > 0),
    ).toBe(true);
  });
  it("shows a model once, in its plainest quality", () => {
    const models = shopModels(orion);
    expect(new Set(models.map((o) => o.definitionId)).size).toBe(models.length);
    expect(
      models.find((o) => o.definitionId === "postern-ballistic")!.quality,
    ).toBe("uncommon");
  });
  it("names no money of a faction that hides", () => {
    const words = JSON.stringify([CURRENCIES, STATION_JOBS, orion]);
    expect(words).not.toMatch(/covert|unmarked/i);
  });
});

describe("money", () => {
  it("writes amounts with their unit", () => {
    expect(moneyText("credits", 1080)).toBe("1,080 cr");
    expect(moneyText("credits", 1)).toBe("1 cr");
    expect(moneyText("chits:federation", 85)).toBe("85 Chits");
    expect(moneyText("chits:federation", 1)).toBe("1 Chit");
    expect(moneyText("lodestars", 3)).toBe("3 Lodestars");
  });
  it("prices goods in steps of five Chits, never free", () => {
    expect(chitPrice(1125)).toBe(45);
    expect(chitPrice(1)).toBe(5);
  });
  it("hands out every job at a counter that takes the same money", () => {
    for (const job of STATION_JOBS) {
      expect(stationShop(job.shopId)!.faction, job.id).toBe(job.faction);
      expect(jobsAt(job.shopId)).toContain(job);
    }
  });
});

describe("shop layout", () => {
  it("keeps furniture inside the room and the way in clear", () => {
    for (const shop of STATION_SHOPS) {
      if (!("room" in shop.place)) continue;
      const id = shop.place.room;
      const layout = shopLayout({ plan: planOf(shop) }, shop)!;
      const [x0, y0, x1, y1] = planOf(shop).rooms.find(
        (r) => r.id === id,
      )!.rect;
      const door = planOf(shop).doors.find(
        (d) => (d.a === id || d.b === id) && d.kind === "glass",
      );
      for (const piece of layout.pieces) {
        const side = Math.abs(piece.rotationDeg) % 180 === 90;
        const hx = piece.size[side ? 1 : 0] / 2,
          hy = piece.size[side ? 0 : 1] / 2,
          [x, y] = piece.at;
        const where = `${piece.id} at ${piece.at}`;
        expect(x - hx, where).toBeGreaterThanOrEqual(x0);
        expect(x + hx, where).toBeLessThanOrEqual(x1);
        expect(y - hy, where).toBeGreaterThanOrEqual(y0);
        expect(y + hy, where).toBeLessThanOrEqual(y1);
        if (door)
          expect(
            Math.hypot(x - door.at[0], y - door.at[1]),
            where,
          ).toBeGreaterThan(2);
      }
      for (let i = 0; i < layout.pieces.length; i++)
        for (const b of layout.pieces.slice(i + 1)) {
          const a = layout.pieces[i]!;
          const half = (p: typeof a, axis: 0 | 1) =>
            p.size[Math.abs(p.rotationDeg) % 180 === 90 ? 1 - axis : axis]! / 2;
          const apart = ([0, 1] as const).some(
            (axis) =>
              Math.abs(a.at[axis] - b.at[axis]) >=
              half(a, axis) + half(b, axis) - 1e-3,
          );
          expect(apart, `${shop.id}: ${a.id} ${b.id}`).toBe(true);
        }
    }
  });
  it("shows every good there is a place for, and leaves no shelf bare", () => {
    for (const shop of STATION_SHOPS) {
      if (!("room" in shop.place)) continue;
      const layout = shopLayout({ plan: planOf(shop) }, shop)!;
      const shown = new Set(layout.displays.map((d) => d.definitionId));
      const offers = shopOffers(shop);
      if (offers.length <= 60)
        for (const offer of offers)
          expect(
            // Without a stand of its size a ship part is only on the list.
            shown.has(offer.definitionId) || !!shipPart(offer.definitionId),
            `${shop.id} ${offer.definitionId}`,
          ).toBe(true);
      else
        // More goods than places: something of every section and body part.
        for (const offer of offers)
          expect(
            offers.some(
              (o) =>
                shown.has(o.definitionId) &&
                o.section === offer.section &&
                inventoryDefinition(o.definitionId).equipSlot ===
                  inventoryDefinition(offer.definitionId).equipSlot,
            ),
            `${shop.id} ${offer.definitionId}`,
          ).toBe(true);
      expect(layout.displays.length).toBeLessThanOrEqual(100);
      const slots = layout.pieces.reduce(
        (n, p) => n + (SHOP_PIECE_SLOTS[p.kind]?.slots.length ?? 0),
        0,
      );
      // Without furniture the shelves of a shop for ship parts stay empty.
      if (offers.some((o) => !shipPart(o.definitionId)) && shown.size > 1)
        expect(layout.displays.length, shop.id).toBeGreaterThanOrEqual(
          Math.min(100, slots) - 2,
        );
    }
  });
  it("leaves the floor code inside a shop door free", () => {
    const layout = shopLayout(KEYSTONE, weapons)!;
    for (const p of layout.pieces.filter((p) => p.kind === "island"))
      expect(p.at[1] - p.size[1] / 2 - 88).toBeGreaterThanOrEqual(4);
  });
  it("puts each good on its own slot", () => {
    const layout = shopLayout(KEYSTONE, weapons)!;
    expect(new Set(layout.displays.map((d) => d.definitionId))).toEqual(
      new Set(shopOffers(weapons).map((o) => o.definitionId)),
    );
    expect(new Set(layout.displays.map((d) => d.id)).size).toBe(
      layout.displays.length,
    );
  });
  it("splits a counter into desks with their own service", () => {
    const counter = shopLayout(KEYSTONE, weapons)!.pieces[0]!;
    const desks = counterDesks(counter, [
      { service: "permits", label: "Permits" },
      { service: "crew-services", label: "Crew Services" },
    ]);
    expect(desks.map((d) => d.service)).toEqual(["permits", "crew-services"]);
    expect(
      Math.hypot(
        desks[0]!.at[0] - desks[1]!.at[0],
        desks[0]!.at[1] - desks[1]!.at[1],
      ),
    ).toBeCloseTo(counter.size[0] / 2);
  });
});

describe("ship parts in the shops (#917)", () => {
  const planShops = STATION_SHOPS.filter((s) => s.planId === "keystone");
  const sellers = (id: string) =>
    planShops
      .filter((s) => shopOffers(s).some((o) => o.definitionId === id))
      .map((s) => s.id);
  it("sells every part in exactly one shop, the big ones in the Ship Hall, and the largest in none", () => {
    for (const { id } of SHIP_PART_DEFINITIONS)
      expect(sellers(id), id).toHaveLength(isMadeOnly(id) ? 0 : 1);
    expect(isMadeOnly("part.ion-drive.lg")).toBe(true);
    expect(sellers("part.reactor.sm")).toEqual(["power"]);
    expect(sellers("part.reactor.md")).toEqual(["ship-hall"]);
    expect(sellers("part.ion-drive.md")).toEqual(["ship-hall"]);
    expect(shopOffers(stationShop("ship-hall")!)).toHaveLength(23);
    expect(sellers("part.warp-drive.lg")).toEqual(["ship-hall"]);
    expect(sellers("quantum-canister")).toEqual(["power"]);
  });
  it("has the machines that a larger ship needs: air, a computer and eyes for its size", () => {
    for (const [part, shop] of [
      ["life-support", "power"],
      ["computer-core", "power"],
      ["sensor-dish", "ship-hall"],
      ["radar-array", "guns-and-shields"],
      ["mining-laser", "ship-hall"],
      ["tractor-projector", "ship-hall"],
    ] as const) {
      expect(sellers(`part.${part}.md`)).toEqual([shop]);
      // The large one is made in a heavy fabricator.
      expect(isMadeOnly(`part.${part}.lg`), part).toBe(true);
    }
  });
  it("tells the customer of a small shop what the Ship Hall has of its kind", () => {
    const { shop, offers } = showroomOffers(stationShop("engines")!)!;
    expect(shop.id).toBe("ship-hall");
    expect(offers.map((o) => o.definitionId)).toEqual([
      "part.ion-drive.md",
      "part.thrust-block.md",
      "part.ion-drive.salvaged.md",
      "part.resonance-drive.aurelian.md",
      "part.warp-drive.lg",
    ]);
    // Every big part is named in one small shop.
    const named = planShops.flatMap((s) =>
      (showroomOffers(s)?.offers ?? []).map((o) => o.definitionId),
    );
    expect(named.sort()).toEqual(
      shopOffers(shop)
        .filter((o) => o.goods !== "ship-fitting")
        .map((o) => o.definitionId)
        .sort(),
    );
    expect(showroomOffers(weapons)).toBeUndefined();
    expect(showroomOffers(shop)).toBeUndefined();
  });
  it("moves a shelf only to the shop that sells its goods now", () => {
    for (const { id } of SHIP_PART_DEFINITIONS)
      for (const shop of planShops) {
        const from = shelfMovedFrom(shop.id, id);
        if (!from) continue;
        expect(sellers(id)).toEqual([shop.id]);
        expect(stationShop(from), from).toBeDefined();
      }
    expect(shelfMovedFrom("ship-hall", "part.shield-emitter.md")).toBe(
      "guns-and-shields",
    );
    expect(shelfMovedFrom("ship-hall", "part.reactor.md")).toBeUndefined();
  });
  it("says how large a part is", () => {
    expect(shipPartSize("part.reactor.md")).toEqual({
      tiles: "3 × 3 tiles",
      metres: "2.7 × 2.2 m",
      high: "2.0 m",
    });
    expect(shipPartSize("part.battery.sm")!.tiles).toBe("1 × 1 tile");
    expect(shipPartSize("part.ion-drive.sm")!.tiles).toBe("2 × 1 tiles");
    expect(shipPartSize("rifle")).toBeUndefined();
  });
});

it("says what a pilot finds on a station", () => {
  expect(stationTrades("nelcynda")).toEqual([
    "ship fuel",
    "ship rounds",
    "repair stock",
    "medicine",
  ]);
  expect(stationTrades("keystone")).toContain("ship parts");
  expect(stationTrades("keystone")).toContain("buys ore");
  expect(stationTrades("elsewhere")).toEqual([]);
});
