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

/** What a vital part may lose is saved up over time, for all guns together: many small hits do not use it
 * up for a heavy one. `usedS` is the time up to which it is used (s). */
export function vitalLoss(
  damage: number,
  maxHp: number,
  usedS: number,
  nowS: number,
) {
  const { vitalS, vitalHit } = SHIP_FIGHT,
    from = Math.max(usedS, nowS - vitalHit * vitalS),
    loss = Math.min(damage, (Math.max(0, nowS - from) / vitalS) * maxHp);
  return { loss, usedS: from + (loss / maxHp) * vitalS };
}
