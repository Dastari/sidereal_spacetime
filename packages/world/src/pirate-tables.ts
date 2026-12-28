import { table, t } from "spacetimedb/server";

/** A base of pirates (#1224): their ships come from its stock. No row: this world has no pirates.
 * Private. Written when a ship leaves or comes home, never to count the time. */
export const pirateBase = table(
  { name: "pirate_base" },
  {
    id: t.string().primaryKey(),
    on: t.bool(),
    /** This many ships out at once, at most. */
    ships: t.u32(),
    /** Ships in stock at `stockMicros`. What was built since then follows from the time. */
    stock: t.u32(),
    stockMicros: t.u64(),
    /** No ship before this: one has just fled home. */
    restMicros: t.u64().default(0n),
    /** Value of captured cargo left after building ships. Never spendable credits. */
    loot: t.u32().default(0),
    gearMisses: t.u32().default(0),
  },
);
/** The computer captain of one of their ships. Private. Written when its stage, its target or the
 * part it aims at changes, never per step. */
export const pirateShip = table(
  {
    name: "pirate_ship",
    indexes: [
      { accessor: "by_target", algorithm: "btree", columns: ["targetShipId"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    baseId: t.string(),
    /** `CaptainStage` */
    stage: t.string(),
    stageMicros: t.u64(),
    /** The ship it comes nearer to, warns or fights, or fought last. */
    targetShipId: t.string(),
    /** The part of the target it aims at, as in `ship_component_damage`. */
    aimAt: t.string(),
    /** Since when it cannot fly; 0: it flies. */
    stuckMicros: t.u64(),
    /** Since when no player has been near; 0: somebody is. */
    aloneMicros: t.u64(),
    laneShooters: t.array(t.string()).default([]),
    /** Locked on first demand. Preserve the old duration for warnings already in progress. */
    warningS: t.u32().default(20),
  },
);
/** For everybody aboard the ship it watches, warns or fights. Stage `hunting`: it shoots at a supply ship, and
 * only a witness with both contacts hears who is attacking. */
export const ownPirateNoticeProjection = t.row("PirateNotice", {
  shipId: t.string().primaryKey(),
  name: t.string(),
  stage: t.string(),
  stageMicros: t.u64(),
  /** It opens fire then, if it warns. */
  attackMicros: t.u64(),
  /** It takes cargo from crews of this level on. */
  fromLevel: t.u32(),
  /** It only watches, because the ship is too small for it. */
  tooSmall: t.bool(),
});
