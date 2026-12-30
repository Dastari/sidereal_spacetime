/**
 * What the skills change in rules that live elsewhere (#471): damage, walking, shields, engines.
 * This file imports none of them, so all of them can read it.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { CHARACTER_CARRY_LIMIT_KG } from "@sidereal/content/inventory";
import {
  SKILL_RANKS,
  SKILL_IDS,
  type SkillId,
} from "@sidereal/content/progression";
import { isJumpDrivePreCommitPhase } from "@sidereal/sim/jump-drive";
import { waitSeconds } from "@sidereal/sim/medkit-use";
import {
  NO_EFFECTS,
  characterEffects,
  type CharacterEffects,
} from "@sidereal/sim/progression";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
type Context = ReducerCtx<InferSchema<typeof world>>;
type WriteDb = Context["db"];

const CALLED = "called-shot";
export const AIR_CACHE = "air-cache";
export const BREAK_LOCK = "break-lock";
export const CONVOY = "convoy";
export const OVERCHARGE = "overcharge";
export const UMBRELLA = "umbrella";
export const EMERGENCY_RESTART = "emergency-restart";
export const CANNIBALISE = "cannibalise";
export const FIELD_BENCH = "field-bench";
export const CUSTOM_ORDER = "custom-order";
export const LAST_STAND = "last-stand";
export const NUMB = "numb";
export const RALLY = "rally-point";
export const TRIAGE = "triage-field";
export const SHIELD_PATIENT = "shield-patient";
export const SHARED_AIR = "shared-air";
export const SCOOP = "scoop";
/** No skill: somebody on a safety line is asked whether they want to be pulled aboard. */
export const BRING_ABOARD = "bring-aboard";
export const PARTING_SHOT = "parting-shot";
export const VENT_ARC = "vent-arc";
export const DRONE_FOREMAN = "drone-foreman";
/** The signs of somebody who treats another person, and of two suits joined by a hose. */
export const TREAT = "treat";
export const AIR_HOSE = "air-hose";
export const abilityKey = (characterId: string, ability: string) =>
  JSON.stringify([characterId, ability]);

/** What a character's tree and ranks change. Every place that uses an effect reads it here. */
export function effectsOf(
  db: Partial<Pick<Db, "characterTalent" | "characterSkill">>,
  characterId: string | undefined,
): CharacterEffects {
  if (!characterId || !db.characterTalent || !db.characterSkill)
    return NO_EFFECTS;
  const hasTalents =
    typeof db.characterTalent.count !== "function" ||
    db.characterTalent.count() > 0n;
  const hasSkills =
    typeof db.characterSkill.count !== "function" ||
    db.characterSkill.count() > 0n;
  if (!hasTalents && !hasSkills) return NO_EFFECTS;
  const nodes = hasTalents
    ? [...db.characterTalent.by_character.filter(characterId)].map(
        (r) => r.node,
      )
    : [];
  const skills: Partial<Record<SkillId, number>> = {};
  if (hasSkills) {
    for (const row of db.characterSkill.by_character.filter(characterId))
      if ((SKILL_IDS as readonly string[]).includes(row.skill))
        skills[row.skill as SkillId] = Number(row.experience);
  }
  if (!nodes.length && !Object.keys(skills).length) return NO_EFFECTS;
  return characterEffects(nodes, skills, SKILL_RANKS);
}

/** True when the character has learned this node. */
export const hasTalent = (
  db: Partial<Pick<Db, "characterTalent">>,
  characterId: string,
  node: string,
) =>
  !!characterId &&
  !!db.characterTalent?.key.find(abilityKey(characterId, node));

/** True while a skill that is a choice is both learned and switched on. */
export const chosen = (
  db: Partial<Pick<Db, "characterTalent" | "abilityReady">>,
  characterId: string,
  node: string,
) =>
  hasTalent(db, characterId, node) &&
  !!db.abilityReady?.characterId
    .find(characterId)
    ?.choices.split(",")
    .includes(node);

/** What this character can carry, in kilograms. Every check of a load asks here. */
export const carryLimitOf = (
  db: Parameters<typeof effectsOf>[0],
  characterId: string,
) => CHARACTER_CARRY_LIMIT_KG + effectsOf(db, characterId).carryKg;

/** When Brace ends for this character, 0 when they are not braced. */
export function bracedUntil(
  db: Partial<Pick<Db, "abilityCue">>,
  characterId: string,
  now: bigint,
) {
  const until =
    db.abilityCue?.key.find(abilityKey(characterId, "brace"))?.untilMicros ??
    0n;
  return until > now ? until : 0n;
}

/** When this sign of a character ends, 0 when it is not there. */
export function cueUntil(
  db: Partial<Pick<Db, "abilityCue">>,
  characterId: string,
  ability: string,
  now: bigint,
) {
  if (!db.abilityCue?.count()) return 0n;
  const until =
    db.abilityCue.key.find(abilityKey(characterId, ability))?.untilMicros ?? 0n;
  return until > now ? until : 0n;
}
/** Why a skill keeps somebody from using their weapon now. Nobody who looks after a healing field
 * shoots, but they may reload. */
export function handsBusy(
  db: Partial<Pick<Db, "abilityCue" | "placedGear">>,
  characterId: string,
  now: bigint,
  reload: boolean,
) {
  const again = (until: bigint) =>
      `Shoot again in ${waitSeconds(until, now)} s`,
    numb = cueUntil(db, characterId, NUMB, now),
    knee = cueUntil(db, characterId, LAST_STAND, now);
  if (numb) return `You are numb. ${again(numb)}`;
  if (cueUntil(db, characterId, FIELD_BENCH, now))
    return "Your hands are at work. Step away to stop";
  if (reload) return undefined;
  if (knee) return `You are on one knee. ${again(knee)}`;
  if (db.placedGear?.count())
    for (const gear of db.placedGear.by_character.filter(characterId))
      if (gear.kind === TRIAGE && gear.untilMicros > now)
        return `You look after the healing field. ${again(gear.untilMicros)}`;
  return undefined;
}

/** The end of the wait after dumping the heat of the main engines, or 0. */
export function ventedUntil(
  db: Partial<Pick<Db, "engineVent">>,
  shipId: string,
  now: bigint,
) {
  const until = db.engineVent?.shipId.find(shipId)?.untilMicros ?? 0n;
  return until > now ? until : 0n;
}

const NO_PARTS: ReadonlySet<string> = new Set();
/** The parts of a ship, as `mount:<id>`, that run above their limits now (Push It). */
export function pushedParts(
  db: Partial<Pick<Db, "pushedPart">>,
  shipId: string,
): ReadonlySet<string> {
  return db.pushedPart?.count()
    ? new Set([...db.pushedPart.by_ship.filter(shipId)].map((r) => r.objectId))
    : NO_PARTS;
}

/** The shield sector a ship charges first now. */
export function focusedSector(
  db: Partial<Pick<Db, "shieldFocus">>,
  shipId: string,
  now: bigint,
) {
  const row = db.shieldFocus?.shipId.find(shipId);
  return row && row.untilMicros > now ? row.sector : undefined;
}

/** Break Lock: for a moment nobody can aim a missile at this ship. */
export function lockBroken(
  db: Partial<Pick<Db, "abilityCue" | "station">>,
  shipId: string,
  now: bigint,
) {
  const pilot =
    db.abilityCue?.count() && db.station?.shipId.find(shipId)?.occupantId;
  return !!pilot && !!cueUntil(db, pilot, BREAK_LOCK, now);
}

/** Parting Shot (#1465): the jump that loads now leaves the guns their power. */
export function jumpKeepsGuns(
  db: Partial<Pick<Db, "shipJumpDrive">>,
  shipId: string,
) {
  const row = db.shipJumpDrive?.shipId.find(shipId);
  return !!row?.guns && isJumpDrivePreCommitPhase(row.phase);
}
/** Overcharge: what the guns of a ship do now. */
export const overcharged = (
  db: Partial<Pick<Db, "gunOvercharge">>,
  shipId: string,
) =>
  db.gunOvercharge?.count()
    ? db.gunOvercharge.shipId.find(shipId)?.phase
    : undefined;
/** Called Shot: the part of another ship that the pilot of this one marked. */
export function calledPart(
  db: Partial<
    Pick<Db, "abilityCue" | "station" | "shipPowerState" | "shipPowerClock">
  >,
  shipId: string,
  victimId: string,
  now: bigint,
) {
  if (!db.abilityCue?.count()) return undefined;
  const power = db.shipPowerState?.shipId.find(shipId);
  if (power ? !power.corePowered : !!db.shipPowerClock?.id.find(0))
    return undefined;
  const characterId = db.station?.shipId.find(shipId)?.occupantId;
  const cue =
    characterId && db.abilityCue.key.find(abilityKey(characterId, CALLED));
  if (!cue || cue.untilMicros <= now) return undefined;
  const [ship, objectId] = cue.target.split("|");
  return ship === victimId && objectId ? { characterId, objectId } : undefined;
}
/** The marked part broke: the mark is over, and one who mastered it may mark at once. */
export function calledPartBroke(ctx: Context, characterId: string) {
  const key = abilityKey(characterId, CALLED);
  ctx.db.abilityCue.key.delete(key);
  if (hasTalent(ctx.db, characterId, CALLED + "+"))
    ctx.db.abilityWait.key.delete(key);
}

/** A hit stops a medkit that works slowly. One set in advance waits on. */
export function stopDose(
  db: Partial<Pick<WriteDb, "slowDose" | "abilityCue">>,
  characterId: string,
) {
  const dose = db.slowDose?.characterId.find(characterId);
  if (!dose?.untilMicros) return;
  db.slowDose!.characterId.delete(characterId);
  db.abilityCue?.key.delete(abilityKey(characterId, "slow-dose"));
}

/** From now on the ability has to wait this long. */
export function setWait(
  ctx: Context,
  characterId: string,
  ability: string,
  ms: number,
) {
  const key = abilityKey(characterId, ability);
  const row = {
    key,
    characterId,
    ability,
    readyMicros:
      ctx.timestamp.microsSinceUnixEpoch + BigInt(Math.round(ms)) * 1000n,
  };
  if (ctx.db.abilityWait.key.find(key)) ctx.db.abilityWait.key.update(row);
  else ctx.db.abilityWait.insert(row);
}

/** The sign that others see, for as long as an ability works. */
export function showCue(
  ctx: Context,
  characterId: string,
  ability: string,
  ms: number,
  target = "",
) {
  const now = ctx.timestamp.microsSinceUnixEpoch,
    key = abilityKey(characterId, ability);
  const row = {
    key,
    characterId,
    ability,
    target,
    startedMicros: now,
    untilMicros: now + BigInt(Math.round(ms)) * 1000n,
  };
  if (ctx.db.abilityCue.key.find(key)) ctx.db.abilityCue.key.update(row);
  else ctx.db.abilityCue.insert(row);
}
