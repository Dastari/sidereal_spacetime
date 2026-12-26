import type { BlueprintSizeClassId } from "@sidereal/content/construction-grammar";

/**
 * How long ships last under the guns of ships and stations. One set of numbers for every ship, so that
 * the figures of the single weapons stay what they are. The hull itself is `ARMOUR_HP.hull`. Two equal
 * ships decide a fight in 40 to 90 seconds, within the minute of rounds that their guns hold: measure
 * again with `scripts/fight-length` after a change.
 */
export const SHIP_FIGHT = {
  /** What a hit takes from a shield, as a share of its figure. The shield holds back as much as ever. */
  shieldShare: 0.5,
  /** What reaches a part or a machine behind the hull, as a share, after its armour. */
  partShare: 0.5,
  /** The helm, the computer and each reactor lose at most their whole health in this time, under any
   * fire (s): somebody who keeps still in front of a far larger ship can turn away as well. */
  vitalS: 20,
  /** The most of its full health that one hit takes from such a part, however long ago the last was. */
  vitalHit: 0.25,
};

/** How thick the plates of a size class are, against each other. */
const PLATES: Record<BlueprintSizeClassId, number> = {
  XS: 1,
  S: 1,
  M: 1.4,
  L: 2,
  XL: 3,
  XXL: 4,
};
/** What of a hit gets into the hull of a larger ship, as a share. Guns do not become better against a
 * smaller one. The shield takes no account of it, so everybody can do something to everybody. */
export const sizeShare = (
  from: BlueprintSizeClassId,
  to: BlueprintSizeClassId,
) => Math.min(1, PLATES[from] / PLATES[to]);

/** What a vital part may lose is saved up over time, for all guns together: many small hits do not use it
 * up for a heavy one. `usedS` is the time up to which it is used (s), `lastsS` how long all of it lasts. */
export function vitalLoss(
  damage: number,
  maxHp: number,
  usedS: number,
  nowS: number,
  lastsS = SHIP_FIGHT.vitalS,
) {
  const from = Math.max(usedS, nowS - SHIP_FIGHT.vitalHit * lastsS),
    loss = Math.min(damage, (Math.max(0, nowS - from) / lastsS) * maxHp);
  return { loss, usedS: from + (loss / maxHp) * lastsS };
}
