import { describe, expect, it } from "vitest";
import kit from "../../../scripts/art_library/station_furnish/pieces.json";
import { KEYSTONE_FURNISH } from "./station-furnish";
import { KEYSTONE_PLAN } from "./station-plan";
import {
  KIOSK_SLOTS,
  PLACED_SHOP_PIECES,
  roomToStand,
  type ShopSlot,
} from "./station-shop-pieces";
import { SHIP_PART_DEFINITIONS, shipPart } from "./ship-part-items";
import { drawnSizeM } from "./ship-part-sizes";
import { WREN_PLAN } from "./prefabs";
import { shopLayout } from "./station-shop-layout";
import { shopOffers, STATION_SHOPS, stationShop } from "./station-shops";

const KEYSTONE = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };
const inRooms = STATION_SHOPS.filter((s) => "room" in s.place);

/** What this test reads of the kit's list. */
const PIECES = kit.pieces as unknown as {
  id: string;
  sockets: {
    name: string;
    at: number[];
    box: number[];
    turnDeg: number;
    hold: string;
  }[];
}[];

describe("goods on the furniture of a station", () => {
  it("has the places of the kit's own pieces", () => {
    const check = (slots: readonly ShopSlot[], id: string) => {
      const sockets = PIECES.find((p) => p.id === id)!.sockets.filter((s) =>
        s.name.startsWith("goods."),
      );
      expect(sockets.length, id).toBe(slots.length);
      slots.forEach((slot, i) => {
        const socket = sockets[i]!;
        expect([slot.hold, slot.turnDeg], id).toEqual([
          socket.hold,
          socket.turnDeg,
        ]);
        const here = [...slot.at, slot.heightM, ...slot.box];
        [...socket.at, ...socket.box].forEach((n, j) =>
          expect(Math.abs(n - here[j]!), `${id} ${socket.name}`).toBeLessThan(
            0.02,
          ),
        );
      });
    };
    for (const [id, piece] of Object.entries(PLACED_SHOP_PIECES))
      check(piece.slots!, id);
    check(KIOSK_SLOTS, "kiosk.shell");
  });
  it("serves every shop at the counter that stands there", () => {
    for (const shop of inRooms) {
      const layout = shopLayout(KEYSTONE, shop)!;
      const stands = roomToStand(KEYSTONE_FURNISH, layout.rooms[0]!, 0.3);
      const counter = layout.pieces.find((p) => p.kind === "counter")!;
      expect(counter.placed, shop.id).toBe(true);
      for (const desk of layout.desks)
        expect(stands(desk.at), `${desk.id} at ${desk.at}`).toBe(true);
      const keeper = layout.pieces.find((p) => p.kind === "keeper")!;
      expect(stands(keeper.at), `${shop.id} keeper`).toBe(true);
      expect(new Set(layout.displays.map((d) => d.id)).size).toBe(
        layout.displays.length,
      );
    }
  });
  it("fills every free place and leaves no section out", () => {
    for (const shop of STATION_SHOPS) {
      const layout = shopLayout(KEYSTONE, shop)!;
      const offers = shopOffers(shop);
      const section = new Map(offers.map((o) => [o.definitionId, o.section]));
      const shown = new Set(
        layout.displays.map((d) => section.get(d.definitionId)),
      );
      // Boards the furniture list fills with boxes are not free.
      if (layout.displays.length >= 40)
        expect(shown.size, shop.id).toBe(new Set(section.values()).size);
      if (shop.kind === "kiosk") expect(layout.displays).toHaveLength(4);
    }
  });
  it("dresses a figure in one set", () => {
    const eva = shopLayout(KEYSTONE, stationShop("eva")!)!;
    const figure = eva.displays.find(
      (d) => d.definitionId === "wardrobe-study-eva-pilot-chest",
    )!;
    expect(figure.hold).toBe("worn");
    expect(figure.outfit).toEqual(
      ["legs", "gloves", "boots", "helmet", "back"].map(
        (slot) => `wardrobe-study-eva-pilot-${slot}`,
      ),
    );
    // Armour comes with its helmet and the clothes that go under it.
    const armour = shopLayout(KEYSTONE, stationShop("armour")!)!;
    const plated = armour.displays.find(
      (d) => d.definitionId === "wardrobe-armor-chest-cordon-common",
    )!;
    expect(plated.outfit).toEqual(
      expect.arrayContaining([
        "wardrobe-armor-helmet-cordon-common",
        "wardrobe-armor-legs-cordon-common",
        "wardrobe-uniform-liner-common",
      ]),
    );
  });
  it("shows every ship part for sale at its real size (#917)", () => {
    let parts = 0;
    for (const shop of STATION_SHOPS) {
      const { displays } = shopLayout(KEYSTONE, shop)!;
      for (const { definitionId } of shopOffers(shop)) {
        const part = shipPart(definitionId);
        if (!part) continue;
        parts++;
        const mine = displays.filter((d) => d.definitionId === definitionId);
        expect(mine.length, `${shop.id} ${definitionId}`).toBeGreaterThan(0);
        for (const { box, heightM } of mine)
          drawnSizeM(part.id)!.forEach((n, i) =>
            expect(n, `${definitionId} at ${heightM}`).toBeLessThanOrEqual(
              box[i]!,
            ),
          );
      }
    }
    expect(parts).toBe(SHIP_PART_DEFINITIONS.length);
    const hall = shopLayout(KEYSTONE, stationShop("ship-hall")!)!;
    expect(hall.displays).toHaveLength(16);
    expect(hall.displays.every((d) => d.floor)).toBe(true);
    // The camera looks north: a hanging sign just south of a part would hide it.
    const signs = KEYSTONE_PLAN.fixtures.filter(
      (f) =>
        f.kind === "sign-hanging" && f.room === "hall" && f.rotationDeg === 0,
    );
    expect(signs.length).toBeGreaterThan(0);
    for (const { definitionId, at, box } of hall.displays)
      for (const sign of signs) {
        const behind = at[1] - sign.at[1],
          aside = Math.abs(at[0] - sign.at[0]) - box[0] / 2;
        expect(
          behind < 0 || behind > 8 || aside > 4.4,
          `${definitionId} behind ${sign.id}`,
        ).toBe(true);
      }
  });
  it("lets a customer reach a part from in front of it, not its neighbours", () => {
    const { displays } = shopLayout(KEYSTONE, stationShop("power")!)!;
    const row = displays.filter((d) => d.piece === "power-s/stand.show.4-1");
    expect(row).toHaveLength(4);
    expect(row.every((d) => d.reachM === 2)).toBe(true);
    // Seen from the south end: no part stands behind a higher one.
    const heights = [...row]
      .sort((a, b) => a.at[1] - b.at[1])
      .map((d) => drawnSizeM(shipPart(d.definitionId)!.id)![1]);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
  });
});

it("sells what the inside of a Wren is changed with, two of each in stock (#1001)", () => {
  const fitted = new Set(WREN_PLAN.mounts.map((m) => m.component));
  for (const [id, shopId] of [
    ["life-support.sm", "power"],
    ["computer-core.sm", "power"],
    ["sensor-dish.sm", "guns-and-shields"],
    ["crew-bunk.sm", "ship-hall"],
    ["console.navigation.sm", "ship-hall"],
    ["airlock.exterior.md", "ship-hall"],
  ] as const) {
    expect(fitted, id).toContain(id);
    const sold = STATION_SHOPS.flatMap((shop) =>
      shopOffers(shop)
        .filter((o) => o.definitionId === `part.${id}`)
        .map((o) => [shop.id, o.full]),
    );
    expect(sold, id).toEqual([[shopId, 2]]);
    const { displays } = shopLayout(KEYSTONE, stationShop(shopId)!)!;
    const stand = displays.find((d) => d.definitionId === `part.${id}`);
    expect(stand?.floor, id).toBe(true);
  }
});
