/**
 * What the rules of #879 keep: how far a reaction is with a player, what people remember of them,
 * and which definitions fail. All private. A player reads only the line that is said to them
 * (`own_reactions`); whoever may read reactions in the editor also sees why they fired.
 */
import { table, t } from "spacetimedb/server";

/** Only for people a reaction is busy with. Written when a rule fires, never in between. */
export const ruleState = table(
  {
    name: "rule_state",
    public: false,
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    /** `<behaviourId>|<characterId>` */
    id: t.string().primaryKey(),
    behaviourId: t.string(),
    /** The exact definition it began with. When another is published, it ends. */
    ref: t.string(),
    characterId: t.string(),
    owner: t.identity(),
    stationId: t.string(),
    state: t.string(),
    sinceMs: t.f64(),
    /** patrol | camera | keeper: who sees the player. */
    speakerKind: t.string(),
    speakerId: t.string(),
    /** The last line, with its links. "" when nothing was said yet. */
    text: t.string(),
    tone: t.string(),
    lineMs: t.f64(),
    /** End of the countdown, or 0. */
    untilMs: t.f64(),
  },
);
/** What one person remembers of one player. */
export const personNote = table(
  {
    name: "person_note",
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
    /** `<personId>|<characterId>|<key>` */
    id: t.string().primaryKey(),
    personId: t.string(),
    characterId: t.string(),
    key: t.string(),
    value: t.f64(),
    atMs: t.f64(),
  },
);
/** Only for definitions that failed. */
export const ruleHealth = table(
  { name: "rule_health", public: false },
  {
    /** `<kind>:<id>` */
    definition: t.string().primaryKey(),
    ref: t.string(),
    /** In a row. */
    failures: t.u32(),
    /** It does nothing until another revision is published. */
    stopped: t.bool(),
    error: t.string(),
    atMicros: t.u64(),
  },
);
/** The latest times that a rule fired, failed or was asked about, for whoever writes them. */
export const ruleTrace = table(
  { name: "rule_trace", public: false },
  {
    seq: t.u64().primaryKey(),
    atMicros: t.u64(),
    /** fired | failed | asked */
    kind: t.string(),
    ref: t.string(),
    characterId: t.string(),
    stationId: t.string(),
    state: t.string(),
    next: t.string(),
    /** Why, in lines. */
    text: t.string(),
  },
);
export const ownReactionProjection = t.row("OwnReaction", {
  id: t.string().primaryKey(),
  speakerKind: t.string(),
  speakerId: t.string(),
  text: t.string(),
  tone: t.string(),
  lineMs: t.f64(),
  untilMs: t.f64(),
});
/** The reactions that ship with the game, for the editor to begin from. */
export const authoredRuleProjection = t.row("AuthoredRule", {
  id: t.string().primaryKey(),
  kind: t.string(),
  payloadJson: t.string(),
});
