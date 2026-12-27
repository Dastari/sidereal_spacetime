import { ARSENAL_KITS } from "@sidereal/content/crew-arsenal";
import { isFleetDrop } from "@sidereal/content/station-shops";
import { SALVAGE } from "@sidereal/content/economy-private";
import { rollModel } from "@sidereal/content/roll-models";
import { createSeededPrng } from "@sidereal/sim/salvage";

// The only computer warships with a personal gear roll today. Never infer
// allegiance from a player's hull, paint, or the identity of the last attacker.
const issue: Readonly<Record<string, string>> = { riftjack: "scrapjack" };
/** The base's crew share a run of misses. Roll only in an existing gear slot.
 * The same wreck gives one item to the group regardless of its size. */
export function factionGear(
  theme: string,
  level: number,
  misses: number,
  seed: string,
) {
  const family = Object.hasOwn(issue, theme) && issue[theme];
  if (!family) return;
  const next = createSeededPrng(seed + ":issue");
  if (next() >= SALVAGE.issue && misses + 1 < SALVAGE.guarantee)
    return { misses: misses + 1 };
  const pieces = ARSENAL_KITS[`arsenal-${family}-rare`]?.filter(isFleetDrop);
  if (!pieces?.length) return;
  const itemId = pieces[Math.floor(next() * pieces.length)]!;
  const model = rollModel(itemId);
  if (!model) return;
  return {
    misses: 0,
    itemId,
    level: Math.max(level, model.firstLevel),
    quality:
      next() < Math.min(1, level * SALVAGE.elite)
        ? ("epic" as const)
        : ("rare" as const),
  };
}
