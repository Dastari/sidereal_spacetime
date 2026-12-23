import {
  GUN_MARKS,
  gunSkins,
  hasGunLooks,
  PLAIN_LOOK,
  type GunLook,
} from "@sidereal/content/gun-looks";
import type { RollSource } from "@sidereal/content/item-rolls";
import { createSeededPrng } from "./salvage";

/**
 * The mark and skin of a new item. All four marks are equally likely. A found gun has its own colours or
 * those of a faction that carries it, equally likely; a crafted one has its own. A bought one looks as the
 * shop window shows it: the usual look. Drawn from the item's seed
 * with a generator of its own, so that the stats of a seed stay what they are.
 */
export function rollGunLook(
  seed: string,
  definitionId: string,
  source: RollSource,
): GunLook {
  if (source === "shop" || !hasGunLooks(definitionId)) return PLAIN_LOOK;
  const next = createSeededPrng(`${seed}\nlook`),
    pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
  return {
    mark: pick(GUN_MARKS),
    skin: source === "crafted" ? "" : pick(["", ...gunSkins(definitionId)]),
  };
}
