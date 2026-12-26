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
import { resolveInteriorVisibility } from "./interior-visibility";
import { inspectableCargo } from "./scoped-inventory";
import { readCargoBase } from "./scoped-inventory-authority";
import { groundItemsInSight } from "./inventory-operations";
import { secondHandIds } from "./second-hand-tables";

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
/** Explicit pins of the items the viewer can see, or would see beside a crate on their deck. Items
 * without a row pin revision 1 (created before X-2). */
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
/** Items of the viewer's own characters, in the crates of their deck, and visible ground items. */
export function visibleItemIds(ctx: ReadContext) {
  const ids = new Set<string>();
  for (const character of activeCharacterListFor(ctx.db, ctx.sender))
    for (const item of ctx.db.inventoryItem.by_character.filter(character.id))
      ids.add(item.id);
  for (const id of deckCargoItemIds(ctx)) ids.add(id);
  for (const item of groundItemsInSight(ctx)) ids.add(item.id);
  // What lies in the second-hand corners of the station one is on (#1438).
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    station = actor && stationPlace(ctx, actor);
  if (station)
    for (const id of secondHandIds(ctx, station.stationId)) ids.add(id);
  return ids;
}
/** Items in the crates of the viewer's deck, near or far, that would open for them. Aboard a ship
 * that is not theirs, only crates in rooms they can see into. It does not read the position, so a
 * view on it does not run at every step. */
function deckCargoItemIds(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || !actor.shipId) return [];
  const station = stationPlace(ctx, actor),
    deckId =
      station?.deckId ??
      ctx.db.constructionLocation.characterId.find(actor.id)?.deckId;
  if (!deckId) return [];
  const crates = [
    ...ctx.db.inventoryContainerScope.by_instance_deck.filter([
      actor.shipId,
      deckId,
    ]),
  ].filter(
    (c) => c.rootContainerId === c.containerId && c.lifecycle === "active",
  );
  if (!crates.length) return [];
  let shown = crates;
  const shipInstance = station
    ? undefined
    : readGameShipInstance(ctx, actor.shipId);
  const ownerInterior =
    !station && shipInstance!.access(deckId).readInterior === true;
  if (!ownerInterior) {
    const opens = inspectableCargo(
      readCargoBase(ctx, 0n, {
        skipSlotPolicy: true,
        instanceOverride: shipInstance?.instance,
      }),
    );
    if (!opens) return [];
    shown = crates.filter((c) => opens(c.containerId));
  }
  // Ship owners see every room of their own ship, so room-visibility gating (and its
  // character_sight dependency) is needed only for guests aboard someone else's ship (#758).
  if (!station && !ownerInterior && shown.length) {
    const instance = shipInstance?.instance,
      deck = ctx.db.constructionDeck.id.find(deckId);
    if (!instance || !deck) return [];
    const { isPointVisible } = resolveInteriorVisibility(
      ctx,
      actor,
      instance,
      deck,
    );
    // Where a person stands who opens it, so always inside its room.
    shown = shown.filter((c) => isPointVisible(c.accessX, c.accessY));
  }
  return shown.flatMap((c) =>
    [...ctx.db.inventoryItemMembership.by_root.filter(c.containerId)].map(
      (m) => m.itemId,
    ),
  );
}
