import {
  EXPERIENCE,
  SKILL_IDS,
  type SkillId,
} from "@sidereal/content/progression";
import type { ProgressState } from "@sidereal/canvas-ui";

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
  nowMs = Date.now(),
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
    dayBonusLeft: Math.max(0, EXPERIENCE.dailyBonus - paidToday),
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
