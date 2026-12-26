import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { prefabBindingOf } from "./combat-damage";
import type world from "./index";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
type Instance = Parameters<typeof prefabBindingOf>[0];
const helms = new WeakMap<ShipPrefabDocumentV1, readonly string[]>();

/** The navigation consoles of a ship, as `mount:<id>`. */
export function helmMounts(doc: ShipPrefabDocumentV1) {
  let ids = helms.get(doc);
  if (!ids)
    helms.set(
      doc,
      (ids = doc.mounts
        .filter((m) => m.component.startsWith("console.navigation."))
        .map((m) => `mount:${m.id}`)),
    );
  return ids;
}

const computerMounts = (doc: ShipPrefabDocumentV1) =>
  doc.mounts
    .filter((m) => m.component.startsWith("computer-core."))
    .map((m) => `mount:${m.id}`);

const vitals = new WeakMap<ShipPrefabDocumentV1, readonly string[]>();
/** What a ship cannot fly or fight without: its navigation consoles, its computers and its reactors. */
export function vitalMounts(doc: ShipPrefabDocumentV1) {
  let ids = vitals.get(doc);
  if (!ids)
    vitals.set(
      doc,
      (ids = [
        ...helmMounts(doc),
        ...doc.mounts
          .filter((m) => /^(computer-core|reactor)\./.test(m.component))
          .map((m) => `mount:${m.id}`),
      ]),
    );
  return ids;
}

/** Every navigation console of the ship is destroyed: nobody can steer it or fire its guns (#422). */
export function isHelmBroken(
  db: Pick<Db, "shipComponentDamage" | "constructionInstance">,
  shipId: string,
  instanceOf: (id: string) => Instance | null | undefined = (id) =>
    db.constructionInstance?.id.find(id),
) {
  if (!db.shipComponentDamage?.id) return false;
  const instance = instanceOf(shipId),
    doc = instance && prefabBindingOf(instance)?.doc;
  if (!doc) return false;
  return allBroken(db, shipId, helmMounts(doc));
}

/** It can neither steer nor fire: no console works any more, or no computer. */
export function isHelpless(
  db: Pick<Db, "shipComponentDamage" | "constructionInstance">,
  shipId: string,
) {
  if (isHelmBroken(db, shipId)) return true;
  const instance = db.constructionInstance?.id.find(shipId),
    doc = instance && prefabBindingOf(instance)?.doc;
  return !!doc && allBroken(db, shipId, computerMounts(doc));
}

function allBroken(
  db: Pick<Db, "shipComponentDamage">,
  shipId: string,
  ids: readonly string[],
) {
  return (
    ids.length > 0 &&
    ids.every(
      (id) => db.shipComponentDamage.id.find(`${shipId}|${id}`)?.hp === 0,
    )
  );
}
