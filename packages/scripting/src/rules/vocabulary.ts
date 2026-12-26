/**
 * The words that reactions, dialogues and quests are written in (#879): what can be asked and what
 * can be done. Validators, the evaluator and the editor all read this list, so a word is described
 * once. Every word runs through code the server owns; nothing here is a program.
 */
import { QUEST_STATES, type QuestState } from "./quest";

export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };

/** What a value refers to. An editor picks its field from this; publishing checks that ids exist. */
export type ValueType =
  | "line" // text for players, with links (text.ts)
  | "key" // a name for a note
  | "number"
  | "choice"
  | "rooms"
  | "station"
  | "item"
  | "faction"
  | "currency"
  | "quest"
  | "scene"
  | "fact";
export interface ValueSpec {
  readonly key: string;
  readonly type: ValueType;
  readonly label: string;
  readonly required?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly options?: readonly string[];
}
export interface TermSpec {
  readonly id: string;
  readonly label: string;
  readonly about: string;
  readonly values: readonly ValueSpec[];
}
const value = (
  key: string,
  type: ValueType,
  label: string,
  more: Partial<ValueSpec> = {},
): ValueSpec => ({ key, type, label, required: true, ...more });
const MILLION = 1_000_000;
/** How far a ship is with docking. The later one includes the one before it. */
export const BERTH_STATES = ["asked", "held"] as const;
export type BerthState = (typeof BERTH_STATES)[number];
/** What a story can make of a station. */
export const STATION_CALLS = ["normal", "alert", "evacuation"] as const;
export type StationCall = (typeof STATION_CALLS)[number];
/** Places on no map until somebody finds them, or is told. */
export const HIDDEN_PLACES = ["wild-gates"] as const;
export type HiddenPlace = (typeof HIDDEN_PLACES)[number];

export const CONDITIONS = [
  {
    id: "weapon-raised",
    label: "Has a weapon raised",
    about:
      "The player aims a weapon right now. One on the belt does not count.",
    values: [],
  },
  {
    id: "in-room",
    label: "Is in a room",
    about: "The player stands in one of these rooms of the station.",
    values: [value("rooms", "rooms", "Rooms")],
  },
  {
    id: "on-station",
    label: "Is on a station",
    about: "The player stands on a deck of this station, not on a ship there.",
    values: [value("station", "station", "Station")],
  },
  {
    id: "at-helm",
    label: "Sits at the helm",
    about: "The player flies a ship right now.",
    values: [],
  },
  {
    id: "berth",
    label: "The ship has a berth",
    about:
      "The ship that the player is on. asked: traffic control has given it a berth or a place in the queue. held: the station holds it. Whoever is held has asked.",
    values: [
      value("station", "station", "Station"),
      value("state", "choice", "State", { options: BERTH_STATES }),
    ],
  },
  {
    id: "wanted",
    label: "Is wanted here",
    about: "The law of this station waits for an answer from the player.",
    values: [],
  },
  {
    id: "has-item",
    label: "Carries an item",
    about: "Worn, in the pockets or in a bag the player wears.",
    values: [
      value("item", "item", "Item"),
      value("count", "number", "At least", {
        required: false,
        min: 1,
        max: 999,
      }),
    ],
  },
  {
    id: "has-money",
    label: "Has money",
    about: "The balance of one currency.",
    values: [
      value("currency", "currency", "Currency"),
      value("atLeast", "number", "At least", { min: 1, max: MILLION * 1000 }),
    ],
  },
  {
    id: "level",
    label: "Has a level",
    about: "The level of the character.",
    values: [value("atLeast", "number", "At least", { min: 1, max: 100 })],
  },
  {
    id: "standing",
    label: "Has earned with a faction",
    about: "Chits earned from this faction in all. Spending does not lower it.",
    values: [
      value("faction", "faction", "Faction"),
      value("atLeast", "number", "At least", { min: 1, max: MILLION }),
    ],
  },
  {
    id: "at-war",
    label: "Is at war with a faction",
    about: "Either side has declared war.",
    values: [value("faction", "faction", "Faction")],
  },
  {
    id: "remembers",
    label: "Is remembered for something",
    about: "This person made a note about the player before.",
    values: [
      value("key", "key", "Note"),
      value("atLeast", "number", "At least", {
        required: false,
        min: 0,
        max: MILLION,
      }),
      value("withinMinutes", "number", "Not older than (minutes)", {
        required: false,
        min: 1,
        max: 525_600,
      }),
    ],
  },
  {
    id: "quest",
    label: "Has got this far with a quest",
    about:
      "locked: not for this player yet. free: can be taken. active: steps are left. ready: can be handed in. waiting: can be taken again later. done: never again. failed: the last try went wrong, and it can be taken again.",
    values: [
      value("quest", "quest", "Quest"),
      value("state", "choice", "State", {
        options: QUEST_STATES,
      }),
    ],
  },
  {
    id: "alarm",
    label: "There is an alarm on the station",
    about: "Somebody saw an attack or heard shots a moment ago.",
    values: [],
  },
  {
    id: "tester",
    label: "Is a tester",
    about: "This account is marked as a tester or holds developer rights.",
    values: [],
  },
  {
    id: "developer",
    label: "Has developer rights",
    about:
      "This account holds developer rights. A tester without them does not count.",
    values: [],
  },
  {
    id: "unknown-place",
    label: "Does not know a hidden place",
    about:
      "The place is in the world, and the player has neither found it nor heard where it is.",
    values: [value("place", "choice", "Place", { options: HIDDEN_PLACES })],
  },
  {
    id: "knows",
    label: "Knows a fact",
    about: "The player has read or heard it before, wherever that was.",
    values: [value("fact", "fact", "Fact")],
  },
  {
    id: "can-learn",
    label: "Can learn a fact",
    about: "It is new to the player, and it is true at this moment.",
    values: [value("fact", "fact", "Fact")],
  },
] as const satisfies readonly TermSpec[];

/** Where an action may stand. A reaction runs inside the world step, where one failure must not undo
 * everybody's step, so it may only do things that cannot fail half way: no money, no items. */
export type ActionUse = "reaction" | "request";
export interface ActionSpec extends TermSpec {
  readonly uses: readonly ActionUse[];
}
export const ACTIONS = [
  {
    id: "say",
    label: "Say a line",
    about:
      "Only this player reads it. With seconds, a countdown runs beside it.",
    uses: ["reaction"],
    values: [
      value("text", "line", "Text"),
      value("tone", "choice", "Tone", {
        options: ["calm", "warning", "danger"],
      }),
      value("seconds", "number", "Countdown (seconds)", {
        required: false,
        min: 1,
        max: 60,
      }),
    ],
  },
  {
    id: "remember",
    label: "Remember",
    about: "Makes a note about the player, or adds to it.",
    uses: ["reaction", "request"],
    values: [
      value("key", "key", "Note"),
      value("add", "number", "Add", { required: false, min: 1, max: 1000 }),
    ],
  },
  {
    id: "forget",
    label: "Forget",
    about: "Removes a note about the player.",
    uses: ["reaction", "request"],
    values: [value("key", "key", "Note")],
  },
  {
    id: "watch-warn",
    label: "Warning by the Watch",
    about:
      "The same warning that a first attack brings. Nobody shoots and nothing is taken.",
    uses: ["reaction"],
    values: [],
  },
  {
    id: "raise-alarm",
    label: "Raise the alarm",
    about:
      "For the whole station, where the player heard something. It says nothing about who it was.",
    uses: ["reaction"],
    values: [],
  },
  {
    id: "station-state",
    label: "State of the station",
    about:
      "Every panel and floor line follows: an alert leads around the room of the player, an evacuation leads everybody out, and calm ends what a story began.",
    uses: ["reaction", "request"],
    values: [
      value("level", "choice", "State", { options: STATION_CALLS }),
      value("minutes", "number", "Over after (minutes)", {
        required: false,
        ...{ min: 1, max: 60 },
      }),
    ],
  },
  {
    id: "open-shop",
    label: "Open the shop",
    about:
      "The goods of this person open, and the talk waits behind them. Only in an answer that ends it.",
    uses: ["request"],
    values: [],
  },
  {
    id: "start-quest",
    label: "Start a quest",
    about: "The player gets it, if it is free for them.",
    uses: ["request"],
    values: [value("quest", "quest", "Quest")],
  },
  {
    id: "finish-quest",
    label: "Finish a quest",
    about:
      "Takes what was asked for and pays, once. Refused while something is missing or there is no room for the reward.",
    uses: ["request"],
    values: [value("quest", "quest", "Quest")],
  },
  {
    id: "take-money",
    label: "Take money",
    about: "Refused when the player has less.",
    uses: ["request"],
    values: [
      value("currency", "currency", "Currency"),
      value("amount", "number", "Amount", { min: 1, max: MILLION }),
    ],
  },
  {
    id: "take-item",
    label: "Take items",
    about: "From the pockets and the pack. Refused when the player has fewer.",
    uses: ["request"],
    values: [
      value("item", "item", "Item"),
      value("count", "number", "How many", {
        required: false,
        min: 1,
        max: 99,
      }),
    ],
  },
  {
    id: "give-money",
    label: "Give money",
    about: "One time for each player, whatever the talk does.",
    uses: ["request"],
    values: [
      value("once", "key", "Name of this gift"),
      value("currency", "currency", "Currency"),
      value("amount", "number", "Amount", { min: 1, max: 100_000 }),
    ],
  },
  {
    id: "give-item",
    label: "Give items",
    about: "One time for each player. Refused when there is no room.",
    uses: ["request"],
    values: [
      value("once", "key", "Name of this gift"),
      value("item", "item", "Item"),
      value("count", "number", "How many", {
        required: false,
        min: 1,
        max: 99,
      }),
    ],
  },
  {
    id: "play-scene",
    label: "Play a scene",
    about:
      "Starts a short scripted scene for this player while they are safe on foot.",
    uses: ["request", "reaction"],
    values: [value("scene", "scene", "Scene")],
  },
  {
    id: "tell-place",
    label: "Tell where a hidden place is",
    about: "From now on it is on the map of the player, if it is in the world.",
    uses: ["request"],
    values: [value("place", "choice", "Place", { options: HIDDEN_PLACES })],
  },
  {
    id: "learn",
    label: "Learn a fact",
    about:
      "It goes into what the player knows, with who told it. Nothing happens if it is not true at this moment.",
    uses: ["request"],
    values: [value("fact", "fact", "Fact")],
  },
  {
    id: "stop-reading",
    label: "Stop the reading",
    about:
      "Whoever reads something that is not for visitors has to stop, and learns nothing.",
    uses: ["reaction"],
    values: [],
  },
] as const satisfies readonly ActionSpec[];

/** What the server tells a reaction about one person. */
export const SIGNALS = [
  {
    id: "weapon-seen",
    label: "A raised weapon is seen",
    about:
      "A guard, a camera or a patrol has noticed the player and sees a raised weapon, outside the rooms where weapons are fine.",
    values: [],
  },
  {
    id: "weapon-lowered",
    label: "The weapon is lowered",
    about:
      "Somebody of the station knows the player and sees no weapon raised.",
    values: [],
  },
  {
    id: "reading-seen",
    label: "Is seen reading",
    about:
      "Somebody of the station sees the player read something that is not for visitors.",
    values: [],
  },
  {
    id: "out-of-sight",
    label: "Lost from sight",
    about: "Nobody of the station has seen the player for some seconds.",
    values: [],
  },
  {
    id: "shot-heard",
    label: "A shot is heard",
    about:
      "The player and somebody of the station hear a shot, a blast or a camera that breaks, outside the rooms where people shoot anyway. Also whoever fired hears it.",
    values: [],
  },
  {
    id: "alarm",
    label: "An alarm near by",
    about:
      "The alarm of the station is on, for something on this deck within 40 metres.",
    values: [],
  },
] as const satisfies readonly TermSpec[];

export type ConditionId = (typeof CONDITIONS)[number]["id"];
export type ActionId = (typeof ACTIONS)[number]["id"];
export type SignalId = (typeof SIGNALS)[number]["id"];

export type Condition =
  | { readonly all: readonly Condition[] }
  | { readonly any: readonly Condition[] }
  | { readonly not: Condition }
  | { readonly is: "weapon-raised" }
  | { readonly is: "wanted" }
  | { readonly is: "in-room"; readonly rooms: readonly string[] }
  | { readonly is: "on-station"; readonly station: string }
  | { readonly is: "at-helm" }
  | {
      readonly is: "berth";
      readonly station: string;
      readonly state: BerthState;
    }
  | { readonly is: "has-item"; readonly item: string; readonly count?: number }
  | {
      readonly is: "has-money";
      readonly currency: string;
      readonly atLeast: number;
    }
  | { readonly is: "level"; readonly atLeast: number }
  | {
      readonly is: "standing";
      readonly faction: string;
      readonly atLeast: number;
    }
  | { readonly is: "at-war"; readonly faction: string }
  | {
      readonly is: "quest";
      readonly quest: string;
      readonly state: QuestState;
    }
  | {
      readonly is: "remembers";
      readonly key: string;
      readonly atLeast?: number;
      readonly withinMinutes?: number;
    }
  | { readonly is: "alarm" }
  | { readonly is: "tester" }
  | { readonly is: "developer" }
  | { readonly is: "unknown-place"; readonly place: HiddenPlace }
  | { readonly is: "knows"; readonly fact: string }
  | { readonly is: "can-learn"; readonly fact: string };
export type Tone = "calm" | "warning" | "danger";
export type Action =
  | {
      readonly do: "say";
      readonly text: string;
      readonly tone: Tone;
      readonly seconds?: number;
    }
  | { readonly do: "remember"; readonly key: string; readonly add?: number }
  | { readonly do: "forget"; readonly key: string }
  | { readonly do: "watch-warn" }
  | { readonly do: "raise-alarm" }
  | {
      readonly do: "station-state";
      readonly level: StationCall;
      readonly minutes?: number;
    }
  | { readonly do: "open-shop" }
  | { readonly do: "start-quest"; readonly quest: string }
  | { readonly do: "finish-quest"; readonly quest: string }
  | {
      readonly do: "take-money";
      readonly currency: string;
      readonly amount: number;
    }
  | { readonly do: "take-item"; readonly item: string; readonly count?: number }
  | {
      readonly do: "give-money";
      readonly once: string;
      readonly currency: string;
      readonly amount: number;
    }
  | {
      readonly do: "give-item";
      readonly once: string;
      readonly item: string;
      readonly count?: number;
    }
  | { readonly do: "play-scene"; readonly scene: string }
  | { readonly do: "tell-place"; readonly place: HiddenPlace }
  | { readonly do: "learn"; readonly fact: string }
  | { readonly do: "stop-reading" };

/** A definition over one of these is refused when it is published. */
export const RULE_LIMITS = {
  states: 16,
  rulesPerState: 8,
  conditions: 24,
  conditionDepth: 6,
  actions: 8,
  textLength: 600,
  rooms: 16,
  /** Longest wait of a state (ms). */
  waitMs: 3_600_000,
  /** Reactions that a station listens to. */
  behaviours: 8,
  /** Transitions in one look at a station. The rest come with the next look. */
  firesPerStep: 64,
  /** Of one dialogue. */
  people: 40,
  entries: 16,
  nodes: 64,
  choices: 8,
  choiceLength: 120,
  /** Notes one person keeps about one player. */
  notes: 16,
  /** Of one quest. */
  steps: 12,
  /** As many as a set of armour has pieces. */
  rewardItems: 8,
  /** Quests a player can have at once, and jobs among them. */
  quests: 10,
  /** Failures in a row before a definition stops. */
  failures: 3,
  /** Scripted station scene bounds (#876). */
  sceneMinDurationMs: 1_000,
  sceneMaxDurationMs: 60_000,
  sceneActors: 8,
  sceneCues: 64,
  sceneFadeMinMs: 350,
  sceneFadeMaxMs: 5_000,
  sceneFadeGapMs: 500,
  sceneCameraMaxSpeedMps: 6,
  sceneWalkMaxSpeedMps: 4.5,
} as const;
