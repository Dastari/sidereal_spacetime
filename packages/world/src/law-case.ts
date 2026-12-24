/** The open case of a character, for whoever only has to ask (#718). */
import {
  SenderError,
  type InferSchema,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { LAW, isContraband, substance } from "@sidereal/content/contraband";

type Db = Partial<
  Pick<
    ViewCtx<InferSchema<typeof world>>["db"],
    "lawCase" | "inventoryItem" | "inventoryContainer" | "stationPlanHost"
  >
>;

export const caseAt = (db: Db, characterId: string, stationId: string) => {
  const row = db.lawCase?.characterId.find(characterId);
  return row?.stationId === stationId ? row : undefined;
};
/** Nobody on a station trades with a person the law still waits for. */
export function requireNoCase(db: Db, characterId: string, stationId: string) {
  if (caseAt(db, characterId, stationId))
    throw new SenderError(`Answer the ${LAW.name} first`);
}

/** Contraband somebody has on them. */
export const carriedContraband = (db: Db, characterId: string) =>
  carriedItems(db, characterId, isContraband);
/** Items of some kinds that somebody has on them: worn, in the pockets, or in a bag they wear. */
export function carriedItems(
  db: Db,
  characterId: string,
  wants: (definitionId: string) => boolean,
) {
  const items = [...(db.inventoryItem?.by_character.filter(characterId) ?? [])];
  const goods = items.filter((i) => wants(i.definitionId));
  if (!goods.length) return goods;
  const byId = new Map(items.map((i) => [i.id, i]));
  const containers = new Map(
    [...(db.inventoryContainer?.by_character.filter(characterId) ?? [])].map(
      (c) => [c.id, c],
    ),
  );
  return goods.filter((item) => {
    let at: typeof item | undefined = item;
    for (let depth = 0; at && depth < 8; depth++) {
      if (at.equipmentSlot) return true;
      const holder = containers.get(at.containerId);
      if (!holder) return false;
      if (!holder.parentItemId) return holder.carried;
      at = byId.get(holder.parentItemId);
    }
    return false;
  });
}
/** What an open case lists stays in the bag until the case is answered, on the
 * station or off it: nobody lays it down, says "take it", and picks it up again.
 * Call it before a change of the bag, and the result of it after. */
export function holdGoods(db: Db, characterId: string) {
  const row = db.lawCase?.characterId.find(characterId);
  if (!row || !db.stationPlanHost?.stationId.find(row.stationId))
    return () => {};
  const before = carriedContraband(db, characterId).map((i) => i.id);
  return () => {
    const now = new Set(carriedContraband(db, characterId).map((i) => i.id));
    if (before.some((id) => !now.has(id)))
      throw new SenderError(
        `The ${LAW.name} knows of that. Answer the ${LAW.name} first`,
      );
  };
}
export const loadOf = (goods: ReturnType<typeof carriedContraband>) =>
  goods.reduce(
    (sum, i) => ({
      count: sum.count + (i.quantity ?? 1),
      value:
        sum.value + (i.quantity ?? 1) * (substance(i.definitionId)?.value ?? 0),
    }),
    { count: 0, value: 0 },
  );
