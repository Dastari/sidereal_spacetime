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
    | "lawCase"
    | "crewCarry"
    | "inventoryContainerScope"
    | "inventoryItem"
    | "inventoryContainer"
    | "stationPlanHost"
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
export const carriedContraband = (db: Db, characterId: string) => {
  const goods = carriedItems(db, characterId, isContraband),
    load = db.crewCarry?.characterId.find(characterId);
  if (load)
    for (const scope of db.inventoryContainerScope!.by_root.filter(
      load.subjectId,
    ))
      for (const item of db.inventoryItem!.by_container.filter(
        scope.containerId,
      ))
        if (isContraband(item.definitionId)) goods.push(item);
  return goods;
};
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
/** Only the units actually scanned. Pre-upgrade cases have counts by kind. */
export function caseGoods(
  db: Db,
  characterId: string,
  row: { itemsJson: string; goodsJson: string },
) {
  const left = new Map<string, number>(
    JSON.parse(row.itemsJson || row.goodsJson),
  );
  return carriedContraband(db, characterId).flatMap((g) => {
    const key = row.itemsJson ? g.id : g.definitionId;
    const n = left.get(key) ?? 0;
    if (!n) return [];
    const quantity = Math.min(n, g.quantity ?? 1);
    left.set(key, n - quantity);
    return [{ ...g, quantity }];
  });
}
/** What an open case lists stays in the bag until the case is answered, on the
 * station or off it: nobody lays it down, says "take it", and picks it up again.
 * Call it before a change of the bag, and the result of it after. */
export function holdGoods(db: Db, characterId: string) {
  const row = db.lawCase?.characterId.find(characterId);
  if (!row || !db.stationPlanHost?.stationId.find(row.stationId))
    return () => {};
  const held = () =>
    caseGoods(db, characterId, row).map((i) => i.id + "|" + i.quantity);
  const before = held();
  return () => {
    const now = new Set(held());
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
