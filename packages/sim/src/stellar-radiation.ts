/** The radiation round a star (#1716). It wears down the shields of a ship, faster the nearer, and when
 * they are gone, deep inside, its outside parts. Nobody is harmed who was not told in good time. */
export const STAR_RADIATION = {
  /** Nothing happens to a ship before this time has passed since it was told. */
  tellS: 20,
  /** A ship is told when it would be inside after so long, on a straight way. */
  aheadS: 30,
  /** Or when it is this close to the ring, however it flies. */
  nearM: 1_000,
  /** Farther than this from the ring the matter is forgotten. */
  farM: 2_000,
  /** Shields are taken from in steps of this length. */
  stepS: 2,
  /** Outside parts wear within this share of the reach, one after the other. */
  deep: 0.5,
  wearS: 4,
  /** Share of its full health that a part loses at once, right over a yellow star. */
  wearShare: 0.03,
  /** No part wears below this share: every ship can still fly out. */
  leastShare: 0.25,
} as const;

export interface RadiatingStar {
  id: string;
  x: number;
  y: number;
  reachM: number;
  perS: number;
}
type Place = { x: number; y: number };
const apart = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y);

/** From 0 at the ring to 1 right over the star. It begins gently. */
export const radiationShare = (metres: number, reachM: number) =>
  Math.max(0, 1 - metres / reachM) ** 2;

/** Seconds until a ship that flies on like this is inside: 0 when it is, Infinity when it passes. */
export function secondsToRadiation(
  ship: Place & { vx: number; vy: number },
  star: Place & Pick<RadiatingStar, "reachM">,
) {
  const dx = ship.x - star.x,
    dy = ship.y - star.y,
    c = dx * dx + dy * dy - star.reachM ** 2;
  if (c <= 0) return 0;
  const a = ship.vx ** 2 + ship.vy ** 2,
    b = dx * ship.vx + dy * ship.vy,
    under = b * b - a * c;
  return b >= 0 || under < 0 ? Infinity : (-b - Math.sqrt(under)) / a;
}
/** What a ship has to know now, if it has a pilot. */
export function radiationNews(
  ship: Place & { vx: number; vy: number },
  star: RadiatingStar,
): "warn" | "keep" | "forget" {
  const over = apart(ship, star) - star.reachM;
  if (
    over < STAR_RADIATION.nearM ||
    secondsToRadiation(ship, star) <= STAR_RADIATION.aheadS
  )
    return "warn";
  return over > STAR_RADIATION.farM ? "forget" : "keep";
}
/** What one step takes from a ship that was told `toldS` seconds ago. */
export function radiationStep(ship: Place, star: RadiatingStar, toldS: number) {
  const metres = apart(ship, star);
  if (toldS < STAR_RADIATION.tellS || metres >= star.reachM) return;
  const share = radiationShare(metres, star.reachM);
  return {
    shieldHp: star.perS * share * STAR_RADIATION.stepS,
    wearShare:
      metres < star.reachM * STAR_RADIATION.deep
        ? STAR_RADIATION.wearShare *
          share *
          Math.max(0.25, Math.min(2, star.perS / 60))
        : 0,
  };
}
