/**
 * What the characters know (#1783). All private: a player gets only what their own character has read or
 * heard, as it was at that moment. A fact brings no news of a place, and an area does not move.
 */
import { table, t } from "spacetimedb/server";

const byCharacter = {
  accessor: "by_character",
  algorithm: "btree",
  columns: ["characterId"],
} as const;
const byStation = {
  accessor: "by_station",
  algorithm: "btree",
  columns: ["stationId"],
} as const;

export const characterFact = table(
  { name: "character_fact", public: false, indexes: [byCharacter] },
  {
    /** `<characterId>|<topic>.<fact>` */
    id: t.string().primaryKey(),
    characterId: t.string(),
    /** `<topic>.<fact>` */
    fact: t.string(),
    /** As it was told. */
    text: t.string(),
    /** rumour | likely | certain */
    sure: t.string(),
    /** screen | terminal | note | pad | talk | heard | seen, and which one it was. */
    sourceKind: t.string(),
    sourceId: t.string(),
    /** In words, such as "Briefing screen, Ready room, Keystone". */
    source: t.string(),
    learnedMicros: t.u64(),
  },
);
export const characterLead = table(
  {
    name: "character_lead",
    public: false,
    indexes: [
      byCharacter,
      { accessor: "by_state", algorithm: "btree", columns: ["state"] },
    ],
  },
  {
    /** `<characterId>|<topic>` */
    id: t.string().primaryKey(),
    characterId: t.string(),
    topic: t.string(),
    /** open | found | gone | crossed */
    state: t.string(),
    systemId: t.string(),
    /** The middle of the area is chosen by chance. It is not the place. */
    x: t.f64(),
    y: t.f64(),
    radiusM: t.f64(),
    /** How often it has become smaller. */
    step: t.u32(),
    changedMicros: t.u64(),
  },
);
/** Somebody stands in front of something and reads. Gone when they walk away. */
export const activeReading = table(
  { name: "active_reading", public: false, indexes: [byStation] },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    /** The piece of furniture. */
    piece: t.string(),
    /** reading | read | caught */
    state: t.string(),
    startedMicros: t.u64(),
    readyMicros: t.u64(),
    /** Empty until it is read. */
    text: t.string(),
    /** What a wall screen draws, as JSON, or "". */
    briefing: t.string(),
    /** What it has told: `<topic>.<fact>`. */
    facts: t.array(t.string()),
  },
);
/** Somebody stands near two people who talk. Everybody there hears the same line. */
export const activeHearing = table(
  { name: "active_hearing", public: false, indexes: [byStation] },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    talk: t.string(),
    startedMicros: t.u64(),
    /** The line that is said now. */
    line: t.u32(),
    /** From the first line on: only then they know what it was about. */
    whole: t.bool(),
  },
);

export const ownKnowledgeProjection = t.row("OwnKnowledgeRow", {
  /** `<topic>.<fact>` */
  fact: t.string().primaryKey(),
  topic: t.string(),
  topicName: t.string(),
  topicKind: t.string(),
  text: t.string(),
  sure: t.string(),
  sourceKind: t.string(),
  source: t.string(),
  learnedMicros: t.u64(),
  /** Things may be different after some hours. */
  changes: t.bool(),
});
export const ownLeadProjection = t.row("OwnLeadRow", {
  topic: t.string().primaryKey(),
  name: t.string(),
  kind: t.string(),
  state: t.string(),
  text: t.string(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  radiusM: t.f64(),
  /** One more fact makes the area smaller. */
  smaller: t.bool(),
  changedMicros: t.u64(),
});
export const ownReadingProjection = t.row("OwnReadingRow", {
  piece: t.string().primaryKey(),
  state: t.string(),
  startedMicros: t.u64(),
  readyMicros: t.u64(),
  text: t.string(),
  briefing: t.string(),
  facts: t.array(t.string()),
});
export const ownHearingProjection = t.row("OwnHearingRow", {
  talk: t.string().primaryKey(),
  npcId: t.string(),
  text: t.string(),
  line: t.u32(),
  lines: t.u32(),
  whole: t.bool(),
});
