/** Which lamps are real lights: the own ones first, then those that give most light where the player
 * looks. The rest keep the glow of their glass. */
import type { Lamp, Point3 } from "./types";

export const MOST_LAMPS = 12;
/** Lamps that know the walls round them, which are the first of all, and in how many directions. */
export const MOST_WALLED = 4,
  WALL_RAYS = 32;
/** A lamp that is lit stays so until another is this much better: two equal ones never take turns. */
const STAYS = 1.25;

const lightAt = (lamp: Lamp, [x, , z]: Point3) => {
  // The middle of its light, not the lamp: that may stand outside of the picture.
  const [lx, , lz] = lamp.at,
    ahead = lamp.reach * 0.35,
    away = Math.hypot(
      lx + lamp.way[0] * ahead - x,
      lz + lamp.way[2] * ahead - z,
    );
  return (lamp.strength * lamp.reach) / (lamp.reach + away);
};

export function chooseLamps(
  lamps: readonly Lamp[],
  focus: Point3,
  before: ReadonlySet<string>,
  most = MOST_LAMPS,
): Lamp[] {
  const ranked = lamps
    .filter((lamp) => lamp.strength > 0.001 && lamp.reach > 0)
    .map((lamp) => ({
      lamp,
      worth:
        lightAt(lamp, focus) *
        (before.has(lamp.id) ? STAYS : 1) *
        (lamp.own ? 1e6 : 1),
    }));
  ranked.sort((a, b) => b.worth - a.worth || (a.lamp.id < b.lamp.id ? -1 : 1));
  // A lamp indoors for which there is no room would shine through walls: rather none.
  const walled = ranked.filter(({ lamp }) => lamp.walls).slice(0, MOST_WALLED),
    kept = ranked
      .filter((entry) => !entry.lamp.walls || walled.includes(entry))
      .slice(0, most);
  return [
    ...kept.filter(({ lamp }) => lamp.walls),
    ...kept.filter(({ lamp }) => !lamp.walls),
  ].map(({ lamp }) => lamp);
}
