/**
 * Authoritative space station hosting, public visitor admission, and shop/locker
 * commerce policy tables & filtered view projections (#246).
 *
 * All base tables are private (`public: false`). Clients read station state only
 * through actor-scoped public views (`visible_station_instances`,
 * `own_station_admission`, `reachable_station_container_policies`,
 * `own_character_wallet`).
 */
import { table, t } from "spacetimedb/server";

/** Hosted static non-flight station placed in a star system; never flight-bound. */
export const stationInstance = table(
  {
    name: "station_instance",
    public: false,
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    stationId: t.string().primaryKey(),
    constructionInstanceId: t.string().unique(),
    systemId: t.string(),
    templateId: t.string(),
    templateRevision: t.string(),
    name: t.string(),
    factionId: t.string(),
    x: t.f64(),
    y: t.f64(),
    dockingRadiusM: t.f64(),
    maxRootsPerQuery: t.u32(),
    starterRespawn: t.bool(),
    lifecycle: t.string(),
    revision: t.u64(),
    createdMicros: t.u64(),
    updatedMicros: t.u64(),
  },
);

/** Per-station, per-room access policy (`public | staff | lessee | respawn`). */
export const stationRoomPolicy = table(
  {
    name: "station_room_policy",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    roomId: t.string(),
    accessPolicy: t.string(),
    lesseeCharacterId: t.string(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

/** Server-derived visitor admission row; never trusts client-fabricated grants. */
export const stationVisitorAdmission = table(
  {
    name: "station_visitor_admission",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    constructionInstanceId: t.string(),
    visitId: t.string(),
    role: t.string(),
    admittedVia: t.string(),
    admittedAtMicros: t.u64(),
    revision: t.u64(),
  },
);

/** Per-container shop/display/locker transfer policy (`free | read_only | purchase | lessee_only | staff_only`). */
export const stationContainerPolicy = table(
  {
    name: "station_container_policy",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
      {
        accessor: "by_station_room",
        algorithm: "btree",
        columns: ["stationId", "roomId"],
      },
    ],
  },
  {
    containerId: t.string().primaryKey(),
    stationId: t.string(),
    roomId: t.string(),
    transferPolicy: t.string(),
    unitPriceCredits: t.u64(),
    lesseeCharacterId: t.string(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

/** Idempotent operationId audit receipts for station hosting, policy updates, purchases, and restocks. */
export const stationCommerceReceipt = table(
  {
    name: "station_commerce_receipt",
    public: false,
    indexes: [
      { accessor: "by_actor", algorithm: "btree", columns: ["actorId"] },
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    actorId: t.string(),
    stationId: t.string(),
    operationId: t.string(),
    kind: t.string(),
    request: t.string(),
    targetId: t.string(),
    creditsDelta: t.i64(),
    resultingRevision: t.u64(),
    createdMicros: t.u64(),
  },
);

/** Private server-authored credit balance per character. */
export const characterWallet = table(
  {
    name: "character_wallet",
    public: false,
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    credits: t.u64(),
    revision: t.u64(),
    updatedMicros: t.u64(),
  },
);

export const visibleStationInstanceProjection = t.row("StationInstanceStatus", {
  stationId: t.string().primaryKey(),
  constructionInstanceId: t.string(),
  systemId: t.string(),
  templateId: t.string(),
  templateRevision: t.string(),
  name: t.string(),
  factionId: t.string(),
  x: t.f64(),
  y: t.f64(),
  dockingRadiusM: t.f64(),
  maxRootsPerQuery: t.u32(),
  starterRespawn: t.bool(),
  revision: t.u64(),
});

export const ownStationAdmissionProjection = t.row("StationAdmissionStatus", {
  characterId: t.string().primaryKey(),
  stationId: t.string(),
  constructionInstanceId: t.string(),
  visitId: t.string(),
  role: t.string(),
  admittedVia: t.string(),
  admittedAtMicros: t.u64(),
  revision: t.u64(),
});

export const reachableStationContainerPolicyProjection = t.row(
  "StationContainerPolicyStatus",
  {
    containerId: t.string().primaryKey(),
    stationId: t.string(),
    roomId: t.string(),
    roomAccessPolicy: t.string(),
    transferPolicy: t.string(),
    unitPriceCredits: t.u64(),
    isLessee: t.bool(),
    revision: t.u64(),
  },
);

export const ownCharacterWalletProjection = t.row("CharacterWalletStatus", {
  characterId: t.string().primaryKey(),
  credits: t.u64(),
  revision: t.u64(),
});
