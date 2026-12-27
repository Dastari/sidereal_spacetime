import { table, t } from "spacetimedb/server";

/**
 * Private: authoritative frame-and-socket item-backed ship mount slots (issue #188).
 * Each slot belongs to a ship (`${shipId}/${mountId}`) and binds at most one physical
 * `inventory_item` UUID (`socketedItemId`), preserving item identity across socketing
 * and unsocketing. Projected ONLY to owned/admitted principals via `own_ship_mount_slots`.
 */
export const shipMountSlot = table(
  {
    name: "ship_mount_slot",
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_item", algorithm: "btree", columns: ["socketedItemId"] },
    ],
  },
  {
    /** `${shipId}/${mountId}` */
    key: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    deckId: t.string(),
    frameKind: t.string(),
    /** Physical `inventory_item.id` UUID when socketed, or `""` when empty. */
    socketedItemId: t.string(),
    /** Resolved ship-component catalog definition ID when socketed, or `""` when empty. */
    componentDefinitionId: t.string(),
    installedMicros: t.u64(),
    revision: t.u64(),
  },
);

/**
 * Private bounded idempotency ledger for mount frame/socket mutations.
 * Keyed by `${actorId}:${operationId}`.
 */
export const shipMountReceipt = table(
  {
    name: "ship_mount_receipt",
    indexes: [
      { accessor: "by_actor", algorithm: "btree", columns: ["actorId"] },
    ],
  },
  {
    /** `${actorId}:${operationId}` */
    key: t.string().primaryKey(),
    actorId: t.string(),
    requestJson: t.string(),
    revision: t.u64(),
    /** 0 for a row from before this column. */
    createdMicros: t.u64().default(0n),
  },
);

export const shipMountSlotProjection = t.row("ShipMountSlotStatus", {
  key: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  deckId: t.string(),
  frameKind: t.string(),
  socketedItemId: t.string(),
  componentDefinitionId: t.string(),
  installedMicros: t.u64(),
  revision: t.u64(),
});
