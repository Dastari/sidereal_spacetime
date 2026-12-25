/**
 * Who gets a tow home (#248): only a ship that cannot leave by itself, and not one that somebody made
 * unable to fly with its own switches. The server gathers the facts, the player states none of them.
 */
export type TowFacts = {
  /** The ship could go home by itself: it is in the home system, or a gate that works and that this
   * player may use leads out. */
  gate: boolean;
  destroyed: boolean;
  /** Shots have let the air out of the hull: nobody can live aboard, whatever the engines do (#1563). */
  airless: boolean;
  /** The ship was just damaged or changed: what it can do is worked out in the next steps. */
  pending: boolean;
  /** The helm answers, and the engines can push forward and turn both ways. */
  flies: boolean;
  /** An engine or reactor that still works is switched off. */
  switchedOff: boolean;
  /** More is running than its undamaged power sources give. */
  overloaded: boolean;
};

/** Why no tow comes, or nothing. */
export function towRefusal(facts: TowFacts): string | undefined {
  if (!facts.gate || facts.destroyed || facts.airless) return undefined;
  if (facts.pending) return "Wait a moment and try again";
  if (facts.flies)
    return "Your ship can fly. A tow comes only to ships that cannot";
  if (facts.switchedOff)
    return "An engine or reactor is switched off. Switch it on first";
  if (facts.overloaded)
    return "The ship uses more power than it makes. Switch something off first";
  return undefined;
}
/** The one refusal that says nothing about the ship yet. */
export const towUndecided = (facts: TowFacts) =>
  facts.gate && !facts.destroyed && !facts.airless && facts.pending;
