/**
 * Prefab compartment atmosphere pressure tables (issue #187).
 *
 * Private tables only: clients read compartment pressure exclusively through
 * the actor-filtered public view `own_ship_atmosphere`.
 */
import { table, t } from "spacetimedb/server";

export const prefabCompartmentAtmosphere = table(
  {
    name: "prefab_compartment_atmosphere",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** Canonical composite key `${shipId}:${compartmentId}`. */
    id: t.string().primaryKey(),
    shipId: t.string(),
    compartmentId: t.string(),
    pressureKpa: t.f64(),
    vented: t.bool(),
    powered: t.bool(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

export const compartmentVentReceipt = table(
  {
    name: "compartment_vent_receipt",
    public: false,
    indexes: [
      { accessor: "by_actor", algorithm: "btree", columns: ["actorId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    actorId: t.string(),
    operationId: t.string(),
    request: t.string(),
    shipId: t.string(),
    compartmentId: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);

export const shipAtmosphereProjection = t.row("ShipAtmosphereStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  compartmentId: t.string(),
  pressureKpa: t.f64(),
  vented: t.bool(),
  powered: t.bool(),
  breathable: t.bool(),
  exposureSeverity: t.string(),
  revision: t.u64(),
  updatedMicros: t.u64(),
});
