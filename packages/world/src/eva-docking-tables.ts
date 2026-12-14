/**
 * Private tables for ship-to-ship collar docking (issue #187).
 * Clients read docking links only through `own_ship_docking_links` and `visible_ship_docking_links`.
 */
import { table, t } from "spacetimedb/server";

export const shipDockingLink = table(
  {
    name: "ship_docking_link",
    indexes: [
      { accessor: "by_ship_a", algorithm: "btree", columns: ["shipAId"] },
      { accessor: "by_ship_b", algorithm: "btree", columns: ["shipBId"] },
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    collarAKey: t.string().unique(),
    collarBKey: t.string().unique(),
    shipAId: t.string(),
    entryAId: t.string(),
    shipBId: t.string(),
    entryBId: t.string(),
    systemId: t.string(),
    /** "requested" (awaiting partner ship acceptance) or "docked" (rigidly coupled). */
    state: t.string(),
    requestedBy: t.identity(),
    requestedByCharacterId: t.string(),
    sealPressurized: t.bool(),
    revision: t.u64(),
    createdMicros: t.u64(),
    updatedMicros: t.u64(),
  },
);

export const shipDockingReceipt = table(
  {
    name: "ship_docking_receipt",
    indexes: [
      { accessor: "by_actor", algorithm: "btree", columns: ["actorId"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    actorId: t.string(),
    requestJson: t.string(),
    linkId: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);
