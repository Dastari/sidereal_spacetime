/**
 * Which reactions and dialogues run (#879): the authored ones, or a published definition of the same id. A
 * definition that fails several times in a row stops until another revision is published.
 */
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import { SCENES } from "@sidereal/content/stories/scenes";
import { TOPICS } from "@sidereal/content/stories/knowledge";
import {
  asBehaviour,
  asDialogue,
  asQuest,
  asScene,
  behaviourIssues,
  dialogueFits,
  isJobQuest,
  dialogueIssues,
  questIssues,
  readFactRef,
  RULE_LIMITS,
  sceneIssues,
  type Behaviour,
  type Dialogue,
  type KnowsId,
  type Quest,
  type Scene,
} from "@sidereal/scripting/rules";
import {
  definitionRef,
  formatIssues,
  validateDefinition,
} from "@sidereal/sim/content-definitions";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "../index";
import type { Context } from "./facts";

/** Enough for a view too. */
type Reads = Pick<ViewCtx<InferSchema<typeof world>>, "db">;

interface Kinds {
  behaviour: Behaviour;
  dialogue: Dialogue;
  quest: Quest;
  scene: Scene;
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
  quest: authored("quest", QUESTS),
  scene: authored("scene", SCENES),
};
const READ: { [K in Kind]: (value: object) => Kinds[K] } = {
  behaviour: asBehaviour,
  dialogue: asDialogue,
  quest: asQuest,
  scene: asScene,
};

/** Published payloads never change, so each is read and checked once. */
const parsed = new Map<string, Kinds[Kind] | Error>();
const PARSED_KEPT = 128;
function published<K extends Kind>(
  ctx: Reads,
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
const isStopped = (ctx: Reads, ref: string) => {
  const row = ctx.db.ruleHealth.definition.find(nameOf(ref));
  return !!row?.stopped && row.ref === ref;
};
/** All rules of a kind that are switched on, always in the same order. */
const running = <K extends Kind>(ctx: Context, kind: K) =>
  runningIn(ctx, kind, (ref, e) => ruleFailed(ctx, ref, e));
/** A view uses it without `failed`: it cannot write. */
function runningIn<K extends Kind>(
  ctx: Reads,
  kind: K,
  failed?: (ref: string, error: unknown) => void,
): Running<K>[] {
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
      failed?.(ref, e);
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
 * before one that ships with the game. Of two such, the one that is theirs alone. */
export function dialogueOf(ctx: Context, personId: string) {
  let best: Running<"dialogue"> | undefined,
    fits = 0;
  for (const one of running(ctx, "dialogue")) {
    const fit = dialogueFits(one.rule, personId),
      now =
        fit &&
        fit * 4 +
          (one.ref.endsWith("@0") ? 0 : 2) +
          (one.rule.people.length === 1 ? 1 : 0);
    if (now > fits) {
      best = one;
      fits = now;
    }
  }
  return best;
}
/** The exact rule that something began with. It may have been replaced since then. */
export function pinned<K extends Kind>(ctx: Reads, kind: K, ref: string) {
  const own = AUTHORED[kind].find((one) => one.ref === ref);
  if (own) return own.rule;
  const row = ctx.db.contentDefinition.definitionRef.find(ref);
  return row?.kind === kind
    ? published(ctx, kind, row.definitionId, ref)
    : undefined;
}
/** What every new character has from the beginning. */
export const firstQuests = (ctx: Context) =>
  running(ctx, "quest").filter(
    ({ rule }) => !isJobQuest(rule) && rule.begins === "new-character",
  );
export const runningQuest = (ctx: Context, id: string) =>
  running(ctx, "quest").find((one) => one.id === id);
export const readableQuests = (ctx: Reads) => runningIn(ctx, "quest");
export const runningQuests = (ctx: Context) => running(ctx, "quest");
export const runningScene = (ctx: Context, id: string) =>
  running(ctx, "scene").find((one) => one.id === id);
/** The quest that a job of a counter is shown as. */
export const questOfJob = (ctx: Reads, jobId: string) =>
  [...runningIn(ctx, "quest"), ...AUTHORED.quest].find(
    ({ rule }) => isJobQuest(rule) && rule.job === jobId,
  );
/** People without whom a quest or a scene cannot go on. */
export const peopleInStories = (ctx: Reads) => [
  ...runningIn(ctx, "quest").flatMap(({ rule }) =>
    [
      rule.giver,
      ...("steps" in rule ? rule.steps : []).flatMap((s) =>
        s.kind === "talk" ? [s.person] : [],
      ),
    ].map((id) => ({ id, story: `The quest ${rule.name}` })),
  ),
  ...runningIn(ctx, "scene").flatMap(({ rule }) =>
    rule.cast.map(({ person }) => ({
      id: person,
      story: `The scene ${rule.name}`,
    })),
  ),
];
/** What a definition names that nobody has written yet. Asked when it is published. */
export function linkIssues(ctx: Context, kind: string, value: object) {
  const knows: KnowsId = (of, id) => {
    if (of === "quest") {
      return (
        AUTHORED.quest.some((q) => q.id === id) ||
        !!ctx.db.contentDefinitionHead.definitionKey.find(`quest:${id}`)
          ?.currentRevision
      );
    }
    if (of === "fact") {
      const { topicId, factId } = readFactRef(id);
      return (
        Object.hasOwn(TOPICS, topicId) &&
        Object.hasOwn(TOPICS[topicId]!.facts, factId)
      );
    }
    if (of === "scene") {
      return (
        AUTHORED.scene.some((s) => s.id === id) ||
        !!ctx.db.contentDefinitionHead.definitionKey.find(`scene:${id}`)
          ?.currentRevision
      );
    }
    return true;
  };
  return kind === "dialogue"
    ? dialogueIssues(value, knows)
    : kind === "quest"
      ? questIssues(value, knows)
      : kind === "behaviour"
        ? behaviourIssues(value, knows)
        : kind === "scene"
          ? sceneIssues(value, knows)
          : [];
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

const TRACES_KEPT = 200n;
let newestTrace: bigint | undefined;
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
  const { ruleTrace } = ctx.db;
  // In a fight rules fire at every shot. The rows follow each other without a gap, so the newest and
  // their number say all, as long as this instance of the module knows the newest.
  if (
    newestTrace === undefined ||
    !ruleTrace.seq.find(newestTrace) ||
    ruleTrace.seq.find(newestTrace + 1n)
  )
    newestTrace = [...ruleTrace.iter()].reduce(
      (last, { seq }) => (seq > last ? seq : last),
      0n,
    );
  const kept = ruleTrace.count();
  if (kept >= TRACES_KEPT) ruleTrace.seq.delete(newestTrace - kept + 1n);
  ruleTrace.insert({
    characterId: "",
    stationId: "",
    state: "",
    ...row,
    text: row.text.slice(0, 2_000),
    seq: ++newestTrace,
    atMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
