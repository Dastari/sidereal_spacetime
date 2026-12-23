/**
 * Which reactions run (#879): the authored ones, or a published definition of the same id. A
 * definition that fails several times in a row stops until another revision is published.
 */
import { REACTIONS } from "@sidereal/content/stories/reactions";
import {
  asBehaviour,
  RULE_LIMITS,
  type Behaviour,
} from "@sidereal/scripting/rules";
import {
  definitionRef,
  formatIssues,
  validateDefinition,
} from "@sidereal/sim/content-definitions";
import type { Context } from "./facts";

export interface RunningBehaviour {
  id: string;
  /** `behaviour:<id>@<revision>`; revision 0 is the authored one. */
  ref: string;
  behaviour: Behaviour;
}
/** Published payloads never change, so each is read and checked once. */
const parsed = new Map<string, Behaviour | Error>();
const PARSED_KEPT = 64;
function behaviourOf(ctx: Context, id: string, ref: string) {
  let found = parsed.get(ref);
  if (!found) {
    // An older validator may have let through what this one refuses.
    const checked = validateDefinition(
      "behaviour",
      id,
      ctx.db.contentDefinition.definitionRef.find(ref)?.payloadJson,
    );
    found = checked.ok
      ? asBehaviour(checked.value)
      : new Error(formatIssues(checked.issues));
    if (parsed.size >= PARSED_KEPT) parsed.delete(parsed.keys().next().value!);
    parsed.set(ref, found);
  }
  if (found instanceof Error) throw found;
  return found;
}

const AUTHORED = new Map<string, RunningBehaviour>(
  Object.entries(REACTIONS).map(([id, behaviour]) => [
    id,
    { id, ref: definitionRef("behaviour", id, 0), behaviour },
  ]),
);
const isStopped = (ctx: Context, id: string, ref: string) => {
  const row = ctx.db.ruleHealth.behaviourId.find(id);
  return !!row?.stopped && row.ref === ref;
};
/** All reactions of one kind of speaker that are switched on, always in the same order. */
export function runningBehaviours(
  ctx: Context,
  by: Behaviour["by"],
): RunningBehaviour[] {
  const all = new Map(AUTHORED);
  for (const head of ctx.db.contentDefinitionHead.by_kind.filter("behaviour")) {
    if (!head.currentRevision) continue;
    const id = head.definitionId,
      ref = definitionRef("behaviour", id, head.currentRevision);
    all.delete(id);
    if (isStopped(ctx, id, ref)) continue;
    try {
      all.set(id, { id, ref, behaviour: behaviourOf(ctx, id, ref) });
    } catch (e) {
      ruleFailed(ctx, id, ref, e);
    }
  }
  return [...all.values()]
    .filter(
      ({ id, ref, behaviour }) =>
        behaviour.by === by && !behaviour.off && !isStopped(ctx, id, ref),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .slice(0, RULE_LIMITS.behaviours);
}

/** Counts a failure. The step of the world goes on without this definition. */
export function ruleFailed(
  ctx: Context,
  behaviourId: string,
  ref: string,
  error: unknown,
  about: { characterId?: string; stationId?: string; state?: string } = {},
) {
  const old = ctx.db.ruleHealth.behaviourId.find(behaviourId),
    failures = old?.ref === ref ? old.failures + 1 : 1,
    text = (error instanceof Error ? error.message : String(error)).slice(
      0,
      400,
    ),
    row = {
      behaviourId,
      ref,
      failures,
      stopped: failures >= RULE_LIMITS.failures,
      error: text,
      atMicros: ctx.timestamp.microsSinceUnixEpoch,
    };
  if (old) ctx.db.ruleHealth.behaviourId.update(row);
  else ctx.db.ruleHealth.insert(row);
  writeTrace(ctx, { kind: "failed", ref, next: "", text, ...about });
}
export function ruleWorked(ctx: Context, behaviourId: string) {
  if (ctx.db.ruleHealth.behaviourId.find(behaviourId))
    ctx.db.ruleHealth.behaviourId.delete(behaviourId);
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
