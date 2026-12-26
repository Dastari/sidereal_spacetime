/**
 * What the rules of #879 keep: how far a reaction is with a player, what people remember of them,
 * the talk they are in, and which definitions fail. All private. A player reads only the line that is said to them
 * (`own_reactions`); whoever may read reactions in the editor also sees why they fired.
 */
import { table, t } from "spacetimedb/server";

const choice = {
  /** Counts the answers that are shown, so a hidden one leaves no gap. */
  n: t.u32(),
  kind: t.string(),
  text: t.string(),
  /** Why it cannot be chosen now, or "". */
  locked: t.string(),
  hint: t.string(),
  hintText: t.string(),
};
const talkChoice = t.object("TalkChoiceRow", choice);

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
const reward = t.object("QuestRewardRow", {
  credits: t.u32(),
  /** Faction and number, or "" and 0. */
  chitsOf: t.string(),
  chits: t.u32(),
  experience: t.u32(),
  items: t.array(
    t.object("QuestItemRow", { item: t.string(), count: t.u32() }),
  ),
});
const quest = {
  questId: t.string(),
  name: t.string(),
  summary: t.string(),
  giver: t.string(),
  level: t.u32(),
  reward,
};
export const questOffer = t.object("QuestOfferRow", {
  ...quest,
  steps: t.array(t.string()),
  /** 0: once. */
  repeatMinutes: t.u32(),
});
/** One talk of one player. It ends with the row. */
export const activeDialogue = table(
  {
    name: "active_dialogue",
    public: false,
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    npcId: t.string(),
    /** The exact dialogue it began with. */
    ref: t.string(),
    node: t.string(),
    /** New with every node: an answer to an older one is refused. */
    serial: t.u64(),
    startedMicros: t.u64(),
    text: t.string(),
    mood: t.string(),
    choices: t.array(talkChoice),
    /** The author's names of these answers, in the same order. */
    choiceIds: t.array(t.string()),
    /** The goods of this person are in front now, and this node waits behind them. */
    shop: t.bool(),
    /** The exact quest that is shown in this node, or "". */
    offer: t.string().default(""),
  },
);
export const ownDialogueProjection = t.row("OwnDialogueRow", {
  npcId: t.string().primaryKey(),
  startedMicros: t.u64(),
  serial: t.u64(),
  text: t.string(),
  mood: t.string(),
  choices: t.array(talkChoice),
  shop: t.bool(),
  offer: t.option(questOffer),
  /** Track id of the piece that goes along with this talk, or "". */
  music: t.string(),
  /** The part of it that holds while this page waits, or "" to go on with the last one. */
  cue: t.string(),
});
/** A quest that a player has or had. Jobs of a counter are not here: `character_job` keeps them. */
export const characterQuest = table(
  {
    name: "character_quest",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      { accessor: "by_waits", algorithm: "btree", columns: ["waits"] },
      { accessor: "by_ends", algorithm: "btree", columns: ["endsMicros"] },
    ],
  },
  {
    /** `<questId>|<characterId>` */
    id: t.string().primaryKey(),
    questId: t.string(),
    characterId: t.string(),
    /** The exact quest it began with. */
    ref: t.string(),
    open: t.bool(),
    step: t.u32(),
    /** Counted of the current step. */
    have: t.u32(),
    /** What the current step waits for: visit, talk, buy, deed, report, or "" when it is not open.
     * "station": a first quest that is given once its station opens for them. */
    waits: t.string(),
    startedMs: t.f64(),
    /** How often it was paid, and when last. */
    finished: t.u32(),
    finishedMs: t.f64(),
    /** When its time is up, or 0. */
    endsMicros: t.u64().default(0n),
    /** Why the last try went wrong: time | caught | fallen, or "". */
    failed: t.string().default(""),
    /** When a try last ended without its pay, or 0, and whether it failed or was given up. The log of
     * what is over shows it, also after it was put away. */
    lostMs: t.f64().default(0),
    givenUp: t.bool().default(false),
  },
);
/** One row for each gift of a talk, for good. The pay of a quest needs none: `character_quest` counts it. */
export const ruleReceipt = table(
  {
    name: "rule_receipt",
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
    /** `<personId>|<characterId>|<name of the gift>` */
    id: t.string().primaryKey(),
    characterId: t.string(),
    /** What was given, in words. */
    text: t.string(),
    atMicros: t.u64(),
  },
);
const step = t.object("QuestStepRow", {
  text: t.string(),
  done: t.bool(),
  have: t.u32(),
  /** 0 when it counts nothing. */
  of: t.u32(),
});
export const ownQuestProjection = t.row("OwnQuest", {
  ...quest,
  questId: t.string().primaryKey(),
  /** active | ready | failed, and done for one that ended by itself. One that is hidden has no row. */
  state: t.string(),
  /** Up to the one the player is at. */
  steps: t.array(step),
  /** `place:<id>` or `person:<id>` of the current step, or "". */
  leadsTo: t.string(),
  /** Optional soundplan track id for the current step or quest, or "". */
  music: t.string(),
  startedMicros: t.u64(),
  /** When its time is up, or 0. */
  endsMicros: t.u64(),
  /** Why it failed: time | caught | fallen, or "". */
  failed: t.string(),
});
/** What is over (#1782), one row for each quest however often it was done. */
export const ownQuestPastProjection = t.row("OwnQuestPastRow", {
  ...quest,
  questId: t.string().primaryKey(),
  /** done | failed | given-up: how the last try ended. */
  state: t.string(),
  endedMicros: t.u64(),
  /** How often it was paid. */
  times: t.u32(),
  /** From when on it can be taken again. 0: never. 1: now. */
  againMicros: t.u64(),
});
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
const stationWorkEntry = t.object("StationWorkEntry", {
  npcId: t.string(),
  /** The name of the quest. */
  name: t.string(),
  /** The player can report it here. */
  ready: t.bool(),
});
/** Who on the station has work for a player, or waits for their report (#879). One row for each player
 * on a station, written only when it changes. */
export const stationWork = table(
  {
    name: "station_work",
    public: false,
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    people: t.array(stationWorkEntry),
    /** Who asks for goods (#1438), or can have those of the player now. */
    orders: t.array(stationWorkEntry).default([]),
  },
);
export const ownStationWorkProjection = t.row("OwnStationWorkRow", {
  id: t.string().primaryKey(),
  npcId: t.string(),
  name: t.string(),
  ready: t.bool(),
  /** Goods for the shop, not a quest: the counter takes it, no talk. */
  order: t.bool(),
});
/** One active scripted scene for one player (#876). Private; only that player sees their own row. */
export const activeScene = table(
  {
    name: "active_scene",
    public: false,
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    /** Unique per playback so finishing or skipping runs `onEnd` at most once. */
    playId: t.string(),
    stationId: t.string(),
    sceneId: t.string(),
    /** Exact pinned scene revision (`scene:<id>@<rev>`). */
    ref: t.string(),
    /** NPC/Watch context used when running `onEnd` actions like `remember`. */
    personId: t.string(),
    /** Resolved scene JSON for this player, with server-only `onEnd` stripped. */
    payloadJson: t.string(),
    startedMicros: t.u64(),
    durationMs: t.u32(),
  },
);
export const ownSceneProjection = t.row("OwnSceneRow", {
  playId: t.string().primaryKey(),
  sceneId: t.string(),
  stationId: t.string(),
  payloadJson: t.string(),
  startedMicros: t.u64(),
  durationMs: t.u32(),
});
