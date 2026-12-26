/**
 * Multi-size cargo container tables (issue #186).
 *
 * Private tables only: clients read placed ship cargo containers exclusively through
 * the actor-filtered public view `own_ship_cargo_containers`.
 */
import { table, t } from "spacetimedb/server";

export const shipCargoContainer = table(
  {
    name: "ship_cargo_container",
    public: false,
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      {
        accessor: "by_ship_deck",
        algorithm: "btree",
        columns: ["shipId", "deckId"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    deckId: t.string(),
    sizeClass: t.string(),
    x: t.f64(),
    y: t.f64(),
    baseZM: t.f64(),
    quarterTurns: t.u8(),
    label: t.string(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

export const shipCargoReceipt = table(
  {
    name: "ship_cargo_receipt",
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
    containerId: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
  },
);

export const shipCargoContainerProjection = t.row("ShipCargoContainerStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  deckId: t.string(),
  sizeClass: t.string(),
  x: t.f64(),
  y: t.f64(),
  baseZM: t.f64(),
  quarterTurns: t.u8(),
  label: t.string(),
  gridWidth: t.u32(),
  gridHeight: t.u32(),
  slotCount: t.u32(),
  maxMassKg: t.f64(),
  revision: t.u64(),
  updatedMicros: t.u64(),
  /** A haul between two stations: it can be moved, but not opened (#1438). */
  sealed: t.bool(),
  lift: t.option(
    t.object("ShipHoldLift", {
      x: t.f64(),
      y: t.f64(),
      baseM: t.f64(),
      startMicros: t.u64(),
      pausedMicros: t.u64(),
    }),
  ),
});

/** There is one travelling bridge per ship. Its load stays in the original
 * cargo row, locked in place until a validated drop. No inventory is copied. */
export const shipHoldCrane = table(
  { name: "ship_hold_crane", public: false },
  {
    shipId: t.string().primaryKey(),
    containerId: t.string().unique(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    width: t.f64(),
    height: t.f64(),
    baseZM: t.f64(),
    startMicros: t.u64(),
    pausedMicros: t.u64(),
  },
);
