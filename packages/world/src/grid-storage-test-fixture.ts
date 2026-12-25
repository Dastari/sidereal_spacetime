import { prefabById } from "@sidereal/content/prefabs";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { shipPrefabBinding } from "./ship-logic";

/** A construction instance of the new Wren, which has a cargo grid of two cells. */
export const WREN_PLAN_JSON = JSON.stringify({
  prefab: {
    document: prefabById("fed.s.wren-plan"),
    catalog: "ship-components-v1@1",
  },
});

/** The first corner of the cargo grid of a ship, where any crate that fits on it can stand. */
export function gridCorner(
  db: Parameters<typeof shipPrefabBinding>[0],
  shipId: string,
) {
  const [grid] = prefabCargoGrids(shipPrefabBinding(db, shipId)!.doc);
  return { x: grid!.rect[0], y: grid!.rect[1] };
}

/** A small crate on the cargo grid, `cell` metres from its first corner. */
export function addGridCrate(
  // The test tables take whole rows; only what is read is given here.
  db: any,
  shipId: string,
  id: string,
  cell = 0,
) {
  const { x, y } = gridCorner(db, shipId);
  const deckId = db.gameShipAccess.shipId.find(shipId).deckId;
  db.shipCargoContainer.insert({
    id,
    shipId,
    deckId,
    sizeClass: "cargo-crate-small",
    label: "Grid crate",
    x: x + cell,
    y,
    baseZM: 0,
    quarterTurns: 0,
    revision: 1n,
    updatedMicros: 0n,
  });
  db.inventoryContainer.insert({
    id,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Grid crate",
    width: 8,
    height: 4,
    maxMassKg: 1000,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId,
    localX: 0,
    localY: 0,
    carried: false,
  });
  db.inventoryContainerScope.insert({
    containerId: id,
    rootContainerId: id,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: shipId,
    deckId,
    placedObjectId: `cargo:${id}`,
    instanceRevision: db.constructionInstance.id.find(shipId).revision,
    definitionRevision: "cargo-container:cargo-crate-small",
    accessX: 0,
    accessY: 0,
    accessZ: 0,
    lifecycle: "active",
    revision: 1n,
  });
  return id;
}

/** An empty crate for dry goods on the cargo grid of a ship. */
export function addCargoCrate(
  db: any,
  shipId: string,
  id: string,
  width = 6,
  height = 6,
) {
  db.shipCargoContainer.insert({
    id,
    shipId,
    deckId: "deck-0",
    sizeClass: "cargo-crate-quarter",
    label: "Cargo Crate",
    ...gridCorner(db, shipId),
    baseZM: 0,
    quarterTurns: 0,
    revision: 1n,
    updatedMicros: 0n,
  });
  db.inventoryContainer.insert({
    id,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Cargo Crate",
    width,
    height,
    maxMassKg: 100_000,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId,
    localX: 0,
    localY: 0,
    carried: false,
  });
}
