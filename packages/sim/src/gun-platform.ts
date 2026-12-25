/**
 * How a gun platform without a crew fights (#879). Its parts are those of a small ship, which would be
 * gone after three seconds of a starter ship's guns, and its four turrets would break the helm of
 * such a ship just as fast. Heavy plates and slow, light shots make it a fight of about half a
 * minute: for somebody who keeps still it is about even who loses first.
 */
export const GUN_PLATFORM = {
  /** What its plates let through to the part that is hit. */
  damageShare: 0.052,
  /** Of that, what every hit does to its reactor, so that each one counts. */
  coreShare: 0.32,
  /** Between two shots of one turret (ms). */
  reloadMs: 1800,
  /** Its light rounds do this part of the damage of the same gun on a ship. */
  shotShare: 0.55,
  /** Its shots go by turns to where a ship was so long ago (s): the faster somebody flies across its
   * sights, the more of them miss. */
  lagsS: [0.12, 0.24, 0.36, 0.48],
  /** And across the whole ship, in parts of its radius, not into the same hole. */
  spread: [0, -0.5, 0.3, -0.2, 0.55, -0.35, 0.15],
} as const;

interface Moving {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
/** Where shot number `shot` is aimed at a ship. */
export function platformAim(
  own: Moving,
  target: Moving,
  radiusM: number,
  shot: number,
) {
  const { lagsS, spread } = GUN_PLATFORM,
    lag = lagsS[shot % lagsS.length]!,
    beside = spread[shot % spread.length]! * radiusM,
    x = target.x - (target.vx - own.vx) * lag,
    y = target.y - (target.vy - own.vy) * lag,
    far = Math.hypot(x - own.x, y - own.y) || 1;
  return {
    x: x - ((y - own.y) / far) * beside,
    y: y + ((x - own.x) / far) * beside,
  };
}
