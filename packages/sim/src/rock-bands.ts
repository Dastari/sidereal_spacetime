/**
 * How high a rock of a field lies, for a game whose ships all fly at one height (#1752).
 *
 * On the plane: the middle of the rock lies at 0, so its widest part is at the height of the ships. It is
 * solid, and what one sees from above is what one hits.
 * In reach, above or below: no ship touches it, a laser reaches it.
 * Far: only to look at.
 * Nothing lies in between, half in the way of a ship.
 */
export const ROCK_BANDS = {
  /** Metres that the highest hulls stand out of the plane, up or down. */
  hullM: 4.5,
  /** Open space between the top of a hull and a rock over it. */
  clearM: 2,
  /** A rock is about this high for its width, up and down from its middle. */
  tall: 0.75,
  /** Metres from the plane to the near side of a rock that a laser still works on. */
  reachM: 40,
} as const;
export type RockBand = "plane" | "below" | "above" | "far";

/** Where a rock lies that a field put at `height`: on the plane, or clear of every hull. */
export function settledHeight(height: number, radius: number) {
  const { hullM, clearM, tall } = ROCK_BANDS,
    far = Math.abs(height);
  if (far < tall * radius + hullM) return 0;
  return Math.sign(height) * Math.max(far, radius + hullM + clearM);
}
type Lies = { height: number; radius: number };
/** Is this rock at the height of the ships? Only then is it solid, for ships, suits, shots and the
 * autopilot alike. */
export const onPlane = (rock: Lies) =>
  settledHeight(rock.height, rock.radius) === 0;

export function rockBand(height: number, radius: number): RockBand {
  if (height === 0) return "plane";
  if (Math.abs(height) - radius > ROCK_BANDS.reachM) return "far";
  return height < 0 ? "below" : "above";
}
/** From a laser on the plane to the skin of a rock, with the way up or down. */
export const reachToRock = (
  from: { x: number; y: number },
  rock: { x: number; y: number; height: number; radius: number },
) => Math.hypot(rock.x - from.x, rock.y - from.y, rock.height) - rock.radius;
