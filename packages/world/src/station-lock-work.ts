import { seenAtLock } from "./port-house";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { LOCK_ITEMS } from "@sidereal/content/lock-items";
import { SKILL_RANKS, EXPERIENCE } from "@sidereal/content/progression";
import { skillProgress } from "@sidereal/sim/progression";
import { lockRules as rules } from "@sidereal/content/station-panels";
import { payExperience } from "./progression";
import { investigate } from "./station-witness";
import { bangOf } from "./station-hearing";
import { raiseAlarm } from "./station-alarm";
import { stationPlace } from "./station-visit";
import { isTestCopy } from "./armoury";
import { carriedItems } from "./law-case";
import { lastingSecret } from "./lasting-secret";
import { issuePass, validPass, rememberTerminal } from "./station-lock-rights";
import { nearbyLock, type Lock } from "./station-locks";
import { isDead } from "./combat-damage";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Actor = NonNullable<ReturnType<Read["db"]["character"]["id"]["find"]>>;
type Work = NonNullable<
  ReturnType<Read["db"]["lockWork"]["characterId"]["find"]>
>;
const time = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch / 1000n);
export function engineering(ctx: Context, characterId: string) {
  return trainedRank(ctx, characterId, "engineering");
}
function trainedRank(
  ctx: Context,
  characterId: string,
  skill: "engineering" | "hacking",
) {
  for (const s of ctx.db.characterSkill?.by_character.filter(characterId) ?? [])
    if (s.skill === skill)
      return skillProgress(Number(s.experience), SKILL_RANKS).rank;
  return 0;
}
export const proficiency = (rank: number) => Math.min(1, rank / rules.expert);
const training = (ctx: Context, id: string) =>
  proficiency(engineering(ctx, id));
export const pulseWindow = (rank: number) => rules.windowMs * (1 + rank);
export const lockSteps = (grade: number) => grade + 1;
export const workDuration = (steps: number, cut: boolean, rank: number) =>
  steps * (cut ? rules.cutMs : rules.autoMs) * (1 - rank * rules.speedBonus);
export const canAlarm = (grade: number) => grade >= 3;
const cutters = ["plasma-cutter", "utility-cutter"];
const equipment = new Set([...LOCK_ITEMS.map(([id]) => id), ...cutters]);
export function ratedTool(
  id: string,
  grade: number,
  cut: boolean,
  vaultCard: boolean,
) {
  if (cut) return cutters.includes(id) && grade <= rules.cutGrade;
  return id === "bypass-tool"
    ? grade <= 2
    : id === "precision-bypass" && (grade <= 4 || vaultCard);
}
export function tickLock(work: Work, now: number) {
  if (work.phase === "signal") return now > work.due ? "miss" : "signal";
  if (now < work.due) return "wait";
  return work.action === "Bypass" ? "signal" : "finish";
}
function waitFor(ctx: Context, work: Work, rank: number) {
  const seed = lastingSecret(
    ctx.db,
    "lock-step",
    JSON.stringify([work.characterId, work.target, work.started, work.step]),
  );
  if (!seed) throw new SenderError("Lock unavailable");
  const ms =
    (rules.stepMs + (rules.jitterMs * seed[0]) / 255) *
    (1 - rank * rules.speedBonus);
  return { ...work, phase: "wait", due: time(ctx) + ms };
}
function tool(ctx: Context, actor: Actor, id: string) {
  return carriedItems(ctx.db, actor.id, () => true).find(
    (i) => i.id === id && !isTestCopy(ctx, i.id),
  );
}
function wear(ctx: Context, id: string) {
  const old = ctx.db.lockWear.itemId.find(id);
  const uses = (old?.uses ?? 0) + 1;
  if (uses > rules.uses) throw new SenderError("The tool is worn out");
  if (old) ctx.db.lockWear.itemId.update({ itemId: id, uses });
  else ctx.db.lockWear.insert({ itemId: id, uses });
}
export function lockItems(ctx: Context, actor: Actor) {
  return carriedItems(ctx.db, actor.id, (id) => equipment.has(id)).filter(
    (i) => !isTestCopy(ctx, i.id),
  );
}

export function terminalOptions(
  ctx: Context,
  actor: Actor,
  lock: Lock,
  items = lockItems(ctx, actor),
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const card = items.find((i) => {
    if (i.definitionId !== "key-card" || lock.methods === "Tools") return false;
    const row = ctx.db.accessCard?.itemId.find(i.id);
    return row?.target === lock.target && row.until > now;
  });
  // A terminal consumes one ordinary tool. Never silently spend a precision tool.
  const tool = items.find(
    (i) =>
      i.definitionId === "bypass-tool" &&
      (ctx.db.lockWear?.itemId.find(i.id)?.uses ?? 0) < rules.uses,
  );
  return { card, tool, trained: trainedRank(ctx, actor.id, "hacking") >= 4 };
}

export function releaseTerminal(
  ctx: Context,
  actor: Actor,
  lock: Lock,
  hack = false,
) {
  if (hack && !rememberTerminal(ctx, actor.id, actor.shipId, lock))
    throw new SenderError("Terminal code unavailable");
  seenAtLock(ctx, actor.id);
  bangOf(ctx, actor.id, rules.noise * (1 - training(ctx, actor.id)));
  issuePass(ctx, actor.id, lock.target, hack ? "code" : "bypass");
  payExperience(ctx, actor.id, {
    name: hack ? "Hacked terminal" : "Bypassed terminal",
    skill: "hacking",
    amount: rules.terminalXp,
    key: (hack ? "hack:" : "bypass:") + lock.target,
    everyMs: hack ? undefined : EXPERIENCE.fitPartRepeatMs,
  });
}

export function cardKit(ctx: Context, items: ReturnType<typeof lockItems>) {
  const hand = items.find(
    (i) => i.equipmentSlot === "hand" && i.definitionId === "key-card",
  );
  const old = hand && ctx.db.accessCard?.itemId.find(hand.id);
  const now = ctx.timestamp.microsSinceUnixEpoch;

  const blank = items.find(
    (i) =>
      i.definitionId === "key-card" && !ctx.db.accessCard?.itemId.find(i.id),
  );
  const copier = items.find((i) => i.definitionId === "card-copier");
  return { hand, old: old && old.until > now ? old : undefined, blank, copier };
}
export function copyCard(ctx: Context, actor: Actor) {
  const { old, blank, copier } = cardKit(ctx, lockItems(ctx, actor));
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!old) throw new SenderError("Hold a valid card");
  if (!blank || !copier)
    throw new SenderError("Carry a blank card and a card copier");
  wear(ctx, copier.id);
  const until = now + BigInt(rules.copySeconds) * 1000000n;
  ctx.db.accessCard.insert({
    ...old,
    itemId: blank.id,
    until: old.until < until ? old.until : until,
  });
}

export function startWork(
  ctx: Context,
  actor: Actor,
  lock: Lock,
  action: string,
) {
  if (lock.property || ctx.db.lockWork.characterId.find(actor.id))
    throw new SenderError("Unavailable");
  const cut = action === "Cut";
  const grade = lock.grade;
  const held = carriedItems(ctx.db, actor.id, () => true).find(
    (i) => i.equipmentSlot === "hand" && !isTestCopy(ctx, i.id),
  );
  if (
    !held ||
    !ratedTool(
      held.definitionId,
      grade,
      cut,
      lock.kind === "vault" && validPass(ctx, actor.id, lock.target) === "card",
    )
  )
    throw new SenderError(
      cut
        ? "Hold a cutter at a lighter lock"
        : "Hold a bypass tool rated for this lock",
    );
  wear(ctx, held.id);
  const started = time(ctx),
    rank = training(ctx, actor.id),
    steps = lockSteps(grade);
  const work = {
    characterId: actor.id,
    stationId: actor.shipId,
    target: lock.target,
    tool: held.id,
    started,
    action,
    step: 0,
    steps,
    phase: "wait",
    due: started + workDuration(steps, cut, rank),
  };
  ctx.db.lockWork.insert(action === "Bypass" ? waitFor(ctx, work, rank) : work);
  seenAtLock(ctx, actor.id);
  bangOf(ctx, actor.id, cut ? rules.cutNoise : rules.noise * (1 - rank));
}
function mistake(ctx: Context, actor: Actor, lock: Lock) {
  const metres = rules.mistakeNoise * (1 - training(ctx, actor.id));
  bangOf(ctx, actor.id, metres);
  const place = stationPlace(ctx, actor);
  if (
    canAlarm(lock.grade) &&
    place &&
    investigate(ctx, place.stationId, place.station, place, "lock", metres)
  )
    raiseAlarm(ctx, place.stationId, place);
  ctx.db.lockWork.characterId.delete(actor.id);
}
function done(ctx: Context, actor: Actor, work: Work) {
  if (work.action === "Cut") {
    if (!ctx.db.brokenLock.id.find(work.target))
      ctx.db.brokenLock.insert({
        id: work.target,
        sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    bangOf(ctx, actor.id, rules.cutNoise);
    const place = stationPlace(ctx, actor);
    if (place) investigate(ctx, place.stationId, place.station, place, "trace");
  } else {
    const lock = nearbyLock(ctx, actor);
    if (
      !lock ||
      lock.property ||
      (lock.methods !== undefined &&
        !["All", "Tools"].includes(lock.methods)) ||
      lock.target !== work.target ||
      lock.grade !== work.steps - 1 ||
      (lock.kind === "vault" &&
        validPass(ctx, actor.id, work.target) !== "card")
    ) {
      ctx.db.lockWork.characterId.delete(actor.id);
      return;
    }
    issuePass(
      ctx,
      actor.id,
      work.target,
      lock.kind === "vault" ? "paired" : "bypass",
    );
    payExperience(ctx, actor.id, {
      name: "Bypassed lock",
      skill: "engineering",
      amount: rules.xp,
      key: "lock:" + work.target,
      everyMs: EXPERIENCE.fitPartRepeatMs,
    });
  }
  ctx.db.lockWork.characterId.delete(actor.id);
}
export function tap(ctx: Context, actor: Actor, lock: Lock) {
  const work = ctx.db.lockWork.characterId.find(actor.id);
  if (
    !work ||
    work.action !== "Bypass" ||
    work.target !== lock.target ||
    tool(ctx, actor, work.tool)?.equipmentSlot !== "hand"
  )
    throw new SenderError("Start again");
  if (work.phase !== "signal" || time(ctx) > work.due)
    return mistake(ctx, actor, lock);
  if (work.step + 1 >= work.steps) return done(ctx, actor, work);
  ctx.db.lockWork.characterId.update(
    waitFor(ctx, { ...work, step: work.step + 1 }, training(ctx, actor.id)),
  );
}
export function stepLockWork(ctx: Context, stationId: string) {
  const jobs = ctx.db.lockWork;
  if (!jobs) return;
  for (const work of [...jobs.by_station.filter(stationId)]) {
    const actor = ctx.db.character.id.find(work.characterId);
    const lock =
      actor?.connected && actor.shipId === stationId && nearbyLock(ctx, actor);
    if (
      !actor ||
      !lock ||
      lock.target !== work.target ||
      lock.grade !== work.steps - 1 ||
      (lock.methods !== undefined &&
        !["All", "Tools"].includes(lock.methods)) ||
      (!lock.powered && work.action !== "Cut") ||
      lock.property ||
      isDead(ctx, actor.id) ||
      tool(ctx, actor, work.tool)?.equipmentSlot !== "hand"
    ) {
      jobs.characterId.delete(work.characterId);
      continue;
    }
    switch (tickLock(work, time(ctx))) {
      case "miss":
        mistake(ctx, actor, lock);
        break;
      case "finish":
        done(ctx, actor, work);
        break;
      case "signal":
        if (work.phase !== "signal")
          jobs.characterId.update({
            ...work,
            phase: "signal",
            due: time(ctx) + pulseWindow(training(ctx, actor.id)),
          });
        break;
    }
  }
}
