/**
 * Private tables for EVA tethers and incapacitated crew rescue (issue #187).
 * Clients read tethers only through `own_eva_tether_links` and `visible_eva_tether_links`.
 */
import { table, t } from "spacetimedb/server";

export const evaTetherLink = table(
  {
    name: "eva_tether_link",
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["sourceOwner"] },
      {
        accessor: "by_target",
        algorithm: "btree",
        columns: ["targetKind", "targetId"],
      },
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    /** Equals `sourceCharacterId`: at most one active outgoing tether per rescuer. */
    id: t.string().primaryKey(),
    sourceCharacterId: t.string().unique(),
    sourceOwner: t.identity(),
    /** "eva_body" (another spacewalker, alive or dead) or "ship_anchor" (hull point). */
    targetKind: t.string(),
    targetId: t.string(),
    systemId: t.string(),
    anchorLocalX: t.f64(),
    anchorLocalY: t.f64(),
    maxLengthM: t.f64(),
    reelSpeedMs: t.f64(),
    /** "slack" | "reel_in" | "tow" */
    mode: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
    updatedMicros: t.u64(),
    /** Throw a Line (#471): who threw it from the airlock. It ends by itself at the door. */
    thrownBy: t.string().default(""),
    /** The ship that the person on this line was asked to come aboard; empty while nobody asked. */
    askedShipId: t.string().default(""),
  },
);

export const evaTetherReceipt = table(
  {
    name: "eva_tether_receipt",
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
