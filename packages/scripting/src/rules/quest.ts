/**
 * Quests (#879): what a person asks for, step by step, and what it pays. The server counts the
 * steps from things that really happened. A quest is offered, accepted and handed in within a talk.
 */
import type { EditorNote } from "./behaviour";
import { explain, holds, type Answer, type Facts } from "./evaluate";
import type { Action, Condition } from "./vocabulary";

export type QuestStep = {
  readonly id: string;
  readonly text: string;
  /** Optional condition from the shared rule system that must hold for this step to count. */
  readonly when?: Condition;
  /** Optional soundplan track id played while this step is active. */
  readonly music?: string;
  /** Optional actions run on the server when this step finishes (e.g. `play-scene`). */
  readonly do?: readonly Action[];
  /** Not named in the offer. The player reads it when they get there. */
  readonly hidden?: boolean;
  /** Where what is asked for is found: `helm`, `gun-platform`, `station:<id>`, `place:<id>`,
   * `person:<id>` or `field:<id of a person>` for the asteroid field near them. The marker leads there
   * until it is done, or until they have the thing. */
  readonly leads?: string;
  readonly editor?: EditorNote;
} & (
  | {
      readonly kind: "visit";
      readonly place: string;
      /** They have to stay this long, all in all. */
      readonly seconds?: number;
      /** Used up there, when they arrive. Without it, the step waits. */
      readonly takes?: Goods;
    }
  | {
      readonly kind: "talk";
      readonly person: string;
      /** Handed over with the first word. Without it, the step waits. */
      readonly takes?: Goods;
    }
  | { readonly kind: "buy"; readonly item: string; readonly count: number }
  | {
      readonly kind: "deed";
      readonly deed: QuestDeed;
      readonly count: number;
      /** Only of this kind, where a deed is about a thing. */
      readonly item?: string;
      /** Where it can be done, for the marker. */
      readonly place?: string;
    }
  /**
   * Done as soon as `when` holds, whoever or whatever brought it about. Write `when` so that it also
   * holds for somebody who is further already: then a player may do things in any order.
   */
  | {
      readonly kind: "until";
      readonly when: Condition;
      readonly leads: string;
      /** When this ends while the step waits, the quest goes back to its first step that is not done:
       * whoever has flown away again is told the way back. */
      readonly needs?: Condition;
    }
  /** The last step: they are handed over with the report. */
  | { readonly kind: "bring"; readonly item: string; readonly count: number }
);
export const QUEST_STEPS = [
  "visit",
  "talk",
  "buy",
  "deed",
  "until",
  "bring",
] as const;
export interface Goods {
  readonly item: string;
  readonly count: number;
}
/** What the server counts wherever it happens. */
export const QUEST_DEEDS = [
  { id: "gunnery", label: "Clears a scored drone wave or beats a pirate ship" },
  { id: "press-inside", label: "Presses a panel aboard ship" },
  { id: "press-outside", label: "Presses an exterior panel in EVA" },
  { id: "arena-drone", label: "Shoots down a drone in the arena" },
  { id: "salvage", label: "Takes a thing out of a wreck" },
  { id: "mine", label: "Cuts ore out of a rock" },
  { id: "gun-platform", label: "Destroys a gun platform" },
  { id: "pirate", label: "Beats a pirate ship" },
  { id: "batch", label: "A machine finishes a batch they ordered" },
] as const;
export type QuestDeed = (typeof QUEST_DEEDS)[number]["id"];
/** What can end a quest badly, besides the time. `caught`: a scan finds smuggled goods on them.
 * `fallen`: they go down. */
export const QUEST_FAILS = ["caught", "fallen"] as const;
export type QuestFail = (typeof QUEST_FAILS)[number];

export interface QuestReward {
  readonly credits?: number;
  readonly chits?: { readonly faction: string; readonly amount: number };
  readonly experience?: number;
  readonly items?: readonly Goods[];
}
interface QuestBase {
  readonly name: string;
  readonly about?: string;
  readonly off?: boolean;
  /** Text with links. */
  readonly summary: string;
  /** Gives it, and takes the report. */
  readonly giver: string;
  readonly level: number;
  /** Optional soundplan track id played while this quest runs (overridden by step music). */
  readonly music?: string;
}
export interface StepQuest extends QuestBase {
  /** Besides the level. */
  readonly when?: Condition;
  /** Again after this long. Without it, once for each character. */
  readonly repeatMinutes?: number;
  /** Handed to the player at the start and taken back at the end. Nobody buys them. */
  readonly gives?: readonly Goods[];
  /** From the start to the last step; what has to be brought counts until it is handed in. Later it has
   * failed. */
  readonly minutes?: number;
  readonly fails?: readonly QuestFail[];
  readonly steps: readonly QuestStep[];
  readonly reward: QuestReward;
  /** Every new character has it from the beginning; nobody needs to offer it. */
  readonly begins?: "new-character";
  /** Over with its last step, without a report. It may pay experience only: that can never fail. */
  readonly ends?: "last-step";
}
/** A job of a counter as a quest: its steps, its wait and its pay are the job's own. */
export interface JobQuest extends QuestBase {
  readonly job: string;
}
export type Quest = StepQuest | JobQuest;
export const isJobQuest = (quest: Quest): quest is JobQuest => "job" in quest;

/**
 * `locked`: not for this player yet. `free`: can be taken. `active`: steps are left. `ready`: only
 * the report is left. `waiting`: can be taken again later. `done`: never again. `failed`: the last try
 * went wrong, and it can be taken again now.
 */
export const QUEST_STATES = [
  "locked",
  "free",
  "active",
  "ready",
  "waiting",
  "done",
  "failed",
] as const;
export type QuestState = (typeof QUEST_STATES)[number];

/** What the server keeps of one quest of one player. */
export interface QuestProgress {
  readonly open: boolean;
  readonly step: number;
  /** Of the current step, where it counts something. */
  readonly have: number;
  readonly finished: number;
  readonly finishedMs: number;
  /** Why the last try went wrong, or "". */
  readonly failed?: string;
}
/** Steps that something in the world completes. Things to bring are looked at when it is handed in. */
export const countedSteps = (quest: StepQuest) =>
  quest.steps.filter(({ kind }) => kind !== "bring");
export const broughtStep = (quest: StepQuest) =>
  quest.steps.find((step) => step.kind === "bring");
/** Active music track id for a quest at `stepIndex`, or "" when none is set. */
export function questMusicOf(quest: Quest, stepIndex: number): string {
  if (isJobQuest(quest)) return quest.music ?? "";
  return quest.steps[stepIndex]?.music ?? quest.music ?? "";
}
/** Of one that was taken. */
export function openQuestState(
  quest: StepQuest,
  { step }: Pick<QuestProgress, "step">,
  itemCount: Facts["itemCount"],
  facts?: Facts,
): "active" | "ready" {
  if (step < countedSteps(quest).length) return "active";
  const brings = broughtStep(quest);
  if (!brings) return "ready";
  return itemCount(brings.item) >= brings.count &&
    (!brings.when || !facts || holds(brings.when, facts))
    ? "ready"
    : "active";
}
export function questState(
  quest: StepQuest,
  progress: QuestProgress | undefined,
  facts: Facts,
  nowMs: number,
): QuestState {
  if (progress?.open)
    return openQuestState(quest, progress, facts.itemCount, facts);
  if (progress?.finished) {
    if (!quest.repeatMinutes) return "done";
    if (nowMs < progress.finishedMs + quest.repeatMinutes * 60_000)
      return "waiting";
  }
  return facts.level() >= quest.level && holds(quest.when, facts)
    ? progress?.failed
      ? "failed"
      : "free"
    : "locked";
}
/** They can take it now, for the first time or once more. */
export const canTakeQuest = (state: QuestState) =>
  state === "free" || state === "failed";
/** Something happened that a step may wait for. */
export type QuestEvent =
  | { readonly kind: "visit"; readonly place: string }
  | { readonly kind: "talk"; readonly person: string }
  | { readonly kind: "buy"; readonly item: string; readonly count: number }
  | {
      readonly kind: "deed";
      readonly deed: QuestDeed;
      readonly count: number;
      readonly item?: string;
    }
  /** Time has passed: look whether it holds now. */
  | { readonly kind: "until" };
/** What a step counts to, or 0. */
export const stepCount = (step: QuestStep) =>
  "count" in step
    ? step.count
    : step.kind === "visit"
      ? (step.seconds ?? 0)
      : 0;
/** The progress after it, or undefined when the current step waits for something else. */
export function questStep(
  quest: StepQuest,
  progress: Pick<QuestProgress, "step" | "have">,
  event: QuestEvent,
  facts?: Facts,
): { step: number; have: number } | undefined {
  const step = countedSteps(quest)[progress.step];
  if (step?.kind !== event.kind) return undefined;
  if (step.when && facts && !holds(step.when, facts)) return undefined;
  if (step.kind === "until")
    return facts && { step: progress.step + 1, have: 0 };
  let counted = 0;
  if (step.kind === "visit" && event.kind === "visit")
    // It is asked once a second.
    counted = event.place === step.place ? 1 : 0;
  else if (step.kind === "talk" && event.kind === "talk")
    counted = event.person === step.person ? 1 : 0;
  else if (step.kind === "buy" && event.kind === "buy")
    counted = event.item === step.item ? event.count : 0;
  else if (step.kind === "deed" && event.kind === "deed")
    counted =
      event.deed === step.deed && (!step.item || step.item === event.item)
        ? event.count
        : 0;
  if (!counted) return undefined;
  const have = progress.have + counted;
  return have < stepCount(step)
    ? { step: progress.step, have }
    : { step: progress.step + 1, have: 0 };
}

/** The step a quest falls back to, because what its step needs is over. */
export function stepBack(
  quest: StepQuest,
  { step }: Pick<QuestProgress, "step">,
  facts: Facts,
): number | undefined {
  const steps = countedSteps(quest),
    now = steps[step];
  if (now?.kind !== "until" || !now.needs || holds(now.needs, facts))
    return undefined;
  const back = steps.findIndex(
    (one, i) => i < step && one.kind === "until" && !holds(one.when, facts),
  );
  return back < 0 ? undefined : back;
}

/** Why it can be taken, or not. */
export function explainQuest(
  quest: StepQuest,
  progress: QuestProgress | undefined,
  facts: Facts,
  nowMs: number,
): Answer {
  const state = questState(quest, progress, facts, nowMs),
    level = facts.level();
  return {
    ok: canTakeQuest(state) || state === "ready",
    why: `${quest.name}: ${state}`,
    parts: [
      {
        ok: level >= quest.level,
        why: `Level is ${level}, needs ${quest.level}`,
      },
      explain(quest.when, facts),
      ...(progress?.open
        ? [
            {
              ok: state === "ready",
              why: `Step ${progress.step + 1} of ${quest.steps.length}, counted ${progress.have}`,
            },
          ]
        : []),
    ],
  };
}
