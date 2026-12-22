const KEY = "sidereal.reducedFlash";

/**
 * The player's "Reduced flashing" choice, or undefined when they never chose; the game then follows
 * "Reduced motion". Kept in this browser, because someone who needs it needs it at every visit.
 */
export function readReducedFlash(): boolean | undefined {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === null ? undefined : saved === "on";
  } catch {
    return undefined;
  }
}

export function writeReducedFlash(reduced: boolean) {
  try {
    localStorage.setItem(KEY, reduced ? "on" : "off");
  } catch {
    // Storage is blocked: the choice still holds until the page closes.
  }
}
