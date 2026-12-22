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
      if (id !== "rack.gun") check(piece.slots!, id);
    check(KIOSK_SLOTS, "kiosk.shell");
    // On the open rack every gun stands between two of the six sockets.
    const rack = PIECES.find((p) => p.id === "rack.gun")!.sockets.filter((s) =>
      s.name.startsWith("goods."),
    );
    PLACED_SHOP_PIECES["rack.gun"]!.slots!.forEach((slot, i) => {
      const [a, b] = [rack[i * 2]!, rack[i * 2 + 1]!];
      expect(slot.at[0]).toBeCloseTo((a.at[0]! + b.at[0]!) / 2, 2);
      expect([slot.at[1], slot.heightM]).toEqual([a.at[1], a.at[2]]);
    });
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
  it("dresses a figure in one set and shows big parts at their size", () => {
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
    const hall = shopLayout(KEYSTONE, stationShop("ship-hall")!)!;
    const stands = hall.displays.filter((d) => d.piece.includes("stand.part"));
    expect(stands).toHaveLength(10);
    const sections = new Map(
      shopOffers(stationShop("ship-hall")!).map((o) => [
        o.definitionId,
        o.section,
      ]),
    );
    expect(new Set(stands.map((d) => sections.get(d.definitionId))).size).toBe(
      4,
    );
  });
});
