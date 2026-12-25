import { headingOf, wrapAngle } from "@sidereal/sim/eva";

/** How far a stick may be off the chosen target and still mean it. */
const NEAR_TARGET = 0.5;

/**
 * Where a skill goes, as a ship-local heading (0 is the bow).
 * A mouse points at the place. A stick or a thumb only gives a rough direction, and a button on the
 * screen none at all: at the helm the skill then takes the target the player has chosen.
 */
export function skillAim(at: {
  /** The mouse is over the world. */
  mouse: boolean;
  /** A stick or a thumb points a weapon. */
  aimed: boolean;
  /** The ship at the helm, and what is chosen there. */
  helm?: { x: number; y: number; heading: number };
  target?: { x: number; y: number };
  heading: (pointed: boolean) => number | undefined;
}) {
  const { helm, target, mouse, aimed } = at,
    pointed = at.heading(mouse || aimed) ?? 0;
  if (mouse || !helm || !target) return pointed;
  const bearing = wrapAngle(
    headingOf([target.x - helm.x, target.y - helm.y]) - helm.heading,
  );
  return aimed && Math.abs(wrapAngle(pointed - bearing)) > NEAR_TARGET
    ? pointed
    : bearing;
}
