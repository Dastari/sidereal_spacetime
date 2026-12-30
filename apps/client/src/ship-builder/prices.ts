import { SHOP_TERMS } from "@sidereal/content/shop-economy";
/** What parts and orders cost at this station now, from the shelves the server sent (#985). */
import {
  fixtureDesignTexels,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
} from "@sidereal/content/ship-prefab";
import { STRUCTURE_MATERIALS } from "@sidereal/content/ship-materials";
import {
  roomStampEstimate,
  shipRoomStamp,
} from "@sidereal/content/ship-room-stamps";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import {
  quoteShipOrder,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import type { ShipOrder } from "@sidereal/sim/ship-order";
import { askPrice, planShelves, shelfNow } from "@sidereal/sim/station-economy";
import { inTime } from "../shop-trade";
import { credits, type PartOffer } from "./view";

export function counterPrices(
  answer: Pick<ShipsAtCounter, "planId" | "nowMicros" | "shelves" | "coming">,
  catalog: PrefabComponentCatalog,
  /** How many of a good wait for this player at the Freight exchange. */
  own: (definitionId: string) => number,
  /** Milliseconds since the answer came. */
  age: () => number,
) {
  const rows = new Map(
    answer.shelves.map((r) => [
      `${r.shopId} ${r.definitionId}`,
      { quantity: r.quantity, sinceMicros: BigInt(r.sinceMicros) },
    ]),
  );
  const now = () => BigInt(answer.nowMicros) + BigInt(Math.floor(age() * 1000));
  const shelfOf = (shopId: string, definitionId: string) =>
    rows.get(`${shopId} ${definitionId}`);
  const quote = (order: ShipOrder) =>
    quoteShipOrder(order, {
      catalog,
      ...{ planId: answer.planId, shelfOf, ownOf: own, nowMicros: now() },
    });
  return {
    quote,
    /** Undefined when no shop here sells the part and the player has none. */
    part(componentId: string): PartOffer | undefined {
      const id = shipPartItemId(componentId),
        shelves = planShelves(answer.planId).filter(
          ({ shop, offer }) =>
            offer.definitionId === id &&
            offer.quality === "common" &&
            !shop.faction,
        );
      if (!shelves.length && !own(id)) return undefined;
      const stocked = shelves.map((shelf) => ({
        shelf,
        left: shelfNow(shelfOf(shelf.shop.id, id), shelf, now(), SHOP_TERMS)
          .quantity,
      }));
      const open = stocked.filter(({ left }) => left > 0),
        ship = answer.coming
          .filter(({ definitionId }) => definitionId === id)
          .map(({ arrivesMicros }) => Number(BigInt(arrivesMicros) - now()))
          .sort((a, b) => a - b)[0];
      const [cheapest] = (open.length ? open : stocked)
        .map(({ shelf, left }) => ({
          ...{
            price: askPrice(shelf, left, SHOP_TERMS),
            shop: shelf.shop.name,
          },
        }))
        .sort((a, b) => a.price - b.price);
      return {
        price: cheapest?.price ?? 0,
        shop: cheapest?.shop,
        left: open.reduce((sum, { left }) => sum + left, 0),
        own: own(id),
        ...(ship === undefined ? {} : { again: inTime(ship / 1000) }),
      };
    },
    furniture(id: string): number | undefined {
      if (id.startsWith("cargo.")) return 0;
      const [w, d, h] = fixtureDesignTexels(id as PrefabFixtureDesign),
        needs = STRUCTURE_MATERIALS.furniture((w * d * h) / 16 ** 3, id),
        { credits, missing } = quote({
          ...{ goesIn: [], comesOut: [], moves: [], stays: 0, renamed: [] },
          ...{ needs: { ...needs }, left: {} },
        });
      return missing.length ? undefined : credits;
    },
    room(stampId: string): number | undefined {
      const stamp = shipRoomStamp(stampId);
      if (!stamp) return undefined;
      const est = roomStampEstimate(stamp, catalog);
      const goesIn = est.mounts.map((what, i) => ({
        id: `est-${i}`,
        kind: "part" as const,
        what,
        name: what,
        at: [0, 0] as [number, number],
        rect: [0, 0, 1, 1] as [number, number, number, number],
      }));
      const { credits, missing } = quote({
        ...{ goesIn, comesOut: [], moves: [], stays: 0, renamed: [] },
        ...{ needs: { ...est.built }, left: {} },
      });
      return missing.length ? undefined : credits;
    },
  };
}
export type CounterPrices = ReturnType<typeof counterPrices>;

/**
 * Keeps the total the player saw when the review page opened (#985).
 * If a background refresh moves the price while the page is open, the player is told
 * and the next click acknowledges the new price instead of paying silently.
 */
export function createReviewLock() {
  let locked: number | undefined;
  return {
    open(total: number) {
      locked = total;
    },
    close() {
      locked = undefined;
    },
    get locked() {
      return locked;
    },
    view(liveTotal: number): {
      changed?: { title: string; detail: string };
      acceptLabel?: string;
    } {
      if (locked === undefined || liveTotal === locked) return {};
      return {
        changed: {
          title: "The price has changed",
          detail: `It was ${credits(locked)} when this page opened, and is now ${credits(liveTotal)}. Click again to pay the new price.`,
        },
        acceptLabel: "Accept new price",
      };
    },
    /** Returns the total to pay only when it still matches what the player saw; otherwise locks the new total and asks for another click. */
    click(liveTotal: number): number | undefined {
      if (locked === undefined) {
        locked = liveTotal;
        return liveTotal;
      }
      if (liveTotal !== locked) {
        locked = liveTotal;
        return undefined;
      }
      return locked;
    },
  };
}
