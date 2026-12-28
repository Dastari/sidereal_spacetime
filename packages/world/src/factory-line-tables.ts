/**
 * Production lines (#565). `factory_line` says what stands where and changes only
 * when somebody builds. `factory_run` holds the running state at one moment;
 * later states are worked out from it. Goods in the crates are ordinary items of
 * ordinary containers. Private: people get `visible_factory_lines`.
 */
import { table, t } from "spacetimedb/server";

const lineColumns = {
  id: t.string().primaryKey(),
  /** The station or the ship that the line stands on. */
  instanceId: t.string(),
  deckId: t.string(),
  designId: t.string(),
  name: t.string(),
  /** Corner of the layout, in metres of the instance. */
  x: t.f64(),
  y: t.f64(),
  layoutJson: t.string(),
};
export const factoryLine = table(
  {
    name: "factory_line",
    public: false,
    indexes: [
      { accessor: "by_instance", algorithm: "btree", columns: ["instanceId"] },
    ],
  },
  { ...lineColumns, createdMicros: t.u64() },
);
const powerTurn = t.object("FactoryPowerTurn", {
  atMicros: t.u64(),
  on: t.bool(),
});
const runColumns = {
  /** `LineState` of `@sidereal/sim/factory-line`: whole numbers only. */
  stateJson: t.string(),
  /** What the crates held at `savedMicros`, for windows. The items decide.
   * `other`: goods that no order uses now. */
  stockJson: t.string(),
  /** The moment of this state. */
  savedMicros: t.u64(),
};
export const factoryRun = table(
  { name: "factory_run", public: false },
  {
    lineId: t.string().primaryKey(),
    ...runColumns,
    /** When the line comes to rest by itself; 0 while nobody has worked it out. */
    restMicros: t.u64(),
    /** Power that came or went after `savedMicros`, oldest first. */
    turns: t.array(powerTurn),
    /** The same for the cooling of its machines. */
    coolTurns: t.array(powerTurn).default([]),
    /** `Origins` of what lies on its belts and in the inputs of its machines (#2463).
     * "": nobody has counted yet. */
    originsJson: t.string().default(""),
  },
);
/** The crates of a line. Whoever changes one brings the line up to date first. */
export const factoryStore = table(
  {
    name: "factory_store",
    public: false,
    indexes: [{ accessor: "by_line", algorithm: "btree", columns: ["lineId"] }],
  },
  {
    containerId: t.string().primaryKey(),
    lineId: t.string(),
    storeId: t.string(),
  },
);
/** One timer per line at most: for the moment it stops, or to go on counting. */
export const factoryWake = table(
  { name: "factory_wake", public: false },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    lineId: t.string().unique(),
  },
);
/** Who gave a machine its order (#698), to pay them for its batches. Kept apart
 * from the state of the line, which others can see. */
export const factoryOrder = table(
  {
    name: "factory_order",
    public: false,
    indexes: [{ accessor: "by_line", algorithm: "btree", columns: ["lineId"] }],
  },
  {
    /** `line#machine`. */
    id: t.string().primaryKey(),
    lineId: t.string(),
    characterId: t.string(),
    productId: t.string(),
    /** When they gave the order or last stood by it. */
    seenMicros: t.u64(),
    grade: t.u8().default(1),
  },
);
/** No cargo is reserved. Only the single run in the machine owns material. */
const batchColumns = {
  lineId: t.string(),
  machineId: t.string(),
  productId: t.string(),
  total: t.u32(),
  done: t.u32(),
  running: t.bool(),
  reason: t.string(),
  seconds: t.f64(),
};
export const factoryBatch = table(
  {
    name: "factory_batch",
    public: false,
    indexes: [
      { accessor: "by_line", algorithm: "btree", columns: ["lineId"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      { accessor: "by_instance", algorithm: "btree", columns: ["instanceId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    characterId: t.string(),
    instanceId: t.string(),
    ...batchColumns,
    /** One finished run waiting for delivery, only on a public bench. */
    pendingGoods: t.string(),
    pendingCount: t.u32(),
    turn: t.u32(),
    queuedMicros: t.u64(),
    /** A timed turn is not a visit for experience or plan work. */
    seenMicros: t.u64(),
  },
);
export const batchProjection = t.row("WorkshopOrder", {
  id: t.string().primaryKey(),
  ...batchColumns,
});
/** What was paid for each piece that a player built (#699), to give it back when
 * they take the piece away. A line that an operator placed has none. */
export const factoryBuild = table(
  { name: "factory_build", public: false },
  {
    lineId: t.string().primaryKey(),
    /** Bills by piece: `{"p1":{"iron-ingot":1}}`. */
    paidJson: t.string(),
  },
);
/** Metal for building, in the crates of the deck that somebody stands on. */
export const buildingMetalProjection = t.row("CrateWithMetal", {
  containerId: t.string().primaryKey(),
  deckId: t.string(),
  /** Middle of the crate, in metres of the ship. */
  x: t.f64(),
  y: t.f64(),
  /** `{"iron-ingot":12}` */
  goodsJson: t.string(),
});
/** What a line draws, for the power solve of its ship or station: a small row, so
 * that the solve never reads the line itself. 0 while the line rests. */
export const factoryLoad = table(
  {
    name: "factory_load",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    lineId: t.string().primaryKey(),
    /** The ship or the station. */
    shipId: t.string(),
    loadW: t.f64(),
  },
);
/** Only running jobs occupy the active index range. A stopped job retains its route. */
export const factoryCrane = table(
  {
    name: "factory_crane",
    public: false,
    indexes: [
      { accessor: "by_line", algorithm: "btree", columns: ["lineId"] },
      {
        accessor: "by_work",
        algorithm: "btree",
        columns: ["lineId", "active"],
      },
      { accessor: "by_active", algorithm: "btree", columns: ["active"] },
      { accessor: "by_source", algorithm: "btree", columns: ["fromId"] },
      { accessor: "by_target", algorithm: "btree", columns: ["toId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    lineId: t.string(),
    craneId: t.string(),
    active: t.u8(),
    on: t.bool(),
    fromId: t.string(),
    toId: t.string(),
    keep: t.u32(),
    goods: t.string(),
    runJson: t.string(),
    note: t.string(),
    loadW: t.u32(),
  },
);
export const factoryLineProjection = t.row("VisibleFactoryLine", {
  ...lineColumns,
  ...runColumns,
  /** Containers by store: `{"goods":"<container id>"}`. */
  cratesJson: t.string(),
  /** This person may give its machines orders. */
  mayOrder: t.bool(),
  /** This person may build on it, and use the hand slots of its machines. */
  mayUse: t.bool(),
  /** What was paid for its pieces, see `factory_build`; for those who may use it. */
  paidJson: t.string(),
  cranesJson: t.string(),
});
