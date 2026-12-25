import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  ABILITY_RULES,
  EXPERIENCE,
  SKILL_IDS,
  type SkillId,
} from "@sidereal/content/progression";
import type { ProgressState } from "@sidereal/canvas-ui";
import { abilityOf } from "@sidereal/sim/abilities";

interface ProgressRow {
  characterId: string;
  experience: bigint;
  day: number;
  dayBonus: number;
  gainSequence: bigint;
  gainDeed: string;
  gainSkill: string;
  gainAmount: number;
}
interface SkillRow {
  skill: string;
  experience: bigint;
}
/** Accepted progress rows as the canvas reads them. Nothing here decides anything. */
export function progressState(
  characterId: string | undefined,
  rows: Iterable<ProgressRow>,
  skills: Iterable<SkillRow>,
  talents: Iterable<{ node: string }>,
  abilities: ProgressState["abilities"] = undefined,
  nowMs = Date.now(),
  prizes: Iterable<{ definitionId: string }> = [],
): ProgressState | undefined {
  const row = [...rows].find((r) => r.characterId === characterId);
  if (!row) return undefined;
  const earned: Partial<Record<SkillId, number>> = {};
  for (const { skill, experience } of skills)
    if ((SKILL_IDS as readonly string[]).includes(skill))
      earned[skill as SkillId] = Number(experience);
  const paidToday =
    row.day === Math.floor(nowMs / 86_400_000) ? row.dayBonus : 0;
  return {
    characterId: row.characterId,
    experience: Number(row.experience),
    skills: earned,
    owned: [...talents].map((t) => t.node).sort(),
    abilities,
    dayBonusLeft: Math.max(0, EXPERIENCE.dailyBonus - paidToday),
    prizes: [...prizes].map((p) => inventoryDefinition(p.definitionId).name),
    gain: row.gainSequence
      ? {
          sequence: Number(row.gainSequence),
          deed: row.gainDeed,
          skill: row.gainSkill,
          amount: row.gainAmount,
        }
      : undefined,
  };
}

interface AbilityRow {
  ability: string;
  slot: number;
  readyMicros: bigint;
  armed: boolean;
}
/**
 * Turns the accepted moment a skill is ready into one on this device's clock. A wait that begins
 * while the player looks is timed from its arrival, so a device clock that is wrong still shows the
 * true wait. Only a wait that was already there trusts the device clock.
 */
export function createAbilityClock(
  now = () => performance.now(),
  wallMicros = () => BigInt(Date.now()) * 1000n,
) {
  let character: string | undefined;
  const seen = new Map<string, { micros: bigint; readyAt: number }>();
  return {
    read(characterId: string, rows: Iterable<AbilityRow>) {
      const first = character !== characterId;
      if (first) seen.clear();
      character = characterId;
      return [...rows].map(({ ability, slot, readyMicros, armed }) => {
        let known = seen.get(ability);
        if (known?.micros !== readyMicros) {
          const most = abilityOf(ability)?.waitMs ?? 0,
            left = Number(readyMicros - wallMicros()) / 1000;
          known = {
            micros: readyMicros,
            readyAt:
              now() +
              (!readyMicros
                ? 0
                : known
                  ? most
                  : Math.max(0, Math.min(most, left))),
          };
          seen.set(ability, known);
        }
        return { id: ability, slot, armed, readyAt: known.readyAt };
      });
    },
  };
}

/** The parts of this ship that somebody aboard runs above their limits. */
export const pushedParts = (
  cues: Iterable<{ ability: string; target: string }>,
) =>
  [...cues].flatMap(({ ability, target }) =>
    ability === "push-it" && target ? target.split(",") : [],
  );
interface Offer {
  characterId: string;
  ability: string;
  target: string;
  /** Set when the server says this is offered to the player from however far. */
  name: string;
}
/** Whoever throws the player a line. */
export function lineOffer(cues: Iterable<Offer>) {
  for (const { characterId, ability, name } of cues)
    if (ability === "throw-line" && name) return { characterId, name };
  return undefined;
}
/** Whoever stands near enough, or has mastered it, and offers a map of this system. The server
 * checks it again. */
export function mapOffer(
  cues: Iterable<Offer>,
  me: { id: string; x: number; y: number },
  systemId: string | undefined,
  people: Iterable<{ id: string; name: string; x: number; y: number }>,
) {
  const near = new Map<string, string>();
  for (const { id, name, x, y } of people)
    if (
      id !== me.id &&
      Math.hypot(x - me.x, y - me.y) <= ABILITY_RULES.mapReachM
    )
      near.set(id, name);
  for (const { characterId, ability, target, name } of cues) {
    const from = name || near.get(characterId);
    if (ability === "map-swap" && target === systemId && from)
      return { characterId, name: from };
  }
  return undefined;
}
