import { describe, expect, it } from "vitest";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { ITEM_QUALITIES, type ItemQuality } from "@sidereal/content/item-rolls";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  SHOP_RESTOCK_MS,
  shopOffers,
  STATION_SHOPS,
  stationShop,
} from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { roomToStand } from "@sidereal/content/station-shop-pieces";
import {
  canReachShop,
  quotePurchase,
  resalePrice,
  shelfNow,
  shopTakesBack,
} from "./station-shops";

import { canOccupyDeck } from "./construction-collision";
import {
  compileStation,
  stationDeckId,
  wingToStation,
} from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { every } from "@sidereal/content/test-every";
const KEYSTONE = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };

const shop = stationShop("weapons")!;
const def = (id: string) => INVENTORY_DEFINITIONS.find((d) => d.id === id)!;
const period = BigInt(SHOP_RESTOCK_MS) * 1000n;
const quote = (over: Partial<Parameters<typeof quotePurchase>[0]> = {}) =>
  quotePurchase({
    shop,
    definitionId: "rifle",
    quality: "common",
    quantity: 1,
    expectedUnitPrice: 720n,
    shelf: undefined,
    balance: 1000n,
    nowMicros: 0n,
    ...over,
  });

describe("shop rules", () => {
  it("refills in batches, never past a full shelf, and keeps part of a period", () => {
    const offer = { full: 10, batch: 3 };
    expect(shelfNow(undefined, offer, 5n).quantity).toBe(10);
    const row = { quantity: 2, sinceMicros: 0n };
    expect(shelfNow(row, offer, period - 1n)).toEqual(row);
    expect(shelfNow(row, offer, period * 2n + 7n)).toEqual({
      quantity: 8,
      sinceMicros: period * 2n,
    });
    expect(shelfNow(row, offer, period * 99n).quantity).toBe(10);
    expect(shelfNow({ quantity: 2, sinceMicros: 9n }, offer, 0n).quantity).toBe(
      2,
    );
  });
  it("prices on the server's list and refuses everything else", () => {
    expect(quote()).toMatchObject({ ok: true, total: 720n });
    const reason = (over: Parameters<typeof quote>[0]) => {
      const q = quote(over);
      return q.ok ? "ok" : q.reason;
    };
    expect(reason({ expectedUnitPrice: 1n })).toBe("price-changed");
    expect(reason({ balance: 719n })).toBe("too-expensive");
    expect(reason({ quantity: 5, balance: 99999n })).toBe("sold-out");
    for (const quantity of [0, -1, 1.5, NaN, 21])
      expect(reason({ quantity })).toBe("bad-quantity");
    expect(reason({ definitionId: "drink-tea" })).toBe("not-sold");
    expect(reason({ shop: { ...shop, closed: "Soon" } })).toBe("closed");
  });
  it("never pays more for an item than any shop asks for it", () => {
    // What a quartermaster sells is bound, so no shop takes it.
    for (const s of STATION_SHOPS.filter((s) => !s.faction))
      for (const offer of shopOffers(s)) {
        const back = resalePrice(
          def(offer.definitionId),
          "shop",
          offer.level === undefined
            ? undefined
            : { quality: offer.quality, itemLevel: offer.level },
        );
        if (back !== undefined) expect(back < BigInt(offer.price)).toBe(true);
      }
  });
  it("pays for quality and level, and takes standard issue as common of level 1", () => {
    const rifle = def("rifle");
    const pay = (quality: ItemQuality, itemLevel: number) =>
      resalePrice(rifle, "x", { quality, itemLevel })!;
    expect(resalePrice(rifle, "x")).toBe(pay("common", 1));
    const steps = ITEM_QUALITIES.map((q) => pay(q, 1));
    expect(steps).toEqual([...steps].sort((a, b) => Number(a - b)));
    expect(new Set(steps).size).toBe(steps.length);
    expect(pay("common", 11)).toBe(pay("common", 1) * 2n);
  });
  it("does not buy back what the game hands out free", () => {
    expect(resalePrice(def("scanner"), "created")).toBeUndefined();
    // Metal is for building: smelting it is no way to earn credits.
    expect(resalePrice(def("iron-ingot"), "shop")).toBeUndefined();
    expect(resalePrice(def("scanner"), undefined)).toBeUndefined();
    expect(resalePrice(def("scanner"), "shop")).toBeGreaterThan(0n);
    expect(resalePrice(def("wardrobe-suit-helmet"), "created")).toBeUndefined();
    // The clothes every new character arrives in.
    expect(resalePrice(def("wardrobe-basic-jumpsuit"), "x")).toBeUndefined();
    expect(resalePrice(def("wardrobe-basic-deck-boots"), "x")).toBeUndefined();
    expect(resalePrice(def("ammo-mag-carbine"), "shop")).toBeUndefined();
    expect(shopTakesBack(shop, def("rifle"))).toBe(true);
    // Uniques cannot be traded, whoever brings them.
    const unique = def("legend-hr12-bailiff");
    expect(resalePrice(unique, "x")).toBeUndefined();
    expect(
      resalePrice({ ...unique, id: "unique-aegis-tenon" }, "x"),
    ).toBeUndefined();
    // The themed armour sets are Uniques too, the others are not.
    expect(
      resalePrice(def("wardrobe-epic-kilnborn-chest"), "x"),
    ).toBeUndefined();
    expect(shopTakesBack(shop, def("wrench"))).toBe(false);
    expect(shopTakesBack(stationShop("kiosk-1")!, def("medkit"))).toBe(false);
  });
  it("serves at the desk or at the display that holds the item", () => {
    const layout = shopLayout(KEYSTONE, shop)!;
    const desk = layout.desks[0]!.at,
      shown = layout.displays.find(
        (d) => Math.hypot(d.at[0] - desk[0], d.at[1] - desk[1]) > 5,
      )!;
    expect(canReachShop(layout, { room: "guns", at: desk }, "rifle")).toBe(
      true,
    );
    expect(canReachShop(layout, { room: "promw", at: desk })).toBe(false);
    const there = { room: "guns", at: shown.at };
    expect(canReachShop(layout, there, shown.definitionId)).toBe(true);
    expect(canReachShop(layout, there)).toBe(false);
  });
  it("every shop serves opposite the person there and along its whole front (#915)", () =>
    every(
      STATION_SHOPS.map((shop) => [shop.id, shop] as const),
      (_id, shop) => {
        const layout = shopLayout(KEYSTONE, shop)!,
          room = layout.rooms[0]!,
          stands = roomToStand(KEYSTONE_FURNISH, room),
          desks = layout.desks.filter(({ service }) => service === "shop"),
          keeper = layout.pieces.find(({ kind }) => kind === "keeper")!,
          [from, to] = [keeper.at, desks[0]!.at],
          away = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const counter = layout.pieces.find(({ id }) => id === desks[0]!.piece),
          turn = ((counter?.rotationDeg ?? keeper.rotationDeg) * Math.PI) / 180,
          along = [Math.cos(turn), Math.sin(turn)] as const;
        // Straight across the counter from the person, not beside them.
        expect(
          Math.abs((to[0] - from[0]) * along[0] + (to[1] - from[1]) * along[1]),
        ).toBeLessThan(0.05);
        expect(away).toBeLessThan(4);
        const [width, depth] = counter?.size ?? [1, 1],
          middle = counter?.at ?? to,
          out = [(to[0] - from[0]) / away, (to[1] - from[1]) / away] as const;
        let tried = 0;
        for (let u = -width / 2; u <= width / 2 + 1e-9; u += 0.1)
          for (let d = 0.35; d <= 1.2; d += 0.1) {
            const off = depth / 2 + d,
              at: [number, number] = [
                middle[0] + along[0] * u + out[0] * off,
                middle[1] + along[1] * u + out[1] * off,
              ];
            if (!stands(at)) continue;
            tried++;
            expect(
              canReachShop(layout, { room, at }),
              `${u.toFixed(1)} along, ${d.toFixed(2)} out`,
            ).toBe(true);
          }
        expect(tried).toBeGreaterThan(5);
      },
    ));
});

describe("walking in a shop", () => {
  // Compiled once: every shop is walked on both.
  const stations = {
    "with its furniture": compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH),
    "without a furniture list": compileStation(KEYSTONE_PLAN),
  };
  it("lets a customer of every shop reach the counter and every good, but not walk through them", () =>
    every(
      STATION_SHOPS.filter((shop) => "room" in shop.place).flatMap((shop) =>
        Object.entries(stations).map(
          ([how, station]) => [shop.id, how, shop, station] as const,
        ),
      ),
      (_id, _how, shop, station) => {
        const { plan } = station;
        // The hall is twenty times a shop; half-metre steps find its aisles too.
        const STEP = shop.id === "ship-hall" ? 0.5 : 0.25;
        {
          const layout = shopLayout(station, shop)!;
          const wing = plan.wings.find((w) => w.id === layout.wing)!;
          const passages = {
            doors: new Set(
              plan.doors
                .filter((d) => d.deck === layout.deck && d.kind !== "window")
                .map((d) => d.id),
            ),
          };
          const free = (x: number, y: number) => {
            const position = wingToStation(wing, [x, y]);
            const [a, b] = position;
            return canOccupyDeck(
              stationDeckFrame(station, "s", layout.deck, passages, {
                x: a,
                y: b,
              })!,
              {
                shipId: "s",
                deckId: stationDeckId("s", layout.deck),
                position,
              },
              0.3,
            );
          };
          const [x0, y0, x1, y1] = plan.rooms.find(
            (r) => r.id === layout.rooms[0],
          )!.rect;
          for (const piece of layout.pieces)
            expect(free(...piece.at), `${piece.id} is solid`).toBe(false);
          // Everywhere a person gets to from the desk, a metre around the room.
          const start = layout.desks[0]!.at;
          expect(free(...start), `${shop.id} desk`).toBe(true);
          const key = (i: number, j: number) => i * 10_000 + j;
          const seen = new Set([key(0, 0)]);
          const todo: [number, number][] = [[0, 0]];
          const spots: [number, number][] = [];
          while (todo.length) {
            const [i, j] = todo.pop()!;
            const x = start[0] + i * STEP,
              y = start[1] + j * STEP;
            spots.push([x, y]);
            for (const [di, dj] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ] as const) {
              const [a, b] = [x + di * STEP, y + dj * STEP];
              if (seen.has(key(i + di, j + dj))) continue;
              seen.add(key(i + di, j + dj));
              if (a < x0 - 1 || a > x1 + 1 || b < y0 - 1 || b > y1 + 1)
                continue;
              if (free(a, b)) todo.push([i + di, j + dj]);
            }
          }
          const outside = spots.some(
            ([x, y]) => x < x0 || x > x1 || y < y0 || y > y1,
          );
          expect(outside, `${shop.id}: a way out`).toBe(true);
          if (shop.kind === "full")
            for (const d of layout.displays)
              expect(
                spots.some(
                  ([x, y]) => Math.hypot(x - d.at[0], y - d.at[1]) <= d.reachM,
                ),
                `${shop.id}: ${d.id}`,
              ).toBe(true);
        }
      },
    ));
});
