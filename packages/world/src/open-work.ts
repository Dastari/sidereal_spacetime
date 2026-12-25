/** Everything a player has taken on and not finished, of whatever kind: it all stands in one log with
 * one limit (`RULE_LIMITS.quests`). */
import { jobOpen } from "@sidereal/sim/station-jobs";
import type { Context } from "./rules/facts";

export function openWork({ db }: Pick<Context, "db">, characterId: string) {
  let open = 0;
  // Older fixtures run without some of these tables.
  for (const row of db.characterQuest?.by_character.filter(characterId) ?? [])
    if (row.open) open++;
  for (const row of db.characterJob?.by_character.filter(characterId) ?? [])
    if (jobOpen(row.state)) open++;
  for (const row of db.stationOrder?.by_character.filter(characterId) ?? [])
    if (row.state === "taken") open++;
  for (const row of db.stationHaul?.by_character.filter(characterId) ?? [])
    if (row.state === "taken") open++;
  return open;
}
