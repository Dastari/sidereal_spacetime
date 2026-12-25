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
  readonly editor?: EditorNote;
} & (
  | { readonly kind: "visit"; readonly place: string }
  | { readonly kind: "talk"; readonly person: string }
  | { readonly kind: "buy"; readonly item: string; readonly count: number }
  /**
   * Done as soon as `when` holds, whoever or whatever brought it about. Write `when` so that it also
   * holds for somebody who is further already: then a player may do things in any order.
   */
  | {
      readonly kind: "until";
      readonly when: Condition;
      /** Where the marker leads: `helm`, `station:<id>`, `place:<id>` or `person:<id>`. */
      readonly leads: string;
    }
  /** The last step: they are handed over with the report. */
  | { readonly kind: "bring"; readonly item: string; readonly count: number }
);
export const QUEST_STEPS = ["visit", "talk", "buy", "until", "bring"] as const;

export interface QuestReward {
  readonly credits?: number;
  readonly chits?: { readonly faction: string; readonly amount: number };
  readonly experience?: number;
  readonly items?: readonly { readonly item: string; readonly count: number }[];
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
 * the report is left. `waiting`: can be taken again later. `done`: never again.
 */
export const QUEST_STATES = [
  "locked",
  "free",
  "active",
  "ready",
  "waiting",
  "done",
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
    ? "free"
    : "locked";
}
/** Something happened that a step may wait for. */
export type QuestEvent =
  | { readonly kind: "visit"; readonly place: string }
  | { readonly kind: "talk"; readonly person: string }
  | { readonly kind: "buy"; readonly item: string; readonly count: number }
  /** Time has passed: look whether it holds now. */
  | { readonly kind: "until" };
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
  if (step.kind === "buy") {
    const bought = event as Extract<QuestEvent, { kind: "buy" }>;
    if (step.item !== bought.item) return undefined;
    const have = progress.have + bought.count;
    return have < step.count
      ? { step: progress.step, have }
      : { step: progress.step + 1, have: 0 };
  }
  const reached =
    step.kind === "visit"
      ? event.kind === "visit" && event.place === step.place
      : step.kind === "talk" &&
        event.kind === "talk" &&
        event.person === step.person;
  return reached ? { step: progress.step + 1, have: 0 } : undefined;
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
    ok: state === "free" || state === "ready",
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
