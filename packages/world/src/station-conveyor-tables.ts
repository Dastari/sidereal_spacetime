/**
 * Authoritative station freight conveyor tables & view projections (#247).
 *
 * Private tables only: clients read conveyor lane and parcel state exclusively
 * through the actor-scoped public views `own_station_conveyor_lanes` and
 * `own_station_conveyor_parcels`.
 */
import { table, t } from "spacetimedb/server";

export const stationConveyorLane = table(
  {
    name: "station_conveyor_lane",
    public: false,
    indexes: [
      { accessor: "by_instance", algorithm: "btree", columns: ["instanceId"] },
      {
        accessor: "by_instance_deck",
        algorithm: "btree",
        columns: ["instanceId", "deckId"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    instanceId: t.string(),
    deckId: t.string(),
    laneId: t.string(),
    freightBays: t.u32(),
    segmentCount: t.u32(),
    lengthM: t.f64(),
    speedMps: t.f64(),
    maxQueue: t.u32(),
    autoUnload: t.bool(),
    accessX: t.f64(),
    accessY: t.f64(),
    accessZ: t.f64(),
    enabled: t.bool(),
    powered: t.bool(),
    obstructed: t.bool(),
    hasObstruction: t.bool(),
    obstructionM: t.f64(),
    downstreamFull: t.bool(),
    segmentsJson: t.string(),
    stateJson: t.string(),
    status: t.string(),
    indicator: t.string(),
    beltPhaseM: t.f64(),
    revision: t.u64(),
    lastTickMicros: t.u64(),
  },
);

export const stationConveyorReceipt = table(
  {
    name: "station_conveyor_receipt",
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
    laneKey: t.string(),
    resultingRevision: t.u64(),
    createdMicros: t.u64(),
  },
);

export const stationConveyorLaneProjection = t.row(
  "StationConveyorLaneStatus",
  {
    id: t.string().primaryKey(),
    instanceId: t.string(),
    deckId: t.string(),
    laneId: t.string(),
    freightBays: t.u32(),
    segmentCount: t.u32(),
    lengthM: t.f64(),
    speedMps: t.f64(),
    autoUnload: t.bool(),
    enabled: t.bool(),
    powered: t.bool(),
    obstructed: t.bool(),
    hasObstruction: t.bool(),
    obstructionM: t.f64(),
    downstreamFull: t.bool(),
    status: t.string(),
    indicator: t.string(),
    beltPhaseM: t.f64(),
    segmentStatusesJson: t.string(),
    parcelCount: t.u32(),
    queueCount: t.u32(),
    revision: t.u64(),
  },
);

export const stationConveyorParcelProjection = t.row(
  "StationConveyorParcelStatus",
  {
    id: t.string().primaryKey(),
    laneKey: t.string(),
    laneId: t.string(),
    parcelId: t.string(),
    definitionId: t.string(),
    centerM: t.f64(),
    moving: t.bool(),
    queued: t.bool(),
    queueIndex: t.i32(),
    revision: t.u64(),
  },
);
