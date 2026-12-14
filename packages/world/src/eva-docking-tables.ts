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

/**
 * Private consent-based boarding requests between actively docked ships (#270).
 * Clients read these only through `own_docked_boarding_requests` (scoped strictly
 * to the willing requester and the actively docked target ship's owner).
 */
export const shipDockingBoardingRequest = table(
  {
    name: "ship_docking_boarding_request",
    indexes: [
      { accessor: "by_link", algorithm: "btree", columns: ["linkId"] },
      {
        accessor: "by_requester",
        algorithm: "btree",
        columns: ["requesterOwner"],
      },
      {
        accessor: "by_target_owner",
        algorithm: "btree",
        columns: ["targetOwner"],
      },
      {
        accessor: "by_target_ship",
        algorithm: "btree",
        columns: ["targetShipId"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    linkId: t.string(),
    sourceShipId: t.string(),
    targetShipId: t.string(),
    targetOwner: t.identity(),
    requesterCharacterId: t.string(),
    requesterOwner: t.identity(),
    requesterName: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
    updatedMicros: t.u64(),
    expiresMicros: t.u64(),
  },
);
