/** Which lamps are real lights: the own ones first, then those that give most light where the player
 * looks. The rest keep the glow of their glass. */
import type { Lamp, LampBlocker, Point3 } from "./types";

/** Real lights at once, and what may stand in their way. */
export const MOST_LAMPS = 12,
  MOST_BOXES = 8,
  MOST_BALLS = 12;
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

/** Only what a lamp can reach, the nearest first. */
export function chooseBlockers(
  lamps: readonly Lamp[],
  blockers: Iterable<LampBlocker>,
) {
  const boxes: { away: number; blocker: LampBlocker & { kind: "box" } }[] = [],
    balls: { away: number; blocker: LampBlocker & { kind: "ball" } }[] = [];
  for (const blocker of blockers) {
    const size =
      blocker.kind === "ball" ? blocker.radius : Math.hypot(...blocker.half);
    let away = Infinity;
    for (const { at, way, reach, outer } of lamps) {
      const dx = blocker.x - at[0],
        dz = blocker.z - at[2],
        far = Math.hypot(dx, dz);
      if (far > reach + size) continue;
      // Inside the cone or touching it.
      const off = Math.abs(
        Math.atan2(dx * way[2] - dz * way[0], dx * way[0] + dz * way[2]),
      );
      if (
        far > size &&
        off > (outer * Math.PI) / 180 + Math.asin(Math.min(1, size / far))
      )
        continue;
      away = Math.min(away, far - size);
    }
    if (away === Infinity) continue;
    if (blocker.kind === "ball") balls.push({ away, blocker });
    else boxes.push({ away, blocker });
  }
  const nearest = <T>(list: { away: number; blocker: T }[], most: number) =>
    list
      .sort((a, b) => a.away - b.away)
      .slice(0, most)
      .map(({ blocker }) => blocker);
  return {
    boxes: nearest(boxes, MOST_BOXES),
    balls: nearest(balls, MOST_BALLS),
  };
}
