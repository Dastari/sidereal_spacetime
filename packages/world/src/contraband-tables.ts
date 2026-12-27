import { table, t } from "spacetimedb/server";

/**
 * Contraband and the law about it (#718). Every table is private. A player gets
 * their own effect, their own open case, and what the hidden place right beside
 * them offers; never a scan that found nothing.
 */
const byOwner = [
  {
    accessor: "by_owner",
    algorithm: "btree" as const,
    columns: ["owner"] as ["owner"],
  },
];

/** A substance at work. Moments, not a countdown: logging out changes nothing. */
export const substanceState = table(
  { name: "substance_state", public: false },
  {
    characterId: t.string().primaryKey(),
    substanceId: t.string(),
    strength: t.f64(),
    startedMicros: t.u64(),
    boostUntilMicros: t.u64(),
    comedownFromMicros: t.u64(),
    comedownUntilMicros: t.u64(),
  },
);
/** The latest scan of one kind that found nothing. The same goods, or fewer, are
 * not looked for again until it is old. */
export const scanPass = table(
  { name: "scan_pass", public: false },
  {
    /** `character|kind`. */
    id: t.string().primaryKey(),
    load: t.u32(),
    atMicros: t.u64(),
  },
);
/** How often the law of a faction caught a character. */
export const lawRecord = table(
  { name: "law_record", public: false },
  {
    /** `faction|character`. */
    id: t.string().primaryKey(),
    characterId: t.string(),
    factionId: t.string(),
    finds: t.u32(),
    lastFindMicros: t.u64(),
  },
);
/** A find that is not settled yet. Kept through death, logging out and restarts. */
export const lawCase = table(
  {
    name: "law_case",
    public: false,
    indexes: [
      ...byOwner,
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    factionId: t.string(),
    /** open | waiting | served */
    stage: t.string(),
    /** What was found: [definition, count][]. */
    goodsJson: t.string(),
    value: t.u32(),
    finds: t.u32(),
    fine: t.u32(),
    waitMs: t.u32(),
    waitLeftMs: t.u32(),
    /** Up to when the wait is counted. */
    countedMicros: t.u64(),
    openedMicros: t.u64(),
    itemsJson: t.string().default(""),
  },
);
/** How many of a good a character traded at a hidden place on one day. */
export const contrabandDemand = table(
  { name: "contraband_demand", public: false },
  {
    /** `character|contact|definition`. */
    id: t.string().primaryKey(),
    day: t.u32(),
    traded: t.u32(),
  },
);
/** The hidden place a character stands at. Written by the world step only while
 * they are right beside it. */
export const contrabandReach = table(
  { name: "contraband_reach", public: false, indexes: byOwner },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    contactId: t.string(),
    /** Offers as the player may see them. */
    offersJson: t.string(),
  },
);

export const ownSubstanceProjection = t.row("OwnSubstanceRow", {
  characterId: t.string().primaryKey(),
  substanceId: t.string(),
  strength: t.f64(),
  startedMicros: t.u64(),
  boostUntilMicros: t.u64(),
  comedownFromMicros: t.u64(),
  comedownUntilMicros: t.u64(),
});
export const ownLawCaseProjection = t.row("OwnLawCaseRow", {
  characterId: t.string().primaryKey(),
  stationId: t.string(),
  factionId: t.string(),
  stage: t.string(),
  goodsJson: t.string(),
  value: t.u32(),
  finds: t.u32(),
  fine: t.u32(),
  waitMs: t.u32(),
  waitLeftMs: t.u32(),
});
export const ownContrabandOfferProjection = t.row("OwnContrabandOfferRow", {
  definitionId: t.string().primaryKey(),
  /** The words on the thing that is not what it seems. */
  place: t.string(),
  /** The place sells it; otherwise it buys it. */
  sells: t.bool(),
  price: t.u32(),
  /** How many more of them today. */
  left: t.u32(),
});
