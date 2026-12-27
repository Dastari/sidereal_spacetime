import { table, t } from "spacetimedb/server";

/** One permanent captain, including their current trip. A live helm is linked
 * by freighter.deliveryId, never by a second copy of the cargo. */
export const merchantCaptain = table(
  {
    name: "merchant_captain",
    indexes: [
      { accessor: "by_port", algorithm: "btree", columns: ["stationId"] },
      { accessor: "by_stage", algorithm: "btree", columns: ["stage"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    home: t.string(),
    stationId: t.string(),
    from: t.string(),
    stage: t.string(),
    since: t.i64(),
    due: t.i64(),
    credits: t.u64(),
    small: t.bool(),
    item: t.string(),
    quantity: t.u32(),
    damage: t.string(),
    escort: t.string(),
    fee: t.u64(),
    alongside: t.i64(),
    covered: t.bool(),
    /** One call for engine parts per passage, even across a sleep and wake. */
    called: t.bool().default(false),
  },
);
export const captainMemory = table(
  { name: "captain_memory" },
  {
    id: t.string().primaryKey(),
    event: t.string(),
    volunteer: t.bool(),
  },
);
export const factionPurse = table(
  { name: "faction_purse" },
  {
    id: t.string().primaryKey(),
    balance: t.f64(),
    since: t.i64(),
  },
);
export const visibleCaptain = t.row("VisibleCaptain", {
  npcId: t.string().primaryKey(),
  stationId: t.string(),
  room: t.string(),
  deck: t.u32(),
  x: t.f64(),
  y: t.f64(),
});
