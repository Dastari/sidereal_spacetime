/**
 * A talk with one person (#879): nodes with a text and answers. An answer has a condition, does
 * something and leads to a node or ends the talk. Nothing moves on by itself, so a talk cannot run
 * in circles without the player.
 */
import type { EditorNote } from "./behaviour";
import { explain, holds, type Answer, type Facts } from "./evaluate";
import type { Action, Condition } from "./vocabulary";

export const MOODS = [
  "neutral",
  "friendly",
  "annoyed",
  "alarmed",
  "amused",
  "worried",
] as const;
export type Mood = (typeof MOODS)[number];
export const CHOICE_KINDS = [
  "say",
  "ask",
  "quest",
  "shop",
  "pay",
  "give",
  "threat",
  "leave",
] as const;
export type ChoiceKind = (typeof CHOICE_KINDS)[number];
/** Where in a talk a page is, for a piece of music that goes along with it. */
export const CUES = [
  "greet",
  "news",
  "offer",
  "why",
  "started",
  "back",
  "thanks",
  "farewell",
] as const;
export type Cue = (typeof CUES)[number];
/** What the author may give away about an answer. */
export const HINTS = [
  "fight",
  "reward",
  "price",
  "experience",
  "ends",
] as const;
export type Hint = (typeof HINTS)[number];
/** Where an answer leads that ends the talk. */
export const TALK_END = "end";

export interface DialogueEntry {
  readonly when?: Condition;
  readonly go: string;
  /** Nothing new to say: the goods come first, and the talk waits behind them. */
  readonly quiet?: boolean;
}
export interface DialogueChoice {
  /** Stable, for the editor and for reports. The player gets a number instead. */
  readonly id: string;
  readonly kind: ChoiceKind;
  readonly text: string;
  readonly when?: Condition;
  /** Shown greyed with this reason while `when` does not hold. Without it the answer is not sent. */
  readonly locked?: string;
  readonly hint?: Hint;
  readonly hintText?: string;
  readonly do?: readonly Action[];
  readonly go: string;
}
export interface DialogueNode {
  /** What an author calls this page. Players never see it. */
  readonly title?: string;
  readonly text: string;
  readonly mood?: Mood;
  /** The part of `music` that holds while this page waits. Without it the last one goes on. */
  readonly cue?: Cue;
  /** A quest that is shown here, with its steps and its reward. */
  readonly quest?: string;
  /** Done each time the talk comes here. */
  readonly do?: readonly Action[];
  readonly choices: readonly DialogueChoice[];
  readonly editor?: EditorNote;
}
export interface Dialogue {
  readonly name: string;
  readonly about?: string;
  readonly off?: boolean;
  /** Track id of a piece that moves with the talk, phrase by phrase, in place of the room's music. */
  readonly music?: string;
  /** Ids of the people who talk like this, or `<place>.*` for everybody there without their own. */
  readonly people: readonly string[];
  /** The first one that holds opens the talk. */
  readonly entries: readonly DialogueEntry[];
  readonly nodes: Readonly<Record<string, DialogueNode>>;
}

/** The first words of a text, for a list or a small box. */
export function firstWords(text: string, max = 24): string {
  const plain = text
    // A link is read by its own words, or by the last part of what it names.
    .replace(/\{[^}]*\|([^}|]*)\}/g, "$1")
    .replace(/\{\w+:(?:[^}]*\.)?([^}]*)\}/g, (_, id: string) =>
      id.replaceAll("-", " "),
    )
    .replace(/\{[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;!?]+/, "")
    .trim()
    .replace(/^./, (letter) => letter.toUpperCase());
  if (plain.length <= max) return plain || text.trim();
  const cut = plain.slice(0, max + 1).lastIndexOf(" ");
  return `${plain.slice(0, cut > max / 2 ? cut : max).replace(/[\s,.:;]+$/, "")}…`;
}
/** A page in the words of its author: the title, or how its text begins. */
export function pageName(dialogue: Dialogue | undefined, id: string): string {
  const node = dialogue?.nodes[id];
  return node ? (node.title ?? firstWords(node.text)) : id;
}

/** Whose words are these? A name is stronger than "everybody here". 0 is nobody's. */
export const dialogueFits = (dialogue: Dialogue, personId: string) =>
  dialogue.people.includes(personId)
    ? 2
    : dialogue.people.includes(personId.slice(0, personId.indexOf(".")) + ".*")
      ? 1
      : 0;
export const openingOf = (dialogue: Dialogue, facts: Facts) =>
  dialogue.entries.find((entry) => holds(entry.when, facts));
export const opensShop = (choice: DialogueChoice) =>
  !!choice.do?.some((action) => action.do === "open-shop");

export interface OfferedChoice {
  readonly choice: DialogueChoice;
  /** Why not now. */
  readonly locked?: string;
}
/** The answers this player gets to see, in the author's order. */
export const offeredChoices = (
  node: DialogueNode,
  facts: Facts,
): OfferedChoice[] =>
  node.choices.flatMap((choice) =>
    holds(choice.when, facts)
      ? [{ choice }]
      : choice.locked
        ? [{ choice, locked: choice.locked }]
        : [],
  );

/** Which opening is taken, and why the ones before it are not. */
export function explainOpening(dialogue: Dialogue, facts: Facts): Answer {
  const parts = dialogue.entries.map((entry): Answer => ({
    ok: holds(entry.when, facts),
    why: `Opening ${entry.go}`,
    ...(entry.when && { parts: [explain(entry.when, facts)] }),
  }));
  const open = openingOf(dialogue, facts);
  return {
    ok: !!open,
    why: `${dialogue.name}: ${open ? `opens with ${open.go}${open.quiet ? ", goods first" : ""}` : "says nothing"}`,
    parts,
  };
}
/** Why each answer of a node is there, locked or hidden. */
export function explainNode(
  dialogue: Dialogue,
  id: string,
  facts: Facts,
): Answer {
  const node = dialogue.nodes[id];
  if (!node) return { ok: false, why: `No node ${id}` };
  return {
    ok: true,
    why: `${dialogue.name}: node ${id}`,
    parts: node.choices.map((choice): Answer => {
      const ok = holds(choice.when, facts);
      return {
        ok,
        why: `Answer ${choice.id}${ok ? "" : choice.locked ? ", locked" : ", hidden"}`,
        ...(choice.when && { parts: [explain(choice.when, facts)] }),
      };
    }),
  };
}
