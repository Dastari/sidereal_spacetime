/**
 * The words that reactions, dialogues and quests are written in (#879): what can be asked and what
 * can be done. Validators, the evaluator and the editor all read this list, so a word is described
 * once. Every word runs through code the server owns; nothing here is a program.
 */
export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };

/** What a value refers to. An editor picks its field from this; publishing checks that ids exist. */
export type ValueType =
  | "line" // text for players, with links (text.ts)
  | "key" // a name for a note
  | "number"
  | "choice"
  | "rooms"
  | "item"
  | "faction"
  | "currency";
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
    id: "open-shop",
    label: "Open the shop",
    about:
      "The goods of this person open, and the talk waits behind them. Only in an answer that ends it.",
    uses: ["request"],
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
    id: "out-of-sight",
    label: "Lost from sight",
    about: "Nobody of the station has seen the player for some seconds.",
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
      readonly is: "remembers";
      readonly key: string;
      readonly atLeast?: number;
      readonly withinMinutes?: number;
    };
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
  | { readonly do: "open-shop" };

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
  /** Failures in a row before a definition stops. */
  failures: 3,
} as const;
