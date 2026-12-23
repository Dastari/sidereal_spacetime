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
    turns: t.array(
      t.object("FactoryPowerTurn", { atMicros: t.u64(), on: t.bool() }),
    ),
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
  },
);
/** What a line aboard a ship draws, for the power solve of that ship: a small row,
 * so that the solve never reads the line itself. 0 while the line rests. */
export const factoryLoad = table(
  {
    name: "factory_load",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    lineId: t.string().primaryKey(),
    shipId: t.string(),
    loadW: t.f64(),
  },
);
export const factoryLineProjection = t.row("VisibleFactoryLine", {
  ...lineColumns,
  ...runColumns,
  /** Containers by store: `{"goods":"<container id>"}`. */
  cratesJson: t.string(),
  /** This person may give its machines orders. */
  mayOrder: t.bool(),
});
