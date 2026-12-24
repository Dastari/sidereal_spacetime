/**
 * Which reactions and dialogues run (#879): the authored ones, or a published definition of the same id. A
 * definition that fails several times in a row stops until another revision is published.
 */
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import {
  asBehaviour,
  asDialogue,
  dialogueFits,
  RULE_LIMITS,
  type Behaviour,
  type Dialogue,
} from "@sidereal/scripting/rules";
import {
  definitionRef,
  formatIssues,
  validateDefinition,
} from "@sidereal/sim/content-definitions";
import type { Context } from "./facts";

interface Kinds {
  behaviour: Behaviour;
  dialogue: Dialogue;
}
type Kind = keyof Kinds;
export interface Running<K extends Kind> {
  id: string;
  /** `<kind>:<id>@<revision>`; revision 0 is the authored one. */
  ref: string;
  rule: Kinds[K];
}
const authored = <K extends Kind>(
  kind: K,
  rules: Readonly<Record<string, Kinds[K]>>,
): readonly Running<K>[] =>
  Object.entries(rules).map(([id, rule]) => ({
    id,
    ref: definitionRef(kind, id, 0),
    rule,
  }));
const AUTHORED: { [K in Kind]: readonly Running<K>[] } = {
  behaviour: authored("behaviour", REACTIONS),
  dialogue: authored("dialogue", DIALOGUES),
};
const READ: { [K in Kind]: (value: object) => Kinds[K] } = {
  behaviour: asBehaviour,
  dialogue: asDialogue,
};

/** Published payloads never change, so each is read and checked once. */
const parsed = new Map<string, Kinds[Kind] | Error>();
const PARSED_KEPT = 128;
function published<K extends Kind>(
  ctx: Context,
  kind: K,
  id: string,
  ref: string,
): Kinds[K] {
  let found = parsed.get(ref);
  if (!found) {
    // An older validator may have let through what this one refuses.
    const checked = validateDefinition(
      kind,
      id,
      ctx.db.contentDefinition.definitionRef.find(ref)?.payloadJson,
    );
    found = checked.ok
      ? READ[kind](checked.value)
      : new Error(formatIssues(checked.issues));
    if (parsed.size >= PARSED_KEPT) parsed.delete(parsed.keys().next().value!);
    parsed.set(ref, found);
  }
  if (found instanceof Error) throw found;
  return found as Kinds[K];
}

/** `behaviour:<id>`, for every revision. */
const nameOf = (ref: string) => ref.slice(0, ref.lastIndexOf("@"));
const isStopped = (ctx: Context, ref: string) => {
  const row = ctx.db.ruleHealth.definition.find(nameOf(ref));
  return !!row?.stopped && row.ref === ref;
};
/** All rules of a kind that are switched on, always in the same order. */
function running<K extends Kind>(ctx: Context, kind: K): Running<K>[] {
  const all = new Map(AUTHORED[kind].map((one) => [one.id, one]));
  for (const head of ctx.db.contentDefinitionHead.by_kind.filter(kind)) {
    if (!head.currentRevision) continue;
    const id = head.definitionId,
      ref = definitionRef(kind, id, head.currentRevision);
    all.delete(id);
    if (isStopped(ctx, ref)) continue;
    try {
      all.set(id, { id, ref, rule: published(ctx, kind, id, ref) });
    } catch (e) {
      ruleFailed(ctx, ref, e);
    }
  }
  return [...all.values()]
    .filter(({ ref, rule }) => !rule.off && !isStopped(ctx, ref))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}
export const runningBehaviours = (ctx: Context, by: Behaviour["by"]) =>
  running(ctx, "behaviour")
    .filter(({ rule }) => rule.by === by)
    .slice(0, RULE_LIMITS.behaviours);
/** What this person says: their own dialogue before one for everybody there, and a published one
 * before one that ships with the game. */
export function dialogueOf(ctx: Context, personId: string) {
  let best: Running<"dialogue"> | undefined,
    fits = 0;
  for (const one of running(ctx, "dialogue")) {
    const fit = dialogueFits(one.rule, personId),
      now = fit && fit * 2 + (one.ref.endsWith("@0") ? 0 : 1);
    if (now > fits) {
      best = one;
      fits = now;
    }
  }
  return best;
}
/** The exact dialogue a talk began with. It may have been replaced since then. */
export function pinnedDialogue(ctx: Context, ref: string) {
  const own = AUTHORED.dialogue.find((one) => one.ref === ref);
  if (own) return own.rule;
  const row = ctx.db.contentDefinition.definitionRef.find(ref);
  return row && published(ctx, "dialogue", row.definitionId, ref);
}

/** Counts a failure. The step of the world goes on without this definition. */
export function ruleFailed(
  ctx: Context,
  ref: string,
  error: unknown,
  about: { characterId?: string; stationId?: string; state?: string } = {},
) {
  const definition = nameOf(ref),
    old = ctx.db.ruleHealth.definition.find(definition),
    failures = old?.ref === ref ? old.failures + 1 : 1,
    text = (error instanceof Error ? error.message : String(error)).slice(
      0,
      400,
    ),
    row = {
      definition,
      ref,
      failures,
      stopped: failures >= RULE_LIMITS.failures,
      error: text,
      atMicros: ctx.timestamp.microsSinceUnixEpoch,
    };
  if (old) ctx.db.ruleHealth.definition.update(row);
  else ctx.db.ruleHealth.insert(row);
  writeTrace(ctx, { kind: "failed", ref, next: "", text, ...about });
}
export function ruleWorked(ctx: Context, ref: string) {
  const definition = nameOf(ref);
  if (ctx.db.ruleHealth.definition.find(definition))
    ctx.db.ruleHealth.definition.delete(definition);
}

const TRACES_KEPT = 200;
export function writeTrace(
  ctx: Context,
  row: {
    kind: "fired" | "failed" | "asked";
    ref: string;
    next: string;
    text: string;
    characterId?: string;
    stationId?: string;
    state?: string;
  },
) {
  // At most `TRACES_KEPT` rows, and only when a rule fires: a few a minute.
  let first: bigint | undefined,
    last = 0n,
    count = 0;
  for (const { seq } of ctx.db.ruleTrace.iter()) {
    count++;
    if (seq > last) last = seq;
    if (first === undefined || seq < first) first = seq;
  }
  if (count >= TRACES_KEPT) ctx.db.ruleTrace.seq.delete(first!);
  ctx.db.ruleTrace.insert({
    characterId: "",
    stationId: "",
    state: "",
    ...row,
    text: row.text.slice(0, 2_000),
    seq: last + 1n,
    atMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
