/**
 * The shops of a station in developer mode (#876): shut or open one, and set how much lies on a
 * shelf. What a shop sells and what it asks for it stay content. These are steps of
 * `developer-live.ts`, which tries them out first, writes them down and takes them back.
 */
import { SenderError } from "spacetimedb/server";
import { SHOP_TERMS, SHOP_STOCK } from "@sidereal/content/shop-economy";
import { PUMP_ID } from "@sidereal/content/service-depots";
import { stationShop } from "@sidereal/content/station-shops";
import type {
  DeveloperChange,
  DeveloperShop,
  DeveloperShops,
} from "@sidereal/sim/developer-change";
import {
  tradedShelves,
  shelfNow,
  type Shelf,
} from "@sidereal/sim/station-economy";
import { requireDeveloper } from "./developer";
import type { Context } from "./developer-drafts";
import { readEconomy } from "./developer-economy";
import { noteStationClosed, setStationState } from "./station-state";
import { patrolOf } from "./developer-patrols";
import { moveStock, shelfRow, shopKeyOf } from "./station-economy";

type Db = Context["db"];
const fail = (why: string): never => {
  throw new SenderError(why);
};
const isOpen = (db: Db, stationId: string, shopId: string) =>
  db.stationShopState.shopKey.find(shopKeyOf(stationId, shopId))?.open !==
  false;
const nowOn = (ctx: Context, stationId: string, shelf: Shelf) =>
  shelfNow(
    shelfRow(ctx, stationId, shelf.shop.id, shelf.offer),
    shelf,
    ctx.timestamp.microsSinceUnixEpoch,
    SHOP_TERMS,
  ).quantity;
/** A shop takes no more than this from players and ships either. */
const mostOn = ({ offer }: Shelf) => offer.full * SHOP_STOCK.most;

/** The stations, what lies on the shelves of their shops now, and their patrol ships. */
export function developerShops(ctx: Context): string {
  requireDeveloper(ctx, "developer.edit");
  const { db } = ctx;
  readEconomy(db);
  return JSON.stringify({
    stations: [...db.stationPlanHost.iter()].map(
      ({ stationId, name, planId, planRevision }) => {
        const shops = new Map<
          string,
          DeveloperShop & { shelves: DeveloperShop["shelves"][number][] }
        >();
        // Before the first step of the world a station has no shelves yet.
        if (db.stationEconomy.stationId.find(stationId))
          for (const shelf of tradedShelves(planId)) {
            const { shop, offer } = shelf;
            const pump = shop.id === PUMP_ID;
            if (shop.closed || !(pump || stationShop(shop.id, planId)))
              continue;
            let one = shops.get(shop.id);
            if (!one)
              shops.set(
                shop.id,
                (one = {
                  id: shop.id,
                  ...(!pump && { open: isOpen(db, stationId, shop.id) }),
                  shelves: [],
                }),
              );
            one.shelves.push({
              definitionId: offer.definitionId,
              quality: offer.quality,
              quantity: nowOn(ctx, stationId, shelf),
              ...{ full: offer.full, most: mostOn(shelf) },
            });
          }
        return {
          ...{ id: stationId, name, planId, planRevision },
          shops: [...shops.values()],
          patrol: patrolOf(ctx, stationId),
        };
      },
    ),
  } satisfies DeveloperShops);
}

/** The words, warnings and grounds that a change collects. */
export interface Notes {
  readonly ctx: Context;
  readonly operationId: string;
  readonly lines: string[];
  readonly warnings: string[];
  readonly basis: unknown[];
}
type Change<K extends DeveloperChange["do"]> = Extract<
  DeveloperChange,
  { do: K }
>;
export type ShopEffect =
  | { did: "shop"; id: string; before: Change<"shop"> }
  | {
      did: "station-state";
      id: string;
      before: Change<"station-state">;
    }
  | { did: "stock"; id: string; before: Change<"stock"> };

const hostOf = (db: Db, stationId: string) =>
  db.stationPlanHost.stationId.find(stationId) ??
  fail("That station is not there any more");
export function openShop(w: Notes, change: Change<"shop">): ShopEffect {
  const { db } = w.ctx,
    host = hostOf(db, change.id),
    shop =
      stationShop(change.shopId, host.planId) ??
      fail("There is no such shop on this station"),
    before = isOpen(db, change.id, shop.id);
  if (shop.closed) fail(`${shop.name} has nothing to sell yet`);
  if (before === change.open)
    fail(`${shop.name} is ${before ? "open" : "shut"} already`);
  const row = {
    shopKey: shopKeyOf(change.id, shop.id),
    open: change.open,
    changedBy: w.ctx.sender.toHexString(),
    updatedMicros: w.ctx.timestamp.microsSinceUnixEpoch,
  };
  if (db.stationShopState.shopKey.find(row.shopKey))
    db.stationShopState.shopKey.update(row);
  else db.stationShopState.insert(row);
  noteStationClosed(w.ctx, change.id);
  w.lines.push(
    change.open
      ? `${shop.name} on ${host.name} opens`
      : `${shop.name} on ${host.name} shuts: nobody can buy or sell there`,
  );
  if (!change.open && host.stage === "public")
    w.warnings.push("Every player notices this");
  w.basis.push(change.id, shop.id, before);
  return { did: "shop", id: change.id, before: { ...change, open: before } };
}
/** The panels, the doors and the lines on the floor of a station follow this. */
export function callStation(
  w: Notes,
  change: Change<"station-state">,
): ShopEffect {
  const { db } = w.ctx,
    host = hostOf(db, change.id),
    now = db.stationState.stationId.find(change.id)?.level,
    before = now === "alert" || now === "evacuation" ? now : "normal";
  if (before === change.level) fail(`${host.name} is in that state already`);
  setStationState(w.ctx, change.id, { level: change.level, by: "developer" });
  w.lines.push(
    {
      normal: `All clear on ${host.name}`,
      alert: `Alert on ${host.name}: the panels warn`,
      evacuation: `Everybody out of ${host.name}: panels lead to the ships, doors on the way open, shops stop trading`,
    }[change.level],
  );
  if (change.level !== "normal" && host.stage === "public")
    w.warnings.push("Every player notices this");
  w.basis.push(change.id, before);
  return {
    did: "station-state",
    id: change.id,
    before: { ...change, level: before },
  };
}
export function setStock(w: Notes, change: Change<"stock">): ShopEffect {
  const { ctx } = w,
    host = hostOf(ctx.db, change.id),
    shelf =
      tradedShelves(host.planId).find(
        ({ shop, offer }) =>
          shop.id === change.shopId &&
          offer.definitionId === change.definitionId &&
          offer.quality === change.quality,
      ) ?? fail("There is no such shelf on this station"),
    { shop } = shelf;
  if (!ctx.db.stationEconomy.stationId.find(change.id))
    fail(`The shops of ${host.name} are still being filled. Try again soon`);
  const before = nowOn(ctx, change.id, shelf),
    more = change.quantity - before;
  if (!more) fail("That many are there already");
  if (change.quantity > mostOn(shelf))
    fail(`No more than ${mostOn(shelf)} fit on this shelf`);
  moveStock(ctx, change.id, {
    kind: "developer",
    ref: w.operationId,
    actorId: ctx.sender.toHexString(),
    moves: [{ shop, offer: shelf.offer, ware: shelf.offer, change: more }],
  });
  w.lines.push(
    `${shop.name} on ${host.name} has ${change.quantity} instead of ${before}`,
  );
  w.warnings.push(
    more > 0
      ? `${more} come from nowhere: no ship brought them and nobody made them`
      : `${-more} are gone: nobody bought them`,
  );
  // Not how many there are: somebody may buy one while the question is open.
  w.basis.push(change.id, shop.id, change.definitionId, change.quality);
  return {
    did: "stock",
    id: change.id,
    before: { ...change, quantity: before },
  };
}
