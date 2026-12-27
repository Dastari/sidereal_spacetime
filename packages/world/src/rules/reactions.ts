/**
 * Reactions of the people of a station (#879): the server side of `@sidereal/scripting/rules`.
 * Who sees whom comes from station-sight.ts, and what follows from station-watch.ts; nothing here
 * decides either again. A player who gives no reason has no row and costs no write.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import { SenderError } from "spacetimedb/server";
import type world from "../index";
import { LAW } from "@sidereal/content/contraband";
import { WEAPON_ROOMS } from "@sidereal/content/station-watch";
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import { SCENES } from "@sidereal/content/stories/scenes";
import {
  explainBehaviour,
  explanationLines,
  fillNames,
  RULE_LIMITS,
  stepBehaviour,
  type SignalId,
} from "@sidereal/scripting/rules";
import { stableStringify } from "@sidereal/sim/layout-geometry";

import { activeCharacterFor } from "../active-character";
import { isDead } from "../combat-damage";
import { readableKinds, requireDefinitionGrant } from "../content-definitions";
import { conductOf, SIGHT_BEAT_MS, type NoticeRow } from "../station-sight";
import { alarmOn } from "../station-alarm";
import { bangsOn, hears } from "../station-hearing";
import {
  stationPeople,
  stationPlaceOf,
  stationStructureOf,
} from "../station-visit";
import { securityOf, watchCaseOf } from "../station-watch";
import { runAction } from "./actions";
import {
  ruleFailed,
  ruleWorked,
  runningBehaviours,
  writeTrace,
  type Running,
} from "./definitions";
import { factsOf, nowMs, type Context } from "./facts";
import { HOUSE } from "../port-house";
import { reportOf, heardByStaff, witnesses } from "../station-witness";
import { readsSecretly } from "./knowledge";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type StateRow = NonNullable<
  ReturnType<Context["db"]["ruleState"]["id"]["find"]>
>;

const keyOf = (behaviourId: string, characterId: string) =>
  `${behaviourId}|${characterId}`;
/** A line without a countdown stays this long. */
export const LINE_MS = 6_000;
/** The time of the last look is not a row. If it is lost, the next step looks again. */
const looked = new Map<string, number>();

/** Once per world step for a station with people on it, after the Watch has looked. */
export function stepReactions(ctx: Context, stationId: string) {
  // Older test databases have no such table.
  if (!ctx.db.ruleState || !ctx.db.stationNotice) return;
  const now = nowMs(ctx),
    last = looked.get(stationId) ?? 0;
  if (now >= last && now < last + SIGHT_BEAT_MS) return;
  looked.set(stationId, now);
  const notices = new Map(
      [...ctx.db.stationNotice.by_group.filter(securityOf(stationId).id)].map(
        (n) => [n.characterId, n],
      ),
    ),
    rows = [...ctx.db.ruleState.by_station.filter(stationId)],
    noise = noiseOn(ctx, stationId, now);
  // Nobody gives a reason.
  if (!notices.size && !rows.length && !noise) return;
  const running = runningBehaviours(ctx, "station-watch");
  for (const row of rows)
    if (
      !running.some(
        ({ ref, rule }) =>
          ref === row.ref && Object.hasOwn(rule.states, row.state),
      )
    )
      ctx.db.ruleState.id.delete(row.id);
  if (!running.length) return;
  const people = new Set([
    ...notices.keys(),
    ...rows.map(({ characterId }) => characterId),
    ...(noise?.near.keys() ?? []),
  ]);
  let fires = 0;
  for (const characterId of people) {
    const signals = signalsOf(ctx, characterId, stationId, notices);
    for (const heard of (signals && noise?.near.get(characterId)) ?? [])
      signals!.add(heard);
    for (const one of running) {
      if (fires >= RULE_LIMITS.firesPerStep) return;
      const id = keyOf(one.id, characterId);
      if (!signals) {
        ctx.db.ruleState.id.delete(id);
        continue;
      }
      try {
        if (react(ctx, one, characterId, stationId, signals, notices, now)) {
          fires++;
          ruleWorked(ctx, one.ref);
        }
      } catch (e) {
        const state = ctx.db.ruleState.id.find(id)?.state;
        ctx.db.ruleState.id.delete(id);
        ruleFailed(ctx, one.ref, e, { characterId, stationId, state });
      }
    }
  }
}

/** A shot is news for this long. */
const SHOT_NEWS_MS = 1_500,
  /** The alarm is for everybody within, metres. */
  ALARM_NEAR_M = 40;
/** Who hears a shot now, and who is near an alarm. A shot is news only when somebody at a counter or a
 * post hears it too: whoever fires always hears themselves, also with a silencer. Undefined while the
 * station is quiet, which costs two looks at an index. */
function noiseOn(ctx: Context, stationId: string, now: number) {
  const fresh = bangsOn(ctx, stationId).filter(
      ({ atMs }) => now - atMs < SHOT_NEWS_MS,
    ),
    alarm = alarmOn(ctx, stationId);
  if (!fresh.length && !alarm) return undefined;
  const hear = hears(ctx, stationId),
    station = fresh.length ? stationStructureOf(ctx, stationId) : undefined,
    bangs = fresh.filter(
      (bang) => station && heardByStaff(ctx, stationId, station, bang),
    ),
    near = new Map<string, SignalId[]>();
  for (const { body, deck, x, y } of stationPeople(ctx, stationId)) {
    const at = { deck, x, y },
      signals: SignalId[] = [];
    if (bangs.some((bang) => hear(bang, at))) signals.push("shot-heard");
    if (
      alarm?.deck === deck &&
      Math.hypot(alarm.x - x, alarm.y - y) < ALARM_NEAR_M
    )
      signals.push("alarm");
    if (signals.length) near.set(body.id, signals);
  }
  return { near };
}

/** What somebody of the station knows about this person now. Undefined when they are not to be
 * bothered: gone, dead, offline, or the Watch already answers an attack of theirs. */
function signalsOf(
  ctx: Context,
  characterId: string,
  stationId: string,
  notices: ReadonlyMap<string, NoticeRow>,
): Set<SignalId> | undefined {
  const body = ctx.db.character.id.find(characterId),
    place = body?.connected ? stationPlaceOf(ctx, characterId) : undefined;
  if (!body || place?.stationId !== stationId || isDead(ctx, characterId))
    return undefined;
  const watch = watchCaseOf(ctx, characterId, stationId);
  if (watch?.attacked) return undefined;
  const notice = notices.get(characterId),
    call = notice && reportOf(ctx, stationId, characterId, notice.reason),
    known =
      !!notice &&
      !!call?.sent &&
      call.room === (place.room ?? "") &&
      (notice.seen ||
        (notice.reason === "armed" &&
          witnesses(ctx, characterId, false).length > 0));
  if (!known) return new Set(["out-of-sight"]);
  const reads: SignalId[] =
    notice.reason === "reading" && readsSecretly(ctx, characterId)
      ? ["reading-seen"]
      : [];
  const planId = place.station.plan.id,
    weaponRooms = Object.hasOwn(WEAPON_ROOMS, planId)
      ? WEAPON_ROOMS[planId]!
      : [],
    raised =
      conductOf(ctx, body, false).armed &&
      !weaponRooms.includes(place.room ?? "");
  if (!raised) return new Set(["weapon-lowered", ...reads]);
  // Nobody has to stand there unarmed while another player shoots at them.
  return new Set(
    notice.reason === "armed" && !watch?.defends ? ["weapon-seen"] : [],
  );
}

const personOf = (planId: string) => `${planId}.watch`;
/** One rule for one person at most. First everything is found out, then written. */
function react(
  ctx: Context,
  { id: behaviourId, ref, rule: behaviour }: Running<"behaviour">,
  characterId: string,
  stationId: string,
  signals: ReadonlySet<SignalId>,
  notices: ReadonlyMap<string, NoticeRow>,
  now: number,
) {
  const id = keyOf(behaviourId, characterId),
    old = ctx.db.ruleState.id.find(id) ?? undefined,
    body = ctx.db.character.id.find(characterId)!,
    personId = personOf(stationPlaceOf(ctx, characterId)!.station.plan.id),
    facts = factsOf(ctx, characterId, stationId, personId),
    step = stepBehaviour(behaviour, old, signals, facts, now);
  if (!step) {
    // Back at the start with nothing left to read.
    if (old?.state === behaviour.start && now > old.lineMs + LINE_MS)
      ctx.db.ruleState.id.delete(id);
    return false;
  }
  const why = explanationLines(
      explainBehaviour(behaviour, old, signals, facts, now),
    ).join("\n"),
    notice = notices.get(characterId);
  let next: StateRow = {
    ...(old ?? { text: "", tone: "", lineMs: 0, untilMs: 0 }),
    id,
    behaviourId,
    ref,
    characterId,
    owner: body.owner,
    stationId,
    state: step.state,
    sinceMs: now,
    speakerKind: notice?.watcherKind ?? old?.speakerKind ?? "",
    speakerId: notice?.watcherId ?? old?.speakerId ?? "",
  };
  for (const action of step.rule.do ?? [])
    if (action.do === "say")
      next = {
        ...next,
        text: fillNames(action.text, { player: body.name, speaker: LAW.name }),
        tone: action.tone,
        lineMs: now,
        untilMs: action.seconds ? now + action.seconds * 1_000 : 0,
      };
    else runAction(ctx, action, characterId, stationId, personId);
  if (old) ctx.db.ruleState.id.update(next);
  else ctx.db.ruleState.insert(next);
  writeTrace(ctx, {
    kind: "fired",
    ref,
    characterId,
    stationId,
    state: old?.state ?? behaviour.start,
    next: step.state,
    text: why,
  });
  return true;
}
/** Changing character or reconnecting does not end a visit to the port. */
const staysBarred = (row: StateRow) =>
  row.behaviourId === HOUSE && row.state !== "shout";
export function leaveReactions(
  ctx: Context,
  characterId: string,
  leftStation = false,
) {
  for (const row of [
    ...(ctx.db.ruleState?.by_character.filter(characterId) ?? []),
  ])
    if (leftStation || !staysBarred(row)) ctx.db.ruleState.id.delete(row.id);
}
export function leaveOwner(ctx: Context, owner: StateRow["owner"]) {
  for (const row of [...(ctx.db.ruleState?.by_owner.filter(owner) ?? [])])
    if (!staysBarred(row)) ctx.db.ruleState.id.delete(row.id);
}

// ----------------------------------------------------------------------- views

/** What is said to the caller. States, notes and rules stay on the server. */
export function ownReactions(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) return [];
  return [...ctx.db.ruleState.by_owner.filter(ctx.sender)]
    .filter((r) => r.characterId === own.id && r.text)
    .map((r) => ({
      id: r.behaviourId,
      speakerKind: r.speakerKind,
      speakerId: r.speakerId,
      text: r.text,
      tone: r.tone,
      lineMs: r.lineMs,
      untilMs: r.untilMs,
    }));
}
/** Rows about rules of the kinds that the caller may read in the editor. */
const readable = <R>(
  ctx: ReadContext,
  rows: Iterable<R>,
  nameOf: (row: R) => string,
) => {
  const kinds = new Set<string>(readableKinds(ctx));
  return kinds.size
    ? [...rows].filter((row) => kinds.has(nameOf(row).split(":")[0]!))
    : [];
};
export const adminRuleHealth = (ctx: ReadContext) =>
  readable(ctx, ctx.db.ruleHealth.iter(), (r) => r.definition);
export const adminRuleTraces = (ctx: ReadContext) =>
  readable(ctx, ctx.db.ruleTrace.iter(), (r) => r.ref);
const authored = [
  ...Object.entries(REACTIONS).map(([id, rule]) => ["behaviour", id, rule]),
  ...Object.entries(DIALOGUES).map(([id, rule]) => ["dialogue", id, rule]),
  ...Object.entries(QUESTS).map(([id, rule]) => ["quest", id, rule]),
  ...Object.entries(SCENES).map(([id, rule]) => ["scene", id, rule]),
] as const;
export const adminAuthoredRules = (ctx: ReadContext) =>
  readable(ctx, authored, ([kind]) => `${kind}`).map(([kind, id, rule]) => ({
    id: `${kind}:${id}`,
    kind: `${kind}`,
    payloadJson: stableStringify(rule),
  }));
/** Writes down why each rule applies to a player or not at this moment. */
export function explainRule(
  ctx: Context,
  args: { behaviourId: string; characterId: string },
) {
  requireDefinitionGrant(ctx, "behaviour", "definition.read");
  const one = runningBehaviours(ctx, "station-watch").find(
      ({ id }) => id === args.behaviourId,
    ),
    place = stationPlaceOf(ctx, args.characterId);
  if (!one) throw new SenderError("This reaction does not run");
  if (!place) throw new SenderError("This character is on no station");
  const { stationId, station } = place,
    { rule: behaviour, ref } = one,
    old =
      ctx.db.ruleState.id.find(keyOf(one.id, args.characterId)) ?? undefined,
    notices = new Map(
      [...ctx.db.stationNotice.by_group.filter(securityOf(stationId).id)].map(
        (n) => [n.characterId, n],
      ),
    ),
    signals = signalsOf(ctx, args.characterId, stationId, notices);
  for (const heard of (signals &&
    noiseOn(ctx, stationId, nowMs(ctx))?.near.get(args.characterId)) ??
    [])
    signals!.add(heard);
  const answer = explainBehaviour(
    behaviour,
    old,
    signals ?? new Set(),
    factsOf(ctx, args.characterId, stationId, personOf(station.plan.id)),
    nowMs(ctx),
  );
  writeTrace(ctx, {
    kind: "asked",
    ref,
    characterId: args.characterId,
    stationId,
    state: old?.state ?? behaviour.start,
    next: "",
    text: signals
      ? explanationLines(answer).join("\n")
      : "Nobody reacts now: offline, dead, or the Watch answers an attack",
  });
}
