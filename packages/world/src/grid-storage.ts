/**
 * Grid storage of a ship (#1241): the containers on its cargo grid. Everything that uses goods
 * without a person carrying them asks here: shops, drones, beams, freight, building, rearming. Who
 * may use them is the question of the caller (`canAccessShipCargo`, in ticks
 * `canCharacterAccessShipCargo`).
 */
import { storageName } from "@sidereal/content/furniture-names";
import { storagePlaceDesign } from "@sidereal/sim/prefab-cargo-sockets";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import {
  notOnGridText,
  planDeckOf,
  roomNameAt,
  standsOnCargoGrid,
} from "@sidereal/sim/grid-storage";
import { OUTSIDE_DECK } from "@sidereal/sim/ship-ammo-store";
import { shipToPlanMetres } from "@sidereal/sim/prefab-deck-objects";
import { crateInStationBeam, crateSealed } from "./cargo-in-beam";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";

type Db = ViewCtx<InferSchema<typeof world>>["db"];

const planOf = (db: Db, shipId: string) =>
  db.constructionInstance ? shipPrefabBinding(db, shipId)?.doc : undefined;
const deckOf = (db: Db, deckId: string) =>
  planDeckOf(db.constructionDeck?.id.find(deckId)?.elevation);

/** All containers on the cargo grids of this ship, those stacked on others included. */
export function cratesOnGrid(db: Db, shipId: string) {
  const plan = planOf(db, shipId);
  if (!plan) return [];
  return [...db.shipCargoContainer.by_ship.filter(shipId)]
    .flatMap((crate) => {
      const container = db.inventoryContainer.id.find(crate.id);
      return container?.kind === "grid" &&
        standsOnCargoGrid(plan, deckOf(db, crate.deckId), crate) &&
        !crateInStationBeam(db, crate.id)
        ? [{ crate, container }]
        : [];
    })
    .sort((a, b) => (a.crate.id < b.crate.id ? -1 : 1));
}

/** Those that can be used: a sealed one belongs to somebody else (#1438). */
export const gridStorageOf = (db: Db, shipId: string) =>
  cratesOnGrid(db, shipId).filter(
    ({ crate }) =>
      crate.sizeClass !== "ship-part-box" && !crateSealed(db, crate.id),
  );

/** All other storage of this ship: lockers, racks and crates that stand beside the grid. Not the
 * rounds in its guns. */
export function otherStorageOf(db: Db, shipId: string) {
  const onGrid = new Set(gridStorageOf(db, shipId).map((g) => g.container.id));
  const ids = new Set([
    ...[...db.shipCargoContainer.by_ship.filter(shipId)]
      .filter((c) => c.sizeClass !== "ship-part-box")
      .map((c) => c.id),
    ...[
      ...(db.instanceInventoryBinding?.by_instance.filter(shipId) ?? []),
    ].flatMap((b) => (b.deckId === OUTSIDE_DECK ? [] : [b.containerId])),
  ]);
  return [...ids].sort().flatMap((id) => {
    const container = db.inventoryContainer.id.find(id);
    return container?.kind === "grid" &&
      !onGrid.has(id) &&
      !crateInStationBeam(db, id) &&
      !crateSealed(db, id)
      ? [container]
      : [];
  });
}

/** Single-pass partition of a ship's usable cargo storage into on-grid and off-grid containers.
 * Avoids reading `shipCargoContainer.by_ship` and `planOf` twice when a view needs both lists. */
export function shipStorageSplit(db: Db, shipId: string) {
  const plan = planOf(db, shipId);
  const onGrid: {
    crate: ReturnType<
      Db["shipCargoContainer"]["by_ship"]["filter"]
    > extends Iterable<infer C>
      ? C
      : never;
    container: NonNullable<ReturnType<Db["inventoryContainer"]["id"]["find"]>>;
  }[] = [];
  const onGridIds = new Set<string>();
  const offGridIds = new Set<string>();
  const crateById = new Map<
    string,
    ReturnType<Db["shipCargoContainer"]["by_ship"]["filter"]> extends Iterable<
      infer C
    >
      ? C
      : never
  >();
  for (const crate of db.shipCargoContainer.by_ship.filter(shipId)) {
    if (crate.sizeClass === "ship-part-box") continue;
    crateById.set(crate.id, crate);
    if (plan) {
      const container = db.inventoryContainer.id.find(crate.id);
      if (
        container?.kind === "grid" &&
        standsOnCargoGrid(plan, deckOf(db, crate.deckId), crate) &&
        !crateInStationBeam(db, crate.id) &&
        !crateSealed(db, crate.id)
      ) {
        onGrid.push({ crate, container });
        onGridIds.add(crate.id);
        continue;
      }
    }
    offGridIds.add(crate.id);
  }
  onGrid.sort((a, b) => (a.crate.id < b.crate.id ? -1 : 1));
  const bindingDeckById = new Map<string, string>();
  for (const b of db.instanceInventoryBinding?.by_instance.filter(shipId) ??
    []) {
    if (b.deckId === OUTSIDE_DECK) continue;
    bindingDeckById.set(b.containerId, b.deckId);
    if (!onGridIds.has(b.containerId)) offGridIds.add(b.containerId);
  }
  const offGrid: NonNullable<
    ReturnType<Db["inventoryContainer"]["id"]["find"]>
  >[] = [];
  for (const id of [...offGridIds].sort()) {
    if (onGridIds.has(id)) continue;
    const container = db.inventoryContainer.id.find(id);
    if (
      container?.kind === "grid" &&
      !crateInStationBeam(db, id) &&
      !crateSealed(db, id)
    )
      offGrid.push(container);
  }
  return {
    plan,
    onGrid,
    offGrid,
    whereNotOnGrid(
      container: { id: string; name: string; localX: number; localY: number },
      label: string,
    ) {
      const deckId =
        crateById.get(container.id)?.deckId ??
        bindingDeckById.get(container.id);
      const room =
        plan &&
        roomNameAt(
          plan,
          deckId ? deckOf(db, deckId) : 0,
          shipToPlanMetres(plan)([container.localX, container.localY]),
        );
      return notOnGridText(label, room);
    },
  };
}

/** The name of the room of a ship that a container stands in. */
export function roomOfContainer(
  db: Db,
  shipId: string,
  container: { id: string; localX: number; localY: number },
) {
  const plan = planOf(db, shipId);
  const deckId =
    db.shipCargoContainer.id.find(container.id)?.deckId ??
    db.instanceInventoryBinding?.containerId.find(container.id)?.deckId;
  return (
    plan &&
    roomNameAt(
      plan,
      deckId ? deckOf(db, deckId) : 0,
      shipToPlanMetres(plan)([container.localX, container.localY]),
    )
  );
}
/** What a container is called aboard: like the piece of furniture that holds it. */
export const containerName = (
  db: Db,
  { id, name }: { id: string; name: string },
) =>
  storageName(
    storagePlaceDesign(
      db.inventoryContainerScope?.containerId.find(id)?.placedObjectId ?? "",
    ),
    name,
  );
/** "In Weapon locker in Armory: put it in a container on the cargo grid". */
export const whereNotOnGrid = (
  db: Db,
  shipId: string,
  container: { id: string; name: string; localX: number; localY: number },
) =>
  notOnGridText(
    containerName(db, container),
    roomOfContainer(db, shipId, container),
  );

/** For a refusal: goods of this kind are aboard, but not on the grid. */
export function goodsNotOnGrid(
  db: Db,
  shipId: string,
  wanted: (definitionId: string) => boolean,
): string | undefined {
  const container = otherStorageOf(db, shipId).find(({ id }) =>
    [...db.inventoryItem.by_container.filter(id)].some(
      (i) => !i.equipmentSlot && wanted(i.definitionId),
    ),
  );
  return container && whereNotOnGrid(db, shipId, container);
}
