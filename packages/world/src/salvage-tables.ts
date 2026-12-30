/**
 * Lootable corpses & ship wrecks tables (issue #186).
 *
 * Private tables only: clients read nearby salvage containers and their items
 * exclusively through the spatially-filtered public views
 * `visible_salvage_containers` and `visible_salvage_items`.
 */
import { table, t } from "spacetimedb/server";

export const salvageContainer = table(
  {
    name: "salvage_container",
    public: false,
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      {
        accessor: "by_cell",
        algorithm: "btree",
        columns: ["systemId", "cellX", "cellY"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    kind: t.string(),
    sourceId: t.string(),
    sourceName: t.string(),
    systemId: t.string(),
    shipId: t.string(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    cellX: t.i64(),
    cellY: t.i64(),
    containerId: t.string(),
    expiresMicros: t.u64(),
    revision: t.u64(),
    /** Colours of the ship it came from. */
    theme: t.string().default(""),
    /** What was destroyed (`@sidereal/content/salvage-debris`). */
    debris: t.string().default(""),
  },
);

/** Private: what each piece of a ship has lost as scrap (#981). A piece sheds only
 * once until its repair is paid in material, or somebody could shoot and mend for
 * ever. No row: the piece is whole. `pieceShed` and `forgetShed` in scrap.ts. */
export const shipPieceShed = table(
  {
    name: "ship_piece_shed",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `<shipId>|<piece>` */
    key: t.string().primaryKey(),
    shipId: t.string(),
    /** `mount:<id>`, or `hull:<x>,<y>` for a metre of the hull's edge. */
    piece: t.string(),
    /** Destroyed cells of that metre, up to the 16 that lie side by side. */
    cells: t.u32(),
    /** Goods and units. */
    billJson: t.string(),
    /** Patch kits spent mending this piece since it shed. */
    kitsSpent: t.u32().default(0),
  },
);

/** Private: scrap of the last moment that becomes a pile in the next (#981). */
export const scrapPending = table(
  { name: "scrap_pending", public: false },
  {
    shipId: t.string().primaryKey(),
    dueMicros: t.u64(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    sourceName: t.string(),
    theme: t.string(),
    billJson: t.string(),
    debris: t.string(),
  },
);

/** Private: a pile on its way into the hold of a ship, in the beam of a projector (#981).
 * One pile for each projector, and one projector for each pile. */
export const shipSalvageBeam = table(
  {
    name: "ship_salvage_beam",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    salvageId: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    /** Who asked for it, for the record of what was moved. */
    characterId: t.string(),
    startMicros: t.u64(),
    endMicros: t.u64(),
  },
);

/** Private: a ship salvage drone dispatched to collect a space pile (#1034).
 * One row per job, no per-step writes while flying. */
export const shipSalvageDrone = table(
  {
    name: "ship_salvage_drone",
    public: false,
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    salvageId: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    slot: t.u32(),
    characterId: t.string(),
    systemId: t.string(),
    fromX: t.f64(),
    fromY: t.f64(),
    targetX: t.f64(),
    targetY: t.f64(),
    startMicros: t.u64(),
    arriveMicros: t.u64(),
    departMicros: t.u64(),
    returnMicros: t.u64(),
    loadItems: t.u32(),
    /** Non-empty JSON PullPath during empty drone exit_hold / exit / return_bay (#3031 R90). */
    returnPath: t.string().default(""),
    returnStartMicros: t.u64().default(0n),
    returnEndMicros: t.u64().default(0n),
    /** Outer cargo door id this drone entered through while still inside/exiting ("" once clear). */
    returnDoorId: t.string().default(""),
    /** Prefab revision when returnPath was planned. */
    returnRevision: t.u64().default(0n),
    /** Whether the drone may launch another trip to remaining items in salvageId after bay return. */
    continueAfterReturn: t.bool().default(false),
  },
);

export const visibleShipSalvageDroneProjection = t.row(
  "VisibleShipSalvageDroneStatus",
  {
    salvageId: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    slot: t.u32(),
    systemId: t.string(),
    fromX: t.f64(),
    fromY: t.f64(),
    targetX: t.f64(),
    targetY: t.f64(),
    startMicros: t.u64(),
    arriveMicros: t.u64(),
    departMicros: t.u64(),
    returnMicros: t.u64(),
    /** Timed ship-local drone-centre PullPath JSON during cargo-door approach/hold/inside/exit_hold/exit/return_bay. */
    routePath: t.string(),
    routeStartMicros: t.u64(),
  },
);

export const salvageReceipt = table(
  {
    name: "salvage_receipt",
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
    key: t.string().primaryKey(),
    characterId: t.string(),
    requestJson: t.string(),
    revision: t.u64(),
  },
);

export const visibleSalvageContainerProjection = t.row(
  "VisibleSalvageContainerStatus",
  {
    id: t.string().primaryKey(),
    kind: t.string(),
    sourceName: t.string(),
    systemId: t.string(),
    shipId: t.string(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    containerId: t.string(),
    expiresMicros: t.u64(),
    revision: t.u64(),
    theme: t.string(),
    debris: t.string(),
    /** The ship whose beam pulls it in, with the projector and the seconds this takes. */
    pulledBy: t.string(),
    pulledMount: t.string(),
    pullSeconds: t.f64(),
    /** Only loose ore in the current pilot's reach. Never the contents of a crate. */
    oreRock: t.string(),
    looseKg: t.f64(),
    pullPath: t.string(),
    pullStartMicros: t.u64(),
    pullNotice: t.string(),
  },
);

export const visibleSalvageItemProjection = t.row("VisibleSalvageItemStatus", {
  id: t.string().primaryKey(),
  salvageId: t.string(),
  containerId: t.string(),
  definitionId: t.string(),
  x: t.i32(),
  y: t.i32(),
  rotated: t.bool(),
  quantity: t.u32(),
  grade: t.u8(),
});

/** Only active transfers. No inventory or ownership changes until collectPile. */
export const salvageIntake = table(
  {
    name: "salvage_intake",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    salvageId: t.string().primaryKey(),
    shipId: t.string(),
    revision: t.u64(),
    characterId: t.string(),
    doorId: t.string(),
    startMicros: t.u64(),
    endMicros: t.u64(),
    path: t.string(),
    notice: t.string(),
    transfer: t.string(),
  },
);

/** Responsibility for returning one chamber to air, even after the last pull is gone. */
export const salvageDoor = table(
  {
    name: "salvage_door",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    doorId: t.string(),
    controllerId: t.string(),
    revision: t.u64(),
    closeMicros: t.u64(),
  },
);
