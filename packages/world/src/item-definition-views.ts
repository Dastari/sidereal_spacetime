/**
 * Client projections for pinned item definitions (roadmap X-2). The game client presents each
 * instance with the revision it pins, so it needs the published item and weapon revisions (game
 * content, never drafts or publisher identities) and the explicit pins of the items it can see.
 */
import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { readGameShipInstance } from "./game-ship-access-authority";
import { stationPlace } from "./station-visit";
import { reachableCargoItems } from "./scoped-inventory-authority";
import { groundItemsInSight } from "./inventory-operations";
import { shopsInView } from "./station-shops";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

export const publishedItemDefinitionProjection = t.row(
  "PublishedItemDefinition",
  {
    definitionRef: t.string().primaryKey(),
    kind: t.string(),
    definitionId: t.string(),
    revision: t.u64(),
    /** "published" or "retired" (retired revisions stay resolvable for instances pinned to them). */
    status: t.string(),
    payloadJson: t.string(),
    sha256: t.string(),
  },
);
/** Factory machines as well (#876): the browser works their lines out by the same numbers. */
export function publishedItemDefinitions(ctx: ReadContext) {
  return (["item", "weapon", "facility"] as const).flatMap((kind) =>
    [...ctx.db.contentDefinition.by_kind.filter(kind)].map((r) => ({
      definitionRef: r.definitionRef,
      kind: r.kind,
      definitionId: r.definitionId,
      revision: r.revision,
      status: r.status,
      payloadJson: r.payloadJson,
      sha256: r.sha256,
    })),
  );
}

export const itemPinProjection = t.row("VisibleItemDefinitionPin", {
  itemId: t.string().primaryKey(),
  definitionId: t.string(),
  itemRevision: t.u64(),
  weaponRevision: t.u64(),
});
/** Explicit pins of the items the viewer can see. Items without a row pin revision 1 (created before X-2). */
export function ownItemDefinitionPins(ctx: ReadContext) {
  return [...visibleItemIds(ctx)].flatMap((itemId) => {
    const pin = ctx.db.inventoryItemPin.itemId.find(itemId);
    return pin
      ? [
          {
            itemId,
            definitionId: pin.definitionId,
            itemRevision: pin.itemRevision,
            weaponRevision: pin.weaponRevision,
          },
        ]
      : [];
  });
}
/** Items of the viewer's own characters, in the crates open to them, and visible ground items. */
export function visibleItemIds(ctx: ReadContext) {
  const ids = new Set<string>();
  for (const character of activeCharacterListFor(ctx.db, ctx.sender))
    for (const item of ctx.db.inventoryItem.by_character.filter(character.id))
      ids.add(item.id);
  for (const id of deckCargoItemIds(ctx)) ids.add(id);
  for (const item of groundItemsInSight(ctx)) ids.add(item.id);
  // Second-hand pins, rolls and effects follow the same shop as the listing.
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    station = actor && stationPlace(ctx, actor);
  if (station) {
    const stock = [
      ...(ctx.db.stationSecondHand?.by_station.filter(station.stationId) ?? []),
    ];
    if (stock.length) {
      const shops = new Set(shopsInView(ctx)?.shops.map((shop) => shop.id));
      for (const row of stock) if (shops.has(row.shopId)) ids.add(row.itemId);
    }
  }
  return ids;
}
/** What lies in crates: all of it on the viewer's own ship, elsewhere only what they reach (#1786).
 * Neither reads the position, so a view on it does not run at every step: the world step writes down
 * the crates in reach when they change. */
function deckCargoItemIds(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.shipId) return [];
  const deckId = ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
  if (
    stationPlace(ctx, actor) ||
    !deckId ||
    readGameShipInstance(ctx, actor.shipId).access(deckId).readInterior !== true
  )
    return reachableCargoItems(ctx).map((item) => item.id);
  return [
    ...ctx.db.inventoryContainerScope.by_instance_deck.filter([
      actor.shipId,
      deckId,
    ]),
  ]
    .filter(
      (c) => c.rootContainerId === c.containerId && c.lifecycle === "active",
    )
    .flatMap((c) =>
      [...ctx.db.inventoryItemMembership.by_root.filter(c.containerId)].map(
        (m) => m.itemId,
      ),
    );
}
