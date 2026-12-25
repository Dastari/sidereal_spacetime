/**
 * What the skills change in rules that live elsewhere (#471): damage, walking, shields, engines.
 * This file imports none of them, so all of them can read it.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { CHARACTER_CARRY_LIMIT_KG } from "@sidereal/content/inventory";
import { SKILL_IDS, type SkillId } from "@sidereal/content/progression";
import {
  NO_EFFECTS,
  characterEffects,
  type CharacterEffects,
} from "@sidereal/sim/progression";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
type Context = ReducerCtx<InferSchema<typeof world>>;
type WriteDb = Context["db"];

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
  return characterEffects(nodes, skills);
}

/** True when the character has learned this node. */
export const hasTalent = (
  db: Partial<Pick<Db, "characterTalent">>,
  characterId: string,
  node: string,
) =>
  !!characterId &&
  !!db.characterTalent?.key.find(abilityKey(characterId, node));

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
