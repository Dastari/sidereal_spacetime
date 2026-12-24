/**
 * Fights on foot: from where a hit came, and the first shot rule (#887, wiki
 * `Design/Features/Proposed/First Shot and Hit Direction`). The owner approved the rule; the
 * numbers are starting values. Change them here and nowhere else.
 */
export const FIRST_SHOT = {
  /** Somebody further away than this could not be noticed. */
  noticeM: 15,
  /** Share of the present health that such an attack leaves for sure ... */
  leavesShare: 0.5,
  /** ... for this long from the first hit. After it everything counts in full. */
  lastsMs: 1_500,
  /** Not for somebody who was hurt or fired within this time: they know of the fight.
   * Long enough that half of the health is back, so a slow shooter still wins. */
  quietMs: 30_000,
} as const;
export const HIT_DIRECTION = {
  /** The circle is cut into this many sides. Finer would help to find who hides. */
  sides: 16,
  /** The server forgets a hit this long after the last one, whatever the rule said. */
  keptMs: 2_000,
  /** How long the player sees it. */
  shownMs: 1_100,
} as const;
