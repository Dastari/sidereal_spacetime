/**
 * Lootable corpses & ship wrecks tables (issue #186).
 *
 * Private tables only: clients read nearby salvage containers and their items
 * exclusively through the spatially-filtered public views
 * `visible_salvage_containers` and `visible_salvage_items`.
 */
import { table, t } from "spacetimedb/server";

export const salvageContainer = table(
  {
    name: "salvage_container",
    public: false,
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      {
        accessor: "by_cell",
        algorithm: "btree",
        columns: ["systemId", "cellX", "cellY"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    kind: t.string(),
    sourceId: t.string(),
    sourceName: t.string(),
    systemId: t.string(),
    shipId: t.string(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    cellX: t.i64(),
    cellY: t.i64(),
    containerId: t.string(),
    expiresMicros: t.u64(),
    revision: t.u64(),
  },
);

export const salvageReceipt = table(
  {
    name: "salvage_receipt",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    key: t.string().primaryKey(),
    characterId: t.string(),
    requestJson: t.string(),
    revision: t.u64(),
  },
);

export const visibleSalvageContainerProjection = t.row(
  "VisibleSalvageContainerStatus",
  {
    id: t.string().primaryKey(),
    kind: t.string(),
    sourceName: t.string(),
    systemId: t.string(),
    shipId: t.string(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    containerId: t.string(),
    expiresMicros: t.u64(),
    revision: t.u64(),
  },
);

export const visibleSalvageItemProjection = t.row("VisibleSalvageItemStatus", {
  id: t.string().primaryKey(),
  salvageId: t.string(),
  containerId: t.string(),
  definitionId: t.string(),
  x: t.i32(),
  y: t.i32(),
  rotated: t.bool(),
  quantity: t.u32(),
});
