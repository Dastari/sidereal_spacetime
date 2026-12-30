/** Every change that a shipyard made to a ship of a player (#985). Private, and never pruned. */
import { table, t } from "spacetimedb/server";

export const shipBuild = table(
  {
    name: "ship_build",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `<shipId>@<revision of the ship after the change>`. */
    id: t.string().primaryKey(),
    shipId: t.string(),
    /** The design after the change: what this server has checked and built. */
    blueprintSha256: t.string(),
    stationId: t.string(),
    characterId: t.string(),
    operationId: t.string(),
    /** What was done to the ship: JSON of `VesselCommand[]`, with the ids that the pieces got. */
    commands: t.string(),
    /** JSON {own, bought, back}: finished parts of the player and of the shops; parts and
     * ammunition given back. */
    parts: t.string(),
    /** `SHIP_MATERIALS_REVISION` then. What the pieces were made of follows from it and `commands`;
     * no material is named here, so that the table of materials can change. */
    materialsRevision: t.u32(),
    credits: t.u64(),
    createdMicros: t.i64(),
  },
);

/** Exterior-only appearance of a player-modified ship (#1064). Private base table; read by
 * `publishedShipExterior` so views stay O(1) and never parse `documentJson` or leak interiors. */
export const shipExterior = table(
  { name: "ship_exterior", public: false },
  {
    shipId: t.string().primaryKey(),
    publishedExteriorAssetId: t.string(),
    appearanceRevision: t.u64(),
  },
);

/** The free ship of a further character (#988): what it came with stays with it. Private; no row for
 * any other ship. Rules: `@sidereal/sim/ship-issue`. */
export const shipIssue = table(
  { name: "ship_issue", public: false },
  {
    shipId: t.string().primaryKey(),
    /** JSON Record<material, quantity> the ship came with and still has. */
    issuedJson: t.string(),
    /** JSON Record<definitionId, quantity> of that which is not built in now. */
    keptJson: t.string(),
  },
);

/** Server switch (#986): "instant" (first version, instant for credits) or "queue" (drones over time). */
export const shipBuildPolicy = table(
  { name: "ship_build_policy", public: false },
  {
    id: t.string().primaryKey(),
    mode: t.string(),
    revision: t.u64(),
    operationId: t.string(),
    updatedMicros: t.u64(),
  },
);

/** Active piece-by-piece drone build queue on a ship (#986). Private base table; exposed only
 * through the actor-scoped `own_ship_build_queue` filtered view. */
export const shipBuildQueue = table(
  {
    name: "ship_build_queue",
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
    shipId: t.string().primaryKey(),
    characterId: t.string(),
    /** Station id when docked (station lends 4 small drones), or "" when using ship's own bay. */
    stationId: t.string(),
    operationId: t.string(),
    droneTier: t.string(),
    droneCount: t.u32(),
    targetDocumentJson: t.string(),
    /** JSON of `BuildQueueStep[]`. */
    stepsJson: t.string(),
    currentStep: t.u32(),
    stepStartedMicros: t.i64(),
    stepFinishesMicros: t.i64(),
    workSecondsUsed: t.f64(),
    /** JSON Record<definitionId, quantity> still set aside for unbuilt steps (refunded on cancel). */
    reservedJson: t.string(),
    /** JSON Record<definitionId, quantity> already spent by finished steps. */
    spentJson: t.string(),
    /** JSON `Origins` of what is reserved: how many units were crafted and how many bought (#2287). In
     * a row from before that a string[] of the definitionIds of which any unit was crafted. */
    craftedJson: t.string(),
    /** "active" | "paused_no_power" | "paused_no_room". */
    status: t.string(),
    statusReason: t.string(),
    materialsRevision: t.u32(),
    createdMicros: t.i64(),
    revision: t.u64(),
    /** JSON of `ShipStores`: fuel and charge of what came out, until a later step has room for them. */
    heldJson: t.string().default(""),
    /** JSON of `NewShip` (#1491) while there is no ship yet: it is made when the last step is done.
     * Empty for work on a ship that exists. */
    newShipJson: t.string().default(""),
    /** JSON of `BoughtGoods[]` (#1441): what a station sold for this repair. When it is not used, it goes
     * back to the shelf for the same money. */
    boughtJson: t.string().default(""),
  },
);

/** Scheduled timer waking `wakeShipBuildQueue` when the next piece finishes (#986). */
export const shipBuildWake = table(
  { name: "ship_build_wake", public: false },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    shipId: t.string().unique(),
  },
);

export const ownShipBuildQueueProjection = t.row(
  "OwnShipBuildQueueProjection",
  {
    shipId: t.string().primaryKey(),
    stationId: t.string(),
    droneTier: t.string(),
    droneCount: t.u32(),
    currentStep: t.u32(),
    totalSteps: t.u32(),
    currentLabel: t.string(),
    /** Label of the step queued after `currentStep`, or "" on the last piece. */
    nextLabel: t.string(),
    /** Wall seconds of steps remaining AFTER `currentStep` finishes. */
    remainingSeconds: t.u32(),
    /** JSON `[x, y, z]` in ship-local metres for active build drone visuals, or "". */
    currentTargetJson: t.string(),
    stepStartedMicros: t.i64(),
    stepFinishesMicros: t.i64(),
    workSecondsUsed: t.f64(),
    status: t.string(),
    statusReason: t.string(),
    revision: t.u64(),
  },
);

/** What a station asks for mending the ship at its berth (#1442). */
const offerFields = {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  stationName: t.string(),
  /** Damaged places of the ship. */
  repairs: t.u32(),
  /** So many of them the station has the material for, and their price. */
  possible: t.u32(),
  possibleCredits: t.u32(),
  /** So many the owner can pay now, and their price. */
  affordable: t.u32(),
  credits: t.u32(),
  /** How long the drones of the station take for those. */
  seconds: t.u32(),
  /** JSON Record<definitionId, quantity>: what comes off the shelves for those. */
  goodsJson: t.string(),
  /** JSON string[]: goods the shops are short of. */
  shortJson: t.string(),
};
export const ownRepairOfferProjection = t.row(
  "OwnRepairOfferProjection",
  offerFields,
);
// Keep the original view wire-compatible for clients still on the previous release.
export const ownStationRepairOfferProjection = t.row(
  "OwnStationRepairOfferProjection",
  {
    ...offerFields,
    excluded: t.array(
      t.object("StationRepairExclusion", {
        name: t.string(),
        count: t.u32(),
        missing: t.array(t.string()),
      }),
    ),
  },
);

const reportFields = {
  shipId: t.string().primaryKey(),
  requested: t.u32(),
  ordered: t.u32(),
  repaired: t.u32(),
  charged: t.u32(),
  refunded: t.u32(),
  outcome: t.string(),
  endedMicros: t.i64(),
};
/** One station order per ship. No queue or receipt migration, even for jobs in flight. */
export const stationRepairJob = table(
  {
    name: "station_repair_job",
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
    ...reportFields,
    characterId: t.string(),
    operationId: t.string(),
  },
);
export const ownStationRepairReportProjection = t.row(
  "OwnStationRepairReportProjection",
  reportFields,
);

/** Only a live trial owns a timer. There is no ship, berth, cargo or world position for it. */
export const draftFlight = table(
  { name: "draft_flight", public: false },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    owner: t.identity().unique(),
    connection: t.string().unique(),
    characterId: t.string(),
    stationId: t.string(),
    trialId: t.string(),
    expires: t.i64(),
    modelJson: t.string(),
  },
);
export const draftFlightState = table(
  { name: "draft_flight_state", public: false },
  {
    id: t.u64().primaryKey(),
    stepped: t.i64(),
    stateJson: t.string(),
  },
);
