import type { ShopOrder } from "@sidereal/canvas-ui/shop-orders";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { ORDER_QUEST } from "@sidereal/content/station-orders";
import type { DbConnection } from "@sidereal/net";

const PLACE = { mine: 0, open: 1, taken: 2 } as const;
/** What a counter asks for (#1438), the player's own order first. */
export function ordersOf(
  { db }: Pick<DbConnection, "db">,
  shopId: string,
  now: number,
  /** Why nothing can be done from where the player stands. */
  away: string | undefined,
): ShopOrder[] {
  const own = [...(db.ownQuests?.iter() ?? [])].find(
    (q) => q.questId.startsWith(ORDER_QUEST) && q.state !== "failed",
  );
  return [...(db.visibleStationOrders?.iter() ?? [])]
    .filter((row) => row.shopId === shopId)
    .map((row) => {
      const state = row.state as ShopOrder["state"],
        mine = state === "mine";
      return {
        id: row.id,
        definition: inventoryDefinition(row.definitionId),
        quantity: row.quantity,
        credits: Number(row.credits),
        state,
        have: row.have,
        ...(row.refusal && { elsewhere: row.refusal }),
        ...(mine &&
          own && {
            leftS: Math.max(0, Number(own.endsMicros) / 1e6 - now / 1000),
          }),
        refusal: away ?? (!mine && own ? "You have an order" : undefined),
      };
    })
    .sort(
      (a, b) =>
        PLACE[a.state] - PLACE[b.state] ||
        (a.definition.name < b.definition.name ? -1 : 1),
    );
}
