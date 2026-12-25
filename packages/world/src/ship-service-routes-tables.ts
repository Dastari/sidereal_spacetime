import { table, t } from "spacetimedb/server";

/**
 * Private: authoritative persisted under-floor service routes (issue #188).
 * Projected ONLY to owned/admitted ships via `own_ship_service_routes`.
 */
export const shipServiceRoute = table(
  {
    name: "ship_service_route",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `${shipId}/${routeId}` */
    key: t.string().primaryKey(),
    shipId: t.string(),
    routeId: t.string(),
    deckId: t.string(),
    /** "power" | "data" | "fluid" | "life_support" */
    networkKind: t.string(),
    fromNodeId: t.string(),
    toNodeId: t.string(),
    waypointsJson: t.string(),
    severed: t.bool(),
    severedByCellJson: t.string(),
    revision: t.u64(),
  },
);

/**
 * Private: authoritative multi-deck service feedthrough risers (issue #188).
 * Projected ONLY to owned/admitted ships via `own_ship_service_feedthroughs`.
 */
export const shipServiceFeedthrough = table(
  {
    name: "ship_service_feedthrough",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `${shipId}/${feedthroughId}` */
    key: t.string().primaryKey(),
    shipId: t.string(),
    feedthroughId: t.string(),
    fromDeckId: t.string(),
    toDeckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    networkKind: t.string(),
    severed: t.bool(),
    revision: t.u64(),
  },
);

/**
 * Private: monotonic ship-level service-graph revision for atomic CAS commits (issue #279).
 * Projected ONLY to owned/admitted ships via `own_ship_service_graph_state`.
 */
export const shipServiceGraphState = table(
  {
    name: "ship_service_graph_state",
  },
  {
    shipId: t.string().primaryKey(),
    revision: t.u64(),
    updatedMicros: t.u64(),
    /** Material the owner paid for lines beyond the standard ones, and which of it was crafted. */
    paidJson: t.string().default("{}"),
    craftedJson: t.string().default("[]"),
  },
);

/**
 * Private bounded idempotency ledger for service route and feedthrough mutations.
 * Keyed by `${actorId}:${operationId}`.
 */
export const shipServiceRouteReceipt = table(
  {
    name: "ship_service_route_receipt",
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
  },
);

export const shipServiceGraphStateProjection = t.row(
  "ShipServiceGraphStateStatus",
  {
    shipId: t.string().primaryKey(),
    revision: t.u64(),
    updatedMicros: t.u64(),
    paidJson: t.string(),
  },
);

export const shipServiceRouteProjection = t.row("ShipServiceRouteStatus", {
  key: t.string().primaryKey(),
  shipId: t.string(),
  routeId: t.string(),
  deckId: t.string(),
  networkKind: t.string(),
  fromNodeId: t.string(),
  toNodeId: t.string(),
  waypointsJson: t.string(),
  severed: t.bool(),
  severedByCellJson: t.string(),
  revision: t.u64(),
});

export const shipServiceFeedthroughProjection = t.row(
  "ShipServiceFeedthroughStatus",
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    feedthroughId: t.string(),
    fromDeckId: t.string(),
    toDeckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    networkKind: t.string(),
    severed: t.bool(),
    revision: t.u64(),
  },
);
