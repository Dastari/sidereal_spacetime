/**
 * Quests of the players (#879). The server counts the steps from things that really happened, takes
 * what was asked for and pays once. A job of a counter is shown as a quest, but `character_job` stays
 * the only thing that knows about it, so both ways to take it and to be paid are one and the same.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import { Range, SenderError } from "spacetimedb/server";
import type world from "../index";
import {
  chitsOf,
  CREDITS,
  currencyInfo,
  type ChitFaction,
} from "@sidereal/content/currencies";
import { FIELD_RAW_MATERIALS } from "@sidereal/content/asteroid-fields";
import { EXPERIENCE } from "@sidereal/content/progression";
import { jobWages, stationJob } from "@sidereal/content/station-jobs";
import { HAUL_QUEST } from "@sidereal/content/station-hauls";
import { ORDER_QUEST } from "@sidereal/content/station-orders";
import {
  broughtStep,
  canTakeQuest,
  countedSteps,
  isJobQuest,
  openQuestState,
  questMusicOf,
  questState,
  questStep,
  RULE_LIMITS,
  stepBack,
  stepCount,
  type Facts,
  type Goods,
  type Quest,
  type QuestDeed,
  type QuestEvent,
  type QuestFail,
  type QuestState,
  type StepQuest,
} from "@sidereal/scripting/rules";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { uniqueModel } from "@sidereal/sim/item-rolls";
import { lentSource, QUEST_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import {
  jobOpen,
  jobReadyMicros,
  splitChits,
} from "@sidereal/sim/station-jobs";
import { activeCharacterFor, activeCharacterIdFor } from "../active-character";
import { isTestCopy } from "../armoury";
import { factionDeals } from "../faction-relations";
import { transaction } from "../inventory";
import { carriedItems, requireNoCase } from "../law-case";
import { spendItemUnit } from "../medkit-use";
import { payExperience } from "../progression";
import { markShipFlightDirty } from "../construction-flight-dirty";
import { dropStationJob, payJobTo, takeJobFor } from "../station-jobs";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "../scoped-inventory-authority";
import { openWork } from "../open-work";
import { deliver } from "../station-shops";
import { knowsStation, workVisibility } from "./work-visibility";
import { dropStationHaul, haulQuests } from "../station-hauls";
import { dropStationOrder, orderQuests } from "../station-orders";
import { stationPlaceOf } from "../station-visit";
import { changeMoney, moneyOf } from "../wallet";
import {
  firstQuests,
  pinned,
  questOfJob,
  runningQuest,
  type runningQuests,
} from "./definitions";
import { runAction } from "./actions";
import { factsOf, nowMs, type Context } from "./facts";
import { refreshStationWork } from "./work";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Pick<ReadContext, "db">;
type QuestRow = NonNullable<
  ReturnType<Context["db"]["characterQuest"]["id"]["find"]>
>;
type JobRow = NonNullable<
  ReturnType<Context["db"]["characterJob"]["id"]["find"]>
>;
type Card = NonNullable<ReturnType<typeof questCard>>;
const fail = (message: string): never => {
  throw new SenderError(message);
};
const keyOf = (questId: string, characterId: string) =>
  `${questId}|${characterId}`;
/** A name for one piece of work, where no request of the player brings one. */
const newWork = (ctx: Context) => `quest:${ctx.newUuidV4()}`;

function actorOf(ctx: Context, characterId: string) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor?.id === characterId ? actor : fail("No active character");
}
/** True when an item owns a nested container holding items or liquid. */
function holdsContents(db: Db["db"], itemId: string) {
  for (const c of db.inventoryContainer?.by_parent_item?.filter(itemId) ?? []) {
    if (c.amountLitres > 0) return true;
    for (const _ of db.inventoryItem.by_container?.filter(c.id) ?? [])
      return true;
  }
  return false;
}
/** What could be handed over. A test copy of the armoury or a non-empty container is never taken. */
const spare = (ctx: Db, characterId: string, item: string) =>
  carriedItems(ctx.db, characterId, (d) => d === item).filter(
    ({ id, equipmentSlot }) =>
      !equipmentSlot && !isTestCopy(ctx, id) && !holdsContents(ctx.db, id),
  );
const countSpare = (ctx: Db, characterId: string, item: string) =>
  spare(ctx, characterId, item).reduce((n, i) => n + (i.quantity ?? 1), 0);
const jobRows = (ctx: Db, characterId: string): JobRow[] => [
  ...(ctx.db.characterJob?.by_character.filter(characterId) ?? []),
];
const openRows = (ctx: Db, characterId: string): QuestRow[] =>
  [...(ctx.db.characterQuest?.by_character.filter(characterId) ?? [])].filter(
    (row) => row.open,
  );
/** The exact quest of a row. A quest that cannot be read any more is not there. */
function questOf(ctx: Db, ref: string): Quest | undefined {
  try {
    return pinned(ctx, "quest", ref);
  } catch {
    return undefined;
  }
}
const stepsOf = (ctx: Db, row: QuestRow): StepQuest | undefined => {
  const quest = questOf(ctx, row.ref);
  return quest && !isJobQuest(quest) ? quest : undefined;
};

function jobState(
  ctx: Context,
  characterId: string,
  stationId: string,
  jobId: string,
): QuestState {
  const rows = jobRows(ctx, characterId),
    job = stationJob(jobId),
    row = rows.find((r) => r.jobId === jobId);
  if (!job) return "locked";
  if (row?.state === "active") return "active";
  // The station that gave the job pays for it.
  if (row?.state === "done")
    return row.stationId === stationId ? "ready" : "active";
  if (
    rows.some((r) => jobOpen(r.state)) ||
    !factionDeals(ctx, characterId, job.faction)
  )
    return "locked";
  return row &&
    ctx.timestamp.microsSinceUnixEpoch < jobReadyMicros(job, row.takenMicros)
    ? "waiting"
    : "free";
}
/** How far a player is with a quest. */
export function questStateOf(
  ctx: Context,
  characterId: string,
  stationId: string,
  questId: string,
  facts: Facts,
  current?: ReturnType<typeof runningQuests>,
  visibility?: ReturnType<typeof workVisibility>,
): QuestState {
  const row =
      ctx.db.characterQuest.id.find(keyOf(questId, characterId)) ?? undefined,
    // One that is open goes on as it began, also when the quest was changed or switched off.
    begun = row?.open ? stepsOf(ctx, row) : undefined,
    quest =
      begun ??
      (current
        ? current.find(({ id }) => id === questId)
        : runningQuest(ctx, questId)
      )?.rule;
  if (!quest) return "locked";
  const access =
    visibility ??
    workVisibility(ctx, ctx.db.character.id.find(characterId)!.owner);
  if (!access.quest(quest)) return "locked";
  if (isIntroduction(questId) && !row?.open) {
    if (row?.finished) return "done";
    // Both starts share one introduction. Only a pilot who gave it up can ask
    // the local trader to start it again, even after landing at the other port.
    const place = stationPlaceOf(ctx, characterId);
    if (
      !place ||
      place.stationId !== stationId ||
      INTRODUCTIONS[
        place.station.plan.id as keyof typeof INTRODUCTIONS
      ]?.[1] !== questId ||
      !canResumeIntroduction(ctx, characterId) ||
      isJobQuest(quest)
    )
      return "locked";
  }
  return isJobQuest(quest)
    ? jobState(ctx, characterId, stationId, quest.job)
    : questState(
        quest,
        begun || !row?.open ? row : undefined,
        {
          ...facts,
          itemCount: (item) => countSpare(ctx, characterId, item),
        },
        nowMs(ctx),
      );
}

const waitsFor = (quest: StepQuest, step: number): string =>
  countedSteps(quest)[step]?.kind ?? "report";

export function startQuest(
  ctx: Context,
  characterId: string,
  stationId: string,
  questId: string,
  facts: Facts,
) {
  const actor = actorOf(ctx, characterId),
    one = runningQuest(ctx, questId) ?? fail("There is no such quest now"),
    state = questStateOf(ctx, characterId, stationId, questId, facts);
  if (!canTakeQuest(state)) fail("You cannot take this now");
  requireNoCase(ctx.db, characterId, stationId);
  const open = openWork(ctx, characterId);
  if (open >= RULE_LIMITS.quests)
    fail(`You have ${open} quests. Finish one, or give one up first`);
  const { rule } = one;
  if (isJobQuest(rule))
    return takeJobFor(ctx, actor, rule.job, stationId, newWork(ctx));
  // A restart happens at the counter. Do not send someone who just landed
  // back to the helm while waiting for the next visit check.
  let step = 0;
  if (isIntroduction(questId) && !passenger(ctx, characterId)) {
    const steps = countedSteps(rule);
    while (
      step + 1 < steps.length &&
      piloting(steps[step]) &&
      !steps[step]?.do?.length &&
      questStep(rule, { step, have: 0 }, { kind: "until" }, facts)
    )
      step++;
  }
  openQuest(ctx, characterId, questId, one.ref, rule, step);
}
function openQuest(
  ctx: Context,
  characterId: string,
  questId: string,
  ref: string,
  rule: StepQuest,
  step = 0,
) {
  const id = keyOf(questId, characterId),
    old = ctx.db.characterQuest.id.find(id),
    row: QuestRow = {
      id,
      questId,
      characterId,
      ref,
      open: true,
      step,
      have: 0,
      waits: waitsFor(rule, step),
      startedMs: nowMs(ctx),
      finished: old?.finished ?? 0,
      finishedMs: old?.finishedMs ?? 0,
      endsMicros: rule.minutes
        ? ctx.timestamp.microsSinceUnixEpoch +
          BigInt(rule.minutes) * 60_000_000n
        : 0n,
      failed: "",
      lostMs: old?.lostMs ?? 0,
      givenUp: old?.givenUp ?? false,
    };
  if (old) ctx.db.characterQuest.id.update(row);
  else ctx.db.characterQuest.insert(row);
  if (rule.gives) giveItems(ctx, characterId, rule.gives, lentSource(questId));
}

/** Uses things up outside a request of the player, so also inside the world step. */
function useUp(
  ctx: Context,
  characterId: string,
  items: readonly ReturnType<typeof carriedItems>[number][],
  reason: string,
) {
  if (!items.length) return;
  const before = legacyInventorySnapshot(ctx, characterId),
    cause = { causationId: newWork(ctx), actorId: characterId };
  for (const { id } of items) {
    // Read again: the last unit may have made its stack smaller.
    const item = ctx.db.inventoryItem.id.find(id);
    if (item) spendItemUnit(ctx, item, cause, reason);
  }
  const state = ctx.db.inventoryState.characterId.find(characterId);
  if (state)
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
  synchronizeLegacyInventory(ctx, characterId, before);
  const shipId = ctx.db.character.id.find(characterId)?.shipId;
  if (shipId) markShipFlightDirty(ctx, shipId);
}
/** Hands over what a step asks for. A parcel of the quest goes first. */
function handOver(
  ctx: Context,
  characterId: string,
  { item, count }: Goods,
  questId: string,
) {
  const lent = (id: string) =>
      ctx.db.inventoryItemPin.itemId.find(id)?.source === lentSource(questId),
    units = spare(ctx, characterId, item)
      .sort((a, b) => Number(lent(b.id)) - Number(lent(a.id)))
      .flatMap((i) => Array.from({ length: i.quantity ?? 1 }, () => i))
      .slice(0, count);
  if (units.length < count) return false;
  useUp(ctx, characterId, units, "handed-over");
  return true;
}
/** What was only lent goes back, wherever the player has put it. */
function takeBack(
  ctx: Context,
  characterId: string,
  quest: StepQuest,
  id: string,
) {
  if (!quest.gives) return;
  const source = lentSource(id);
  useUp(
    ctx,
    characterId,
    [...ctx.db.inventoryItem.by_character.filter(characterId)].filter(
      (i) => ctx.db.inventoryItemPin.itemId.find(i.id)?.source === source,
    ),
    "returned",
  );
}
function failQuest(ctx: Context, row: QuestRow, why: "time" | QuestFail) {
  ctx.db.characterQuest.id.update({
    ...row,
    open: false,
    waits: "",
    endsMicros: 0n,
    failed: why,
    lostMs: nowMs(ctx),
    givenUp: false,
  });
  const quest = stepsOf(ctx, row);
  if (quest) takeBack(ctx, row.characterId, quest, row.questId);
  refreshStationWork(ctx, row.characterId);
}
/** Something happened that some quests do not survive. */
export function questFails(ctx: Context, characterId: string, why: QuestFail) {
  for (const row of openRows(ctx, characterId))
    if (stepsOf(ctx, row)?.fails?.includes(why)) failQuest(ctx, row, why);
}
/** Once a second: quests whose time is up. */
export function stepQuestTimes(ctx: Context) {
  const due = ctx.db.characterQuest?.by_ends?.filter(
    new Range<bigint>(
      { tag: "excluded", value: 0n },
      { tag: "included", value: ctx.timestamp.microsSinceUnixEpoch },
    ),
  );
  for (const row of [...(due ?? [])]) if (row.open) failQuest(ctx, row, "time");
}

/** What a step waits for that nobody was given yet. Such a row is not open and nobody is shown it. */
const UNOPENED = "station";
/** For a character that was just made. */
export function beginFirstQuests(
  ctx: Context,
  characterId: string,
  pirate = false,
) {
  // Older fixtures run without the tables of the rules.
  if (!ctx.db.characterQuest) return;
  for (const { id: questId, ref } of firstQuests(ctx)) {
    if (questId === (pirate ? "first-job" : "port-message")) continue;
    openFirstQuest(
      ctx,
      ctx.db.characterQuest.insert({
        id: keyOf(questId, characterId),
        questId,
        characterId,
        ref,
        open: false,
        step: 0,
        have: 0,
        waits: UNOPENED,
        startedMs: nowMs(ctx),
        finished: 0,
        finishedMs: 0,
        endsMicros: 0n,
        failed: "",
        lostMs: 0,
        givenUp: false,
      }),
    );
  }
}
/** Nobody is sent to a station that is not open for them. They get the quest when it opens. */
function openFirstQuest(ctx: Context, { characterId, questId }: QuestRow) {
  const actor = ctx.db.character.id.find(characterId),
    one = runningQuest(ctx, questId);
  if (!actor || !one || isJobQuest(one.rule)) return;
  if (workVisibility(ctx, actor.owner).quest(one.rule))
    openQuest(ctx, characterId, questId, one.ref, one.rule);
}
/** An unfinished introduction can be exchanged only once, without reward. */
export function continueFirstJob(ctx: Context, characterId: string) {
  const table = ctx.db.characterQuest,
    old = table?.id.find(keyOf("port-message", characterId)),
    actor = ctx.db.character.id.find(characterId);
  if (
    !old?.open ||
    old.finished ||
    !actor ||
    table.id.find(keyOf("first-job", characterId))
  )
    return;
  const one = runningQuest(ctx, "first-job");
  if (
    !one ||
    isJobQuest(one.rule) ||
    !workVisibility(ctx, actor.owner).quest(one.rule)
  )
    return;
  table.id.update({ ...old, open: false, givenUp: true, waits: "" });
  openQuest(ctx, characterId, "first-job", one.ref, one.rule);
}

const INTRODUCTIONS = {
  keystone: ["port-message", "first-job"],
  nelcynda: ["first-job", "port-message"],
} as const;
const isIntroduction = (id: string) =>
  id === "first-job" || id === "port-message";
function canResumeIntroduction(ctx: Db, characterId: string) {
  const starts = INTRODUCTIONS.keystone.map((id) =>
    ctx.db.characterQuest.id.find(keyOf(id, characterId)),
  );
  return (
    starts.some((q) => q?.givenUp) &&
    !starts.some((q) => q?.open || q?.finished)
  );
}
/** Whoever lands somewhere else than their introduction says goes on with the one of that port, as
 * long as neither is finished. It is one introduction: only the one that ends there is paid. */
export function introduceAt(ctx: Context, characterId: string, planId: string) {
  const [from, to] = INTRODUCTIONS[planId as keyof typeof INTRODUCTIONS] ?? [];
  if (!from || !to) return;
  const table = ctx.db.characterQuest,
    old = table?.id.find(keyOf(from, characterId)),
    other = table?.id.find(keyOf(to, characterId)),
    actor = ctx.db.character.id.find(characterId);
  if (!old?.open || old.finished || other?.open || other?.finished || !actor)
    return;
  const one = runningQuest(ctx, to);
  if (
    !one ||
    isJobQuest(one.rule) ||
    !workVisibility(ctx, actor.owner).quest(one.rule)
  )
    return;
  table.id.update({ ...old, open: false, givenUp: true, waits: "" });
  openQuest(ctx, characterId, to, one.ref, one.rule);
}

/** A passenger neither flies the host ship nor loses their own progress to its berth. */
const passenger = (ctx: Db, characterId: string) =>
  ctx.db.constructionPassengerVisit?.characterId.find(characterId);
const piloting = (step: StepQuest["steps"][number] | undefined) =>
  step?.kind === "until" &&
  (step.leads === "helm" || step.leads?.startsWith("station:"));

/** Something happened that a step may wait for. True when a quest went on. */
export function questEvent(
  ctx: Context,
  characterId: string,
  event: QuestEvent,
) {
  let moved = false;
  for (const row of openRows(ctx, characterId)) {
    if (row.waits !== event.kind) continue;
    const quest = stepsOf(ctx, row),
      step = quest && countedSteps(quest)[row.step];
    if (piloting(step) && passenger(ctx, characterId)) continue;
    const facts =
        quest && step?.when
          ? factsOf(
              ctx,
              characterId,
              stationPlaceOf(ctx, characterId)?.stationId ?? "",
              quest.giver,
            )
          : undefined,
      next = quest && questStep(quest, row, event, facts),
      takes = step && "takes" in step && !row.have ? step.takes : undefined;
    if (next && (!takes || handOver(ctx, characterId, takes, row.questId))) {
      moved = true;
      const waits = waitsFor(quest, next.step);
      if (waits === "report" && quest.ends === "last-step")
        endWithoutReport(ctx, { ...row, ...next }, quest);
      else
        ctx.db.characterQuest.id.update({
          ...row,
          ...next,
          waits,
          // The clock is for the work, not for the way back to who pays.
          ...(waits === "report" && !broughtStep(quest) && { endsMicros: 0n }),
        });
      if (next.step > row.step && step?.do?.length) {
        const stationId = stationPlaceOf(ctx, characterId)?.stationId ?? "";
        for (const action of step.do) {
          runAction(ctx, action, characterId, stationId, quest.giver);
        }
      }
    }
  }
  if (moved) refreshStationWork(ctx, characterId);
  return moved;
}
/** The player did something that quests count, wherever it happened. */
export const questDeed = (
  ctx: Context,
  characterId: string,
  deed: QuestDeed,
  count = 1,
  item?: string,
) =>
  questEvent(ctx, characterId, {
    kind: "deed",
    deed,
    count,
    ...(item && { item }),
  });
/** Its pay is experience only, so nothing here can refuse (the validator sees to it). */
function endWithoutReport(ctx: Context, row: QuestRow, quest: StepQuest) {
  ctx.db.characterQuest.id.update({
    ...row,
    open: false,
    waits: "",
    finished: row.finished + 1,
    finishedMs: nowMs(ctx),
    endsMicros: 0n,
  });
  takeBack(ctx, row.characterId, quest, row.questId);
  payQuestExperience(ctx, row, quest);
}
function payQuestExperience(
  ctx: Context,
  { characterId, questId }: QuestRow,
  { name, reward, repeatMinutes }: StepQuest,
) {
  if (reward.experience)
    payExperience(ctx, characterId, {
      name,
      skill: "exploration",
      way: "quests",
      amount: reward.experience,
      key: `quest:${questId}`,
      // Work that comes again counts towards the hourly limit; the rest pays one time.
      ...(repeatMinutes ? { everyMs: 1 } : {}),
    });
}
/** What a step needs is over, as when the ship has left its berth again. */
function questsGoBack(ctx: Context, characterId: string) {
  for (const row of openRows(ctx, characterId)) {
    const quest = row.waits === "until" ? stepsOf(ctx, row) : undefined,
      now = quest && countedSteps(quest)[row.step];
    if (!quest || now?.kind !== "until" || !now.needs) continue;
    if (piloting(now) && passenger(ctx, characterId)) continue;
    const step = stepBack(
      quest,
      row,
      factsOf(
        ctx,
        characterId,
        stationPlaceOf(ctx, characterId)?.stationId ?? "",
        quest.giver,
      ),
    );
    if (step !== undefined)
      ctx.db.characterQuest.id.update({
        ...row,
        step,
        have: 0,
        waits: waitsFor(quest, step),
      });
  }
}
/** Once a second: what somebody was asked to bring about, and the rooms they were asked to go to. */
export function stepQuestVisits(ctx: Context) {
  for (const row of [
    ...(ctx.db.characterQuest?.by_waits.filter(UNOPENED) ?? []),
  ])
    if (ctx.db.character.id.find(row.characterId)?.connected)
      openFirstQuest(ctx, row);
  const until = new Set(
    [...(ctx.db.characterQuest?.by_waits.filter("until") ?? [])].map(
      (row) => row.characterId,
    ),
  );
  for (const characterId of until) {
    if (!ctx.db.character.id.find(characterId)?.connected) continue;
    questsGoBack(ctx, characterId);
    // Whoever is further already passes several steps at once.
    for (let n = 0; n < RULE_LIMITS.steps; n++)
      if (!questEvent(ctx, characterId, { kind: "until" })) break;
  }
  const seen = new Set<string>();
  for (const { characterId } of [
    ...(ctx.db.characterQuest?.by_waits.filter("visit") ?? []),
  ]) {
    if (seen.has(characterId)) continue;
    seen.add(characterId);
    if (!ctx.db.character.id.find(characterId)?.connected) continue;
    const place = stationPlaceOf(ctx, characterId);
    if (place?.room)
      questEvent(ctx, characterId, {
        kind: "visit",
        place: `${place.station.plan.id}.${place.room}`,
      });
  }
}

const revisionOf = (ctx: Context, characterId: string) =>
  ctx.db.inventoryState.characterId.find(characterId)?.revision ??
  fail("Claim starter equipment first");
export function takeItems(
  ctx: Context,
  characterId: string,
  item: string,
  count: number,
) {
  actorOf(ctx, characterId);
  if (countSpare(ctx, characterId, item) < count)
    fail("You do not have enough of that with you");
  transaction(
    ctx,
    {
      expectedRevision: revisionOf(ctx, characterId),
      operationId: newWork(ctx),
    },
    "quest-take",
    [item, count],
    (a) => {
      for (let left = count; left > 0; left--)
        spendItemUnit(
          ctx,
          // Read again: the last unit may have ended a stack.
          spare(ctx, characterId, item)[0] ?? fail("You do not have that"),
          { causationId: a.causationId!, actorId: characterId },
          "handed-over",
        );
    },
  );
}
export function giveItems(
  ctx: Context,
  characterId: string,
  items: readonly Goods[],
  itemSource: string = QUEST_ITEM_SOURCE,
  /** What a quest pays is as good as the quest; what somebody hands over is plain. */
  questLevel?: number,
) {
  actorOf(ctx, characterId);
  const work = newWork(ctx);
  for (const [n, { item, count }] of items.entries()) {
    const unique = !!uniqueModel(item);
    // A Unique comes once for a character, wherever the first one came from.
    if (unique && ctx.db.uniqueGrant.id.find(`${characterId}|${item}`))
      continue;
    transaction(
      ctx,
      {
        expectedRevision: revisionOf(ctx, characterId),
        operationId: `${work}-${n}`,
      },
      "quest-give",
      [item, count],
      (a) =>
        void deliver(
          ctx,
          a,
          {
            definitionId: item,
            quality: questLevel ? undefined : "common",
            level: questLevel ?? 1,
          },
          unique ? 1 : count,
          `${work}-${n}`,
          false,
          {
            itemSource,
            rollSource: "found",
            reason: "quest",
            unique,
          },
        ),
    );
  }
}
/** Chits over the limit of the wallet are paid in credits, as for a job. */
export function giveMoney(
  ctx: Context,
  characterId: string,
  currencyId: string,
  amount: number,
  why: { reason: string; operationId: string; ref: string },
) {
  const actor = actorOf(ctx, characterId),
    currency = currencyInfo(currencyId)?.id ?? fail("Unknown currency"),
    due = BigInt(amount);
  if (currency === CREDITS)
    return void changeMoney(ctx, actor, { ...why, currency, delta: due });
  const { chits, credits } = splitChits(
    due,
    moneyOf(ctx.db, characterId, currency).balance,
  );
  if (credits)
    changeMoney(ctx, actor, { ...why, currency: CREDITS, delta: credits });
  changeMoney(ctx, actor, { ...why, currency, delta: chits, earned: due });
}
export function takeMoney(
  ctx: Context,
  characterId: string,
  currencyId: string,
  amount: number,
  ref: string,
) {
  changeMoney(ctx, actorOf(ctx, characterId), {
    currency: currencyInfo(currencyId)?.id ?? fail("Unknown currency"),
    delta: -BigInt(amount),
    reason: "talk",
    operationId: newWork(ctx),
    ref,
  });
}
/** Runs `give` for the first request only. The row stays for good. */
export function giveOnce(
  ctx: Context,
  id: string,
  characterId: string,
  text: string,
  give: () => void,
) {
  if (ctx.db.ruleReceipt.id.find(id)) return;
  ctx.db.ruleReceipt.insert({
    id,
    characterId,
    text,
    atMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
  give();
}

/** Hand it in. Everything or nothing: a refusal takes back the whole request. */
export function finishQuest(
  ctx: Context,
  characterId: string,
  stationId: string,
  questId: string,
  facts: Facts,
) {
  const actor = actorOf(ctx, characterId);
  if (questStateOf(ctx, characterId, stationId, questId, facts) !== "ready")
    fail("This is not finished");
  requireNoCase(ctx.db, characterId, stationId);
  const row = ctx.db.characterQuest.id.find(keyOf(questId, characterId)),
    quest = row?.open ? stepsOf(ctx, row) : undefined;
  if (!row || !quest) {
    const job = runningQuest(ctx, questId)?.rule;
    return job && isJobQuest(job)
      ? payJobTo(ctx, actor, job.job, stationId, newWork(ctx))
      : fail("This is not finished");
  }
  const run = row.finished + 1;
  // First the quest, then the pay: together or not at all.
  ctx.db.characterQuest.id.update({
    ...row,
    open: false,
    waits: "",
    finished: run,
    finishedMs: nowMs(ctx),
    endsMicros: 0n,
  });
  takeBack(ctx, characterId, quest, questId);
  const brings = broughtStep(quest),
    { credits, chits, items } = quest.reward,
    why = {
      reason: "quest",
      operationId: `quest:${questId}:${run}`,
      ref: questId,
    };
  if (brings) takeItems(ctx, characterId, brings.item, brings.count);
  if (items)
    try {
      giveItems(ctx, characterId, items, undefined, quest.level);
    } catch (error) {
      if (!/^No room/.test((error as Error).message)) throw error;
      const squares = items.reduce((sum, { item, count }) => {
        const d = inventoryDefinition(item);
        return sum + d.width * d.height * Math.ceil(count / (d.maxStack ?? 1));
      }, 0);
      fail(
        `No room in your bag. The reward takes ${squares} ${squares === 1 ? "square" : "squares"}`,
      );
    }
  if (credits) giveMoney(ctx, characterId, CREDITS, credits, why);
  if (chits)
    giveMoney(
      ctx,
      characterId,
      chitsOf(chits.faction as ChitFaction),
      chits.amount,
      why,
    );
  payQuestExperience(ctx, row, quest);
}
/** From anywhere. What was done for it is lost, and it can be taken again. */
export function abandonQuest(ctx: Context, { questId }: { questId: string }) {
  const own =
    activeCharacterFor(ctx.db, ctx.sender) ?? fail("No active character");
  if (questId.startsWith(ORDER_QUEST))
    return dropStationOrder(ctx, own.id, questId.slice(ORDER_QUEST.length));
  if (questId.startsWith(HAUL_QUEST))
    return dropStationHaul(ctx, own.id, questId.slice(HAUL_QUEST.length));
  const row = ctx.db.characterQuest.id.find(keyOf(questId, own.id));
  if (row?.open || row?.failed) {
    ctx.db.characterQuest.id.update({
      ...row,
      open: false,
      waits: "",
      endsMicros: 0n,
      failed: "",
      // One that failed was over before it was put away.
      ...(row.open && { lostMs: nowMs(ctx), givenUp: true }),
    });
    const quest = stepsOf(ctx, row);
    if (quest) takeBack(ctx, own.id, quest, questId);
    return refreshStationWork(ctx, own.id);
  }
  const quest = runningQuest(ctx, questId)?.rule;
  if (quest && isJobQuest(quest))
    return dropStationJob(ctx, { jobId: quest.job });
  // Allow abandoning a running job even if its quest wrapper was retired or switched off.
  const openJob = jobRows(ctx, own.id).find(
    (j) =>
      jobOpen(j.state) &&
      (j.jobId === questId || questOfJob(ctx, j.jobId)?.id === questId),
  );
  if (openJob) return dropStationJob(ctx, { jobId: openJob.jobId });
  fail("You have no such quest");
}

/** Remove all character-bound rule and quest rows (for character removal). */
export function removeCharacterRuleData(
  ctx: Pick<Context, "db">,
  characterId: string,
) {
  for (const row of [
    ...(ctx.db.characterQuest?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.characterQuest.id.delete(row.id);
  for (const row of [
    ...(ctx.db.personNote?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.personNote.id.delete(row.id);
  for (const row of [
    ...(ctx.db.ruleReceipt?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.ruleReceipt.id.delete(row.id);
  for (const row of [
    ...(ctx.db.ruleState?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.ruleState.id.delete(row.id);
  for (const row of [
    ...(ctx.db.characterStationMap?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.characterStationMap.key.delete(row.key);
  for (const row of [
    ...(ctx.db.characterFact?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.characterFact.id.delete(row.id);
  for (const row of [
    ...(ctx.db.characterLead?.by_character.filter(characterId) ?? []),
  ])
    ctx.db.characterLead.id.delete(row.id);
  ctx.db.activeReading?.characterId.delete(characterId);
  ctx.db.activeHearing?.characterId.delete(characterId);
  ctx.db.activeDialogue?.characterId.delete(characterId);
  ctx.db.stationWork?.characterId.delete(characterId);
}

// ----------------------------------------------------------------------- views

/** What it is and what it pays, in the words of the player. */
function questCard(questId: string, quest: Quest) {
  const job = isJobQuest(quest) ? stationJob(quest.job) : undefined;
  if (isJobQuest(quest) && !job) return undefined;
  const wages = job && jobWages(job),
    pay = isJobQuest(quest)
      ? {
          credits: wages!.credits,
          chits: { faction: job!.faction as string, amount: wages!.chits },
          experience: EXPERIENCE.patrol,
        }
      : quest.reward;
  return {
    questId,
    name: quest.name,
    summary: quest.summary,
    giver: quest.giver,
    level: quest.level,
    reward: {
      credits: pay.credits ?? 0,
      chitsOf: pay.chits?.faction ?? "",
      chits: pay.chits?.amount ?? 0,
      experience: ("experience" in pay && pay.experience) || 0,
      items: [...(("items" in pay && pay.items) || [])],
    },
  };
}
const REPORT = "Report back";
/** The card of an offer. A step that is a surprise is not in it. */
export function questOfferOf(ctx: ReadContext, ref: string) {
  const quest = ref ? questOf(ctx, ref) : undefined,
    card =
      quest &&
      questCard(ref.slice("quest:".length, ref.lastIndexOf("@")), quest);
  if (!quest || !card || !workVisibility(ctx, ctx.sender).quest(quest))
    return undefined;
  const job = isJobQuest(quest) ? stationJob(quest.job)! : undefined;
  return {
    ...card,
    steps: isJobQuest(quest)
      ? [job!.text]
      : [
          ...quest.steps
            .filter(
              (s) =>
                !s.hidden && !(isIntroduction(card.questId) && piloting(s)),
            )
            .map((s) => s.text),
          ...(broughtStep(quest) ? [] : [REPORT]),
        ],
    repeatMinutes: isJobQuest(quest)
      ? Math.ceil(job!.waitMs / 60_000)
      : (quest.repeatMinutes ?? 0),
  };
}
const leadsTo = (
  quest: StepQuest,
  step: number,
  ready: boolean,
  has: (item: string) => number,
) => {
  const now = quest.steps[step];
  // Without the thing there is nothing to do at the place itself.
  if (
    now?.leads &&
    !ready &&
    !("takes" in now && now.takes && has(now.takes.item) >= now.takes.count)
  )
    return now.leads;
  // What they have cut lies in the crate of their ship: not back to the rocks for it.
  if (
    now?.kind === "bring" &&
    quest.steps.some(
      (s, i) =>
        i < step &&
        s.kind === "deed" &&
        s.deed === "mine" &&
        s.item === now.item,
    )
  )
    return `person:${quest.giver}`;
  // Back to its giver only with all of it. Rock is cut in the field near
  // them; the rest may come from anywhere.
  if (
    (now?.kind === "bring" && !ready) ||
    (now?.kind === "deed" && now.deed === "mine")
  )
    return (FIELD_RAW_MATERIALS as readonly string[]).includes(now.item ?? "")
      ? `field:${quest.giver}`
      : "";
  return now?.kind === "visit"
    ? `place:${now.place}`
    : now?.kind === "talk"
      ? `person:${now.person}`
      : now?.kind === "until"
        ? now.leads
        : now?.kind === "buy"
          ? ""
          : now?.kind === "deed"
            ? now.place
              ? `place:${now.place}`
              : ""
            : `person:${quest.giver}`;
};
function stepRow(ctx: Db, row: QuestRow, aboard?: string) {
  const quest = stepsOf(ctx, row),
    card: Card | undefined = quest && questCard(row.questId, quest);
  if (!quest || !card) return [];
  const has = (item: string) => countSpare(ctx, row.characterId, item),
    state = openQuestState(quest, row, has),
    over = !row.open && !row.failed,
    paused = row.open && piloting(quest.steps[row.step]) && aboard;
  // A purchase can go to the ship. Only carried goods can be handed over,
  // once, at the start of this step. Never inspect a distant crate.
  const current = quest.steps[row.step];
  const need =
    row.open && !row.have && current && "takes" in current && current.takes;
  const fetchItem =
    need &&
    quest.steps
      .slice(0, row.step)
      .some(
        (earlier) => earlier.kind === "buy" && earlier.item === need.item,
      ) &&
    has(need.item) < need.count
      ? need.item
      : undefined;
  const steps = quest.steps.slice(0, row.step + 1).map((step, i) => {
    const of = stepCount(step),
      done = i < row.step;
    return {
      text: done
        ? step.text
        : paused ||
          (fetchItem
            ? `Put the ${inventoryDefinition(fetchItem).name.toLowerCase()} in your bag. Check your ship’s crate.`
            : step.text),
      done,
      of,
      have: done
        ? of
        : step.kind === "bring"
          ? Math.min(of, has(step.item))
          : row.have,
    };
  });
  return [
    {
      ...card,
      state: row.open ? state : row.failed ? "failed" : "done",
      startedMicros: BigInt(Math.floor(row.startedMs * 1000)),
      endsMicros: row.endsMicros,
      failed: row.failed,
      steps:
        steps.length <= row.step && !over
          ? [...steps, { text: REPORT, done: false, have: 0, of: 0 }]
          : steps,
      leadsTo:
        over || paused || fetchItem
          ? ""
          : leadsTo(quest, row.step, state === "ready", has),
      music: over ? "" : questMusicOf(quest, row.step),
    },
  ];
}
/** It ended without a report. The player is told so, because a quest may also just be hidden. */
const endedByItself = (ctx: Db, row: QuestRow) =>
  !row.open &&
  row.finished > 0 &&
  row.finishedMs >= row.startedMs &&
  !!stepsOf(ctx, row)?.ends;
/** Everything the caller has taken, with the steps up to the one they are at. */
export function ownQuests(ctx: ReadContext) {
  const own = activeCharacterFor(ctx.db, ctx.sender);
  if (!own) return [];
  const visibility = workVisibility(ctx, own.owner);
  const jobs = jobRows(ctx, own.id).filter((r) => jobOpen(r.state));
  const visit = passenger(ctx, own.id);
  const source = visit && ctx.db.ship.id.find(visit.sourceShipId);
  const name = source?.owner.isEqual(own.owner) ? source.name : undefined;
  const aboard = visit
    ? `Goes on aboard ${name?.toUpperCase() || "your own ship"}`
    : undefined;
  return [
    ...[...(ctx.db.characterQuest?.by_character.filter(own.id) ?? [])]
      // One that failed stays until it is taken again or put away.
      .filter((row) => row.open || row.failed || endedByItself(ctx, row))
      .filter((row) => {
        const quest = stepsOf(ctx, row);
        // The station may have been closed for them since they were given it.
        return !!quest && visibility.quest(quest);
      })
      .flatMap((row) => stepRow(ctx, row, aboard)),
    ...jobs.flatMap((row) => {
      const one = questOfJob(ctx, row.jobId),
        card =
          one &&
          knowsStation(ctx, ctx.sender, row.stationId) &&
          visibility.quest(one.rule) &&
          questCard(one.id, one.rule),
        job = stationJob(row.jobId),
        of = row.route.length / 2 - 1,
        done = row.state === "done";
      return card && job
        ? [
            {
              ...card,
              state: done ? "ready" : "active",
              steps: [
                {
                  text: !done && aboard ? aboard : job.step,
                  done,
                  have: row.pointsDone,
                  of,
                },
                ...(done
                  ? [{ text: REPORT, done: false, have: 0, of: 0 }]
                  : []),
              ],
              // From the helm on, the marker of the patrol itself leads.
              leadsTo: done ? `person:${card.giver}` : aboard ? "" : "helm",
              music: questMusicOf(one.rule, 0),
              startedMicros: row.takenMicros,
              endsMicros: 0n,
              failed: "",
            },
          ]
        : [];
    }),
    ...orderQuests(ctx),
    ...haulQuests(ctx).map((haul) =>
      aboard && haul.state === "active"
        ? {
            ...haul,
            leadsTo: "",
            steps: haul.steps.map((step) => ({ ...step, text: aboard })),
          }
        : haul,
    ),
  ];
}

/** What the caller has finished, failed or given up, the latest first. One that is open again, or
 * failed and still in the list, is not here. */
export function ownQuestPast(ctx: ReadContext) {
  const own = activeCharacterIdFor(ctx.db, ctx.sender);
  if (!own) return [];
  const visibility = workVisibility(ctx, ctx.sender);
  const micros = (ms: number) => BigInt(Math.floor(ms * 1000)),
    past = [...(ctx.db.characterQuest?.by_character.filter(own) ?? [])]
      .filter((row) => !row.open && !row.failed && (row.finished || row.lostMs))
      .flatMap((row) => {
        const quest = stepsOf(ctx, row),
          card = quest && questCard(row.questId, quest),
          lost = row.lostMs > row.finishedMs;
        if (!quest || !card || !visibility.quest(quest)) return [];
        return [
          {
            ...card,
            state: !lost ? "done" : row.givenUp ? "given-up" : "failed",
            endedMicros: micros(lost ? row.lostMs : row.finishedMs),
            times: row.finished,
            againMicros: !row.finished
              ? BigInt(
                  isIntroduction(row.questId)
                    ? canResumeIntroduction(ctx, own)
                    : quest.begins !== "new-character",
                )
              : quest.repeatMinutes
                ? micros(row.finishedMs + quest.repeatMinutes * 60_000)
                : 0n,
          },
        ];
      }),
    jobs = jobRows(ctx, own)
      .filter((row) => !jobOpen(row.state))
      .flatMap((row) => {
        const one = questOfJob(ctx, row.jobId),
          card =
            one &&
            knowsStation(ctx, ctx.sender, row.stationId) &&
            visibility.quest(one.rule) &&
            questCard(one.id, one.rule),
          job = stationJob(row.jobId);
        return card && job
          ? [
              {
                ...card,
                state: row.state === "paid" ? "done" : "given-up",
                endedMicros: BigInt(row.updatedMicros),
                times: row.paidCount,
                againMicros: BigInt(jobReadyMicros(job, row.takenMicros)),
              },
            ]
          : [];
      });
  return [...past, ...jobs].sort((a, b) =>
    a.endedMicros < b.endedMicros ? 1 : -1,
  );
}
