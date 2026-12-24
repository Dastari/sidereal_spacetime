/** What parts and orders cost at this station now, from the shelves the server sent (#985). */
import {
  fixtureDesignTexels,
  type PrefabComponentCatalog,
  type PrefabFixtureDesign,
} from "@sidereal/content/ship-prefab";
import { STRUCTURE_MATERIALS } from "@sidereal/content/ship-materials";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import {
  quoteShipOrder,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import type { ShipOrder } from "@sidereal/sim/ship-order";
import { askPrice, planShelves, shelfNow } from "@sidereal/sim/station-economy";
import { inTime } from "../shop-trade";
import type { PartOffer } from "./view";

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
        left: shelfNow(shelfOf(shelf.shop.id, id), shelf, now()).quantity,
      }));
      const open = stocked.filter(({ left }) => left > 0),
        ship = answer.coming
          .filter(({ definitionId }) => definitionId === id)
          .map(({ arrivesMicros }) => Number(BigInt(arrivesMicros) - now()))
          .sort((a, b) => a - b)[0];
      return {
        price: !stocked.length
          ? 0
          : Math.min(
              ...(open.length ? open : stocked).map(({ shelf, left }) =>
                askPrice(shelf, left),
              ),
            ),
        left: open.reduce((sum, { left }) => sum + left, 0),
        own: own(id),
        ...(ship === undefined ? {} : { again: inTime(ship / 1000) }),
      };
    },
    furniture(id: string): number | undefined {
      const [w, d, h] = fixtureDesignTexels(id as PrefabFixtureDesign),
        needs = STRUCTURE_MATERIALS.furniture((w * d * h) / 16 ** 3),
        { credits, missing } = quote({
          ...{ goesIn: [], comesOut: [], moves: [], stays: 0, renamed: [] },
          ...{ needs: { ...needs }, left: {} },
        });
      return missing.length ? undefined : credits;
    },
  };
}
export type CounterPrices = ReturnType<typeof counterPrices>;
