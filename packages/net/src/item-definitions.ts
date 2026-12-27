import { LEVELS } from "@sidereal/content/progression";
/**
 * Feeds the client's item presentation (X-2) from the server's published item and weapon revisions
 * and the explicit pins and rolls of the viewer's items, with the same resolution rule as the server.
 */
import {
  implicitPin,
  registryFromRows,
  resolveItemDefinition,
  resolveWeaponDefinition,
  type DefinitionRegistryReader,
  type ItemPin,
} from "@sidereal/sim/pinned-definitions";
import {
  setItemPresentationSource,
  type ItemInstanceRef,
  type ItemRollView,
} from "@sidereal/content/item-presentation";
import { setEconomyFactors } from "@sidereal/content/economy-factors";
import {
  FACILITY_IDS,
  setMachineNumbers,
  type MachineNumbers,
} from "@sidereal/content/machine-numbers";
import {
  isItemQuality,
  readStatPoints,
  rolledWeapon,
} from "@sidereal/sim/item-rolls";
import { readEffects } from "@sidereal/sim/item-effects";
import { levelProgress } from "@sidereal/sim/progression";
import type { DbConnection } from "./generated";

let economy: string | undefined;
/** The prices that the server works with now (#876). Kept as one object while nothing changes, because
 * the shelves that were worked out rest on it. */
function installEconomy(connection: DbConnection) {
  const factors = Object.fromEntries(
      [...connection.db.visibleEconomy.iter()]
        .sort((a, b) => (a.definitionId < b.definitionId ? -1 : 1))
        .map(({ definitionId, price, stock, swing }) => [
          definitionId,
          { price, stock, swing },
        ]),
    ),
    next = JSON.stringify(factors);
  if (next === economy) return;
  economy = next;
  setEconomyFactors(factors);
}
/** The factory machines as somebody published them (#876). */
function installMachines(reader: DefinitionRegistryReader) {
  setMachineNumbers(
    Object.fromEntries(
      FACILITY_IDS.flatMap((id) => {
        const revision = reader.currentRevision?.("facility", id),
          row = revision && reader.revision(`facility:${id}@${revision}`);
        return row ? [[id, JSON.parse(row.payloadJson) as MachineNumbers]] : [];
      }),
    ),
  );
}
export function installItemPresentation(connection: DbConnection) {
  installEconomy(connection);
  const reader = registryFromRows(
    connection.db.publishedItemDefinitions.iter(),
  );
  installMachines(reader);
  const pins = new Map<string, ItemPin & { definitionId: string }>();
  for (const p of connection.db.ownItemDefinitionPins.iter())
    pins.set(p.itemId, p);
  const offers = [...(connection.db.ownPlayerTrade?.iter() ?? [])].flatMap(
    (t) => t.theirs.items,
  );
  for (const card of offers) pins.set(card.itemId, card);
  const pinOf = (i: ItemInstanceRef): ItemPin => {
    const p = i.id ? pins.get(i.id) : undefined;
    return p && p.definitionId === i.definitionId
      ? p
      : implicitPin(i.definitionId);
  };
  const rolls = new Map<string, ItemRollView & { definitionId: string }>();
  const effects = new Map(
    [...connection.db.ownItemEffects.iter()].map((e) => [
      e.itemId,
      readEffects(e.effectsJson),
    ]),
  );
  for (const card of offers)
    effects.set(card.itemId, readEffects(card.effectsJson));
  for (const r of [...connection.db.ownItemRolls.iter(), ...offers])
    if (isItemQuality(r.quality))
      rolls.set(r.itemId, {
        definitionId: r.definitionId,
        quality: r.quality,
        itemLevel: r.itemLevel,
        points: readStatPoints(r.statsJson),
        makerName: r.makerName,
        mark: r.mark,
        skin: r.skin,
        silenced: r.silenced,
        effects: effects.get(r.itemId),
      });
  const rollOf = (i: ItemInstanceRef) => {
    const r = i.id ? rolls.get(i.id) : undefined;
    return r?.definitionId === i.definitionId ? r : undefined;
  };
  const bound = new Set(
      [...connection.db.ownItemBindings.iter()].map((b) => b.itemId),
    ),
    test = new Set([...connection.db.ownTestItems.iter()].map((i) => i.itemId));
  setItemPresentationSource({
    hold: ({ id = "" }) =>
      bound.has(id) ? "bound" : test.has(id) ? "test" : undefined,
    roll: rollOf,
    // Read when asked: experience changes far more often than the rolls.
    level: () => {
      const [mine] = connection.db.ownProgress.iter();
      return mine && levelProgress(Number(mine.experience), LEVELS).level;
    },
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
