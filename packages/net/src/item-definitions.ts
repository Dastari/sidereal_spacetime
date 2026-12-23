/**
 * Feeds the client's item presentation (X-2) from the server's published item and weapon revisions
 * and the explicit pins and rolls of the viewer's items, with the same resolution rule as the server.
 */
import {
  implicitPin,
  registryFromRows,
  resolveItemDefinition,
  resolveWeaponDefinition,
  type ItemPin,
} from "@sidereal/sim/pinned-definitions";
import {
  setItemPresentationSource,
  type ItemInstanceRef,
  type ItemRollView,
} from "@sidereal/content/item-presentation";
import {
  isItemQuality,
  readStatPoints,
  rolledWeapon,
} from "@sidereal/sim/item-rolls";
import type { DbConnection } from "./generated";

export function installItemPresentation(connection: DbConnection) {
  const reader = registryFromRows(
    connection.db.publishedItemDefinitions.iter(),
  );
  const pins = new Map<string, ItemPin & { definitionId: string }>();
  for (const p of connection.db.ownItemDefinitionPins.iter())
    pins.set(p.itemId, p);
  const pinOf = (i: ItemInstanceRef): ItemPin => {
    const p = i.id ? pins.get(i.id) : undefined;
    return p && p.definitionId === i.definitionId
      ? p
      : implicitPin(i.definitionId);
  };
  const rolls = new Map<string, ItemRollView & { definitionId: string }>();
  for (const r of connection.db.ownItemRolls.iter())
    if (isItemQuality(r.quality))
      rolls.set(r.itemId, {
        definitionId: r.definitionId,
        quality: r.quality,
        itemLevel: r.itemLevel,
        points: readStatPoints(r.statsJson),
        makerName: r.makerName,
        mark: r.mark,
        skin: r.skin,
      });
  const rollOf = (i: ItemInstanceRef) => {
    const r = i.id ? rolls.get(i.id) : undefined;
    return r?.definitionId === i.definitionId ? r : undefined;
  };
  setItemPresentationSource({
    roll: rollOf,
    item: (i) =>
      resolveItemDefinition(reader, i.definitionId, pinOf(i).itemRevision),
    weapon: (i) => {
      const w = resolveWeaponDefinition(
        reader,
        i.definitionId,
        pinOf(i).weaponRevision,
      );
      return w && rolledWeapon(w, rollOf(i));
    },
  });
}
