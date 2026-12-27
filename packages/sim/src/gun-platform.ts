import { tunedRow } from "@sidereal/content/economy-factors";
/**
 * How a gun platform without a crew fights (#879). Its parts are those of a small ship, which would be
 * gone after a few seconds of a starter ship's guns, and its four turrets would break such a ship
 * just as fast. Heavy plates and slow, light shots make it a fight of about a minute: for somebody
 * who keeps still it is about even who loses first.
 */
export const GUN_PLATFORM = tunedRow(
  "defences",
  "Space defences",
  {
    /** What its plates let through to the part that is hit. */
    damageShare: 0.065,
    /** Of that, what every hit does to its reactor, so that each one counts. */
    coreShare: 0.32,
    /** Between two shots of one turret (ms). */
    reloadMs: 1800,
    /** Its light rounds do this part of the damage of the same gun on a ship. */
    shotShare: 0.55,
    /** It is so much too slow for a ship that moves (s, by turns): the faster somebody flies, the farther
     * beside them its shots go. */
    lagsS: [0.12, 0.24, 0.36, 0.48],
    /** And across the whole ship, in parts of its radius, not into the same hole. */
    spread: [0, -0.5, 0.3, -0.2, 0.55, -0.35, 0.15],
    /** So long after the last hit somebody has put it back in order (ms), and not while a player is as near
     * as its guns reach and this much more (m). */
    refitMs: 30 * 60_000,
    refitClearM: 200,
    wreckPieces: 4,
    aimM: 0.18,
    supportM: 0.5,
    markScale: 1.3,
  } as const,
  {
    refitMs: ["Quiet time before refit", "ms", 1000, 86400000],
    refitClearM: ["Clearance beyond weapons", "m", 0, 10000],
    aimM: ["Exterior aim tolerance", "m", 0, 0.5, 2],
    supportM: ["Mount support reach", "m", 0, 1, 2],
    markScale: ["Called shot damage", "×", 1, 3, 2],
    wreckPieces: ["Scrap from exterior losses per wreck", "parts", 0, 16],
  },
);

interface Moving {
  x: number;
  y: number;
  vx: number;
  vy: number;
}
/** Where shot number `shot` is aimed at a ship: behind one that crosses its sights, and beside one
 * that comes nearer or flies away. */
export function platformAim(
  own: Moving,
  target: Moving,
  radiusM: number,
  shot: number,
) {
  const { lagsS, spread } = GUN_PLATFORM,
    lag = lagsS[shot % lagsS.length]!,
    vx = target.vx - own.vx,
    vy = target.vy - own.vy,
    dx = target.x - own.x,
    dy = target.y - own.y,
    far = Math.hypot(dx, dy) || 1,
    across = (vy * dx - vx * dy) / far,
    behind = across ? -Math.sign(across) : 1,
    beside =
      spread[shot % spread.length]! * radiusM +
      behind * Math.hypot(vx, vy) * lag;
  return {
    x: target.x - (dy / far) * beside,
    y: target.y + (dx / far) * beside,
  };
}
